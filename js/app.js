import {
  N, UNKNOWN, OTHER, LINEAGES, DEFAULT_FOX, ALL_CODES,
  typeName, typeShort, typeColor, cellName,
} from './types.js';
import { solve, DEFAULT_PARAMS } from './solver.js';
import {
  boardFeatureSets, augmentedFeatures, classify, cluster, packFeature, unpackFeature, FEAT_LEN,
  boardMedian, gainsFromMedian, lightingChange,
} from './vision.js';

const $ = (id) => document.getElementById(id);
const STORE = 'm3helper.v1';
const MAX_SAMPLES_PER_TYPE = 60;
const BOARD_MARGIN = 20; // 棋盤圖左邊、上面留給座標文字的寬度（CSS px）

const DEFAULT_SETTINGS = {
  ...DEFAULT_PARAMS,
  scanMs: 700,
  maxDist: 0.25,
  unsureMargin: 1.12,
  showLabels: true,
};

const SETTING_DEFS = [
  { section: '搜尋' },
  { key: 'depth', label: '往後看幾步', min: 1, max: 4, step: 1, desc: '越多越周到，但越慢；3 通常就夠了' },
  { key: 'scanMs', label: '掃描間隔（毫秒）', min: 200, max: 5000, step: 100 },
  { section: '額外步數公式' },
  { key: 'extraOffset', label: '等級加成', min: 0, max: 10, step: 1, desc: '額外步數 =（合成數 − 3）×（等級 + 這個數）× 倍率；錄影實測是 2' },
  { key: 'extraMul', label: '倍率', min: 0, max: 5, step: 0.5 },
  { key: 'chestBonus', label: '金元寶合成寶箱給的步數', min: 0, max: 10, step: 1 },
  { key: 'cascadeBonus', label: '每次連鎖給的步數', min: 0, max: 10, step: 1, desc: '還沒確認，預設 1' },
  { section: '價值權重' },
  { key: 'wMerge', label: '合成出 Lv1 的價值', min: 0, max: 200, step: 1 },
  { key: 'wGrowth', label: '每高一級的倍數', min: 1, max: 5, step: 0.1 },
  { key: 'wStep', label: '1 步的價值', min: 0, max: 100, step: 1 },
  { key: 'wHeal', label: '補 1 滴血的價值', min: 0, max: 300, step: 1 },
  { key: 'wGuard', label: '雪靈狐放上守衛處的價值', min: 0, max: 300, step: 1 },
  { key: 'wHeartKeep', label: '缺血時保留治療蛋（每顆）', min: 0, max: 200, step: 1 },
  { key: 'wChest', label: '合成寶箱的價值', min: 0, max: 200, step: 1 },
  { key: 'wPair', label: '盤面潛力（相鄰同種道具）', min: 0, max: 20, step: 0.1 },
  { section: '辨識' },
  { key: 'maxDist', label: '認不得的門檻', min: 0.03, max: 0.6, step: 0.01, desc: '和學過的樣本差距大於這個數，就當作看不清楚' },
  { key: 'unsureMargin', label: '不確定的門檻', min: 1, max: 2, step: 0.01, desc: '第二像的種類差距在這個倍數以內，就標黃圈' },
  { key: 'showLabels', label: '在棋盤上顯示辨識標籤', type: 'bool' },
  { key: 'foxCode', label: '哪一種是雪靈狐（可放守衛處）', type: 'code' },
];

// ---------- 狀態 ----------
const S = {
  source: null,          // 'screen' | 'image'
  stream: null,
  timer: 0,
  rect: null,            // 正規化 {x, y, w, h, ar}
  samples: [],           // {code, f}
  icons: {},             // code → dataURL
  refMedian: null,       // 白天棋盤的參考色（標記時記下），用來判斷夜晚
  settings: { ...DEFAULT_SETTINGS },
  game: { hp: 5, maxHp: 5, guardL: false, guardR: false, stepsLeft: null },
  lastKey: '', stable: 0, solvedKey: '',
  cur: null,             // 目前棋盤：{img, ox, oy, rect, canvas, feats, cls, codes}
  results: [], altIndex: 0,
  view: 'main',
  cal: null, teach: null,
  wakeLock: null,
};

const frame = document.createElement('canvas');
const fctx = frame.getContext('2d', { willReadFrequently: true });
let hasFrame = false;

// ---------- 儲存 ----------
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE) || '{}');
    if (d.rect) S.rect = d.rect;
    if (d.settings) S.settings = { ...DEFAULT_SETTINGS, ...d.settings };
    if (d.game) S.game = { ...S.game, ...d.game };
    if (Array.isArray(d.samples)) {
      S.samples = d.samples
        .map((s) => ({ code: s.c, f: unpackFeature(s.f) }))
        .filter((s) => s.f.length === FEAT_LEN);
    }
    if (d.icons) S.icons = d.icons;
    if (Array.isArray(d.refMedian)) S.refMedian = d.refMedian;
  } catch (e) {
    console.warn('讀取儲存資料失敗', e);
  }
}

function serialize() {
  return JSON.stringify({
    v: 1,
    rect: S.rect,
    settings: S.settings,
    game: S.game,
    samples: S.samples.map((s) => ({ c: s.code, f: packFeature(s.f) })),
    icons: S.icons,
    refMedian: S.refMedian,
  });
}

function save() {
  try {
    localStorage.setItem(STORE, serialize());
  } catch (e) {
    setStatus('儲存空間不足，請到設定清除部分學習資料', 'warn');
  }
}

// ---------- 小工具 ----------
function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (cls ? ' ' + cls : '');
}

