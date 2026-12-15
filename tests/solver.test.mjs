// 用錄影裡實際出現過的盤面驗證規則與搜尋。執行：node tests/solver.test.mjs
import assert from 'node:assert/strict';
import { solve, resolve, applyAction, DEFAULT_PARAMS } from '../js/solver.js';
import { detectMove, fitStepParams, predictExtra, STEP_KEYS } from '../js/learn.js';
import { code, FIRE, WATER, GRASS, PINK, GOLD, UNKNOWN, cellName } from '../js/types.js';

const T = {
  橘蛋: code(FIRE, 0), 火團: code(FIRE, 1), 小火龍: code(FIRE, 2),
  水滴: code(WATER, 0), 水殼: code(WATER, 1), 水龜: code(WATER, 2),
  綠蛋: code(GRASS, 0), 葉芽: code(GRASS, 1), 葉苞: code(GRASS, 2),
  治療蛋: code(PINK, 0), 粉靈: code(PINK, 1), 雪靈狐: code(PINK, 2),
  金元寶: code(GOLD, 0), 寶箱: code(GOLD, 1), 寶箱2: code(GOLD, 2),
};
const parse = (rows) => Int8Array.from(rows.flatMap((r) => r.split(/\s+/).map((n) => {
  if (!(n in T)) throw new Error('unknown ' + n);
  return T[n];
})));
const fmt = (a) => a.type === 'swap' ? `${cellName(a.a)}↔${cellName(a.b)}` : `${a.type} ${cellName(a.a)}`;
const at = (name) => { const c = name.charCodeAt(0) - 65, r = Number(name.slice(1)) - 1; return r * 6 + c; };
// 模擬真實畫面：新掉下來的格子（UNKNOWN）填上固定的「隨機」道具
const fillUnknown = (b, seed = 7) => {
  const pool = [T.橘蛋, T.水滴, T.綠蛋, T.治療蛋, T.金元寶, T.葉芽];
  let s = seed;
  return Int8Array.from(b, (v) => (v === UNKNOWN ? pool[(s = (s * 1103515245 + 12345) % 2147483648) % pool.length] : v));
};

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

// ---------- 寶箱 ----------
const boardChest = parse([
  '寶箱 水滴 橘蛋 綠蛋 金元寶 葉芽',
  '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
  '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
  '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
  '金元寶 葉芽 水殼 火團 粉靈 水滴',
  '葉芽 水殼 火團 粉靈 水滴 橘蛋',
]);

test('金元寶合成寶箱不給步數，點開寶箱 +2 且不扣步數', () => {
  // 第 6 排 A–C 換成 3 個金元寶 → 合成寶箱
  const b = Int8Array.from(boardChest);
  b[30] = b[31] = b[32] = T.金元寶;
  const r = resolve(b, [31], DEFAULT_PARAMS);
  assert.equal(r.merges[0].result, T.寶箱);
  assert.equal(r.extra, 0);
  const o = applyAction(boardChest, { type: 'chest', a: 0 }, { hp: 5, maxHp: 5, stepsLeft: 3 }, DEFAULT_PARAMS);
  assert.equal(o.extra, 2);
  assert.equal(o.ctx.stepsLeft, 5);
  assert.equal(o.board[0], UNKNOWN);
});

test('有寶箱時建議先點開（不扣步數）', () => {
  const res = solve(boardChest, { hp: 5, maxHp: 5, stepsLeft: 1 }, { depth: 1 });
  assert.equal(fmt(res[0].action), 'chest A1');
  assert.equal(res[0].extra, 2);
});

test('寶箱 Lv2 的步數可以設定（學習結果）', () => {
  const b = Int8Array.from(boardChest); b[0] = T.寶箱2;
  const o = applyAction(b, { type: 'chest', a: 0 }, { hp: 5, maxHp: 5 }, { ...DEFAULT_PARAMS, chest2: 5 });
  assert.equal(o.extra, 5);
});

// ---------- 偵測上一步 ----------
const hp5 = { hp: 5, maxHp: 5 };

