import {
  N, UNKNOWN, OTHER, LINEAGES, DEFAULT_FOX, ALL_CODES,
  typeName, typeShort, typeColor, cellName,
} from './types.js';
import { solve, findGroups, actionKey, DEFAULT_PARAMS } from './solver.js';
import { detectMove, fitStepParams, STEP_KEYS } from './learn.js';
import {
  boardFeatureSets, augmentedFeatures, classify, cluster, packFeature, unpackFeature, FEAT_LEN,
  boardMedian, gainsFromMedian, lightingChange,
} from './vision.js';

const $ = (id) => document.getElementById(id);
const STORE = 'm3helper.v1';
const MAX_SAMPLES_PER_TYPE = 60;
const MAX_STEP_LOG = 300;
const OBSOLETE_SETTINGS = ['extraMul', 'extraOffset', 'chestBonus', 'wChest'];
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
  { section: '額外步數（回報「實際加了幾步」會自動學習）' },
  { key: 'ex0', label: '合成蛋（Lv0）每多 1 個給的步數', min: 0, max: 20, step: 1, desc: '額外步數 =（合成數 − 3）× 這個數，等級看被合成的道具；只合 3 個不給' },
  { key: 'ex1', label: '合成 Lv1 每多 1 個給的步數', min: 0, max: 20, step: 1, desc: '錄影實測是 3（4 個葉芽 +3、5 個火團 +6）' },
  { key: 'ex2', label: '合成 Lv2 每多 1 個給的步數', min: 0, max: 20, step: 1 },
  { key: 'ex3', label: '合成 Lv3 每多 1 個給的步數', min: 0, max: 20, step: 1 },
  { key: 'cascadeBonus', label: '每次連鎖給的步數', min: 0, max: 10, step: 1, desc: '還沒確認，預設 1' },
  { key: 'chest1', label: '點開寶箱 Lv1 給的步數', min: 0, max: 30, step: 1, desc: '點寶箱不扣步數；金元寶合成寶箱本身不給步數' },
  { key: 'chest2', label: '點開寶箱 Lv2 給的步數', min: 0, max: 30, step: 1, desc: 'Lv2 以上還不知道，先估「等級 × 2」' },
  { key: 'chest3', label: '點開寶箱 Lv3 給的步數', min: 0, max: 30, step: 1 },
  { key: 'chest4', label: '點開寶箱 Lv4 給的步數', min: 0, max: 30, step: 1 },
  { section: '價值權重' },
  { key: 'wMerge', label: '合成出 Lv1 的價值', min: 0, max: 200, step: 1 },
  { key: 'wGrowth', label: '每高一級的倍數', min: 1, max: 5, step: 0.1 },
  { key: 'wStep', label: '1 步的價值', min: 0, max: 100, step: 1 },
  { key: 'wHeal', label: '補 1 滴血的價值', min: 0, max: 300, step: 1 },
  { key: 'wGuard', label: '雪靈狐放上守衛處的價值', min: 0, max: 300, step: 1 },
  { key: 'wHeartKeep', label: '缺血時保留治療蛋（每顆）', min: 0, max: 200, step: 1 },
  { key: 'wPair', label: '盤面潛力（相鄰同種道具）', min: 0, max: 20, step: 0.1 },
  { section: '辨識' },
  { key: 'maxDist', label: '認不得的門檻', min: 0.03, max: 0.6, step: 0.01, desc: '和學過的樣本差距大於這個數，就當作看不清楚' },
  { key: 'unsureMargin', label: '不確定的門檻', min: 1, max: 2, step: 0.01, desc: '第二像的種類差距在這個倍數以內，就標黃圈' },
  { key: 'showLabels', label: '在棋盤上顯示辨識標籤', type: 'bool' },
  { key: 'foxCode', label: '哪一種是雪靈狐（可放守衛處）', type: 'code' },
];