function show(view) {
  S.view = view;
  for (const v of ['Main', 'Calib', 'Teach', 'Settings']) $('view' + v).hidden = view !== v.toLowerCase();
  window.scrollTo({ top: 0 });
}

function rectPx() {
  const r = S.rect;
  return { x: r.x * frame.width, y: r.y * frame.height, w: r.w * frame.width, h: r.h * frame.height };
}

function aspectChanged() {
  return S.rect && Math.abs(S.rect.ar - frame.width / frame.height) > 0.02;
}

function snapshot() {
  const r = rectPx();
  const m = 0.06;
  const ox = Math.max(0, Math.floor(r.x - r.w * m));
  const oy = Math.max(0, Math.floor(r.y - r.h * m));
  const ex = Math.min(frame.width, Math.ceil(r.x + r.w * (1 + m)));
  const ey = Math.min(frame.height, Math.ceil(r.y + r.h * (1 + m)));
  const img = fctx.getImageData(ox, oy, ex - ox, ey - oy);
  const canvas = document.createElement('canvas');
  canvas.width = img.width; canvas.height = img.height;
  canvas.getContext('2d').putImageData(img, 0, 0);
  return { img, ox, oy, rect: r, canvas };
}

function drawCell(g, snap, i, dx, dy, dw, dh, inset = 0.06) {
  const cw = snap.rect.w / N, ch = snap.rect.h / N;
  const r = Math.floor(i / N), c = i % N;
  g.drawImage(
    snap.canvas,
    snap.rect.x - snap.ox + (c + inset) * cw, snap.rect.y - snap.oy + (r + inset) * ch,
    cw * (1 - 2 * inset), ch * (1 - 2 * inset),
    dx, dy, dw, dh,
  );
}

function cellIcon(snap, i) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  drawCell(c.getContext('2d'), snap, i, 0, 0, 64, 64);
  return c.toDataURL('image/jpeg', 0.8);
}

function addSamples(snap, i, code) {
  for (const f of augmentedFeatures(snap.img, snap.ox, snap.oy, snap.rect, i)) S.samples.push({ code, f });
  // 每種保留最新的一批
  const same = S.samples.filter((s) => s.code === code);
  if (same.length > MAX_SAMPLES_PER_TYPE) {
    const drop = new Set(same.slice(0, same.length - MAX_SAMPLES_PER_TYPE));
    S.samples = S.samples.filter((s) => !drop.has(s));
  }
}

function gameCtx() {
  return { ...S.game };
}

function gameKey() {
  const g = S.game;
  return [g.hp, g.maxHp, g.guardL, g.guardR, g.stepsLeft, JSON.stringify(S.settings)].join('|');
}

// ---------- 畫面來源 ----------
async function startShare() {
  if (S.stream) { stopShare('已停止分享'); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    setStatus('這個瀏覽器不能分享螢幕，請改用截圖', 'warn');
    alert('這個瀏覽器目前不支援在網頁裡分享螢幕。\n\n請確認系統和 Safari 已更新到最新版；或改按「用截圖」，選一張遊戲截圖來分析。');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch (err) {
    setStatus('沒有開始分享（' + (err && err.name ? err.name : '已取消') + '）', 'warn');
    return;
  }
  const v = $('video');
  v.srcObject = stream;
  try { await v.play(); } catch (e) { /* 有些瀏覽器 autoplay 就會開始 */ }
  S.stream = stream;
  S.source = 'screen';
  const track = stream.getVideoTracks()[0];
  if (track) track.addEventListener('ended', () => stopShare('分享已結束'));
  $('btnShare').textContent = '停止分享';
  $('btnShare').classList.remove('primary');
  requestWakeLock();
  setStatus('等待畫面…');
  const t0 = performance.now();
  while (!v.videoWidth && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 100));
  if (!grabFromVideo()) { setStatus('收不到畫面', 'warn'); return; }
  afterNewSource();
  restartTimer();
}

function stopShare(msg) {
  if (S.stream) for (const t of S.stream.getTracks()) t.stop();
  S.stream = null;
  if (S.source === 'screen') S.source = null;
  $('video').srcObject = null;
  clearInterval(S.timer); S.timer = 0;
  $('btnShare').textContent = '分享螢幕';
  $('btnShare').classList.add('primary');
  if (S.wakeLock) { S.wakeLock.release().catch(() => {}); S.wakeLock = null; }
  if (msg) setStatus(msg);
}

async function requestWakeLock() {
  try { if ('wakeLock' in navigator) S.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* 不支援就算了 */ }
}

function restartTimer() {
  clearInterval(S.timer);
  if (S.source === 'screen') S.timer = setInterval(tick, Math.max(200, Number(S.settings.scanMs) || 700));
}

function grabFromVideo() {
  const v = $('video');
  if (!v.videoWidth) return false;
  if (frame.width !== v.videoWidth || frame.height !== v.videoHeight) {
    frame.width = v.videoWidth; frame.height = v.videoHeight;
  }
  fctx.drawImage(v, 0, 0);
  hasFrame = true;
  return true;
}

function loadImageBlob(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    if (S.stream) stopShare();
    frame.width = img.naturalWidth; frame.height = img.naturalHeight;
    fctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    hasFrame = true;
    S.source = 'image';
    S.lastKey = ''; S.solvedKey = '';
    afterNewSource();
  };
  img.onerror = () => setStatus('讀不到這張圖片', 'warn');
  img.src = url;
}

function afterNewSource() {
  if (!S.rect || aspectChanged()) { openCalib(); return; }
  if (!S.samples.length) { openTeach(); return; }
  show('main');
  scanOnce(true);
}

function tick() {
  if (S.view !== 'main' || document.hidden) return;
  if (!grabFromVideo()) return;
  scanOnce(false);
}