test('錄影 0.7 秒 → 8.0 秒：認出 C3↔C4，預計 +6', () => {
  const after = parse([
    '橘蛋 治療蛋 綠蛋 綠蛋 治療蛋 綠蛋',
    '橘蛋 治療蛋 治療蛋 金元寶 水滴 綠蛋',
    '葉芽 粉靈 水殼 葉芽 橘蛋 治療蛋',
    '水滴 治療蛋 小火龍 粉靈 水龜 粉靈',
    '治療蛋 水殼 粉靈 葉苞 治療蛋 金元寶',
    '葉芽 水殼 雪靈狐 小火龍 橘蛋 橘蛋',
  ]);
  const d = detectMove(board07, after, hp5, DEFAULT_PARAMS);
  assert.equal(d.kind, 'move');
  assert.equal(d.steps.length, 1);
  assert.equal(fmt(d.steps[0].action), 'C3↔C4');
  assert.equal(d.extra, 6);
  assert.equal(d.cost, 1);
  assert.equal(predictExtra(d.x, DEFAULT_PARAMS), 6);
});

test('有 1 格認錯也能認出那一步', () => {
  const b = Int8Array.from(board653);
  const r = applyAction(b, { type: 'swap', a: at('B2'), b: at('B3') }, hp5, DEFAULT_PARAMS);
  const next = fillUnknown(r.board);
  next[at('F6')] = T.水滴; // 辨識錯一格
  const d = detectMove(board653, next, hp5, DEFAULT_PARAMS);
  assert.equal(d.kind, 'move');
  assert.equal(fmt(d.steps[0].action), 'B2↔B3');
  assert.equal(d.extra, 3);
});

test('點開寶箱：認出來，不扣步數', () => {
  const r = applyAction(boardChest, { type: 'chest', a: 0 }, hp5, DEFAULT_PARAMS);
  const d = detectMove(boardChest, fillUnknown(r.board), hp5, DEFAULT_PARAMS);
  assert.equal(d.kind, 'move');
  assert.equal(fmt(d.steps[0].action), 'chest A1');
  assert.equal(d.cost, 0);
  assert.equal(d.extra, 2);
  assert.equal(d.x[STEP_KEYS.indexOf('chest1')], 1);
});

test('點開寶箱後馬上交換（中間沒停）：兩步都認得出來', () => {
  const b = Int8Array.from(boardChest); b[at('C4')] = T.寶箱;
  const r1 = applyAction(b, { type: 'chest', a: at('C4') }, hp5, DEFAULT_PARAMS);
  const r2 = applyAction(fillUnknown(r1.board, 3), { type: 'swap', a: at('E5'), b: at('E6') }, hp5, DEFAULT_PARAMS);
  const next = fillUnknown(r2.board, 11);
  const d = detectMove(b, next, hp5, DEFAULT_PARAMS);
  assert.equal(d.kind, 'move');
  assert.deepEqual(d.steps.map((s) => fmt(s.action)), ['chest C4', 'E5↔E6']);
  assert.equal(d.cost, 1);
});

test('只有 1 格不同：當作辨識誤差，不算一步', () => {
  const next = Int8Array.from(board07);
  next[at('D5')] = T.葉芽;
  assert.equal(detectMove(board07, next, hp5, DEFAULT_PARAMS).kind, 'noise');
  assert.equal(detectMove(board07, board07, hp5, DEFAULT_PARAMS).kind, 'same');
});

// ---------- 學習額外步數 ----------
test('從回報學習：寶箱 Lv1 回報 +3 → 學成 3；沒資料的參數不動', () => {
  const x = new Array(STEP_KEYS.length).fill(0);
  x[STEP_KEYS.indexOf('chest1')] = 1;
  const fit = fitStepParams([{ x, y: 3 }], DEFAULT_PARAMS);
  assert.deepEqual(fit, { chest1: 3 });
});

test('從回報學習：5 個蛋合成回報 +2 → Lv0 每多 1 個 = 1；Lv1 照舊 3', () => {
  const x0 = new Array(STEP_KEYS.length).fill(0); x0[0] = 2;      // 5 個 Lv0
  const x1 = new Array(STEP_KEYS.length).fill(0); x1[1] = 1;      // 4 個 Lv1
  const x2 = new Array(STEP_KEYS.length).fill(0); x2[1] = 2;      // 5 個 Lv1
  const fit = fitStepParams([{ x: x0, y: 2 }, { x: x1, y: 3 }, { x: x2, y: 6 }], DEFAULT_PARAMS);
  assert.equal(fit.ex0, 1);
  assert.equal(fit.ex1, 3);
  assert.equal(fit.ex2, undefined);
});

console.log(`\n${pass} 項通過`);