const STEP_LABELS = {
  ex0: '合成蛋每多 1 個', ex1: '合成 Lv1 每多 1 個', ex2: '合成 Lv2 每多 1 個', ex3: '合成 Lv3 每多 1 個',
  cascadeBonus: '每次連鎖', chest1: '寶箱 Lv1', chest2: '寶箱 Lv2', chest3: '寶箱 Lv3', chest4: '寶箱 Lv4',
};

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
  // 步數追蹤
  prevStable: null,      // 上一個穩定盤面 {codes}
  trackedKey: '',        // 已經比對過的盤面
  lastMove: null,        // 剛剛偵測到的行動（見 trackMove）
  stepLog: [],           // 使用者回報的步數 {id, x, y, w}
  dark: null,            // 棋盤被蓋住的期間 {since, steps}
  note: null,            // 'newday' | 'check'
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
    for (const k of OBSOLETE_SETTINGS) delete S.settings[k];
    if (d.game) S.game = { ...S.game, ...d.game };
    if (Array.isArray(d.samples)) {
      S.samples = d.samples
        .map((s) => ({ code: s.c, f: unpackFeature(s.f) }))
        .filter((s) => s.f.length === FEAT_LEN);
    }
    if (d.icons) S.icons = d.icons;
    if (Array.isArray(d.refMedian)) S.refMedian = d.refMedian;
    if (Array.isArray(d.stepLog)) {
      S.stepLog = d.stepLog.filter((o) => Array.isArray(o.x) && o.x.length === STEP_KEYS.length && Number.isFinite(o.y));
    }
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
    stepLog: S.stepLog,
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
      if (!S.dark) S.dark = { since: Date.now(), steps: S.game.stepsLeft };
      S.lastKey = '';
      S.cur = { ...snap, feats: null, cls: null, codes: null, dark: true };
      S.results = [];
      renderAll();
      setStatus('棋盤變暗或被蓋住（夜晚／對話框），白天會自動繼續', 'warn');
      return;
    }
  }
  if (S.dark) afterDark();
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
  if (key !== S.trackedKey) { S.trackedKey = key; trackMove(codes); }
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
  const oldKey = S.cur.codes ? S.cur.codes.join(',') : '';
  const { cls, codes } = classifyAll(S.cur.feats);
  S.cur.cls = cls; S.cur.codes = codes;
  S.lastKey = codes.join(',');
  if (S.lastKey !== oldKey) retrack(oldKey, codes);
  S.trackedKey = S.lastKey;
  S.solvedKey = S.lastKey + '#' + gameKey();
  runSolve();
}

// ---------- 步數追蹤與學習 ----------
// 每出現一個新的穩定盤面，就跟上一個比對，推測剛剛走了哪一步，自動更新剩餘步數（有填的話）、血量和守衛處。
function trackMove(codes) {
  if (findGroups(codes).length) return; // 盤面上還有沒消掉的三連：合成動畫還沒結束
  const prev = S.prevStable;
  S.prevStable = { codes: Array.from(codes) };
  if (!prev) return;
  const hint = S.results.map((r) => actionKey(r.action)); // 上一次的建議，平手時優先
  const det = detectMove(prev.codes, codes, gameCtx(), S.settings, hint);
  if (det.kind === 'same' || det.kind === 'noise') return;
  const lm = { id: Date.now(), from: prev.codes, toKey: codes.join(','), hint, det, reported: null };
  applyMoveEffects(lm);
  S.lastMove = lm;
  S.note = null;
  save();
}

function applyMoveEffects(lm) {
  const d = lm.det, g = S.game;
  lm.effects = { steps: 0, hp: 0, guards: [] };
  lm.applied = null; // 套用到剩餘步數的額外步數；null 表示沒有連動
  if (d.kind !== 'move') return;
  const extra = lm.reported ?? d.extra;
  if (g.stepsLeft != null) {
    const before = g.stepsLeft;
    g.stepsLeft = Math.max(0, before - d.cost + extra);
    lm.effects.steps = g.stepsLeft - before;
    lm.applied = extra;
  }
  for (const st of d.steps) {
    if (st.action.type === 'heal' && g.hp < g.maxHp) { g.hp++; lm.effects.hp++; }
    if (st.action.type === 'guard') {
      const k = 'guard' + st.action.side;
      if (!g[k]) { g[k] = true; lm.effects.guards.push(k); }
    }
  }
}

function revertMoveEffects(lm) {
  const g = S.game, e = lm.effects;
  if (!e) return;
  if (e.steps && g.stepsLeft != null) g.stepsLeft = Math.max(0, g.stepsLeft - e.steps);
  if (e.hp) g.hp = Math.max(0, g.hp - e.hp);
  for (const k of e.guards) g[k] = false;
  lm.effects = { steps: 0, hp: 0, guards: [] };
  lm.applied = null;
}