// ---------- 辨識 + 計算 ----------
function classifyAll(feats) {
  const st = S.settings;
  const cls = feats.map((f) => classify(f, S.samples));
  const codes = cls.map((c) => (c.code < 0 || c.d > st.maxDist ? UNKNOWN : c.code));
  return { cls, codes };
}

function scanOnce(force) {
  if (!hasFrame) return;
  if (!S.rect) { setStatus('請先校正棋盤', 'warn'); return; }
  if (aspectChanged()) { setStatus('畫面比例變了，請重新校正棋盤', 'warn'); return; }
  const snap = snapshot();
  const med = boardMedian(snap.img, snap.ox, snap.oy, snap.rect);
  if (S.refMedian && S.samples.length) {
    const lc = lightingChange(med, S.refMedian);
    if (lc.ratio < 0.8 || lc.ratio > 1.25 || lc.shift > 0.06) {
      S.lastKey = '';
      S.cur = { ...snap, feats: null, cls: null, codes: null, dark: true };
      S.results = [];
      renderAll();
      setStatus('棋盤變暗或被蓋住（夜晚／對話框），白天會自動繼續', 'warn');
      return;
    }
  }
  const feats = boardFeatureSets(snap.img, snap.ox, snap.oy, snap.rect, 0.07, gainsFromMedian(med));
  if (!S.samples.length) {
    S.cur = { ...snap, feats, cls: null, codes: null };
    S.results = [];
    renderAll();
    setStatus('請先標記道具', 'warn');
    return;
  }
  const { cls, codes } = classifyAll(feats);
  const key = codes.join(',');
  if (key === S.lastKey) S.stable++; else { S.stable = 0; S.lastKey = key; }
  if (!force && S.stable < 1) { setStatus('畫面變動中…'); return; }
  const unknownN = codes.filter((c) => c === UNKNOWN).length;
  if (unknownN > 12) {
    S.cur = { ...snap, feats, cls, codes };
    S.results = [];
    renderAll();
    setStatus('看不到白天的棋盤（夜晚、對話框，或沒對齊？）', 'warn');
    return;
  }
  const solveKey = key + '#' + gameKey();
  S.cur = { ...snap, feats, cls, codes };
  if (force || solveKey !== S.solvedKey) {
    S.solvedKey = solveKey;
    runSolve();
  }
  setStatus(unknownN ? `已辨識（${unknownN} 格看不清楚）` : '已辨識，畫面穩定', unknownN ? 'warn' : 'ok');
}

function runSolve() {
  if (!S.cur || !S.cur.codes) return;
  const t0 = performance.now();
  S.results = solve(S.cur.codes, gameCtx(), S.settings);
  S.altIndex = 0;
  S.solveMs = performance.now() - t0;
  renderAll();
}

function reclassifyCurrent() {
  if (!S.cur || !S.cur.feats) return;
  const { cls, codes } = classifyAll(S.cur.feats);
  S.cur.cls = cls; S.cur.codes = codes;
  S.lastKey = codes.join(',');
  S.solvedKey = S.lastKey + '#' + gameKey();
  runSolve();
}

// ---------- 文字說明 ----------
function dirWord(a, b) {
  return Math.abs(a - b) === 1 ? '左右' : '上下';
}

function describeAction(act) {
  if (act.type === 'swap') return `交換 ${cellName(act.a)} ↔ ${cellName(act.b)}（${dirWord(act.a, act.b)}）`;
  if (act.type === 'heal') return `把 ${cellName(act.a)} 的治療蛋拖到巢穴補血`;
  if (act.type === 'guard') return `把 ${cellName(act.a)} 的${typeName(S.settings.foxCode)}放上${act.side === 'L' ? '左' : '右'}邊守衛處`;
  return '';
}

function shortAction(act) {
  if (act.type === 'swap') return `${cellName(act.a)}↔${cellName(act.b)}`;
  if (act.type === 'heal') return `${cellName(act.a)} 補血`;
  if (act.type === 'guard') return `${cellName(act.a)} 守衛`;
  return '';
}

function describeMerges(ms) {
  return ms.map((m) => `${typeName(m.result)}（${typeName(m.code)}×${m.n}${m.wave > 0 ? '，連鎖' : ''}）`).join('、');
}

function detailText(r) {
  const parts = [];
  if (r.merges.length) parts.push('合成 ' + describeMerges(r.merges));
  else if (r.action.type === 'swap') {
    const next = r.plan.find((p) => p.merges.length);
    parts.push(next ? '這步先排位置，之後才合成' : '這步不會立即合成');
  }
  if (r.action.type === 'heal') parts.push('血量 +1');
  if (r.extra > 0) parts.push(`額外 +${r.extra} 步`);
  return parts.join('，');
}

// ---------- 畫面 ----------
function renderAll() {
  renderAdvice();
  renderBoard();
  renderGame();
}

