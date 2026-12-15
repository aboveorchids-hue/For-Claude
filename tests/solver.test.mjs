// 用錄影裡實際出現過的盤面驗證規則與搜尋。執行：node tests/solver.test.mjs
import assert from 'node:assert/strict';
import { solve, resolve, DEFAULT_PARAMS } from '../js/solver.js';
import { code, FIRE, WATER, GRASS, PINK, GOLD, cellName } from '../js/types.js';

const T = {
  橘蛋: code(FIRE, 0), 火團: code(FIRE, 1), 小火龍: code(FIRE, 2),
  水滴: code(WATER, 0), 水殼: code(WATER, 1), 水龜: code(WATER, 2),
  綠蛋: code(GRASS, 0), 葉芽: code(GRASS, 1), 葉苞: code(GRASS, 2),
  治療蛋: code(PINK, 0), 粉靈: code(PINK, 1), 雪靈狐: code(PINK, 2),
  金元寶: code(GOLD, 0),
};
const parse = (rows) => Int8Array.from(rows.flatMap((r) => r.split(/\s+/).map((n) => {
  if (!(n in T)) throw new Error('unknown ' + n);
  return T[n];
})));
const fmt = (a) => a.type === 'swap' ? `${cellName(a.a)}↔${cellName(a.b)}` : `${a.type} ${cellName(a.a)}`;

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); } catch (e) { console.error('✗', name); throw e; }
}

// 錄影 0.7 秒的盤面：玩家把 C3（火團）和 C4（水滴）交換，得到 +6 步
const board07 = parse([
  '橘蛋 治療蛋 水滴 金元寶 水滴 綠蛋',
  '葉芽 粉靈 水滴 葉芽 橘蛋 綠蛋',
  '水滴 治療蛋 火團 粉靈 水龜 治療蛋',
  '火團 火團 水滴 火團 火團 粉靈',
  '治療蛋 水殼 粉靈 葉苞 治療蛋 金元寶',
  '葉芽 水殼 雪靈狐 小火龍 橘蛋 橘蛋',
]);

test('C3↔C4 在 0.7 秒盤面合成小火龍與水殼，+6 步', () => {
  const b = Int8Array.from(board07);
  const a = 2 * 6 + 2, c = 3 * 6 + 2;
  [b[a], b[c]] = [b[c], b[a]];
  const r = resolve(b, [a, c], DEFAULT_PARAMS);
  assert.equal(r.extra, 6);
  const results = r.merges.map((m) => [m.result, m.anchor]).sort();
  assert.deepEqual(results, [[T.水殼, a], [T.小火龍, c]].sort());
});

test('0.7 秒盤面最佳行動是 C3↔C4', () => {
  const res = solve(board07, { hp: 5, maxHp: 5 });
  console.log('   前三名:', res.slice(0, 3).map((r) => `${fmt(r.action)} 分數 ${r.score.toFixed(1)} +${r.extra}步`).join(' | '));
  assert.equal(fmt(res[0].action), 'C3↔C4');
});

// 錄影 65.3 秒：B2（葉芽）往下換到 B3，第 3 排湊成 4 個葉芽，+3 步（第 6 排在畫面外，自行補上）
const board653 = parse([
  '橘蛋 金元寶 橘蛋 火團 治療蛋 水滴',
  '橘蛋 葉芽 金元寶 治療蛋 橘蛋 綠蛋',
  '葉芽 治療蛋 葉芽 葉芽 橘蛋 水滴',
  '水滴 水滴 治療蛋 粉靈 治療蛋 水龜',
  '治療蛋 小火龍 雪靈狐 葉苞 水滴 治療蛋',
  '葉芽 水殼 雪靈狐 小火龍 橘蛋 橘蛋',
]);

test('B2↔B3 湊 4 個葉芽 → +3 步', () => {
  const b = Int8Array.from(board653);
  const a = 1 * 6 + 1, c = 2 * 6 + 1;
  [b[a], b[c]] = [b[c], b[a]];
  const r = resolve(b, [a, c], DEFAULT_PARAMS);
  assert.equal(r.merges[0].n, 4);
  assert.equal(r.merges[0].result, T.葉苞);
  assert.equal(r.extra, 3);
});

test('65.3 秒盤面最佳行動是 B2↔B3', () => {
  const res = solve(board653, { hp: 5, maxHp: 5 });
  console.log('   前三名:', res.slice(0, 3).map((r) => `${fmt(r.action)} 分數 ${r.score.toFixed(1)} +${r.extra}步`).join(' | '));
  assert.equal(fmt(res[0].action), 'B2↔B3');
});

test('缺血時最上排有治療蛋 → 建議補血', () => {
  const b = parse([
    '治療蛋 水滴 橘蛋 綠蛋 金元寶 葉芽',
    '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
    '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
    '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
    '金元寶 葉芽 水殼 火團 粉靈 水滴',
    '葉芽 水殼 火團 粉靈 水滴 橘蛋',
  ]);
  // 測試盤面是斜紋排列，深度大時會找到長連鎖；這裡只驗證補血規則本身，用深度 1
  const res = solve(b, { hp: 2, maxHp: 5 }, { depth: 1 });
  assert.equal(res[0].action.type, 'heal');
  const full = solve(b, { hp: 5, maxHp: 5 });
  assert.ok(full.every((r) => r.action.type !== 'heal'));
});

test('雪靈狐在左上角且守衛處空著 → 建議放上守衛處', () => {
  const b = parse([
    '雪靈狐 水滴 橘蛋 綠蛋 金元寶 葉芽',
    '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
    '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
    '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
    '金元寶 葉芽 水殼 火團 粉靈 水滴',
    '葉芽 水殼 火團 粉靈 水滴 橘蛋',
  ]);
  const res = solve(b, { hp: 5, maxHp: 5 }, { depth: 1 });
  assert.equal(res[0].action.type, 'guard');
  const taken = solve(b, { hp: 5, maxHp: 5, guardL: true });
  assert.ok(taken.every((r) => r.action.type !== 'guard'));
});

test('深度 4 也能在合理時間內算完', () => {
  const t0 = performance.now();
  solve(board07, { hp: 5, maxHp: 5 }, { depth: 4 });
  const ms = performance.now() - t0;
  console.log(`   深度 4 耗時 ${ms.toFixed(0)} ms`);
  assert.ok(ms < 5000);
});

console.log(`\n${pass} 項通過`);
