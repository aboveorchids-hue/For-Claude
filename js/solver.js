// 遊戲規則模擬 + 搜尋最佳行動。純函式，瀏覽器和 Node 都能跑。
//
// 規則（根據玩法說明和錄影整理）：
// - 每次行動扣 1 步：交換上下左右相鄰的兩格（不必湊成三消）、
//   把最上排的治療蛋拖到巢穴補血、把守衛處正下方（最上排最左或最右）的雪靈狐放上守衛處。
// - 同一橫排或直行 3 個以上相同道具會合成 1 個高一級的道具，
//   落在交換過去的那一格；其餘格子空出，上方道具往下掉，最上面補新道具（無法預知）。
// - 額外步數：(合成數量 − 3) × (等級 + 2)，等級指被合成的道具等級（蛋 = 0）。
//   錄影實測：4 個葉芽(Lv1) +3、5 個火團(Lv1) +6。金元寶合成寶箱 +2。
//   連鎖消除另有獎勵（數值未知，預設每組 +1，可在設定調整）。

import {
  N, EMPTY, UNKNOWN, HEAL_EGG, DEFAULT_FOX, GOLD,
  isMatchable, lineageOf, levelOf,
} from './types.js';

export const DEFAULT_PARAMS = {
  depth: 3,            // 往後看幾步
  beam: 14,            // 第 3 步以後每層只展開最好的幾個
  discount: 0.85,      // 越後面的步驟越不確定（會有新道具掉下來、連鎖規則未完全確認）
  // 額外步數公式
  extraMul: 1,
  extraOffset: 2,
  chestBonus: 2,
  cascadeBonus: 1,
  // 價值權重
  wMerge: 10,          // 合成出 Lv1 的價值
  wGrowth: 2,          // 每高一級價值乘以這個倍數
  wChest: 12,          // 合成寶箱的價值
  wStep: 15,           // 1 步的價值
  wHeal: 40,           // 補 1 滴血的價值（缺越多越高）
  wGuard: 60,          // 雪靈狐放上守衛處的價值
  wHeartKeep: 18,      // 缺血時消耗治療蛋的懲罰（每顆）
  wPair: 1.2,          // 盤面潛力：相鄰同種道具
  foxCode: DEFAULT_FOX,
};

// ctx: { hp, maxHp, guardL, guardR, stepsLeft }
export function makeCtx(o = {}) {
  return {
    hp: o.hp ?? 5,
    maxHp: o.maxHp ?? 5,
    guardL: !!o.guardL,
    guardR: !!o.guardR,
    stepsLeft: o.stepsLeft ?? null,
  };
}

// ---------- 規則 ----------

// 找出所有合成組（同種、橫或直連續 ≥3；交叉的 L/T 形算同一組）
export function findGroups(b) {
  const parent = new Int8Array(N * N);
  for (let i = 0; i < N * N; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, c) => { a = find(a); c = find(c); if (a !== c) parent[c] = a; };
  const inMatch = new Uint8Array(N * N);
  let any = false;
  for (let r = 0; r < N; r++) {
    let c = 0;
    while (c < N) {
      const v = b[r * N + c];
      let e = c + 1;
      while (e < N && b[r * N + e] === v) e++;
      if (e - c >= 3 && isMatchable(v)) {
        any = true;
        for (let k = c; k < e; k++) { inMatch[r * N + k] = 1; union(r * N + c, r * N + k); }
      }
      c = e;
    }
  }
  for (let c = 0; c < N; c++) {
    let r = 0;
    while (r < N) {
      const v = b[r * N + c];
      let e = r + 1;
      while (e < N && b[e * N + c] === v) e++;
      if (e - r >= 3 && isMatchable(v)) {
        any = true;
        for (let k = r; k < e; k++) { inMatch[k * N + c] = 1; union(r * N + c, k * N + c); }
      }
      r = e;
    }
  }
  if (!any) return [];
  const map = new Map();
  for (let i = 0; i < N * N; i++) {
    if (!inMatch[i]) continue;
    const root = find(i);
    if (!map.has(root)) map.set(root, []);
    map.get(root).push(i);
  }
  return [...map.values()];
}

