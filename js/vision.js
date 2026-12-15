// 畫面辨識：把棋盤切成 6×6，每格算一組特徵（縮圖顏色 + 色相分布），
// 用你自己標記過的樣本做最近鄰比對。樣本只存在這台裝置的瀏覽器裡。

import { N } from './types.js';

const G = 12;                 // 縮圖 12×12
const BLUR = true;            // 縮圖再做一次 3×3 模糊，容忍幾個像素的位移（待機動畫、對齊誤差）
const HB = 12;                // 色相 12 格（再分低/高彩度）
const GRAY = 3;               // 灰階 3 格（暗/中/亮）
export const FEAT_LEN = G * G * 3 + HB * 2 + GRAY;
const INSET = 0.14;           // 每格往內縮，避開格線和選取框
const HIST_W = 0.35;          // 色相分布在距離中的權重

// rect: 以影像像素為單位 {x, y, w, h}；回傳第 i 格（內縮後）的範圍
export function cellBox(rect, i, dx = 0, dy = 0) {
  const cw = rect.w / N, ch = rect.h / N;
  const r = Math.floor(i / N), c = i % N;
  return {
    x: rect.x + (c + INSET + dx) * cw,
    y: rect.y + (r + INSET + dy) * ch,
    w: cw * (1 - 2 * INSET),
    h: ch * (1 - 2 * INSET),
  };
}

function rgb2hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6; if (h < 0) h += 1;
  }
  return [h, mx === 0 ? 0 : d / mx, mx];
}

const ramp = (x, a, b) => (x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a));
const GRAY_CENTERS = [0.25, 0.62, 0.95];

// img: ImageData（整張影像或棋盤附近的裁切）；ox, oy：img 左上角在影像座標的位置
export function featureAt(img, ox, oy, box, gains = [1 / 255, 1 / 255, 1 / 255]) {
  const f = new Float32Array(FEAT_LEN);
  const raw = new Float32Array(G * G * 3);
  const cnt = new Float32Array(G * G);
  const W = img.width, H = img.height, d = img.data;
  const x0 = box.x - ox, y0 = box.y - oy;
  const step = Math.max(1, Math.floor(Math.min(box.w, box.h) / 48)); // 大圖抽樣，速度穩定
  const hist = new Float32Array(HB * 2 + GRAY);
  let hn = 0;
  for (let yy = 0; yy < box.h; yy += step) {
    const py = Math.floor(y0 + yy);
    if (py < 0 || py >= H) continue;
    const gy = Math.min(G - 1, Math.floor((yy / box.h) * G));
    for (let xx = 0; xx < box.w; xx += step) {
      const px = Math.floor(x0 + xx);
      if (px < 0 || px >= W) continue;
      const gx = Math.min(G - 1, Math.floor((xx / box.w) * G));
      const k = (py * W + px) * 4;
      const r = Math.min(1, d[k] * gains[0]), g = Math.min(1, d[k + 1] * gains[1]), b = Math.min(1, d[k + 2] * gains[2]);
      const q = gy * G + gx;
      raw[q * 3] += r; raw[q * 3 + 1] += g; raw[q * 3 + 2] += b; cnt[q]++;
      // 柔性分格：數值落在兩格之間時按比例分給兩格，避免小小的亮度變化造成大跳動
      const [h, s, v] = rgb2hsv(r, g, b);
      const wc = ramp(s, 0.18, 0.38) * ramp(v, 0.12, 0.3);
      if (wc > 0) {
        const hp = h * HB - 0.5;
        const h0 = Math.floor(hp), t = hp - h0;
        const b0 = (h0 + HB) % HB, b1 = (h0 + 1) % HB;
        const hi = ramp(s, 0.45, 0.75);
        hist[b0 * 2] += wc * (1 - t) * (1 - hi); hist[b0 * 2 + 1] += wc * (1 - t) * hi;
        hist[b1 * 2] += wc * t * (1 - hi); hist[b1 * 2 + 1] += wc * t * hi;
      }
      if (wc < 1) {
        const wg = 1 - wc;
        const base = HB * 2;
        if (v <= GRAY_CENTERS[0]) hist[base] += wg;
        else if (v >= GRAY_CENTERS[2]) hist[base + 2] += wg;
        else {
          const j = v < GRAY_CENTERS[1] ? 0 : 1;
          const t = (v - GRAY_CENTERS[j]) / (GRAY_CENTERS[j + 1] - GRAY_CENTERS[j]);
          hist[base + j] += wg * (1 - t); hist[base + j + 1] += wg * t;
        }
      }
      hn++;
    }
  }
  for (let q = 0; q < G * G; q++) {
    const n = cnt[q] || 1;
    raw[q * 3] /= n; raw[q * 3 + 1] /= n; raw[q * 3 + 2] /= n;
  }
  if (BLUR) {
    for (let y = 0; y < G; y++) {
      for (let x = 0; x < G; x++) {
        for (let c = 0; c < 3; c++) {
          let acc = 0, wsum = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy; if (yy < 0 || yy >= G) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx; if (xx < 0 || xx >= G) continue;
              const w = (dx ? 1 : 2) * (dy ? 1 : 2);
              acc += raw[(yy * G + xx) * 3 + c] * w; wsum += w;
            }
          }
          f[(y * G + x) * 3 + c] = acc / wsum;
        }
      }
    }
  } else f.set(raw);
  const off = G * G * 3;
  for (let j = 0; j < hist.length; j++) f[off + j] = hn ? hist[j] / hn : 0;
  return f;
}

