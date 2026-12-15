// 連新道具隨機掉落一起模擬的「期望步數」。純函式，瀏覽器和 Node 都能跑。
//
// 做法：搜尋（solver.js）先找出前幾名的走法；每個走法用同一批亂數各模擬很多次：
// 走這一步 → 新道具照掉落機率隨機補上（湊成三個就繼續合成，運氣好的連鎖也算）→
// 之後每一步選「馬上多賺最多」的走法，一直到往後 H 步或步數用完。
// 多賺的步數 = 合成、連鎖、點開寶箱給的；最後還在盤面上的寶箱照點開一定拿得到的步數算（不用猜湊不湊得到）。
// 取平均就是這個走法的期望多賺步數。

import {
  solve, resolve, applyAction, findGroups, chainBonus, isChest, chestReward, actionCost, listActions, potential,
  DEFAULT_PARAMS,
} from './solver.js';
import { N, EMPTY, UNKNOWN, code, FIRE, WATER, GRASS, PINK, GOLD, levelOf } from './types.js';

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 會掉下來的道具：五種蛋（錄影裡看到的新道具都是蛋）
export const SPAWN_TYPES = [code(FIRE, 0), code(WATER, 0), code(GRASS, 0), code(PINK, 0), code(GOLD, 0)];
export const SPAWN_PRIOR = 5; // 每種先當作看過 5 個，資料少的時候接近平均

// counts：{代碼: 看過幾個}（從畫面統計），回傳 [[代碼, 機率], ...]
export function spawnDist(counts = {}) {
  const w = SPAWN_TYPES.map((c) => SPAWN_PRIOR + (Number(counts[c]) || 0));
  const tot = w.reduce((s, x) => s + x, 0);
  return SPAWN_TYPES.map((c, i) => [c, w[i] / tot]);
}

// 每一直行有自己的亂數：比較不同走法時，同一行掉下來的順序一樣（比較公平）
export class Drops {
  constructor(seed, dist) {
    this.rng = Array.from({ length: N }, (_, c) => mulberry32((seed * 7919 + c * 104729) >>> 0));
    this.dist = dist;
  }
  next(c) {
    const u = this.rng[c]();
    let acc = 0;
    for (const [cd, p] of this.dist) { acc += p; if (u < acc) return cd; }
    return this.dist[this.dist.length - 1][0];
  }
  // 由下往上補滿每一直行上面空出來的格子
  fill(b) {
    for (let c = 0; c < N; c++) {
      for (let r = N - 1; r >= 0; r--) {
        const i = r * N + c;
        if (b[i] === UNKNOWN || b[i] === EMPTY) b[i] = this.next(c);
      }
    }
  }
}

// 真的走一步：合成、掉落、補新道具；新道具又湊成三個就繼續合成。連鎖次數算整次行動一共合成幾組。
export function play(b, act, ctx, P, drops) {
  const r0 = applyAction(b, act, ctx, P);
  let board = Int8Array.from(r0.board);
  const merges = [...r0.merges];
  drops.fill(board);
  for (let k = 0; k < 30 && findGroups(board).length; k++) {
    const r = resolve(board, null, P);
    merges.push(...r.merges);
    board = Int8Array.from(r.board);
    drops.fill(board);
  }
  let extra = r0.opened || 0;
  for (const m of merges) extra += m.extra;
  extra += chainBonus(merges.length, P);
  const stepsLeft = ctx.stepsLeft - actionCost(act) + extra;
  return { board, ctx: { ...ctx, stepsLeft }, extra, merges };
}

// 盤面上的寶箱點開一定拿得到的步數
export function chestSteps(b, P) {
  let s = 0;
  for (let i = 0; i < b.length; i++) if (isChest(b[i])) s += chestReward(b[i], P);
  return s;
}

// 模擬裡用的參數：寶箱照點開給的步數算（不用猜把握），只看步數
function greedyParams(P) {
  return { ...DEFAULT_PARAMS, ...P, chestMerge: 0, chestHold: 1, wStep: 1, wHeal: 0, wGuard: 0, wHeartKeep: 0 };
}