function pickAnchor(g) {
  // 連鎖時不知道遊戲把結果放哪；取最下面一排、靠中間的那格
  let maxR = -1;
  for (const i of g) maxR = Math.max(maxR, Math.floor(i / N));
  const bottom = g.filter((i) => Math.floor(i / N) === maxR).sort((a, b) => a - b);
  return bottom[Math.floor((bottom.length - 1) / 2)];
}

export function gravity(b) {
  for (let c = 0; c < N; c++) {
    let w = N - 1;
    for (let r = N - 1; r >= 0; r--) {
      const v = b[r * N + c];
      if (v !== EMPTY) { b[w * N + c] = v; w--; }
    }
    for (; w >= 0; w--) b[w * N + c] = UNKNOWN;
  }
}

export function extraFor(code, n, wave, P) {
  const L = levelOf(code);
  let ex = Math.max(0, n - 3) * (L + P.extraOffset) * P.extraMul;
  if (lineageOf(code) === GOLD && L === 0) ex += P.chestBonus;
  if (wave > 0) ex += P.cascadeBonus;
  return ex;
}

// 處理合成與掉落，直到盤面穩定。swapped：這次被移動的格子（合成結果優先落在這裡）
export function resolve(b0, swapped, P) {
  const b = Int8Array.from(b0);
  let extra = 0;
  const merges = [];
  for (let wave = 0; wave < 20; wave++) {
    const groups = findGroups(b);
    if (!groups.length) break;
    for (const g of groups) {
      const code = b[g[0]];
      let anchor = -1;
      if (wave === 0 && swapped) for (const s of swapped) if (g.includes(s)) { anchor = s; break; }
      if (anchor < 0) anchor = pickAnchor(g);
      const ex = extraFor(code, g.length, wave, P);
      extra += ex;
      merges.push({ code, result: code + 1, n: g.length, wave, anchor, cells: g, extra: ex });
      for (const i of g) b[i] = EMPTY;
      b[anchor] = code + 1;
    }
    gravity(b);
  }
  return { board: b, extra, merges };
}

// ---------- 行動 ----------

export function listActions(b, ctx, P) {
  const acts = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const i = r * N + c;
      if (c < N - 1 && b[i] !== b[i + 1]) acts.push({ type: 'swap', a: i, b: i + 1 });
      if (r < N - 1 && b[i] !== b[i + N]) acts.push({ type: 'swap', a: i, b: i + N });
    }
  }
  if (ctx.hp < ctx.maxHp) {
    for (let c = 0; c < N; c++) if (b[c] === HEAL_EGG) acts.push({ type: 'heal', a: c });
  }
  if (!ctx.guardL && b[0] === P.foxCode) acts.push({ type: 'guard', a: 0, side: 'L' });
  if (!ctx.guardR && b[N - 1] === P.foxCode) acts.push({ type: 'guard', a: N - 1, side: 'R' });
  return acts;
}

function countCode(b, code) {
  let n = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === code) n++;
  return n;
}

export function mergeValue(resultCode, P) {
  const L = levelOf(resultCode);
  const base = lineageOf(resultCode) === GOLD ? P.wChest : P.wMerge;
  return base * Math.pow(P.wGrowth, L - 1);
}

// 套用一個行動，回傳新盤面、得分與說明資料
export function applyAction(b, act, ctx, P) {
  const nb = Int8Array.from(b);
  const nctx = { ...ctx };
  let gain = 0;
  let swapped = null;
  if (act.type === 'swap') {
    const t = nb[act.a]; nb[act.a] = nb[act.b]; nb[act.b] = t;
    swapped = [act.a, act.b];
  } else if (act.type === 'heal') {
    const missing = ctx.maxHp - ctx.hp;
    // 白天血量不會變，晚上才會被打；步數快用完時補血要變急
    const urgent = ctx.stepsLeft != null && ctx.stepsLeft <= 2 ? 2 : 1;
    gain += P.wHeal * (1 + missing / Math.max(1, ctx.maxHp)) * urgent;
    nb[act.a] = EMPTY;
    nctx.hp = Math.min(ctx.maxHp, ctx.hp + 1);
  } else if (act.type === 'guard') {
    gain += P.wGuard;
    nb[act.a] = EMPTY;
    if (act.side === 'L') nctx.guardL = true; else nctx.guardR = true;
  }
  if (act.type !== 'swap') gravity(nb);

  const heartsBefore = countCode(nb, HEAL_EGG);
  const res = resolve(nb, swapped, P);
  for (const m of res.merges) gain += mergeValue(m.result, P);
  gain += res.extra * P.wStep;

  // 缺血時把治療蛋拿去合成：只懲罰「害你不夠補血」的部分
  const missing = nctx.maxHp - nctx.hp;
  if (missing > 0) {
    const heartsAfter = countCode(res.board, HEAL_EGG);
    const short = (h) => Math.max(0, missing - h);
    gain -= P.wHeartKeep * (short(heartsAfter) - short(heartsBefore));
  }
  if (nctx.stepsLeft != null) nctx.stepsLeft = nctx.stepsLeft - 1 + res.extra;
  return { board: res.board, ctx: nctx, gain, extra: res.extra, merges: res.merges };
}