// 使用者改正了目前盤面的辨識結果：重新判斷剛剛那一步
function retrack(oldKey, codes) {
  if (!S.prevStable || S.prevStable.codes.join(',') !== oldKey) {
    // 改正前這個盤面沒被拿來比對過（例如看起來還在動畫中）
    trackMove(codes);
    return;
  }
  S.prevStable = { codes: Array.from(codes) };
  const lm = S.lastMove;
  if (!lm || lm.reported != null || lm.toKey !== oldKey) return;
  revertMoveEffects(lm);
  const det = detectMove(lm.from, codes, gameCtx(), S.settings, lm.hint);
  if (det.kind === 'move' || det.kind === 'unknown') {
    lm.det = det;
    lm.toKey = codes.join(',');
    applyMoveEffects(lm);
  } else {
    S.lastMove = null;
  }
  save();
}

// 使用者點「實際加了幾步」
function reportExtra(v) {
  const lm = S.lastMove;
  if (!lm || lm.det.kind !== 'move' || !Number.isFinite(v) || v < 0) return;
  const g = S.game;
  if (lm.applied != null && g.stepsLeft != null) {
    const before = g.stepsLeft;
    g.stepsLeft = Math.max(0, before + v - lm.applied);
    lm.effects.steps += g.stepsLeft - before;
    lm.applied = v;
  }
  lm.reported = v;
  S.stepLog = S.stepLog.filter((o) => o.id !== lm.id);
  S.stepLog.push({ id: lm.id, x: lm.det.x, y: v, w: lm.det.mis ? 0.5 : 1 });
  if (S.stepLog.length > MAX_STEP_LOG) S.stepLog.splice(0, S.stepLog.length - MAX_STEP_LOG);
  const changed = relearn();
  save();
  S.solvedKey = '';
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  setStatus(changed.length ? `學到了：${changed.join('、')}` : `已記錄：實際 +${v} 步`, 'ok');
}

function relearn() {
  const fit = fitStepParams(S.stepLog, DEFAULT_PARAMS);
  const changed = [];
  for (const [k, v] of Object.entries(fit)) {
    if (S.settings[k] !== v) { changed.push(`${STEP_LABELS[k]} +${v}`); S.settings[k] = v; }
  }
  return changed;
}

// 「不是這步」：撤銷自動更新
function undoMove() {
  const lm = S.lastMove;
  if (!lm) return;
  revertMoveEffects(lm);
  if (lm.reported != null) {
    S.stepLog = S.stepLog.filter((o) => o.id !== lm.id);
    relearn();
  }
  S.lastMove = null;
  save();
  S.solvedKey = '';
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  setStatus('已撤銷上一步的自動更新');
}

// 棋盤又看得到了：如果步數已經用完，代表過了一晚，請使用者填新的一天的步數
function afterDark() {
  const d = S.dark;
  S.dark = null;
  if (d.steps != null && d.steps <= 0) {
    S.game.stepsLeft = null;
    S.prevStable = null; S.trackedKey = '';
    S.lastMove = null;
    S.note = 'newday';
    save();
  } else if (Date.now() - d.since > 20000 && S.game.stepsLeft != null) {
    S.note = 'check';
  }
}

// 使用者自己改了剩餘步數：之後回報實際步數時只學習，不再改動步數
function stepsEditedByHand() {
  if (S.lastMove) {
    S.lastMove.applied = null;
    if (S.lastMove.effects) S.lastMove.effects.steps = 0;
  }
  if (S.game.stepsLeft != null) S.note = null;
}

// ---------- 文字說明 ----------
function dirWord(a, b) {
  return Math.abs(a - b) === 1 ? '左右' : '上下';
}

function describeAction(act) {
  if (act.type === 'swap') return `交換 ${cellName(act.a)} ↔ ${cellName(act.b)}（${dirWord(act.a, act.b)}）`;
  if (act.type === 'heal') return `把 ${cellName(act.a)} 的治療蛋拖到巢穴補血`;
  if (act.type === 'guard') return `把 ${cellName(act.a)} 的${typeName(S.settings.foxCode)}放上${act.side === 'L' ? '左' : '右'}邊守衛處`;
  if (act.type === 'chest') return `點一下 ${cellName(act.a)} 的寶箱`;
  return '';
}

