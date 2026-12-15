// 讀遊戲畫面左上角的剩餘步數：把步數框裡的白色數字切成一個一個字，跟學過的字型比對。
// 純函式，瀏覽器和 Node 都能跑。img 是 {data, width, height}（RGBA，例如 ImageData）。

export const GLYPH_W = 16, GLYPH_H = 20;
export const GLYPH_LEN = GLYPH_W * GLYPH_H;

// 步數框預設位置（相對於棋盤；棋盤左上角是 0,0，邊長是 1）。依錄影裡的版面量出來，可以在校正畫面調整。
export const DEFAULT_STEP_BOX = { u0: -0.07, v0: -0.65, u1: 0.19, v1: -0.51 };

export function stepRectFromBoard(r, box = DEFAULT_STEP_BOX) {
  return { x: r.x + box.u0 * r.w, y: r.y + box.v0 * r.h, w: (box.u1 - box.u0) * r.w, h: (box.v1 - box.v0) * r.h };
}

function percentile(arr, p) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

// 切字：回傳 {glyphs: [{x0, y0, x1, y1, f}], lo, hi, consistent}
export function segment(img) {
  const { data, width: W, height: H } = img;
  const L = new Float32Array(W * H);
  const SAT = new Float32Array(W * H);
  const ink = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    SAT[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const lo = percentile(L, 0.5);
  const hi = percentile(L, 0.995);
  if (hi - lo < 40) return { glyphs: [], lo, hi, consistent: false };
  const T = lo + 0.55 * (hi - lo);
  for (let i = 0; i < W * H; i++) {
    // 白色或淺灰色的字；綠色箭頭、橘色圖示這些有顏色的排除
    ink[i] = L[i] > T && SAT[i] < 0.28 * L[i] + 12 ? 1 : 0;
  }
  // 連通區域（8 方向）
  const lab = new Int32Array(W * H).fill(-1);
  const comps = [];
  const stack = [];
  for (let s = 0; s < W * H; s++) {
    if (!ink[s] || lab[s] >= 0) continue;
    const id = comps.length;
    const c = { x0: W, y0: H, x1: -1, y1: -1, n: 0 };
    lab[s] = id; stack.push(s);
    while (stack.length) {
      const p = stack.pop();
      const x = p % W, y = (p - x) / W;
      c.n++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= W) continue;
          const q = yy * W + xx;
          if (ink[q] && lab[q] < 0) { lab[q] = id; stack.push(q); }
        }
      }
    }
    comps.push(c);
  }
  // 左右重疊的區塊（同一個字斷成好幾塊，例如細的斜筆畫）先合併
  const parts = comps.filter((c) => c.n >= 3).sort((a, b) => a.x0 - b.x0);
  const blocks = [];
  for (const c of parts) {
    const m = blocks[blocks.length - 1];
    if (m) {
      const ov = Math.min(m.x1, c.x1) - Math.max(m.x0, c.x0) + 1;
      const narrow = Math.min(m.x1 - m.x0, c.x1 - c.x0) + 1;
      // 上下也要靠得很近，免得把旁邊草地上的亮點併進來
      const gapY = Math.max(c.y0 - m.y1, m.y0 - c.y1);
      const tall = Math.max(m.y1 - m.y0, c.y1 - c.y0) + 1;
      if (ov > narrow * 0.5 && gapY <= Math.max(2, tall * 0.25)) {
        m.x0 = Math.min(m.x0, c.x0); m.x1 = Math.max(m.x1, c.x1);
        m.y0 = Math.min(m.y0, c.y0); m.y1 = Math.max(m.y1, c.y1); m.n += c.n;
        continue;
      }
    }
    blocks.push({ ...c });
  }
  // 太小的是雜點；碰到框邊緣的多半是框外的東西
  let merged = blocks.filter((c) => c.n >= 4 && c.y1 - c.y0 + 1 >= H * 0.18);
  merged = merged.filter((c) => c.y0 > 0 && c.y1 < H - 1 && c.x0 > 0 && c.x1 < W - 1);
  // 數字印在深色、沒什麼顏色的底上；圖示裡的白色斜線周圍是彩色的，排除
  const darkBg = lo + 0.3 * (hi - lo);
  merged = merged.filter((c) => {
    const ph = Math.ceil((c.y1 - c.y0 + 1) * 0.3);
    let nL = 0, sL = 0, sS = 0;
    for (let y = Math.max(0, c.y0 - ph); y <= Math.min(H - 1, c.y1 + ph); y++) {
      for (let x = Math.max(0, c.x0 - ph); x <= Math.min(W - 1, c.x1 + ph); x++) {
        const q = y * W + x;
        if (ink[q] || L[q] > T) continue;
        nL++; sL += L[q]; sS += SAT[q];
      }
    }
    if (!nL) return false;
    c.bgL = sL / nL; c.bgS = sS / nL;
    return c.bgL < darkBg && c.bgS < 45;
  });
  if (!merged.length) return { glyphs: [], lo, hi, consistent: false };
  // 數字一樣高：以最高的為準，矮很多的（例如 + 號、雜點）去掉
  const hMax = Math.max(...merged.map((c) => c.y1 - c.y0 + 1));
  let gl = merged.filter((c) => c.y1 - c.y0 + 1 >= hMax * 0.7);
  // 只留跟最高那個字靠在一起的一串（字距小於 1 個字高）
  const tallest = gl.reduce((a, b) => (b.y1 - b.y0 > a.y1 - a.y0 ? b : a));
  let i0 = gl.indexOf(tallest), i1 = i0;
  while (i0 > 0 && gl[i0].x0 - gl[i0 - 1].x1 < hMax) i0--;
  while (i1 < gl.length - 1 && gl[i1 + 1].x0 - gl[i1].x1 < hMax) i1++;
  gl = gl.slice(i0, i1 + 1);
  // 高度、上下位置要一致；不一致通常是「+3」這類提示蓋在數字上
  const hs = gl.map((c) => c.y1 - c.y0 + 1);
  const cy = gl.map((c) => (c.y0 + c.y1) / 2);
  const consistent = Math.max(...hs) <= Math.min(...hs) * 1.25 + 1 &&
    Math.max(...cy) - Math.min(...cy) <= hMax * 0.2 + 1;
  const glyphs = gl.map((c) => ({
    x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1,
    hr: (c.y1 - c.y0 + 1) / H,            // 字高 ÷ 框高，用來排除「+3」這類放大的提示
    f: glyphFeature(L, W, H, c, lo),
  }));
  return { glyphs, lo, hi, consistent };
}

