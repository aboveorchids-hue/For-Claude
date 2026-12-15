// 從前後兩個穩定盤面推測「剛剛走了哪一步」，以及用實際加的步數推出還沒確認的額外步數規則。
// 純函式，瀏覽器和 Node 都能跑。

import { N, UNKNOWN, levelOf } from './types.js';
import { listActions, applyAction, actionCost, actionKey, chainKey, chainCount } from './solver.js';

// 額外步數的規則（都是「給幾步」）。特徵向量 x 的每一格對應這裡的一條規則：
// 額外步數 ≈ Σ x[k] × 參數[k]
// chainK：一次行動一共合成 K 組（自己那次算第 1 組；chain6 = 6 次以上），這一次給的步數
export const STEP_KEYS = [
  'ex0', 'ex1', 'ex2', 'ex3',
  'chain2', 'chain3', 'chain4', 'chain5', 'chain6',
  'chest1', 'chest2', 'chest3', 'chest4',
];
const KI = Object.fromEntries(STEP_KEYS.map((k, i) => [k, i]));
export const STEP_MAX = 999;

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

// 一次觀察到的實際額外步數 actual，推出「唯一一條還沒確認的規則」該給幾步。
// confirmed：已確認的規則 key（Set 或陣列），這些照設定的數字算。
// 回傳 null：這一步只用到已確認的規則（或沒有額外步數的規則），不用問。
//   { kind: 'one', key, count, known, rest, value }
//       count：這條規則這一步用到幾次（例如 Lv2 多了 2 個）；known：已確認的部分給的步數
//       rest = actual − known；value = rest ÷ count，除不盡或是負的時為 null
//   { kind: 'many', keys, known }：同時用到兩條以上還沒確認的規則，分不開
export function ruleFromObservation(x, actual, P, confirmed) {
  const has = (k) => (confirmed instanceof Set ? confirmed.has(k) : confirmed.includes(k));
  let known = 0;
  const open = [];
  for (let k = 0; k < STEP_KEYS.length; k++) {
    if (!x[k]) continue;
    const key = STEP_KEYS[k];
    if (has(key)) known += x[k] * (Number(P[key]) || 0);
    else open.push(k);
  }
  if (!open.length) return null;
  if (open.length > 1) return { kind: 'many', keys: open.map((k) => STEP_KEYS[k]), known };
  const k = open[0], count = x[k], rest = actual - known;
  const value = rest >= 0 && rest % count === 0 && rest / count <= STEP_MAX ? rest / count : null;
  return { kind: 'one', key: STEP_KEYS[k], count, known, rest, value };
}

// 剛剛那一步之後新掉下來的道具（統計掉落機率用）。只在認得很確定（沒有對不上的格子）時回傳：
// 照那一步模擬後「不知道」的格子，就是新掉下來的。有對不上的格子多半是新道具又連鎖了，不算。
export function spawnedCells(prev, next, det, P) {
  if (!det || det.kind !== 'move' || det.mis) return null;
  const ctx = detectCtx({});
  let b = Int8Array.from(prev);
  for (const st of det.steps) b = applyAction(b, st.action, ctx, P).board;
  const out = [];
  for (let i = 0; i < N * N; i++) if (b[i] === UNKNOWN && next[i] >= 0) out.push(next[i]);
  return out;
}
