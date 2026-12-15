// 從前後兩個穩定盤面推測「剛剛走了哪一步」，以及從使用者回報的步數學習額外步數公式。
// 純函式，瀏覽器和 Node 都能跑。

import { N, levelOf } from './types.js';
import { listActions, applyAction, actionCost, actionKey, chainKey, chainCount } from './solver.js';

// 會學習的參數（都是「給幾步」）。特徵向量 x 的每一格對應這裡的一個參數：
// 額外步數 ≈ Σ x[k] × 參數[k]
// chainK：一次行動連鎖 K 次（自己那次算第 1 次，之後每輪掉落又合成 +1；chain6 = 6 次以上），這一次給的步數
export const STEP_KEYS = [
  'ex0', 'ex1', 'ex2', 'ex3',
  'chain2', 'chain3', 'chain4', 'chain5', 'chain6',
  'chest1', 'chest2', 'chest3', 'chest4',
];
const KI = Object.fromEntries(STEP_KEYS.map((k, i) => [k, i]));
export const STEP_MAX = 999;

// 舊版（v1）的特徵：[ex0..ex3, 連鎖合成的組數, chest1..4]。連鎖 c 組多半是掉落後合成 c 輪，換成「連鎖 c+1 次」
const OLD_KEYS_V1 = ['ex0', 'ex1', 'ex2', 'ex3', 'cascadeBonus', 'chest1', 'chest2', 'chest3', 'chest4'];
export function migrateX(x) {
  if (!Array.isArray(x)) return null;
  if (x.length === STEP_KEYS.length) return x;
  if (x.length !== OLD_KEYS_V1.length) return null;
  const nx = new Array(STEP_KEYS.length).fill(0);
  for (let k = 0; k < OLD_KEYS_V1.length; k++) {
    const key = OLD_KEYS_V1[k];
    if (key === 'cascadeBonus') { if (x[k] > 0) nx[KI[chainKey(x[k] + 1)]] += 1; } else nx[KI[key]] = x[k];
  }
  return nx;
}

const SINGLE_TOL = 2;   // 單一步：最多容許幾格對不上（辨識誤差）
const PAIR_TOL = 1;     // 兩步連著做：要求更嚴格，避免亂湊

// 偵測時不用使用者填的血量和守衛處狀態（可能沒更新），所有行動都列出來
function detectCtx(ctx) {
  return { ...ctx, hp: 0, maxHp: 99, guardL: false, guardR: false, stepsLeft: null };
}

// 只比較兩邊都知道是什麼的格子
function compare(pred, next) {
  let mis = 0, n = 0;
  for (let i = 0; i < N * N; i++) {
    const p = pred[i], q = next[i];
    if (p < 0 || q < 0) continue;   // UNKNOWN（新掉下來）或 EMPTY
    n++;
    if (p !== q) mis++;
  }
  return { mis, n };
}

export function stepFeatures(steps) {
  const x = new Array(STEP_KEYS.length).fill(0);
  for (const s of steps) {
    if (s.action.type === 'chest' && s.chestLevel >= 1) x[KI['chest' + s.chestLevel]] += 1;
    for (const m of s.merges) {
      const L = levelOf(m.code);
      if (L >= 0 && L <= 3) x[L] += Math.max(0, m.n - 3);
    }
    const k = chainCount(s.merges);
    if (k >= 2) x[KI[chainKey(k)]] += 1;
  }
  return x;
}

export function predictExtra(x, P) {
  let s = 0;
  for (let k = 0; k < STEP_KEYS.length; k++) if (x[k]) s += x[k] * (Number(P[STEP_KEYS[k]]) || 0);
  return s;
}

function makeStep(board, act, r) {
  return {
    action: act,
    merges: r.merges,
    extra: r.extra,
    chestLevel: act.type === 'chest' ? levelOf(board[act.a]) : 0,
  };
}