// 字型特徵：以字高為尺度、以亮度質心對齊，取 GLYPH_W×GLYPH_H 格，再做局部對比拉伸。
// 錄影實測（模糊的 Vision Pro 畫面）用質心對齊＋正規化相關係數，留一法 1-NN 全對。
function glyphFeature(L, W, H, c, lo) {
  const gh = c.y1 - c.y0 + 1;
  const pad = 0.15;
  const scale = (gh * (1 + 2 * pad)) / GLYPH_H;     // 來源像素 / 格
  let sx = 0, sw = 0;
  for (let y = c.y0; y <= c.y1; y++) {
    for (let x = c.x0; x <= c.x1; x++) {
      const v = Math.max(0, L[y * W + x] - lo);
      sx += v * x; sw += v;
    }
  }
  const cx = sw ? sx / sw : (c.x0 + c.x1) / 2;
  const cy = (c.y0 + c.y1) / 2;
  // 只看這個字自己的範圍，旁邊的字當成底色（不然「21」的 1 和「17」的 1 會不一樣）
  const bx0 = c.x0 - 1, bx1 = c.x1 + 1, by0 = c.y0 - 1, by1 = c.y1 + 1;
  const bil = (x, y) => {
    if (x < bx0 || x > bx1 || y < by0 || y > by1) return lo;
    x = Math.max(0, Math.min(W - 1.001, x)); y = Math.max(0, Math.min(H - 1.001, y));
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, p = yi * W + xi;
    return L[p] * (1 - fx) * (1 - fy) + L[p + 1] * fx * (1 - fy) + L[p + W] * (1 - fx) * fy + L[p + W + 1] * fx * fy;
  };
  const f = new Float32Array(GLYPH_LEN);
  let mn = Infinity, mx = -Infinity;
  for (let oy = 0; oy < GLYPH_H; oy++) {
    for (let ox = 0; ox < GLYPH_W; ox++) {
      let acc = 0;
      for (let k = 0; k < 2; k++) {
        for (let m = 0; m < 2; m++) {
          acc += bil(cx + (ox - GLYPH_W / 2 + (m + 0.5) / 2) * scale, cy + (oy - GLYPH_H / 2 + (k + 0.5) / 2) * scale);
        }
      }
      const v = acc / 4;
      f[oy * GLYPH_W + ox] = v;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  }
  const span = Math.max(1, mx - mn);
  for (let i = 0; i < GLYPH_LEN; i++) f[i] = (f[i] - mn) / span;
  return f;
}

// 1 − 正規化相關係數：0 = 一模一樣，越大越不像
export function glyphDistance(a, b) {
  const n = GLYPH_LEN;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    sab += x * y; saa += x * x; sbb += y * y;
  }
  return 1 - sab / Math.sqrt(saa * sbb + 1e-9);
}

