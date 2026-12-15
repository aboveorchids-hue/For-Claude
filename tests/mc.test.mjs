// 掉落模擬（期望步數）的測試。執行：node tests/mc.test.mjs
import assert from 'node:assert/strict';
import { Drops, play, chestSteps, spawnDist, mcRank, solveWithDrops, SPAWN_TYPES } from '../js/mc.js';
import { solve, findGroups, DEFAULT_PARAMS } from '../js/solver.js';
import { spawnedCells, detectMove } from '../js/learn.js';
import { code, FIRE, WATER, GRASS, PINK, GOLD, UNKNOWN, EMPTY, cellName } from '../js/types.js';

const T = {
  橘蛋: code(FIRE, 0), 火團: code(FIRE, 1), 水滴: code(WATER, 0), 水殼: code(WATER, 1),
  綠蛋: code(GRASS, 0), 葉芽: code(GRASS, 1), 治療蛋: code(PINK, 0), 粉靈: code(PINK, 1),
  金元寶: code(GOLD, 0), 寶箱: code(GOLD, 1), 寶箱2: code(GOLD, 2),
};
const parse = (rows) => Int8Array.from(rows.flatMap((r) => r.split(/\s+/).map((n) => {
  if (!(n in T)) throw new Error('unknown ' + n);
  return T[n];
})));
const at = (name) => (Number(name.slice(1)) - 1) * 6 + (name.charCodeAt(0) - 65);
const fmt = (a) => a.type === 'swap' ? `${cellName(a.a)}↔${cellName(a.b)}` : `${a.type} ${cellName(a.a)}`;

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); } catch (e) { console.error('✗', name); throw e; }
}

test('掉落機率：沒看過時五種蛋一樣多；看過的越多越偏向它', () => {
  const d0 = spawnDist();
  assert.equal(d0.length, 5);
  assert.ok(d0.every(([, p]) => Math.abs(p - 0.2) < 1e-9));
  const d1 = spawnDist({ [T.金元寶]: 45 });
  const pg = d1.find(([c]) => c === T.金元寶)[1];
  assert.ok(Math.abs(pg - 50 / 70) < 1e-9);
  assert.ok(Math.abs(d1.reduce((s, [, p]) => s + p, 0) - 1) < 1e-9);
  assert.deepEqual(SPAWN_TYPES, [T.橘蛋, T.水滴, T.綠蛋, T.治療蛋, T.金元寶]);
});

test('掉落：同一個種子掉一樣的東西，每一直行由下往上補', () => {
  const b = new Int8Array(36).fill(T.水殼);
  b[0] = UNKNOWN; b[6] = EMPTY; b[1] = UNKNOWN;
  const x = Int8Array.from(b), y = Int8Array.from(b);
  new Drops(5, spawnDist()).fill(x);
  new Drops(5, spawnDist()).fill(y);
  assert.deepEqual(Array.from(x), Array.from(y));
  assert.ok(SPAWN_TYPES.includes(x[0]) && SPAWN_TYPES.includes(x[6]) && SPAWN_TYPES.includes(x[1]));
  assert.equal(x[2], T.水殼);
});

test('真的走一步：新掉下來的道具又湊成三個會繼續合成，連鎖次數算全部組數', () => {
  // A 直行 A1–A3 是火團，C3↔... 不需要：直接把 A4 的火團換上來湊成直的 3 個。
  // 合成後 A1、A2 空出來，新掉下來的全是橘蛋 → 第 1 排 A1 B1 C1 三個橘蛋又合成
  const b = parse([
    '火團 橘蛋 橘蛋 水滴 綠蛋 水滴',
    '火團 水殼 葉芽 綠蛋 水滴 綠蛋',
    '水滴 火團 綠蛋 水滴 綠蛋 水滴',
    '綠蛋 水滴 水殼 葉芽 水殼 葉芽',
    '水殼 葉芽 水滴 綠蛋 水滴 綠蛋',
    '葉芽 水殼 綠蛋 水殼 葉芽 水殼',
  ]);
  assert.equal(findGroups(b).length, 0);
  const allOrange = [[T.橘蛋, 1]];
  const r = play(b, { type: 'swap', a: at('A3'), b: at('B3') }, { hp: 5, maxHp: 5, stepsLeft: 5 }, DEFAULT_PARAMS, new Drops(1, allOrange));
  assert.ok(r.merges.length >= 2, `合成 ${r.merges.length} 組`);
  assert.equal(r.merges[0].result, code(FIRE, 2));
  assert.ok(r.merges.slice(1).some((m) => m.code === T.橘蛋));
  assert.equal(findGroups(r.board).length, 0);
  assert.ok(!r.board.includes(UNKNOWN) && !r.board.includes(EMPTY));
});