// prev, next：前後兩個穩定盤面（代碼陣列）。hint：上一次建議的行動 key 排名，平手時優先。
// 回傳：
//   { kind: 'same' }                 盤面沒變
//   { kind: 'noise', mis }           只有零星幾格不同，比較像辨識誤差
//   { kind: 'move', steps, mis, n, extra, cost, x }
//   { kind: 'unknown', mis }         變了很多，但找不到符合的行動
export function detectMove(prev, next, ctx, P, hint = []) {
  const none = compare(prev, next);
  if (none.mis === 0) return { kind: 'same' };
  const dctx = detectCtx(ctx);
  const rank = new Map(hint.map((k, i) => [k, i]));
  const better = (c, best) => {
    if (!best) return true;
    if (c.mis !== best.mis) return c.mis < best.mis;
    if (c.n !== best.n) return c.n > best.n;
    return c.rank < best.rank;
  };

  let best = null;
  const first = listActions(prev, dctx, P, true).map((a) => ({ a, r: applyAction(prev, a, dctx, P) }));
  for (const k of first) {
    const c = compare(k.r.board, next);
    const cand = { ...c, rank: rank.has(actionKey(k.a)) ? rank.get(actionKey(k.a)) : 1e9, steps: [makeStep(prev, k.a, k.r)] };
    if (better(cand, best)) best = cand;
  }
  const okSingle = best && best.mis <= SINGLE_TOL && best.mis < none.mis;

  // 可能兩步做得太快（例如點開寶箱後馬上交換），中間沒有停下來。
  // 沒合成的交換只動 2 格，看起來跟 2 格認錯差不多，所以單步還差 2 格以上時也試試兩步。
  if (none.mis > SINGLE_TOL && (!okSingle || best.mis >= 2)) {
    let pair = null;
    for (const k of first) {
      for (const a2 of listActions(k.r.board, dctx, P, true)) {
        const r2 = applyAction(k.r.board, a2, dctx, P);
        const c = compare(r2.board, next);
        if (c.mis > PAIR_TOL) continue;
        // 順序對調結果一樣時，當作先點寶箱（點寶箱通常是順手先做的）
        const cand = { ...c, rank: k.a.type === 'chest' ? 0 : 1, steps: [makeStep(prev, k.a, k.r), makeStep(k.r.board, a2, r2)] };
        if (better(cand, pair)) pair = cand;
      }
    }
    // 兩步要比單步多解釋至少 2 格才採用，避免把辨識誤差當成多走一步
    const pairOk = pair && pair.n >= (N * N) / 2 && (!okSingle || pair.mis <= best.mis - 2);
    if (pairOk) best = pair;
    else if (!okSingle) return { kind: 'unknown', mis: none.mis };
  } else if (!okSingle) {
    return { kind: 'noise', mis: none.mis };
  }

  const x = stepFeatures(best.steps);
  return {
    kind: 'move',
    steps: best.steps,
    mis: best.mis,
    n: best.n,
    extra: best.steps.reduce((s, t) => s + t.extra, 0),
    cost: best.steps.reduce((s, t) => s + actionCost(t.action), 0),
    x,
  };
}

// 用使用者回報的實際步數，以加權脊迴歸（往預設值收斂）估計每個參數。
// log：[{x, y, w}]。只回傳有資料的參數，四捨五入成整數。
export function fitStepParams(log, prior, lambda = 0.3) {
  const K = STEP_KEYS.length;
  const idx = [];
  for (let k = 0; k < K; k++) if (log.some((o) => o.x[k])) idx.push(k);
  if (!idx.length) return {};
  const m = idx.length;
  const A = Array.from({ length: m }, () => new Array(m).fill(0));
  const b = new Array(m).fill(0);
  for (const o of log) {
    const w = o.w ?? 1;
    for (let i = 0; i < m; i++) {
      const xi = o.x[idx[i]];
      if (!xi) continue;
      b[i] += w * xi * o.y;
      for (let j = 0; j < m; j++) A[i][j] += w * xi * o.x[idx[j]];
    }
  }
  for (let i = 0; i < m; i++) {
    A[i][i] += lambda;
    b[i] += lambda * (Number(prior[STEP_KEYS[idx[i]]]) || 0);
  }
  const theta = solveLinear(A, b);
  const out = {};
  idx.forEach((k, i) => { out[STEP_KEYS[k]] = Math.min(STEP_MAX, Math.max(0, Math.round(theta[i]))); });
  return out;
}

// 高斯消去法（部分選主元）
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-9;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (!f) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-9));
}