// templates: [{d, f}]。回傳 {d, dist, margin}（margin = 第二像的數字距離 ÷ 最像的距離）
export function classifyGlyph(f, templates) {
  const best = new Map();
  for (const t of templates) {
    const dd = glyphDistance(f, t.f);
    if (!best.has(t.d) || dd < best.get(t.d)) best.set(t.d, dd);
  }
  let d = -1, dist = Infinity, second = Infinity;
  for (const [k, v] of best) {
    if (v < dist) { second = dist; dist = v; d = k; } else if (v < second) second = v;
  }
  return { d, dist, margin: second / Math.max(1e-3, dist) };
}

// 「認得」的門檻跟著畫面清晰度調整：同一個數字的樣本彼此越像，門檻越嚴。
// 清楚的 iPad 畫面同一個數字幾乎一模一樣，沒看過的數字就會被當成不認得、去問使用者。
export function knownThreshold(templates) {
  const intra = [];
  for (let i = 0; i < templates.length; i++) {
    let m = Infinity;
    for (let j = 0; j < templates.length; j++) {
      if (i !== j && templates[j].d === templates[i].d) m = Math.min(m, glyphDistance(templates[i].f, templates[j].f));
    }
    if (m < Infinity) intra.push(m);
  }
  if (intra.length < 2) return DIGIT_MAX_DIST;
  intra.sort((a, b) => a - b);
  const q = intra[Math.floor(intra.length * 0.9)];
  return Math.min(DIGIT_MAX_DIST, Math.max(0.02, q * 2));
}

export const DIGIT_MAX_DIST = 0.06;
export const DIGIT_MIN_MARGIN = 1.3;

// 讀步數。回傳：
//   glyphs：切出來的字
//   reads：每個字的辨識結果 {d, dist, margin, ok}
//   value：全部都認得時的數字，否則 null
//   unknown：認不得的字數
//   usable：切字結果看起來是正常的數字（不是被提示蓋住）
export function readCounter(img, templates, opt = {}) {
  const maxDist = opt.maxDist ?? knownThreshold(templates);
  const minMargin = opt.minMargin ?? DIGIT_MIN_MARGIN;
  const seg = segment(img);
  let usable = seg.consistent && seg.glyphs.length >= 1 && seg.glyphs.length <= 3;
  // 字高要跟學過的數字差不多（框的大小沒變的話）
  const hs = templates.map((t) => t.h).filter((h) => h > 0).sort((a, b) => a - b);
  if (usable && hs.length) {
    const hMed = hs[Math.floor(hs.length / 2)];
    if (seg.glyphs.some((g) => Math.abs(g.hr - hMed) > hMed * 0.3)) usable = false;
  }
  const reads = seg.glyphs.map((g) => {
    const c = templates.length ? classifyGlyph(g.f, templates) : { d: -1, dist: Infinity, margin: 0 };
    return { ...c, ok: c.d >= 0 && c.dist <= maxDist && c.margin >= minMargin };
  });
  const unknown = reads.filter((r) => !r.ok).length;
  const value = usable && !unknown ? Number(reads.map((r) => r.d).join('')) : null;
  return { glyphs: seg.glyphs, reads, value, unknown, usable };
}

// 用一個已知的數字標記切出來的字。位數對不上就不學。回傳加入的樣本
export function labelGlyphs(glyphs, value) {
  const s = String(value);
  if (!glyphs.length || s.length !== glyphs.length) return [];
  return glyphs.map((g, i) => ({ d: Number(s[i]), f: g.f, h: g.hr }));
}