const boardChest = parse([
  '寶箱 水滴 橘蛋 綠蛋 金元寶 葉芽',
  '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
  '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
  '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
  '金元寶 葉芽 水殼 火團 粉靈 水滴',
  '葉芽 水殼 火團 粉靈 水滴 橘蛋',
]);

test('寶箱照點開一定拿得到的步數算', () => {
  const b = Int8Array.from(boardChest); b[35] = T.寶箱2;
  assert.equal(chestSteps(b, DEFAULT_PARAMS), 12);
});

test('只剩 1 步：模擬也會選先點開寶箱（點開才能繼續走、繼續多賺）', () => {
  const ctx = { hp: 5, maxHp: 5, stepsLeft: 1 };
  const roots = solve(boardChest, ctx, { timeMs: 300 });
  const ranked = mcRank(boardChest, ctx, DEFAULT_PARAMS, roots, { timeMs: 200 });
  assert.equal(fmt(ranked[0].root.action), 'chest A1');
  assert.ok(ranked[0].n >= 8);
});

test('完整計算：模擬過的走法排前面，帶期望步數；同一個種子結果一樣', () => {
  const ctx = { hp: 5, maxHp: 5, stepsLeft: 8 };
  const info = {};
  const res = solveWithDrops(boardChest, ctx, { timeMs: 600 }, info, null, { minN: 20, maxN: 20 });
  assert.ok(res.length > 6 && res[0].ev != null && res[0].evN === 20 && info.mcN === 20);
  for (let i = 1; i < res.length && res[i].ev != null; i++) assert.ok(res[i - 1].ev >= res[i].ev);
  assert.ok(res.some((r) => r.ev == null), '沒模擬到的接在後面');
  const again = solveWithDrops(boardChest, ctx, { timeMs: 600 }, {}, null, { minN: 20, maxN: 20 });
  assert.equal(fmt(again[0].action), fmt(res[0].action));
  assert.equal(again[0].ev, res[0].ev);
});

test('沒填剩餘步數也能模擬（當作步數夠用）', () => {
  const ranked = mcRank(boardChest, { hp: 5, maxHp: 5 }, DEFAULT_PARAMS, solve(boardChest, { hp: 5, maxHp: 5 }, { timeMs: 200 }), { timeMs: 100 });
  assert.ok(ranked.length && Number.isFinite(ranked[0].mean));
});

test('統計新道具：認得很確定時，照那一步模擬後不知道的格子就是新掉下來的', () => {
  const b = parse([
    '火團 橘蛋 水滴 水滴 綠蛋 水滴',
    '火團 水殼 葉芽 綠蛋 水滴 綠蛋',
    '水滴 火團 綠蛋 水滴 綠蛋 水滴',
    '綠蛋 水滴 水殼 葉芽 水殼 葉芽',
    '水殼 葉芽 水滴 綠蛋 水滴 綠蛋',
    '葉芽 水殼 綠蛋 水殼 葉芽 水殼',
  ]);
  const next = play(b, { type: 'swap', a: at('A3'), b: at('B3') }, { hp: 5, maxHp: 5, stepsLeft: 5 }, DEFAULT_PARAMS, new Drops(3, [[T.金元寶, 1]])).board;
  const det = detectMove(b, next, { hp: 5, maxHp: 5 }, DEFAULT_PARAMS);
  assert.equal(det.kind, 'move');
  assert.deepEqual(spawnedCells(b, next, det, DEFAULT_PARAMS), [T.金元寶, T.金元寶]);
});

console.log(`\n${pass} 項通過`);