// limit：已經確定比這個大就提早結束（只用來加速）
export function distance(a, b, limit = Infinity) {
  const off = G * G * 3;
  const lim2 = limit === Infinity ? Infinity : limit * limit * off;
  let s = 0;
  for (let j = 0; j < off; j++) {
    const t = a[j] - b[j]; s += t * t;
    if ((j & 63) === 63 && s > lim2) return Infinity;
  }
  let h = 0;
  for (let j = off; j < FEAT_LEN; j++) h += Math.abs(a[j] - b[j]);
  return Math.sqrt(s / off) + HIST_W * h * 0.5;
}

// 白平衡：用整個棋盤各色頻道的中位數（大部分是石磚底色）把色偏拉回來，
// 螢幕亮度、夜覽模式、原彩顯示造成的整體色偏就不會影響辨識
const WB_TARGET = 0.62;
export const gainsFromMedian = (m) => m.map((v) => WB_TARGET / Math.max(20, v));

// 棋盤各色頻道的中位數（0–255）。也拿來判斷是不是夜晚或被對話框蓋住（整體變暗、變色）
export function boardMedian(img, ox, oy, rect) {
  const W = img.width, H = img.height, d = img.data;
  const hs = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const step = Math.max(1, Math.floor(Math.min(rect.w, rect.h) / 160));
  let n = 0;
  for (let y = rect.y; y < rect.y + rect.h; y += step) {
    const py = Math.floor(y - oy);
    if (py < 0 || py >= H) continue;
    for (let x = rect.x; x < rect.x + rect.w; x += step) {
      const px = Math.floor(x - ox);
      if (px < 0 || px >= W) continue;
      const k = (py * W + px) * 4;
      hs[0][d[k]]++; hs[1][d[k + 1]]++; hs[2][d[k + 2]]++; n++;
    }
  }
  return hs.map((h) => {
    let acc = 0, m = 128;
    for (let v = 0; v < 256; v++) { acc += h[v]; if (acc >= n / 2) { m = v; break; } }
    return m;
  });
}

export function boardGains(img, ox, oy, rect) {
  return gainsFromMedian(boardMedian(img, ox, oy, rect));
}

// 和白天的參考色比較：回傳亮度比與色偏量
export function lightingChange(med, ref) {
  const lum = (m) => 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2];
  const ratio = lum(med) / Math.max(1, lum(ref));
  const norm = (m) => { const t = m[0] + m[1] + m[2] || 1; return [m[0] / t, m[1] / t, m[2] / t]; };
  const a = norm(med), b = norm(ref);
  const shift = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  return { ratio, shift };
}