function renderAdvice() {
  const card = $('adviceCard'), alt = $('altCard');
  const has = S.cur && S.cur.codes;
  $('onboarding').hidden = !!S.cur;
  if (S.cur && S.cur.dark) {
    card.hidden = false; alt.hidden = true;
    card.classList.add('idle');
    $('adviceTitle').textContent = '現在看不到白天的棋盤';
    $('adviceDetail').textContent = '可能是夜晚（靈獸防守中）或被對話框蓋住。白天一開始就會自動顯示建議。';
    $('advicePlan').textContent = '';
    return;
  }
  if (!has) { card.hidden = true; alt.hidden = true; return; }
  card.hidden = false;
  const res = S.results;
  if (!res.length) {
    card.classList.add('idle');
    $('adviceTitle').textContent = '目前沒有建議';
    $('adviceDetail').textContent = '辨識不到可以行動的棋盤。';
    $('advicePlan').textContent = '';
    alt.hidden = true;
    return;
  }
  card.classList.remove('idle');
  const r = res[S.altIndex] || res[0];
  $('adviceTitle').textContent = (S.altIndex ? `第 ${S.altIndex + 1} 選擇：` : '') + describeAction(r.action);
  $('adviceDetail').textContent = detailText(r);
  $('advicePlan').textContent = r.plan.length
    ? `之後預計：${r.plan.map((p) => shortAction(p.action) + (p.merges.length ? `（${describeMerges(p.merges)}）` : '')).join(' → ')}。有新道具掉下來後會重新計算。`
    : '';
  const list = $('altList');
  list.innerHTML = '';
  res.slice(0, 5).forEach((x, i) => {
    const li = document.createElement('li');
    if (i === S.altIndex) li.classList.add('active');
    const t = document.createElement('span');
    t.textContent = `${i + 1}. ${shortAction(x.action)} · ${detailText(x) || '—'}`;
    const sc = document.createElement('span');
    sc.className = 'alt-score';
    sc.textContent = Math.round(x.score) + ' 分';
    li.append(t, sc);
    li.addEventListener('click', () => { S.altIndex = i; renderAdvice(); renderBoard(); });
    list.appendChild(li);
  });
  alt.hidden = false;
}

function boardGeom(cv) {
  const r = S.cur.rect;
  const cssW = Math.min(cv.parentElement.clientWidth || 360, 560);
  const bw = cssW - BOARD_MARGIN;
  const bh = bw * (r.h / r.w);
  return { cssW, cssH: bh + BOARD_MARGIN, bw, bh, cw: bw / N, ch: bh / N, x0: BOARD_MARGIN, y0: BOARD_MARGIN };
}