// 盤面潛力：相鄰或隔一格的同種道具越多，下一步越容易合成；雪靈狐越接近空的守衛處越好
export function potential(b, ctx, P) {
  let p = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const v = b[r * N + c];
      if (!isMatchable(v)) continue;
      if (c < N - 1 && b[r * N + c + 1] === v) p += P.wPair;
      if (r < N - 1 && b[(r + 1) * N + c] === v) p += P.wPair;
      if (c < N - 2 && b[r * N + c + 2] === v) p += P.wPair * 0.5;
      if (r < N - 2 && b[(r + 2) * N + c] === v) p += P.wPair * 0.5;
    }
  }
  const targets = [];
  if (!ctx.guardL) targets.push(0);
  if (!ctx.guardR) targets.push(N - 1);
  if (targets.length) {
    let best = Infinity;
    for (let i = 0; i < N * N; i++) {
      if (b[i] !== P.foxCode) continue;
      const r = Math.floor(i / N), c = i % N;
      for (const tc of targets) best = Math.min(best, r + Math.abs(c - tc));
    }
    if (best < Infinity) p += P.wGuard * 0.3 * Math.max(0, 1 - best / 6);
  }
  if (ctx.hp < ctx.maxHp) {
    for (let c = 0; c < N; c++) if (b[c] === HEAL_EGG) { p += P.wHeal * 0.2; break; }
  }
  return p;
}

function bestValue(b, ctx, d, P) {
  if (d <= 0 || (ctx.stepsLeft != null && ctx.stepsLeft <= 0)) return { v: potential(b, ctx, P), plan: [] };
  const acts = listActions(b, ctx, P);
  const kids = acts.map((a) => ({ a, r: applyAction(b, a, ctx, P) }));
  if (d === 1) {
    let best = { v: potential(b, ctx, P) * 0.5, plan: [] }; // 什麼都不做的保底（避免負分亂走）
    for (const k of kids) {
      const v = k.r.gain + P.discount * potential(k.r.board, k.r.ctx, P);
      if (v > best.v) best = { v, plan: [k] };
    }
    return best;
  }
  for (const k of kids) k.key = k.r.gain + P.discount * potential(k.r.board, k.r.ctx, P);
  kids.sort((x, y) => y.key - x.key);
  const top = kids.slice(0, P.beam);
  let best = { v: -Infinity, plan: [] };
  for (const k of top) {
    const sub = bestValue(k.r.board, k.r.ctx, d - 1, P);
    const v = k.r.gain + P.discount * sub.v;
    if (v > best.v) best = { v, plan: [k, ...sub.plan] };
  }
  return best;
}

// 主入口：回傳所有第一步行動依總分排序的結果
export function solve(board, ctxIn, paramsIn = {}) {
  const P = { ...DEFAULT_PARAMS, ...paramsIn };
  const ctx = makeCtx(ctxIn);
  const b = Int8Array.from(board);
  let depth = P.depth;
  if (ctx.stepsLeft != null) depth = Math.max(1, Math.min(depth, ctx.stepsLeft));
  const acts = listActions(b, ctx, P);
  const results = [];
  for (const a of acts) {
    const r = applyAction(b, a, ctx, P);
    const sub = bestValue(r.board, r.ctx, depth - 1, P);
    results.push({
      action: a,
      gain: r.gain,
      extra: r.extra,
      merges: r.merges,
      after: r.board,
      score: r.gain + P.discount * sub.v,
      plan: sub.plan.map((k) => ({ action: k.a, gain: k.r.gain, extra: k.r.extra, merges: k.r.merges })),
    });
  }
  results.sort((x, y) => y.score - x.score);
  return results;
}
