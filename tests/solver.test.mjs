// 用錄影裡實際出現過的盤面驗證規則與搜尋。執行：node tests/solver.test.mjs
import assert from 'node:assert/strict';
import { solve, resolve, applyAction, chestValue, chainBonus, chainCount, careActions, sameBoard, potential, actionKey, DEFAULT_PARAMS } from '../js/solver.js';
import { detectMove, ruleFromObservation, predictExtra, STEP_KEYS } from '../js/learn.js';
import { code, FIRE, WATER, GRASS, PINK, GOLD, UNKNOWN, cellName } from '../js/types.js';

const T = {
  橘蛋: code(FIRE, 0), 火團: code(FIRE, 1), 小火龍: code(FIRE, 2),
  水滴: code(WATER, 0), 水殼: code(WATER, 1), 水龜: code(WATER, 2),
  綠蛋: code(GRASS, 0), 葉芽: code(GRASS, 1), 葉苞: code(GRASS, 2),
  治療蛋: code(PINK, 0), 粉靈: code(PINK, 1), 雪靈狐: code(PINK, 2),
  金元寶: code(GOLD, 0), 寶箱: code(GOLD, 1), 寶箱2: code(GOLD, 2), 寶箱3: code(GOLD, 3), 寶箱4: code(GOLD, 4),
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

test('0.7 秒盤面：前兩步內做 C3↔C4（5 個火團 +6），只看步數的路線不比直接做差', () => {
  const res = solve(board07, { hp: 5, maxHp: 5 });
  console.log('   前三名:', res.slice(0, 3).map((r) => `${fmt(r.action)} 預計 +${r.steps.toFixed(2)} 步`).join(' | '));
  const first2 = [res[0].action, res[0].plan[0] && res[0].plan[0].action].filter(Boolean).map(fmt);
  assert.ok(first2.includes('C3↔C4'), first2.join(' '));
  const direct = res.find((r) => fmt(r.action) === 'C3↔C4');
  assert.ok(res[0].steps >= direct.steps - 1e-9 && direct.steps >= 6 - 1e-9);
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

test('65.3 秒盤面：前兩步內做 B2↔B3（湊 4 個葉芽 +3），騰出 3 格', () => {
  const res = solve(board653, { hp: 5, maxHp: 5 }, { timeMs: 1e9 });
  console.log('   前三名:', res.slice(0, 3).map((r) => `${fmt(r.action)} 預計 +${r.steps.toFixed(2)} 步`).join(' | '));
  const top = res[0];
  assert.ok(fmt(top.action) === 'B2↔B3' || (top.plan[0] && fmt(top.plan[0].action) === 'B2↔B3'), '第一或第二步是 B2↔B3');
  const direct = res.find((r) => fmt(r.action) === 'B2↔B3');
  assert.equal(direct.freed, 3, '4 個合成 1 個，騰出 3 格');
});

test('只看步數：缺血時不建議補血，但提醒列得出來；給了補血價值才會建議', () => {
  const b = parse([
    '治療蛋 水滴 橘蛋 綠蛋 金元寶 葉芽',
    '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
    '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
    '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
    '金元寶 葉芽 水殼 火團 粉靈 水滴',
    '葉芽 水殼 火團 粉靈 水滴 橘蛋',
  ]);
  assert.ok(solve(b, { hp: 2, maxHp: 5 }).every((r) => r.action.type !== 'heal'));
  assert.deepEqual(careActions(b, { hp: 2, maxHp: 5 }).map(fmt), ['heal A1']);
  assert.deepEqual(careActions(b, { hp: 5, maxHp: 5 }), []);
  // 測試盤面是斜紋排列，深度大時會找到長連鎖；這裡只驗證補血規則本身，用深度 1
  const res = solve(b, { hp: 2, maxHp: 5 }, { depth: 1, wHeal: 40, wStep: 15, wMerge: 10, wGrowth: 2, wPair: 1.2 });
  assert.equal(res[0].action.type, 'heal');
});

test('只看步數：雪靈狐可以放守衛處時只提醒；給了守衛處價值才會建議', () => {
  const b = parse([
    '雪靈狐 水滴 橘蛋 綠蛋 金元寶 葉芽',
    '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
    '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
    '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
    '金元寶 葉芽 水殼 火團 粉靈 水滴',
    '葉芽 水殼 火團 粉靈 水滴 橘蛋',
  ]);
  assert.ok(solve(b, { hp: 5, maxHp: 5 }).every((r) => r.action.type !== 'guard'));
  assert.deepEqual(careActions(b, { hp: 5, maxHp: 5 }).map(fmt), ['guard A1']);
  assert.deepEqual(careActions(b, { hp: 5, maxHp: 5, guardL: true }), []);
  const res = solve(b, { hp: 5, maxHp: 5 }, { depth: 1, wGuard: 60, wStep: 15, wMerge: 10, wGrowth: 2, wPair: 1.2 });
  assert.equal(res[0].action.type, 'guard');
});

// 錄影 122 秒的盤面（B6 看不清楚）：附近沒有能多賺步數的走法
const board122 = Int8Array.from([
  '橘蛋 橘蛋 水滴 治療蛋 治療蛋 水滴',
  '水滴 粉靈 火團 金元寶 火團 綠蛋',
  '橘蛋 葉苞 金元寶 粉靈 綠蛋 水滴',
  '水滴 水滴 橘蛋 粉靈 火團 水龜',
  '治療蛋 小火龍 雪靈狐 葉芽 水滴 治療蛋',
  '葉芽 ? 雪靈狐 小火龍 火團 橘蛋',
].flatMap((r) => r.split(' ').map((n) => (n === '?' ? UNKNOWN : T[n]))));
const pair = (a) => [a.a, a.b].sort((x, y) => x - y).join('-');

test('沒步數可賺時照建議一直走：不會走回走過的盤面（不會換回來，也不會兩組交換輪流換）', () => {
  for (const depth of [3, 4, 5, 6]) {
    const ctx = { hp: 5, maxHp: 5, guardL: true, guardR: true, stepsLeft: 15 };
    let b = Int8Array.from(board122);
    const seen = [b.join(',')];
    for (let k = 0; k < 10; k++) {
      const top = solve(b, { ...ctx, recent: seen.slice(-12) }, { timeMs: 20000, depth })[0];
      if (!top || top.action.type !== 'swap') break;
      const r = applyAction(b, top.action, ctx, DEFAULT_PARAMS);
      if (r.merges.length) break;
      assert.ok(!seen.includes(r.board.join(',')), `看 ${depth} 步：第 ${k + 1} 步 ${fmt(top.action)} 走回走過的盤面`);
      seen.push(r.board.join(',')); b = r.board;
    }
  }
});

test('走回走過的盤面只在排名時扣分（多賺的步數照算），其他走法不受影響', () => {
  const ctx = { hp: 5, maxHp: 5, guardL: true, guardR: true, stepsLeft: 10 };
  const res = solve(board122, ctx, { timeMs: 20000, depth: 4 });
  const s0 = res.find((x) => x.action.type === 'swap' && !x.merges.length);
  // 走了 s0 之後：換回來就是走回原本的盤面
  const after = applyAction(board122, s0.action, ctx, DEFAULT_PARAMS).board;
  const res2 = solve(after, { ...ctx, recent: [board122.join(',')] }, { timeMs: 20000, depth: 4 });
  for (const x of res2) {
    const back = x.action.type === 'swap' && pair(x.action) === pair(s0.action);
    assert.ok(Math.abs(x.score - x.rank - (back ? DEFAULT_PARAMS.undoPenalty : 0)) < 1e-9, fmt(x.action));
  }
  for (let i = 1; i < res2.length; i++) assert.ok(res2[i - 1].rank >= res2[i].rank);
  const plain = solve(after, ctx, { timeMs: 20000, depth: 4 });
  assert.deepEqual(plain.map((x) => x.score), plain.map((x) => x.rank), '沒給最近的盤面：不扣分');
});

// 使用者截圖（12/16 清晨）：剩 4 步、附近沒有能多賺步數的走法；舊版往後看 3 步時一直叫你 E5↔F5 換來換去
const shotAfter = Int8Array.from([
  '水滴 水滴 金元寶 寶箱 治療蛋 橘蛋',
  '水滴 水滴 綠蛋 葉芽 治療蛋 綠蛋',
  '治療蛋 橘蛋 葉芽 葉芽 水滴 寶箱',
  '粉靈 水殼 水殼 火團 粉靈 火團',
  '葉苞 雪靈狐 水龜 小火龍 水殼 雪靈狐',
  '寶箱2 火團 水龜 寶箱2 綠蛋 火團',
].flatMap((r) => r.split(' ').map((n) => T[n])));
const shotBefore = Int8Array.from(shotAfter);
[shotBefore[at('E5')], shotBefore[at('F5')]] = [shotAfter[at('F5')], shotAfter[at('E5')]];

test('截圖的盤面、往後看 3 步：照建議一直走，不會走回走過的盤面', () => {
  let b = Int8Array.from(shotBefore), steps = 5, merged = null;
  const seen = [b.join(',')];
  const walk = [];
  while (steps > 0) {
    const ctx = { hp: 5, maxHp: 10, stepsLeft: steps };
    const top = solve(b, { ...ctx, recent: seen.slice(-12) }, { depth: 3, timeMs: 1e9 })[0];
    const r = applyAction(b, top.action, ctx, DEFAULT_PARAMS);
    walk.push(fmt(top.action) + (r.merges.length ? '（合成）' : ''));
    if (top.action.type !== 'swap' || r.merges.length) { merged = r.merges.length ? top : null; break; }
    assert.ok(!seen.includes(r.board.join(',')), `剩 ${steps} 步：${fmt(top.action)} 走回走過的盤面`);
    seen.push(r.board.join(',')); b = r.board; steps = r.ctx.stepsLeft;
  }
  console.log('   ' + walk.join(' → '));
  // 沒有步數可賺：一直換到沒步數，或是合成騰出空間（新掉下來的道具之後可能合成）
  assert.ok(steps === 0 || (merged && merged.freed >= 2), '走到沒步數，或合成騰出空間');
});

// 使用者截圖（12/16 中午）：不追蹤步數、往後看 10 步，以前建議先白換 A1↔B1 再走 D4↔E4…
const shotNoon = Int8Array.from([
  '金元寶 火團 水滴 橘蛋 水滴 水滴',
  '水滴 治療蛋 粉靈 綠蛋 葉芽 綠蛋',
  '水滴 水殼 水殼 粉靈 綠蛋 綠蛋',
  '水龜 水滴 水滴 水殼 粉靈 水殼',
  'GRASS3 雪靈狐 粉靈 水殼 水殼 綠蛋',
  '橘蛋 WATER3 FIRE3 PINK3 小火龍 葉苞',
].flatMap((r) => r.split(' ').map((n) => (n in T ? T[n] : code({ GRASS, WATER, FIRE, PINK }[n.slice(0, -1)], 3)))));

test('截圖的盤面、往後看 8 步：直接走的第一步（D4↔E4）一定深入算，排在「先白換 A1↔B1 再走 D4↔E4」前面', () => {
  // 用不算空格價值的評分（這個盤面那時候才會出現「先白換」的路線）；深入算路線裡的走法跟評分無關
  const res = solve(shotNoon, { hp: 5, maxHp: 5, stepsLeft: null }, { depth: 8, timeMs: 1e9, wFresh: 0 });
  const find = (n) => res.find((x) => x.action.type === 'swap' && fmt(x.action) === n);
  const direct = find('D4↔E4'), waste = find('A1↔B1');
  assert.ok(waste.plan.length && fmt(waste.plan[0].action) === 'D4↔E4', '白換的路線接著走 D4↔E4');
  assert.equal(direct.depth, 8, 'D4↔E4 有看滿 8 步');
  assert.ok(direct.score > waste.score, `直接走 ${direct.score.toFixed(2)} > 先白換 ${waste.score.toFixed(2)}`);
});

test('截圖的盤面（以前一直建議 A1↔B1）：現在的路線 8 步裡合成好幾次，沒有同一組換來換去', () => {
  const top = solve(shotNoon, { hp: 5, maxHp: 5, stepsLeft: null }, { depth: 8, timeMs: 1e9 })[0];
  const steps = [top, ...top.plan];
  const merges = steps.filter((p) => p.merges.length).length;
  console.log(`   ${fmt(top.action)}：${steps.map((p) => fmt(p.action) + (p.merges.length ? '*' : '')).join(' ')}`);
  assert.ok(merges >= 4, `合成 ${merges} 次`);
  assert.ok(steps.findIndex((p) => p.merges.length) <= 1, '前兩步內就合成');
  assert.notEqual(fmt(top.action), 'A1↔B1');
});

test('比對走過的盤面時，看不清楚的格子不算差異（但要有夠多格看得清楚）', () => {
  assert.ok(sameBoard(shotAfter, shotAfter));
  const blur = Int8Array.from(shotAfter); blur[at('A1')] = UNKNOWN; blur[at('C6')] = UNKNOWN;
  assert.ok(sameBoard(shotAfter, blur) && sameBoard(blur, shotAfter), '有兩格看不清楚：還是當作同一個盤面');
  const diff = Int8Array.from(shotAfter); diff[at('A1')] = T.橘蛋;
  assert.ok(!sameBoard(shotAfter, diff), '看得清楚的格子不一樣：不是同一個盤面');
  const fog = Int8Array.from(shotAfter, (v, i) => (i < 13 ? UNKNOWN : v));
  assert.ok(!sameBoard(shotAfter, fog), '看得清楚的格子太少（23 格）：不算');
  // 換之前那一刻有一格看不清楚（手指按著），換好後看清楚了：換回來還是扣分
  const ctx = { hp: 5, maxHp: 10, stepsLeft: 4 };
  const seenBlur = Int8Array.from(shotBefore); seenBlur[at('E5')] = UNKNOWN;
  for (const recent of [[shotBefore.join(',')], [seenBlur.join(',')]]) {
    const res = solve(shotAfter, { ...ctx, recent }, { depth: 3 });
    const back = res.find((x) => x.action.type === 'swap' && pair(x.action) === pair({ a: at('E5'), b: at('F5') }));
    assert.ok(Math.abs(back.score - back.rank - DEFAULT_PARAMS.undoPenalty) < 1e-9, '換回來扣分');
    assert.notEqual(pair(res[0].action), pair(back.action), '建議不是換回來');
  }
});

test('一層一層加深：時間夠就看滿設定的步數，時間不夠就停在算完的那層', () => {
  const info = {};
  let t0 = performance.now();
  solve(board07, { hp: 5, maxHp: 5 }, { depth: 6, timeMs: 60000 }, info);
  console.log(`   看 6 步耗時 ${(performance.now() - t0).toFixed(0)} ms`);
  assert.equal(info.depth, 6);
  const quick = {};
  t0 = performance.now();
  const res = solve(board07, { hp: 5, maxHp: 5 }, { depth: 8, timeMs: 150 }, quick);
  const ms = performance.now() - t0;
  console.log(`   限時 150 ms：看了 ${quick.depth} 步，耗時 ${ms.toFixed(0)} ms`);
  assert.ok(quick.depth >= 2 && quick.depth < 8);
  assert.ok(ms < 600);
  assert.ok(res.length > 0 && res.every((r) => Number.isFinite(r.score)));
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

test('只剩 1 步時建議先點開寶箱（步數歸零就天黑）', () => {
  for (const c of ['寶箱', '寶箱2', '寶箱3']) {
    const b = Int8Array.from(boardChest); b[0] = T[c];
    const res = solve(b, { hp: 5, maxHp: 5, stepsLeft: 1 });
    assert.equal(fmt(res[0].action), 'chest A1', c);
  }
});

test('步數還夠時寶箱先留著（Lv1–3 留著湊 3 個合成比較划算），Lv4 直接點開', () => {
  for (const c of ['寶箱', '寶箱2', '寶箱3']) {
    const b = Int8Array.from(boardChest); b[0] = T[c];
    const res = solve(b, { hp: 5, maxHp: 5, stepsLeft: 10 });
    assert.notEqual(res[0].action.type, 'chest', c);
  }
  const b = Int8Array.from(boardChest); b[0] = T.寶箱4;
  assert.equal(fmt(solve(b, { hp: 5, maxHp: 5, stepsLeft: 10 })[0].action), 'chest A1');
});

test('寶箱的價值：Lv1 2、Lv2 10、Lv3 50、Lv4 250，留著合成的把握 0.7', () => {
  const v = [1, 2, 3, 4].map((L) => chestValue(code(GOLD, L), DEFAULT_PARAMS));
  assert.deepEqual(v.map((x) => Math.round(x * 10) / 10), [3.2, 13.6, 58.3, 250]);
  // 把握 0：只算點開給的步數
  const v0 = [1, 2, 3, 4].map((L) => chestValue(code(GOLD, L), { ...DEFAULT_PARAMS, chestMerge: 0 }));
  assert.deepEqual(v0, [2, 10, 50, 250]);
});

test('湊得到第 3 個寶箱時：先合成，不要先點開', () => {
  // 第 1 排：寶箱 寶箱 水滴 金元寶 金元寶 葉芽；C2 是金元寶。C1↔C2 → 3 個金元寶合成寶箱落在 C1 → 連鎖 3 個寶箱合成寶箱 Lv2
  const b = parse([
    '寶箱 寶箱 水滴 金元寶 金元寶 葉芽',
    '水滴 橘蛋 金元寶 綠蛋 葉芽 水殼',
    '橘蛋 綠蛋 水殼 葉芽 水殼 火團',
    '綠蛋 水滴 葉芽 水殼 火團 粉靈',
    '水殼 葉芽 水殼 火團 粉靈 水滴',
    '葉芽 水殼 火團 粉靈 水滴 橘蛋',
  ]);
  const r = applyAction(b, { type: 'swap', a: at('C1'), b: at('C2') }, { hp: 5, maxHp: 5, stepsLeft: 5 }, DEFAULT_PARAMS);
  assert.deepEqual(r.merges.map((m) => m.result), [T.寶箱, T.寶箱2]);
  assert.equal(r.chain, 0); // 連鎖 2 次預設不給
  const res = solve(b, { hp: 5, maxHp: 5, stepsLeft: 5 }, { timeMs: 60000 });
  // 不先點開寶箱；最好的路線在前兩步內合成寶箱 Lv2
  assert.notEqual(res[0].action.type, 'chest');
  const first2 = [res[0].action, res[0].plan[0] && res[0].plan[0].action].filter(Boolean).map(fmt);
  assert.ok(first2.includes('C1↔C2'), first2.join(' '));
  const open = res.find((x) => fmt(x.action) === 'chest A1');
  const merge = res.find((x) => fmt(x.action) === 'C1↔C2');
  assert.ok(merge.score > open.score);
});

test('連鎖：一共合成幾組就算幾次（同時兩組算 2 次）；1 次不給、3 次 +1，其他照設定', () => {
  assert.equal(chainBonus(1, DEFAULT_PARAMS), 0);
  assert.equal(chainBonus(2, DEFAULT_PARAMS), 0);
  assert.equal(chainBonus(3, DEFAULT_PARAMS), 1);
  assert.equal(chainBonus(9, { ...DEFAULT_PARAMS, chain6: 4 }), 4);
  // 0.7 秒盤面 C3↔C4 同時合成 2 組（小火龍、水殼）：算連鎖 2 次。預設連鎖 2 次不給 → 照錄影 +6
  const b = Int8Array.from(board07);
  const a = 2 * 6 + 2, c = 3 * 6 + 2;
  [b[a], b[c]] = [b[c], b[a]];
  const r0 = resolve(Int8Array.from(b), [a, c], DEFAULT_PARAMS);
  assert.equal(chainCount(r0.merges), 2);
  assert.equal(r0.extra, 6);
  const r = resolve(b, [a, c], { ...DEFAULT_PARAMS, chain2: 2 });
  assert.equal(r.extra, 8);
  // 金元寶合成寶箱、掉下來又跟兩個寶箱合成寶箱 Lv2：連鎖 2 次
  const g = parse([
    '寶箱 寶箱 水滴 金元寶 金元寶 葉芽',
    '水滴 橘蛋 金元寶 綠蛋 葉芽 水殼',
    '橘蛋 綠蛋 水殼 葉芽 水殼 火團',
    '綠蛋 水滴 葉芽 水殼 火團 粉靈',
    '水殼 葉芽 水殼 火團 粉靈 水滴',
    '葉芽 水殼 火團 粉靈 水滴 橘蛋',
  ]);
  const r2 = applyAction(g, { type: 'swap', a: at('C1'), b: at('C2') }, { hp: 5, maxHp: 5 }, { ...DEFAULT_PARAMS, chain2: 2 });
  assert.equal(chainCount(r2.merges), 2);
  assert.equal(r2.extra, 2);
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

// ---------- 額外步數規則：問一次就固定 ----------
const CONF = ['ex1', 'chain3', 'chest1', 'chest2', 'chest3', 'chest4'];
const feat = (o) => { const x = new Array(STEP_KEYS.length).fill(0); for (const [k, v] of Object.entries(o)) x[STEP_KEYS.indexOf(k)] = v; return x; };

test('規則：只用到已確認的規則 → 不用問（多出來的步數不改設定）', () => {
  assert.equal(ruleFromObservation(feat({ ex1: 1 }), 3, DEFAULT_PARAMS, CONF), null);
  assert.equal(ruleFromObservation(feat({ ex1: 1 }), 4, DEFAULT_PARAMS, CONF), null);   // 運氣好又連鎖
  assert.equal(ruleFromObservation(feat({}), 1, DEFAULT_PARAMS, new Set(CONF)), null);
});

test('規則：第一次 Lv2 合成 5 個、實際 +8 → 每多 1 個給 4 步', () => {
  const r = ruleFromObservation(feat({ ex2: 2 }), 8, DEFAULT_PARAMS, CONF);
  assert.deepEqual(r, { kind: 'one', key: 'ex2', count: 2, known: 0, rest: 8, value: 4 });
});

test('規則：扣掉已確認的部分（Lv1 多 1 個 +3）再算連鎖 2 次', () => {
  const r = ruleFromObservation(feat({ ex1: 1, chain2: 1 }), 4, DEFAULT_PARAMS, CONF);
  assert.equal(r.key, 'chain2');
  assert.equal(r.known, 3);
  assert.equal(r.value, 1);
  // 連鎖 2 次不給：+3 → 0
  assert.equal(ruleFromObservation(feat({ ex1: 1, chain2: 1 }), 3, DEFAULT_PARAMS, CONF).value, 0);
});

test('規則：除不盡、比已確認的還少 → 沒有建議值；兩條都沒確認 → 分不開', () => {
  const odd = ruleFromObservation(feat({ ex2: 2 }), 9, DEFAULT_PARAMS, CONF);
  assert.equal(odd.kind, 'one'); assert.equal(odd.value, null); assert.equal(odd.rest, 9);
  const less = ruleFromObservation(feat({ ex1: 2, ex0: 1 }), 4, DEFAULT_PARAMS, CONF);
  assert.equal(less.value, null); assert.equal(less.rest, -2);
  const many = ruleFromObservation(feat({ ex0: 1, chain2: 1 }), 2, DEFAULT_PARAMS, CONF);
  assert.deepEqual(many.keys, ['ex0', 'chain2']);
});

test('規則：寶箱 Lv4 +250 照算，確認後預計步數就照新的數字', () => {
  const conf = ['ex1'];
  const r = ruleFromObservation(feat({ chest4: 1 }), 250, DEFAULT_PARAMS, conf);
  assert.equal(r.value, 250);
  assert.equal(predictExtra(feat({ ex2: 2 }), { ...DEFAULT_PARAMS, ex2: 6 }), 12);
});

// 沒有步數可賺（只能合 3 個）的盤面：以前把新掉下來的格子當作沒用，6 步都在換位置；
// 現在騰出的格子也算價值，會先合成騰出空間
const boardSpace = parse([
  '小火龍 治療蛋 綠蛋 治療蛋 粉靈 粉靈',
  '水滴 水滴 葉苞 小火龍 治療蛋 葉芽',
  '葉苞 葉芽 金元寶 水龜 橘蛋 綠蛋',
  '水殼 橘蛋 金元寶 綠蛋 水龜 火團',
  '粉靈 葉苞 小火龍 葉苞 粉靈 水殼',
  '橘蛋 橘蛋 水殼 橘蛋 小火龍 火團',
]);
const ctxSpace = { hp: 5, maxHp: 5, stepsLeft: 5 };

test('空格價值：沒有步數可賺時先合成騰出空間（C6↔D6 合 3 個橘蛋），不是一直換位置', () => {
  const old = solve(boardSpace, ctxSpace, { depth: 6, timeMs: 1e9, wFresh: 0 })[0];
  const top = solve(boardSpace, ctxSpace, { depth: 6, timeMs: 1e9 })[0];
  const merges = (r) => (r.merges.length ? 1 : 0) + r.plan.filter((p) => p.merges.length).length;
  console.log(`   以前：${fmt(old.action)}，路線合成 ${merges(old)} 次｜現在：${fmt(top.action)}，騰出 ${top.freed} 格，路線合成 ${merges(top)} 次`);
  assert.equal(merges(old), 0, '以前：6 步都沒合成');
  assert.equal(fmt(top.action), 'C6↔D6');
  assert.ok(top.merges.length === 1 && top.merges[0].n === 3);
  assert.equal(top.freed, 2, '合 3 個留 1 個，騰出 2 格');
  assert.ok(merges(top) >= 3, '路線裡合成好幾次');
});

test('空格價值：一開始就看不清楚的格子不算新道具', () => {
  const b = Int8Array.from(boardSpace);
  b[0] = UNKNOWN; b[7] = UNKNOWN;
  const ctx = { hp: 5, maxHp: 5, fresh0: 2 };
  assert.equal(potential(b, ctx, DEFAULT_PARAMS), potential(b, ctx, { ...DEFAULT_PARAMS, wFresh: 0 }));
  const c = Int8Array.from(b); c[1] = UNKNOWN; // 路線上多掉了 1 格新道具
  assert.ok(Math.abs(potential(c, ctx, DEFAULT_PARAMS) - potential(c, ctx, { ...DEFAULT_PARAMS, wFresh: 0 }) - DEFAULT_PARAMS.wFresh) < 1e-9);
});

test('照著上一個建議走了（盤面一樣）：原路線的下一步差不多好就繼續走，不換方向', () => {
  const P = { depth: 6, timeMs: 1e9 };
  const res = solve(boardSpace, ctxSpace, P);
  const alt = res.find((x, i) => i > 0 && res[0].rank - x.rank < DEFAULT_PARAMS.followBonus);
  assert.ok(alt, '有一個差不多好的走法');
  const key = Array.from(boardSpace).join(',');
  const kept = solve(boardSpace, { ...ctxSpace, follow: { board: key, next: actionKey(alt.action) } }, P);
  assert.equal(fmt(kept[0].action), fmt(alt.action), '繼續走原路線');
  assert.ok(kept[0].follow);
  assert.equal(kept[0].depth, res[0].depth, '原路線的下一步有看滿步數');
  // 盤面不一樣（沒照著走）：不加分
  const other = Int8Array.from(boardSpace); [other[0], other[1]] = [other[1], other[0]];
  const no = solve(boardSpace, { ...ctxSpace, follow: { board: Array.from(other).join(','), next: actionKey(alt.action) } }, P);
  assert.equal(fmt(no[0].action), fmt(res[0].action));
  // 原路線明顯比較差：還是換
  const far = res.find((x) => res[0].rank - x.rank > DEFAULT_PARAMS.followBonus + 0.05);
  const sw = solve(boardSpace, { ...ctxSpace, follow: { board: key, next: actionKey(far.action) } }, P);
  assert.equal(fmt(sw[0].action), fmt(res[0].action), '差太多就換路線');
});

console.log(`\n${pass} 項通過`);