// 模擬裡的走法：只剩 1 步又有寶箱就先點開最低級的；否則選馬上多賺最多的交換（一樣多時看盤面潛力）
function greedy(b, ctx, G) {
  if (ctx.stepsLeft <= 1) {
    let best = -1;
    for (let i = 0; i < b.length; i++) if (isChest(b[i]) && (best < 0 || levelOf(b[i]) < levelOf(b[best]))) best = i;
    if (best >= 0) return { type: 'chest', a: best };
  }
  let bestA = null, bestV = -Infinity;
  for (const a of listActions(b, ctx, G)) {
    if (a.type !== 'swap') continue;
    const r = applyAction(b, a, ctx, G, true);
    const v = r.gain + 0.5 * potential(r.board, r.ctx, G);
    if (v > bestV) { bestV = v; bestA = a; }
  }
  return bestA;
}

function rollout(b, ctx, G, drops, H) {
  let total = 0, m = 0;
  for (let guard = 0; m < H && ctx.stepsLeft > 0 && guard < 200; guard++) {
    const a = greedy(b, ctx, G);
    if (!a) break;
    const r = play(b, a, ctx, G, drops);
    total += r.extra; b = r.board; ctx = r.ctx;
    if (actionCost(a)) m++;
  }
  return total + chestSteps(b, G);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// roots：solve() 的結果（已排序）。回傳 [{root, mean, n}]，依期望多賺的步數排序。
// opts：timeMs（最多模擬多久）、K（模擬前幾名）、H（往後模擬幾步）、dist（掉落機率）、seed、minN（至少模擬幾輪）
export function mcRank(board, ctxIn, P, roots, opts = {}) {
  const { timeMs = 900, K = 6, H = 10, dist = spawnDist(), seed = 12345, minN = 8, maxN = 5000 } = opts;
  const G = greedyParams(P);
  const ctx = { hp: 5, maxHp: 5, guardL: false, guardR: false, ...ctxIn };
  if (ctx.stepsLeft == null) ctx.stepsLeft = 99; // 沒填剩餘步數：當作步數夠用
  const b0 = Int8Array.from(board, (v) => (v === UNKNOWN ? EMPTY : v));
  const cands = roots.filter((r) => r.action.type === 'swap').slice(0, K);
  // 點寶箱（不扣步數）也放進來比：步數快用完時特別重要
  for (const r of roots) if (r.action.type === 'chest' && cands.length < K + 2) cands.push(r);
  if (!cands.length) return [];
  const base = chestSteps(b0, G);
  const sum = new Array(cands.length).fill(0);
  const t0 = now();
  let n = 0;
  while (n < maxN && (n < minN || now() - t0 < timeMs)) {
    for (let k = 0; k < cands.length; k++) {
      const drops = new Drops(seed + n * 7, dist);   // 同一輪的每個候選用同一批亂數
      const start = Int8Array.from(b0);
      drops.fill(start);                               // 辨識不到的格子先隨機補上
      const a = cands[k].action;
      const first = play(start, a, ctx, G, drops);
      const rest = first.ctx.stepsLeft > 0 ? rollout(first.board, first.ctx, G, drops, H - actionCost(a)) : chestSteps(first.board, G);
      sum[k] += first.extra + rest - base;
    }
    n++;
  }
  return cands.map((root, k) => ({ root, mean: sum[k] / n, n })).sort((x, y) => y.mean - x.mean);
}

// 完整的計算：先搜尋（一層一層加深），剩下的時間做掉落模擬。
// 回傳跟 solve() 一樣的陣列：模擬過的走法排前面（依期望步數），多了 ev（期望多賺幾步）、evN（模擬幾輪）；
// 沒模擬到的照搜尋的順序接在後面。info 會多寫 mcN、mcMs。
export function solveWithDrops(board, ctx, params = {}, info = {}, onIter = null, opts = {}) {
  const P = { ...DEFAULT_PARAMS, ...params };
  const t0 = now();
  const budget = Math.max(50, Number(P.timeMs) || 0);
  const res = solve(board, ctx, P, info, onIter);
  if (!res.length) return res;
  const t1 = now();
  const left = Math.max(opts.minMs ?? 150, budget - (t1 - t0));
  const ranked = mcRank(board, ctx, P, res, { ...opts, timeMs: left });
  const seen = new Set(ranked.map((x) => x.root));
  const out = ranked.map((x) => ({ ...x.root, ev: x.mean, evN: x.n }));
  for (const r of res) if (!seen.has(r)) out.push(r);
  info.mcN = ranked.length ? ranked[0].n : 0;
  info.mcMs = now() - t1;
  info.ms = now() - t0;
  return out;
}