export function boardFeatures(img, ox, oy, rect, gains = boardGains(img, ox, oy, rect)) {
  const out = [];
  for (let i = 0; i < N * N; i++) out.push(featureAt(img, ox, oy, cellBox(rect, i), gains));
  return out;
}

// 標記時加入些微位移的樣本，讓辨識對對齊誤差、待機動畫比較不敏感
export function augmentedFeatures(img, ox, oy, rect, i, gains = boardGains(img, ox, oy, rect)) {
  const s = 0.035;
  const offs = [[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]];
  return offs.map(([dx, dy]) => featureAt(img, ox, oy, cellBox(rect, i, dx, dy), gains));
}

// 辨識時每格也看幾個小位移，取最像的（待機動畫會讓道具上下晃）
export function boardFeatureSets(img, ox, oy, rect, shift = 0.07, gains = boardGains(img, ox, oy, rect)) {
  const offs = [[0, 0], [shift, 0], [-shift, 0], [0, shift], [0, -shift]];
  const out = [];
  for (let i = 0; i < N * N; i++) out.push(offs.map(([dx, dy]) => featureAt(img, ox, oy, cellBox(rect, i, dx, dy), gains)));
  return out;
}

// fs：一格的一組特徵（或單一特徵）；samples: [{code, f}]；回傳 {code, d, margin}
// margin = 第二像的種類距離 ÷ 最像的距離，越大越確定
export function classify(fs, samples) {
  const set = Array.isArray(fs) ? fs : [fs];
  const best = new Map();
  let d1 = Infinity, d2 = Infinity, c1 = -1;
  for (const s of samples) {
    const cur = best.get(s.code);
    const limit = Math.max(d2, cur === undefined ? Infinity : cur);
    let d = Infinity;
    for (const f of set) d = Math.min(d, distance(f, s.f, Math.min(limit, d)));
    if (d === Infinity) continue;
    if (cur === undefined || d < cur) {
      best.set(s.code, d);
      // 更新前兩名（不同種類）
      d1 = Infinity; d2 = Infinity; c1 = -1;
      for (const [c, v] of best) {
        if (v < d1) { d2 = d1; d1 = v; c1 = c; } else if (v < d2) d2 = v;
      }
    }
  }
  return { code: c1, d: d1, margin: d2 === Infinity ? 9 : d2 / Math.max(1e-6, d1) };
}

// 平均連結分群，給「標記道具」用：相似的格子放同一組，一組只要選一次種類
// feats：每格一個特徵，或 boardFeatureSets 的一組特徵（會取位移後最像的距離）
export function cluster(feats, threshold) {
  let groups = feats.map((_, i) => [i]);
  const setOf = (x) => (Array.isArray(x) ? x : [x]);
  const pair = (a, b) => {
    const A = setOf(a), B = setOf(b);
    let d = distance(A[0], B[0]);
    for (const f of A) d = Math.min(d, distance(f, B[0]));
    for (const f of B) d = Math.min(d, distance(A[0], f));
    return d;
  };
  const D = feats.map((a) => feats.map((b) => pair(a, b)));
  const avg = (g1, g2) => {
    let s = 0;
    for (const i of g1) for (const j of g2) s += D[i][j];
    return s / (g1.length * g2.length);
  };
  for (;;) {
    let bi = -1, bj = -1, bd = Infinity;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const d = avg(groups[i], groups[j]);
        if (d < bd) { bd = d; bi = i; bj = j; }
      }
    }
    if (bi < 0 || bd > threshold) break;
    groups[bi] = groups[bi].concat(groups[bj]);
    groups.splice(bj, 1);
  }
  groups.sort((a, b) => b.length - a.length);
  return groups;
}

// 樣本壓縮存進 localStorage（每個數值 1 byte）
export function packFeature(f) {
  let s = '';
  for (let j = 0; j < f.length; j++) s += String.fromCharCode(Math.max(0, Math.min(255, Math.round(f[j] * 255))));
  return btoa(s);
}
export function unpackFeature(str) {
  const s = atob(str);
  const f = new Float32Array(s.length);
  for (let j = 0; j < s.length; j++) f[j] = s.charCodeAt(j) / 255;
  return f;
}