function shortAction(act) {
  if (act.type === 'swap') return `${cellName(act.a)}↔${cellName(act.b)}`;
  if (act.type === 'heal') return `${cellName(act.a)} 補血`;
  if (act.type === 'guard') return `${cellName(act.a)} 守衛`;
  if (act.type === 'chest') return `${cellName(act.a)} 開寶箱`;
  return '';
}

function pastAction(act) {
  if (act.type === 'swap') return `交換 ${cellName(act.a)} ↔ ${cellName(act.b)}`;
  if (act.type === 'heal') return `${cellName(act.a)} 的治療蛋補血`;
  if (act.type === 'guard') return `${cellName(act.a)} 的${typeName(S.settings.foxCode)}放上${act.side === 'L' ? '左' : '右'}邊守衛處`;
  if (act.type === 'chest') return `點開 ${cellName(act.a)} 的寶箱`;
  return '';
}

function describeMerges(ms) {
  return ms.map((m) => `${typeName(m.result)}（${typeName(m.code)}×${m.n}${m.wave > 0 ? '，連鎖' : ''}）`).join('、');
}

function detailText(r) {
  const parts = [];
  if (r.action.type === 'chest') parts.push(`寶箱 +${r.opened} 步，不扣步數`);
  if (r.merges.length) parts.push((r.action.type === 'swap' ? '合成 ' : '掉下來後合成 ') + describeMerges(r.merges));
  else if (r.action.type === 'swap') {
    const next = r.plan.find((p) => p.merges.length);
    parts.push(next ? '這步先排位置，之後才合成' : '這步不會立即合成');
  }
  if (r.action.type === 'heal') parts.push('血量 +1');
  const mergeExtra = r.extra - (r.opened || 0);
  if (mergeExtra > 0) parts.push(`額外 +${mergeExtra} 步`);
  return parts.join('，');
}

// ---------- 畫面 ----------
function renderAll() {
  renderAdvice();
  renderMove();
  renderBoard();
  renderGame();
}