function renderBoard() {
  const wrap = $('boardWrap');
  if (!S.cur) { wrap.hidden = true; return; }
  wrap.hidden = false;
  const cv = $('boardCanvas');
  const G = boardGeom(cv);
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(G.cssW * dpr); cv.height = Math.round(G.cssH * dpr);
  cv.style.height = G.cssH + 'px';
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = getComputedStyle(document.body).backgroundColor;
  g.fillRect(0, 0, G.cssW, G.cssH);
  const cur = S.cur, r = cur.rect;
  g.drawImage(cur.canvas, r.x - cur.ox, r.y - cur.oy, r.w, r.h, G.x0, G.y0, G.bw, G.bh);

  // 座標
  g.fillStyle = getComputedStyle(document.body).color;
  g.font = '600 12px -apple-system, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let c = 0; c < N; c++) g.fillText('ABCDEF'[c], G.x0 + (c + 0.5) * G.cw, BOARD_MARGIN / 2);
  for (let rr = 0; rr < N; rr++) g.fillText(String(rr + 1), BOARD_MARGIN / 2, G.y0 + (rr + 0.5) * G.ch);

  const cellRect = (i) => ({ x: G.x0 + (i % N) * G.cw, y: G.y0 + Math.floor(i / N) * G.ch });
  const center = (i) => { const p = cellRect(i); return { x: p.x + G.cw / 2, y: p.y + G.ch / 2 }; };

  // 選中的建議
  const res = S.results[S.altIndex];
  if (res) {
    for (const m of res.merges) {
      if (m.wave > 0) continue;
      g.fillStyle = 'rgba(255, 61, 110, 0.22)';
      for (const i of m.cells) { const p = cellRect(i); g.fillRect(p.x + 1, p.y + 1, G.cw - 2, G.ch - 2); }
    }
    if (res.plan[0]) drawAction(g, res.plan[0].action, G, cellRect, center, true);
    drawAction(g, res.action, G, cellRect, center, false);
  }

  // 辨識標籤
  if (cur.codes) {
    for (let i = 0; i < N * N; i++) {
      const p = cellRect(i);
      const code = cur.codes[i], cl = cur.cls[i];
      const unsure = code === UNKNOWN || cl.margin < S.settings.unsureMargin || cl.d > S.settings.maxDist * 0.8;
      if (unsure) {
        g.strokeStyle = '#f5b400'; g.lineWidth = 3;
        g.beginPath(); g.arc(p.x + G.cw / 2, p.y + G.ch / 2, Math.min(G.cw, G.ch) * 0.42, 0, Math.PI * 2); g.stroke();
      }
      if (S.settings.showLabels || code === UNKNOWN) {
        const label = typeShort(code);
        g.font = '700 11px -apple-system, sans-serif';
        const tw = g.measureText(label).width + 8;
        g.fillStyle = code === UNKNOWN ? '#f5b400' : typeColor(code);
        roundRect(g, p.x + 2, p.y + 2, tw, 16, 5); g.fill();
        g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle';
        g.fillText(label, p.x + 6, p.y + 10.5);
      }
    }
  }
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function drawAction(g, act, G, cellRect, center, secondary) {
  const color = secondary ? 'rgba(255,255,255,0.9)' : '#ff3d6e';
  g.save();
  g.lineWidth = secondary ? 2.5 : 4;
  g.strokeStyle = color;
  if (secondary) g.setLineDash([6, 5]);
  const box = (i) => { const p = cellRect(i); roundRect(g, p.x + 2, p.y + 2, G.cw - 4, G.ch - 4, 8); g.stroke(); };
  box(act.a);
  let tip = null;
  if (act.type === 'swap') {
    box(act.b);
    arrow(g, center(act.a), center(act.b), color, secondary, true);
    tip = center(act.b);
  } else {
    const c = center(act.a);
    const to = { x: act.type === 'guard' ? (act.side === 'L' ? G.x0 + 4 : G.x0 + G.bw - 4) : c.x, y: G.y0 - 2 };
    arrow(g, c, to, color, secondary, false);
    g.setLineDash([]);
    g.font = '18px -apple-system, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(act.type === 'heal' ? '❤️' : '🛡️', c.x, c.y);
    tip = c;
  }
  if (secondary) {
    g.setLineDash([]);
    g.fillStyle = 'rgba(0,0,0,0.65)';
    g.beginPath(); g.arc(tip.x + G.cw * 0.3, tip.y - G.ch * 0.3, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = '700 12px -apple-system, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('2', tip.x + G.cw * 0.3, tip.y - G.ch * 0.3);
  }
  g.restore();
}

function arrow(g, p, q, color, secondary, both) {
  const ang = Math.atan2(q.y - p.y, q.x - p.x);
  const len = Math.hypot(q.x - p.x, q.y - p.y);
  const pad = both ? Math.min(14, len * 0.2) : 0;
  const a = { x: p.x + Math.cos(ang) * pad, y: p.y + Math.sin(ang) * pad };
  const b = { x: q.x - Math.cos(ang) * pad, y: q.y - Math.sin(ang) * pad };
  const head = (tip, dir) => {
    const s = secondary ? 8 : 11;
    g.beginPath();
    g.moveTo(tip.x, tip.y);
    g.lineTo(tip.x - Math.cos(dir - 0.5) * s, tip.y - Math.sin(dir - 0.5) * s);
    g.lineTo(tip.x - Math.cos(dir + 0.5) * s, tip.y - Math.sin(dir + 0.5) * s);
    g.closePath(); g.fill();
  };
  if (!secondary) {
    g.save(); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 8; g.setLineDash([]);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.restore();
  }
  g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  g.fillStyle = color;
  head(b, ang);
  if (both) head(a, ang + Math.PI);
}

function renderGame() {
  const gm = S.game;
  $('hpText').textContent = `${gm.hp} / ${gm.maxHp}`;
  $('guardL').textContent = '左：' + (gm.guardL ? '有' : '空');
  $('guardR').textContent = '右：' + (gm.guardR ? '有' : '空');
  $('guardL').classList.toggle('on', gm.guardL);
  $('guardR').classList.toggle('on', gm.guardR);
  const si = $('stepsInput');
  if (document.activeElement !== si) si.value = gm.stepsLeft == null ? '' : gm.stepsLeft;
}

function onGameChange() {
  save();
  if (S.cur && S.cur.codes) runSolve(); else renderGame();
}

// ---------- 改正單一格 ----------
async function onBoardTap(ev) {
  if (!S.cur || S.cur.dark) return;
  const cv = $('boardCanvas');
  const G = boardGeom(cv);
  const box = cv.getBoundingClientRect();
  const x = ev.clientX - box.left - G.x0, y = ev.clientY - box.top - G.y0;
  if (x < 0 || y < 0 || x >= G.bw || y >= G.bh) return;
  const i = Math.floor(y / G.ch) * N + Math.floor(x / G.cw);
  const curCode = S.cur.codes ? S.cur.codes[i] : null;
  const code = await pickType(`${cellName(i)} 是什麼？`, curCode, S.cur, i);
  if (code == null) return;
  addSamples(S.cur, i, code);
  if (!S.icons[code]) S.icons[code] = cellIcon(S.cur, i);
  save();
  reclassifyCurrent();
  setStatus(`已學會：${cellName(i)} 是${typeName(code)}`, 'ok');
}

// ---------- 種類選單 ----------
let paletteFinish = null;

function pickType(title, current, snap, cellIndex) {
  const dlg = $('palette');
  $('paletteTitle').textContent = title;
  const grid = $('paletteGrid');
  grid.innerHTML = '';
  if (snap && cellIndex != null) {
    // 標題旁放一張這格的小圖，方便對照
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    c.style.cssText = 'width:44px;height:44px;border-radius:8px;vertical-align:middle;margin-left:8px';
    drawCell(c.getContext('2d'), snap, cellIndex, 0, 0, 64, 64);
    $('paletteTitle').appendChild(c);
  }
  LINEAGES.forEach((lin, li) => {
    const head = document.createElement('div');
    head.className = 'lin';
    head.textContent = lin.name;
    head.style.color = lin.color;
    grid.appendChild(head);
    lin.levels.forEach((name, lv) => {
      const code = li * 5 + lv;
      const b = document.createElement('button');
      b.value = String(code);
      if (code === current) b.classList.add('current');
      if (S.icons[code]) {
        const im = document.createElement('img');
        im.src = S.icons[code]; im.alt = '';
        b.appendChild(im);
      } else {
        const d = document.createElement('span');
        d.className = 'dot';
        d.style.background = lin.color;
        d.textContent = lv;
        b.appendChild(d);
      }
      const t = document.createElement('span');
      t.textContent = `${name}`;
      b.appendChild(t);
      grid.appendChild(b);
    });
  });
  // 前一次還沒結束的選單（例如它的 close 事件還沒送到）一律當作取消，避免答案送錯格
  if (paletteFinish) paletteFinish(null);
  return new Promise((resolve) => {
    dlg.returnValue = '';
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      dlg.removeEventListener('close', onClose);
      if (paletteFinish === finish) paletteFinish = null;
      resolve(v);
    };
    const onClose = () => {
      // 晚到的舊 close 事件：選單其實已經重新打開了，忽略
      if (dlg.open) return;
      const v = dlg.returnValue;
      finish(!v || v === 'cancel' ? null : v === 'other' ? OTHER : Number(v));
    };
    paletteFinish = finish;
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

// ---------- 校正棋盤 ----------
function ensureFrame() {
  if (S.source === 'screen') grabFromVideo();
  if (!hasFrame) {
    setStatus('請先分享螢幕或選一張截圖', 'warn');
    return false;
  }
  return true;
}

function openCalib() {
  if (!ensureFrame()) return;
  const W = frame.width, H = frame.height;
  let rect;
  if (S.rect && !aspectChanged()) rect = rectPx();
  else {
    const s = Math.min(W, H) * 0.5;
    rect = { x: (W - s) / 2, y: (H - s) / 2, w: s, h: s };
  }
  S.cal = { rect, view: { x: 0, y: 0, w: W, h: H }, drag: null, zoomed: false };
  $('calibZoom').textContent = '放大到棋盤';
  show('calib');
  setStatus('校正棋盤');
  renderCalib();
}

function calibGeom() {
  const cv = $('calibCanvas');
  const v = S.cal.view;
  let cssW = cv.parentElement.clientWidth || 360;
  const maxH = window.innerHeight * 0.68;
  if (cssW * (v.h / v.w) > maxH) cssW = maxH * (v.w / v.h);
  return { cssW, cssH: cssW * (v.h / v.w), s: cssW / v.w };
}

function renderCalib() {
  const cv = $('calibCanvas');
  const G = calibGeom();
  const dpr = window.devicePixelRatio || 1;
  cv.style.width = G.cssW + 'px'; cv.style.height = G.cssH + 'px';
  cv.width = Math.round(G.cssW * dpr); cv.height = Math.round(G.cssH * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const v = S.cal.view, r = S.cal.rect;
  g.drawImage(frame, v.x, v.y, v.w, v.h, 0, 0, G.cssW, G.cssH);
  const X = (x) => (x - v.x) * G.s, Y = (y) => (y - v.y) * G.s;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(0, 0, G.cssW, Y(r.y));
  g.fillRect(0, Y(r.y + r.h), G.cssW, G.cssH);
  g.fillRect(0, Y(r.y), X(r.x), Y(r.y + r.h) - Y(r.y));
  g.fillRect(X(r.x + r.w), Y(r.y), G.cssW, Y(r.y + r.h) - Y(r.y));
  g.strokeStyle = '#3cff8a'; g.lineWidth = 1.5;
  for (let k = 0; k <= N; k++) {
    g.beginPath(); g.moveTo(X(r.x + (r.w * k) / N), Y(r.y)); g.lineTo(X(r.x + (r.w * k) / N), Y(r.y + r.h)); g.stroke();
    g.beginPath(); g.moveTo(X(r.x), Y(r.y + (r.h * k) / N)); g.lineTo(X(r.x + r.w), Y(r.y + (r.h * k) / N)); g.stroke();
  }
  for (const [hx, hy] of [[r.x, r.y], [r.x + r.w, r.y + r.h]]) {
    g.beginPath(); g.arc(X(hx), Y(hy), 11, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,61,110,0.85)'; g.fill();
    g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
  }
}

function calibPoint(ev) {
  const cv = $('calibCanvas');
  const box = cv.getBoundingClientRect();
  const G = calibGeom();
  return { x: S.cal.view.x + (ev.clientX - box.left) / G.s, y: S.cal.view.y + (ev.clientY - box.top) / G.s, s: G.s };
}

function setCorner(which, x, y) {
  const r = S.cal.rect;
  const minSize = Math.min(frame.width, frame.height) * 0.05;
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (which === 'tl') { x0 = Math.min(x, x1 - minSize); y0 = Math.min(y, y1 - minSize); }
  else { x1 = Math.max(x, x0 + minSize); y1 = Math.max(y, y0 + minSize); }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0);
  x1 = Math.min(frame.width, x1); y1 = Math.min(frame.height, y1);
  S.cal.rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function onCalibDown(ev) {
  if (!S.cal) return;
  ev.preventDefault();
  const p = calibPoint(ev);
  const r = S.cal.rect;
  const dTL = Math.hypot(p.x - r.x, p.y - r.y) * p.s;
  const dBR = Math.hypot(p.x - (r.x + r.w), p.y - (r.y + r.h)) * p.s;
  const which = dTL <= dBR ? 'tl' : 'br';
  const near = Math.min(dTL, dBR) < 36;
  const cr = which === 'tl' ? { x: r.x, y: r.y } : { x: r.x + r.w, y: r.y + r.h };
  S.cal.drag = { which, dx: near ? cr.x - p.x : 0, dy: near ? cr.y - p.y : 0 };
  $('nudgeWhich').value = which;
  setCorner(which, p.x + S.cal.drag.dx, p.y + S.cal.drag.dy);
  $('calibCanvas').setPointerCapture(ev.pointerId);
  renderCalib();
}

function onCalibMove(ev) {
  if (!S.cal || !S.cal.drag) return;
  ev.preventDefault();
  const p = calibPoint(ev);
  setCorner(S.cal.drag.which, p.x + S.cal.drag.dx, p.y + S.cal.drag.dy);
  renderCalib();
}

function onCalibUp() { if (S.cal) S.cal.drag = null; }

function calibZoom() {
  const c = S.cal;
  if (c.zoomed) {
    c.view = { x: 0, y: 0, w: frame.width, h: frame.height };
    c.zoomed = false;
    $('calibZoom').textContent = '放大到棋盤';
  } else {
    const m = 0.12, r = c.rect;
    const x = Math.max(0, r.x - r.w * m), y = Math.max(0, r.y - r.h * m);
    c.view = { x, y, w: Math.min(frame.width, r.x + r.w * (1 + m)) - x, h: Math.min(frame.height, r.y + r.h * (1 + m)) - y };
    c.zoomed = true;
    $('calibZoom').textContent = '顯示整個畫面';
  }
  renderCalib();
}

function calibNudge(dx, dy) {
  const which = $('nudgeWhich').value;
  const step = Math.max(1, Math.round(frame.width / 900));
  const r = S.cal.rect;
  if (which === 'tl') setCorner('tl', r.x + dx * step, r.y + dy * step);
  else setCorner('br', r.x + r.w + dx * step, r.y + r.h + dy * step);
  renderCalib();
}

function calibDone() {
  const r = S.cal.rect;
  S.rect = { x: r.x / frame.width, y: r.y / frame.height, w: r.w / frame.width, h: r.h / frame.height, ar: frame.width / frame.height };
  S.cal = null;
  S.lastKey = ''; S.solvedKey = '';
  save();
  if (!S.samples.length) openTeach();
  else { show('main'); scanOnce(true); }
}

// ---------- 標記道具 ----------
function openTeach() {
  if (!ensureFrame()) return;
  if (!S.rect) { openCalib(); return; }
  if (aspectChanged()) { setStatus('畫面比例變了，請重新校正棋盤', 'warn'); openCalib(); return; }
  const snap = snapshot();
  const feats = boardFeatureSets(snap.img, snap.ox, snap.oy, snap.rect);
  S.teach = { snap, feats, groups: [], codes: [] };
  regroup();
  show('teach');
  setStatus('標記道具');
}

function predictGroup(g) {
  if (!S.samples.length) return null;
  const votes = new Map();
  for (const i of g) {
    const c = classify(S.teach.feats[i], S.samples);
    if (c.code >= 0 && c.d <= S.settings.maxDist) votes.set(c.code, (votes.get(c.code) || 0) + 1);
  }
  let best = null, bn = 0;
  for (const [c, n] of votes) if (n > bn) { bn = n; best = c; }
  return bn * 2 > g.length ? best : null;
}

function regroup() {
  const t = S.teach;
  const thr = Number($('clusterSlider').value);
  t.groups = cluster(t.feats, thr);
  t.codes = t.groups.map(predictGroup);
  t.auto = t.codes.map((c) => c != null);
  renderTeach();
}

function renderTeach() {
  const t = S.teach;
  const list = $('clusterList');
  list.innerHTML = '';
  $('clusterCount').textContent = `${t.groups.length} 組`;
  t.groups.forEach((g, gi) => {
    const div = document.createElement('div');
    div.className = 'cluster' + (t.codes[gi] != null ? ' done' : '');
    const head = document.createElement('div');
    head.className = 'cluster-head';
    const name = document.createElement('span');
    const code = t.codes[gi];
    name.className = 'cluster-name' + (code == null ? ' unset' : '');
    name.textContent = code == null ? '還沒選' : typeName(code) + (t.auto[gi] ? '（自動帶入）' : '');
    const cnt = document.createElement('span');
    cnt.className = 'cluster-count';
    cnt.textContent = `${g.length} 格`;
    const sp = document.createElement('span');
    sp.className = 'spacer';
    const btn = document.createElement('button');
    btn.textContent = '選種類';
    btn.addEventListener('click', async () => {
      const c = await pickType(`這一組（${g.length} 格）是什麼？`, code, t.snap, g[0]);
      if (c == null) return;
      t.codes[gi] = c; t.auto[gi] = false;
      renderTeach();
    });
    head.append(name, cnt, sp, btn);
    const cells = document.createElement('div');
    cells.className = 'cluster-cells';
    for (const i of g) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      c.title = cellName(i) + '：點一下移到新的一組';
      drawCell(c.getContext('2d'), t.snap, i, 0, 0, 64, 64);
      if (g.length > 1) {
        c.addEventListener('click', () => {
          t.groups[gi] = g.filter((x) => x !== i);
          t.groups.push([i]);
          t.codes.push(predictGroup([i]));
          t.auto.push(t.codes[t.codes.length - 1] != null);
          renderTeach();
        });
      }
      cells.appendChild(c);
    }
    div.append(head, cells);
    list.appendChild(div);
  });
}

function teachSave() {
  const t = S.teach;
  let n = 0;
  t.groups.forEach((g, gi) => {
    const code = t.codes[gi];
    if (code == null) return;
    for (const i of g) { addSamples(t.snap, i, code); n++; }
    S.icons[code] = cellIcon(t.snap, g[0]);
  });
  if (!n) { alert('還沒有選任何一組的種類。'); return; }
  S.refMedian = boardMedian(t.snap.img, t.snap.ox, t.snap.oy, t.snap.rect);
  const left = t.codes.filter((c) => c == null).length;
  save();
  S.teach = null;
  S.lastKey = ''; S.solvedKey = '';
  show('main');
  scanOnce(true);
  if (left) setStatus(`已儲存；還有 ${left} 組沒選，之後可以點格子補上`, 'warn');
}

// ---------- 設定 ----------
function renderSettings() {
  const form = $('settingsForm');
  form.innerHTML = '';
  for (const d of SETTING_DEFS) {
    if (d.section) {
      const s = document.createElement('div');
      s.className = 'section'; s.textContent = d.section;
      form.appendChild(s);
      continue;
    }
    const id = 'set_' + d.key;
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = d.label;
    let input;
    if (d.type === 'bool') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!S.settings[d.key];
      input.addEventListener('change', () => { S.settings[d.key] = input.checked; settingsChanged(); });
    } else if (d.type === 'code') {
      input = document.createElement('select');
      for (const c of ALL_CODES) {
        if (c === OTHER) continue;
        const o = document.createElement('option');
        o.value = String(c); o.textContent = `${LINEAGES[Math.floor(c / 5)].name} · ${typeName(c)}`;
        input.appendChild(o);
      }
      input.value = String(S.settings[d.key] ?? DEFAULT_FOX);
      input.addEventListener('change', () => { S.settings[d.key] = Number(input.value); settingsChanged(); });
    } else {
      input = document.createElement('input');
      input.type = 'number';
      input.min = d.min; input.max = d.max; input.step = d.step;
      input.value = S.settings[d.key];
      input.addEventListener('change', () => {
        const v = Number(input.value);
        if (Number.isFinite(v)) { S.settings[d.key] = Math.min(d.max, Math.max(d.min, v)); settingsChanged(); }
      });
    }
    input.id = id;
    form.append(lab, input);
    if (d.desc) {
      const ds = document.createElement('div');
      ds.className = 'desc'; ds.textContent = d.desc;
      form.appendChild(ds);
    }
  }
  const counts = new Map();
  for (const s of S.samples) counts.set(s.code, (counts.get(s.code) || 0) + 1);
  $('sampleInfo').textContent = S.samples.length
    ? `已學會 ${counts.size} 種道具，共 ${S.samples.length} 筆樣本。資料只存在這台裝置的瀏覽器裡。`
    : '還沒有學習資料。';
}

function settingsChanged() {
  save();
  restartTimer();
  S.solvedKey = '';
}

// ---------- 事件 ----------
function bind() {
  $('btnShare').addEventListener('click', startShare);
  $('btnImage').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadImageBlob(f);
    e.target.value = '';
  });
  document.addEventListener('paste', (e) => {
    const items = e.clipboardData ? [...e.clipboardData.items] : [];
    const it = items.find((x) => x.type && x.type.startsWith('image/'));
    if (it) { e.preventDefault(); loadImageBlob(it.getAsFile()); }
  });
  $('btnCalibrate').addEventListener('click', openCalib);
  $('btnTeach').addEventListener('click', openTeach);
  $('btnSettings').addEventListener('click', () => { renderSettings(); $('dataBox').hidden = true; show('settings'); });

  const cc = $('calibCanvas');
  cc.addEventListener('pointerdown', onCalibDown);
  cc.addEventListener('pointermove', onCalibMove);
  cc.addEventListener('pointerup', onCalibUp);
  cc.addEventListener('pointercancel', onCalibUp);
  $('calibZoom').addEventListener('click', calibZoom);
  $('calibRefresh').addEventListener('click', () => { if (S.source === 'screen') grabFromVideo(); renderCalib(); });
  for (const b of document.querySelectorAll('button.nudge')) {
    b.addEventListener('click', () => calibNudge(Number(b.dataset.dx), Number(b.dataset.dy)));
  }
  $('calibCancel').addEventListener('click', () => { S.cal = null; show('main'); if (S.cur) renderAll(); });
  $('calibDone').addEventListener('click', calibDone);

  $('clusterSlider').addEventListener('input', () => { if (S.teach) regroup(); });
  $('teachCancel').addEventListener('click', () => { S.teach = null; show('main'); });
  $('teachSave').addEventListener('click', teachSave);

  $('settingsDone').addEventListener('click', () => {
    show('main');
    if (S.cur && S.cur.codes) reclassifyCurrent(); else if (hasFrame) scanOnce(true);
  });
  $('clearSamples').addEventListener('click', () => {
    if (!confirm('確定要清除所有學過的道具樣本嗎？')) return;
    S.samples = []; S.icons = {}; S.refMedian = null; save(); renderSettings();
  });
  $('resetSettings').addEventListener('click', () => {
    S.settings = { ...DEFAULT_SETTINGS }; save(); renderSettings(); restartTimer();
  });
  $('exportData').addEventListener('click', () => {
    const box = $('dataBox');
    box.hidden = false; box.value = serialize(); box.focus(); box.select();
    if (navigator.clipboard) navigator.clipboard.writeText(box.value).then(() => setStatus('已複製到剪貼簿', 'ok')).catch(() => {});
  });
  $('importData').addEventListener('click', () => {
    const box = $('dataBox');
    if (box.hidden || !box.value.trim()) { box.hidden = false; box.value = ''; box.focus(); return; }
    try {
      JSON.parse(box.value);
      localStorage.setItem(STORE, box.value.trim());
      load(); renderSettings(); restartTimer();
      setStatus('匯入完成', 'ok');
    } catch (e) {
      alert('這段文字不是正確的匯出資料。');
    }
  });

  $('boardCanvas').addEventListener('click', onBoardTap);

  document.querySelector('.gamestate').addEventListener('click', (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (!act) return;
    const g = S.game;
    if (act === 'hp-') g.hp = Math.max(0, g.hp - 1);
    if (act === 'hp+') g.hp = Math.min(g.maxHp, g.hp + 1);
    if (act === 'max-') { g.maxHp = Math.max(1, g.maxHp - 1); g.hp = Math.min(g.hp, g.maxHp); }
    if (act === 'max+') g.maxHp = Math.min(30, g.maxHp + 1);
    if (act === 'guardL') g.guardL = !g.guardL;
    if (act === 'guardR') g.guardR = !g.guardR;
    onGameChange();
  });
  $('stepsInput').addEventListener('change', () => {
    const v = $('stepsInput').value.trim();
    S.game.stepsLeft = v === '' ? null : Math.max(0, Math.round(Number(v)) || 0);
    onGameChange();
  });

  let rt = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (S.view === 'calib' && S.cal) renderCalib();
      if (S.view === 'main' && S.cur) renderBoard();
    }, 120);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.stream && !S.wakeLock) requestWakeLock();
  });
}

load();
bind();
renderGame();
if (S.rect && S.samples.length) setStatus('按「分享螢幕」開始');

// 測試和除錯用
window.__m3 = { S, frame, scanOnce, runSolve, loadImageBlob };