const EXTRA_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function renderMove() {
  const card = $('moveCard');
  const lm = S.lastMove;
  const btns = $('mvBtns');
  const setButtons = (sig, list) => {
    // 內容沒變就不要重畫，免得剛好按下去的按鈕被換掉、點擊沒反應
    if (btns.dataset.sig === sig) return;
    btns.dataset.sig = sig;
    btns.innerHTML = '';
    for (const { v, cls, text } of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mv-btn' + (cls ? ' ' + cls : '');
      b.dataset.v = String(v);
      b.textContent = text;
      btns.appendChild(b);
    }
  };
  $('mvUndo').hidden = true;
  $('mvAsk').textContent = '';
  if (!lm || lm.det.kind !== 'move') setButtons('', []);
  if (!lm) {
    if (S.note === 'newday') {
      card.hidden = false;
      $('mvTitle').textContent = '新的一天';
      $('mvDetail').textContent = '昨天的步數用完了。請在下面填今天的剩餘步數，之後每走一步會自動更新。';
    } else if (S.note === 'check') {
      card.hidden = false;
      $('mvTitle').textContent = '棋盤剛剛被蓋住一陣子';
      $('mvDetail').textContent = '如果已經過了一晚，請重新填剩餘步數。';
    } else {
      card.hidden = true;
    }
    return;
  }
  card.hidden = false;
  const d = lm.det;
  if (d.kind === 'unknown') {
    $('mvTitle').textContent = '盤面變了，但認不出上一步';
    $('mvDetail').textContent = '剩餘步數沒有自動更新。可能有格子認錯：點棋盤改正後會重新判斷；或直接用下面的 −／＋ 修正步數。';
    return;
  }
  $('mvUndo').hidden = false;
  $('mvTitle').textContent = (d.steps.length > 1 ? '上兩步：' : '上一步：') + d.steps.map((st) => pastAction(st.action)).join('，再');
  const parts = [];
  const merges = d.steps.flatMap((st) => st.merges);
  if (merges.length) parts.push('合成 ' + describeMerges(merges));
  parts.push(`預計 +${d.extra} 步` + (d.cost ? '' : '（不扣步數）'));
  const g = S.game;
  if (g.stepsLeft == null) parts.push('填了剩餘步數就會自動追蹤');
  else if (lm.applied != null) parts.push(`剩 ${g.stepsLeft} 步`);
  $('mvDetail').textContent = parts.join('，');
  $('mvAsk').textContent = lm.reported == null
    ? '實際加了幾步？點一下就會學起來'
    : `已記錄：實際 +${lm.reported} 步` + (lm.reported === d.extra ? '，跟預計一樣' : `（預計 +${d.extra}）`) + '。點別的數字可以改';
  const choices = [...EXTRA_CHOICES];
  for (const v of [d.extra, lm.reported]) if (v != null && !choices.includes(v)) choices.push(v);
  choices.sort((a, b) => a - b);
  const list = choices.map((v) => ({
    v, text: '+' + v,
    cls: [v === d.extra ? 'pred' : '', v === lm.reported ? 'chosen' : ''].filter(Boolean).join(' '),
  }));
  list.push({ v: 'more', text: '更多…', cls: '' });
  setButtons([lm.id, d.extra, lm.reported, choices.join(',')].join('|'), list);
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
    for (const m of res.action.type === 'swap' ? res.merges : []) {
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
  } else if (act.type === 'chest') {
    const c = center(act.a);
    g.setLineDash([]);
    g.font = '22px -apple-system, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('👆', c.x + G.cw * 0.12, c.y + G.ch * 0.12);
    tip = c;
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
  // 正在輸入時不要蓋掉使用者打的字；但如果還沒改過，就跟著自動追蹤的數字更新
  const want = gm.stepsLeft == null ? '' : String(gm.stepsLeft);
  if (document.activeElement !== si || si.value === si.dataset.shown) si.value = want;
  si.dataset.shown = want;
  si.classList.toggle('need', S.note === 'newday' && gm.stepsLeft == null);
  $('stepsNote').textContent = gm.stepsLeft == null ? '填一次，之後每步自動更新' : '自動追蹤中';
}

function onGameChange() {
  save();
  if (S.cur && S.cur.codes) runSolve(); else { renderGame(); renderMove(); }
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
  S.prevStable = null; S.trackedKey = '';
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
  S.prevStable = null; S.trackedKey = '';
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
  $('stepLogInfo').textContent = S.stepLog.length
    ? `已回報 ${S.stepLog.length} 次「實際加了幾步」，上面的額外步數就是從這些回報學來的。`
    : '還沒有回報過步數。每走一步後，在「上一步」卡片點實際加了幾步，就會學起來。';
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
  $('clearStepLog').addEventListener('click', () => {
    if (!confirm('確定要清除所有步數回報紀錄嗎？額外步數會恢復預設值。')) return;
    S.stepLog = [];
    for (const k of STEP_KEYS) S.settings[k] = DEFAULT_SETTINGS[k];
    save(); renderSettings();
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
    if (act === 'steps-' || act === 'steps+') {
      g.stepsLeft = Math.max(0, (g.stepsLeft ?? 0) + (act === 'steps+' ? 1 : -1));
      stepsEditedByHand();
    }
    onGameChange();
  });
  $('stepsInput').addEventListener('change', () => {
    const si = $('stepsInput');
    const v = si.value.trim();
    // 失去焦點時瀏覽器可能送出沒有實際修改的 change（例如自動追蹤已經更新過數字），忽略
    if (v === si.dataset.shown) return;
    S.game.stepsLeft = v === '' ? null : Math.max(0, Math.round(Number(v)) || 0);
    stepsEditedByHand();
    onGameChange();
  });
  $('stepsInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('mvBtns').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const lm = S.lastMove;
    if (!lm || lm.det.kind !== 'move') return;
    if (b.dataset.v === 'more') {
      const t = prompt('實際加了幾步？', String(lm.reported ?? lm.det.extra));
      if (t == null) return;
      const v = Math.round(Number(t));
      if (Number.isFinite(v) && v >= 0) reportExtra(v);
    } else {
      reportExtra(Number(b.dataset.v));
    }
  });
  $('mvUndo').addEventListener('click', undoMove);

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
window.__m3 = { S, frame, scanOnce, runSolve, loadImageBlob, reportExtra };
