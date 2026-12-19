// 用錄影裡實際出現過的盤面驗證規則與搜尋。執行：node tests/solver.test.mjs
import assert from 'node:assert/strict';
import { solve, resolve, applyAction, chestValue, chainBonus, chainCount, careActions, sameBoard, potential, actionKey, listActions, discardSides, routeOf, keepRoute, followOrder, goalLineage, goalLevelValue, DISCARD_MODES, DEFAULT_PARAMS } from '../js/solver.js';
import { detectMove, ruleFromObservation, predictExtra, STEP_KEYS } from '../js/learn.js';
import { code, FIRE, WATER, GRASS, PINK, GOLD, UNKNOWN, OTHER, cellName } from '../js/types.js';

const T = {
  橘蛋: code(FIRE, 0), 火團: code(FIRE, 1), 小火龍: code(FIRE, 2), 飛火龍: code(FIRE, 3),
  水滴: code(WATER, 0), 水殼: code(WATER, 1), 水龜: code(WATER, 2), 大水龜: code(WATER, 3),
  綠蛋: code(GRASS, 0), 葉芽: code(GRASS, 1), 葉苞: code(GRASS, 2), 草3: code(GRASS, 3), 其他: OTHER,
  治療蛋: code(PINK, 0), 粉靈: code(PINK, 1), 雪靈狐: code(PINK, 2), 心3: code(PINK, 3),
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

test('65.3 秒盤面（不丟道具）：前兩步內做 B2↔B3（湊 4 個葉芽 +3），騰出 3 格', () => {
  const res = solve(board653, { hp: 5, maxHp: 5 }, { timeMs: 1e9, discardMode: 'off' });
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

test('截圖的盤面、往後看 8 步：路線的下一步一定深入算，「先白換 A1↔B1 再走」這種路線排在直接走的後面', () => {
  // 用不算空格價值的評分（這個盤面那時候才會出現「先白換」的路線）；深入算路線裡的走法跟評分無關
  const P = { depth: 8, timeMs: 1e9, wFresh: 0 };
  const res = solve(shotNoon, { hp: 5, maxHp: 5, stepsLeft: null }, P);
  const byKey = (a) => res.find((x) => actionKey(x.action) === actionKey(a));
  for (const x of res.slice(0, 5)) {
    if (x.plan.length) assert.equal(byKey(x.plan[0].action).depth, 8, `${fmt(x.action)} 路線的下一步 ${fmt(x.plan[0].action)} 有看滿 8 步`);
  }
  // 第一步沒合成、拿掉以後之後每一步合成的都一樣（白換一步）：直接走的分數比較高
  const PP = { ...DEFAULT_PARAMS, ...P };
  const replay = (acts) => {
    let b = shotNoon, ctx = { hp: 5, maxHp: 5, stepsLeft: null };
    return acts.map((a) => { const r = applyAction(b, a, ctx, PP); b = r.board; ctx = r.ctx; return r.merges.map((m) => m.n + ':' + m.extra).join('+'); }).join('|');
  };
  const waste = res.filter((x) => x.action.type === 'swap' && !x.merges.length && x.plan.length > 0
    && replay([x, ...x.plan].map((p) => p.action)).split('|').slice(1).join('|') === replay(x.plan.map((p) => p.action)));
  assert.ok(waste.some((x) => fmt(x.action) === 'A1↔B1'), '以前建議的「先白換 A1↔B1」');
  for (const x of waste) {
    const d = byKey(x.plan[0].action);
    assert.ok(d.score > x.score, `直接走 ${fmt(d.action)} ${d.score.toFixed(2)} > 先白換 ${fmt(x.action)} ${x.score.toFixed(2)}`);
  }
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

test('空格價值（不丟道具）：沒有步數可賺時先合成騰出空間（C6↔D6 合 3 個橘蛋），不是一直換位置', () => {
  const old = solve(boardSpace, ctxSpace, { depth: 6, timeMs: 1e9, wFresh: 0, discardMode: 'off' })[0];
  const top = solve(boardSpace, ctxSpace, { depth: 6, timeMs: 1e9, discardMode: 'off' })[0];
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

// ---------- 照一開始的路線走到合成（lock） ----------
// 錄影 8.0 秒的盤面：一開始的路線是 E4↔F4 → B3↔B4（合成）。走了 E4↔F4 之後重新算（多看到 1 步），
// 會覺得 C2↔C3 開頭的路線比較好；使用者要照一開始的路線走到合成。
// （這個情況是用以前的排名方法（beamKey 'next'）找到的；照路線走的規則跟怎麼排名無關，這裡固定用它）
const PR = { depth: 6, timeMs: 1e9, beamKey: 'next' };
const boardRoute = parse([
  '橘蛋 治療蛋 綠蛋 綠蛋 治療蛋 綠蛋',
  '橘蛋 治療蛋 治療蛋 金元寶 水滴 綠蛋',
  '葉芽 粉靈 水殼 葉芽 橘蛋 治療蛋',
  '水滴 治療蛋 小火龍 粉靈 水龜 粉靈',
  '治療蛋 水殼 粉靈 葉苞 治療蛋 金元寶',
  '葉芽 水殼 雪靈狐 小火龍 橘蛋 橘蛋',
]);
const ctxRoute = { hp: 5, maxHp: 5, stepsLeft: 20 };
const swapOf = (x, y) => ({ type: 'swap', a: Math.min(at(x), at(y)), b: Math.max(at(x), at(y)) });

test('routeOf：路線到第一次掉新道具為止，每個預知的盤面記下一步；第一步就掉新道具不記；都沒掉只記下一步（不鎖）', () => {
  const B = (k) => Int8Array.from({ length: 36 }, (_, i) => (i + k) % 20);
  const sw = (a, b) => ({ type: 'swap', a, b });
  const M = [{ n: 3, result: 1, cells: [0, 1, 2] }];
  const step = (action, merges, k) => ({ action, merges, after: B(k) });
  const r = { ...step(sw(0, 1), [], 1), plan: [step(sw(2, 3), [], 2), step(sw(4, 5), M, 3), step(sw(6, 7), [], 4)] };
  assert.deepEqual(routeOf(r, 7).map((x) => [x.id, x.board, x.next, x.then.map(actionKey), x.lock]), [
    [7, Array.from(B(1)).join(','), 'swap:2:3', ['swap:4:5'], { pos: 1, len: 2 }],
    [7, Array.from(B(2)).join(','), 'swap:4:5', [], { pos: 2, len: 2 }],
  ]);
  // 丟道具也會掉新道具：路線到丟道具那一步
  const d = { ...step(sw(0, 1), [], 1), plan: [step({ type: 'discard', a: 30 }, [], 2), step(sw(4, 5), M, 3)] };
  assert.deepEqual(routeOf(d, 1).map((x) => [x.next, x.lock.len]), [['discard:30:', 1]]);
  // 第一步就合成、丟道具、點寶箱：不記
  assert.deepEqual(routeOf({ ...r, merges: M }, 1), []);
  assert.deepEqual(routeOf({ ...r, action: { type: 'discard', a: 0 } }, 1), []);
  assert.deepEqual(routeOf({ ...r, action: { type: 'chest', a: 0 } }, 1), []);
  // 往後看的步數內都沒掉新道具：只記下一步，不鎖
  const s = { ...step(sw(0, 1), [], 1), plan: [step(sw(2, 3), [], 2), step(sw(6, 7), [], 4)] };
  assert.deepEqual(routeOf(s, 3), [{ id: 3, board: Array.from(B(1)).join(','), next: 'swap:2:3' }]);
});

test('keepRoute：記住看過的路線；照著走時不用重新算的路線蓋掉、走過的步驟丟掉；同一條只記一次；正在看的排第一', () => {
  const B = (k) => Int8Array.from({ length: 36 }, (_, i) => (i * 7 + k) % 20);
  const sw = (a, b) => ({ type: 'swap', a, b });
  const M = [{ n: 3, result: 1, cells: [0, 1, 2] }];
  const step = (action, merges, k) => ({ action, merges, after: B(k) });
  const route = (k) => ({ ...step(sw(k, k + 1), [], k * 10 + 1), plan: [step(sw(2, 3), [], k * 10 + 2), step(sw(4, 5), M, k * 10 + 3)] });
  let { follow, active } = keepRoute([], route(1), 1);
  assert.equal(active, 1);
  assert.equal(follow.length, 2);
  // 點了別的選擇：兩條都記著，正在看的排第一
  ({ follow, active } = keepRoute(follow, route(2), 2));
  assert.equal(follow.length, 4);
  assert.deepEqual(followOrder(follow, 2).map((e) => e.id), [2, 2, 1, 1]);
  assert.deepEqual(followOrder(follow, 1).map((e) => e.id), [1, 1, 2, 2]);
  // 同一條路線又記一次：換成新的，不會重複
  ({ follow, active } = keepRoute(follow, route(1), 3));
  assert.deepEqual(follow.map((e) => e.id), [2, 2, 3, 3]);
  // 照著路線 3 走了一步（建議是 lock 的）：不新增，路線 3 走過的那一步丟掉，還是看路線 3
  ({ follow, active } = keepRoute(follow, { ...step(sw(2, 3), [], 0), plan: [], lock: { id: 3, pos: 2, len: 2 } }, 4));
  assert.equal(active, 3);
  assert.deepEqual(follow.map((e) => [e.id, e.lock.pos]), [[2, 1], [2, 2], [3, 2]]);
  // 第一步就合成的建議：沒有路線
  assert.equal(keepRoute(follow, { ...route(5), merges: M }, 5).active, null);
  // 記太多時丟最舊的，正在看的那條不丟
  let f = [], a = null;
  for (let k = 1; k <= 30; k++) ({ follow: f, active: a } = keepRoute(f, route(k), k, 7));
  assert.ok(f.length <= 7);
  assert.ok(f.filter((e) => e.id === 30).length === 2);
});

test('照一開始的路線：盤面跟預計的一樣就一定走原路線的下一步，就算重新算覺得別的路線比較好（設定關掉才換）', () => {
  const P = PR;
  const r = solve(boardRoute, ctxRoute, P)[0];
  assert.equal(fmt(r.action), 'E4↔F4');
  assert.equal(fmt(r.plan[0].action), 'B3↔B4');
  assert.ok(r.plan[0].merges.length > 0, '第 2 步合成');
  const { follow, active } = keepRoute([], r, 1);
  const c = applyAction(boardRoute, r.action, ctxRoute, P);
  const ctx1 = { ...c.ctx, follow: followOrder(follow, active) };
  const locked = solve(c.board, ctx1, P);
  assert.equal(fmt(locked[0].action), 'B3↔B4');
  assert.deepEqual(locked[0].lock, { id: 1, pos: 1, len: 1 });
  assert.ok(locked.slice(1).every((x) => !x.lock));
  // 不重算（lockOnly）：馬上給路線的下一步，只有這一個結果，預計的合成一樣
  const qi = {};
  const quick = solve(c.board, ctx1, { ...P, lockOnly: true }, qi);
  assert.equal(quick.length, 1);
  assert.equal(fmt(quick[0].action), 'B3↔B4');
  assert.deepEqual(quick[0].lock, locked[0].lock);
  assert.equal(quick[0].merges.length, locked[0].merges.length);
  assert.ok(qi.locked && qi.ms < 200, `不重算很快（${qi.ms} ms）`);
  const soft = solve(c.board, ctx1, { ...P, lockRoute: false });
  assert.notEqual(fmt(soft[0].action), 'B3↔B4', '不鎖的話會換路線');
  assert.equal(soft[0].lock, null);
  assert.ok(soft.find((x) => fmt(x.action) === 'B3↔B4').follow, '原路線還是有加分');
  // 這次 B3 看不清楚（手指按著）：用預計的盤面補上，照樣照原路線、也算得出會合成
  const blur = Int8Array.from(c.board); blur[at('B3')] = UNKNOWN;
  const lb = solve(blur, ctx1, P)[0];
  assert.equal(fmt(lb.action), 'B3↔B4');
  assert.ok(lb.lock && lb.merges.length > 0);
  // 盤面不一樣（沒照著走）：不鎖
  const other = Int8Array.from(c.board); [other[at('A1')], other[at('B1')]] = [other[at('B1')], other[at('A1')]];
  assert.ok(solve(other, ctx1, P).every((x) => !x.lock && !x.follow));
  assert.deepEqual(solve(other, ctx1, { ...P, lockOnly: true }), [], '沒照著走：不走快速的，照平常算');
  // 走到合成那一步之後會掉新道具：重新算（不鎖）
  const kept = keepRoute(follow, locked[0], 2);
  const m = applyAction(c.board, locked[0].action, c.ctx, P);
  const after = solve(fillUnknown(m.board), { ...m.ctx, follow: followOrder(kept.follow, kept.active) }, P);
  assert.ok(after.every((x) => !x.lock && !x.follow));
});

test('照一開始的路線：之後的步驟也照原路線算（then），不是重新找的', () => {
  const P = PR;
  const at0 = (then) => solve(boardRoute, { ...ctxRoute, follow: [{
    id: 9, board: Array.from(boardRoute).join(','), next: actionKey(swapOf('E4', 'F4')), then, lock: { pos: 1, len: 2 },
  }] }, P)[0];
  const free = at0([]);
  assert.equal(fmt(free.action), 'E4↔F4');
  assert.equal(fmt(free.plan[0].action), 'B3↔B4', '只鎖下一步：之後自己找');
  const forced = at0([swapOf('C2', 'C3')]);
  assert.equal(fmt(forced.action), 'E4↔F4');
  assert.equal(fmt(forced.plan[0].action), 'C2↔C3', '之後的步驟照路線');
  assert.deepEqual(forced.lock, { id: 9, pos: 1, len: 2 });
});

// ---------- 丟道具（最左、最右一直行和最下排往外丟，扣 1 步） ----------
const boardDiag = parse([
  '治療蛋 水滴 橘蛋 綠蛋 金元寶 葉芽',
  '水滴 橘蛋 綠蛋 金元寶 葉芽 水殼',
  '橘蛋 綠蛋 金元寶 葉芽 水殼 火團',
  '綠蛋 金元寶 葉芽 水殼 火團 粉靈',
  '金元寶 葉芽 水殼 火團 粉靈 水滴',
  '葉芽 水殼 火團 粉靈 水滴 橘蛋',
]);
const L4 = { 火: code(FIRE, 4), 水: code(WATER, 4), 草: code(GRASS, 4), 心: code(PINK, 4) };
const discards = (b, P = DEFAULT_PARAMS) => listActions(b, hp5, P).filter((a) => a.type === 'discard').map((a) => cellName(a.a)).sort();

test('丟道具：最左、最右一直行和最下排都可以丟；寶箱、看不清楚的不丟；關掉就不建議', () => {
  assert.deepEqual(discards(boardDiag), ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B6', 'C6', 'D6', 'E6', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6']);
  const b = Int8Array.from(boardDiag); b[at('B6')] = T.寶箱; b[at('C6')] = UNKNOWN;
  assert.equal(discards(b).length, 14);
  assert.ok(!discards(b).includes('B6') && !discards(b).includes('C6'));
  assert.deepEqual(discards(boardDiag, { ...DEFAULT_PARAMS, discardMode: 'off' }), []);
  assert.deepEqual(discardSides(at('A6')), ['左', '下']);
  assert.deepEqual(discardSides(at('F1')), ['右']);
  assert.deepEqual(discardSides(at('C6')), ['下']);
});

test('丟道具：上面的往下掉、最上面補新道具；扣 1 步、騰出 1 格；丟掉的道具扣分（保守 > 中間 > 積極 > 最積極）', () => {
  const ctx = { hp: 5, maxHp: 5, stepsLeft: 5 };
  const r = applyAction(boardDiag, { type: 'discard', a: at('C6') }, ctx, DEFAULT_PARAMS);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((k) => r.board[at('C' + k)]), [UNKNOWN, T.橘蛋, T.綠蛋, T.金元寶, T.葉芽, T.水殼]);
  assert.equal(r.ctx.stepsLeft, 4);
  assert.equal(r.freed, 1);
  assert.equal(r.merges.length, 0);
  assert.equal(DEFAULT_PARAMS.discardMode, 'mid');
  assert.ok(DISCARD_MODES.safe > DISCARD_MODES.mid && DISCARD_MODES.mid > DISCARD_MODES.bold && DISCARD_MODES.bold > DISCARD_MODES.max);
  for (const m of ['safe', 'mid', 'bold', 'max']) {
    const o = applyAction(boardDiag, { type: 'discard', a: at('C6') }, ctx, { ...DEFAULT_PARAMS, discardMode: m });
    assert.ok(Math.abs(o.gain + DISCARD_MODES[m]) < 1e-9, m);
  }
  // 最左一直行中間那格：只有上面的往下掉，下面的不動
  const a = applyAction(boardDiag, { type: 'discard', a: at('A3') }, ctx, DEFAULT_PARAMS);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((k) => a.board[at('A' + k)]), [UNKNOWN, T.治療蛋, T.水滴, T.綠蛋, T.金元寶, T.葉芽]);
});

test('掉下來湊成的合成：橫的放最左邊那格，直的放最上面、往下掉到最下面（使用者說的）', () => {
  // 第 4 排 B4–E4 四個水殼（不是自己交換的那格）：水龜放最左邊的 B4
  const h = Int8Array.from(boardDiag);
  for (const x of ['B4', 'C4', 'D4', 'E4']) h[at(x)] = T.水殼;
  const rh = resolve(h, null, DEFAULT_PARAMS);
  assert.equal(rh.merges[0].n, 4);
  assert.equal(cellName(rh.merges[0].anchor), 'B4');
  assert.equal(rh.board[at('B4')], T.水龜);
  // 治療蛋 A1、A2、A3、A4（使用者的例子）：粉靈放 A1，A2–A4 空出來後往下掉到 A4，A1–A3 補新道具
  const v = Int8Array.from(boardDiag);
  for (const x of ['A1', 'A2', 'A3', 'A4']) v[at(x)] = T.治療蛋;
  const rv = resolve(v, null, DEFAULT_PARAMS);
  assert.equal(rv.merges[0].n, 4);
  assert.equal(cellName(rv.merges[0].anchor), 'A1');
  assert.deepEqual([1, 2, 3, 4].map((k) => rv.board[at('A' + k)]), [UNKNOWN, UNKNOWN, UNKNOWN, T.粉靈]);
  // 自己交換合成的還是落在交換過去的那一格
  const s = Int8Array.from(boardDiag);
  for (const x of ['B4', 'C4', 'E4']) s[at(x)] = T.水殼;
  s[at('D5')] = T.水殼;
  const sw = applyAction(s, { type: 'swap', a: at('D4'), b: at('D5') }, hp5, DEFAULT_PARAMS);
  assert.equal(cellName(sw.merges[0].anchor), 'D4');
});

// 使用者 12/18 的兩段錄影：丟掉一個道具後，掉下來湊成 L/T 形（盤面照錄影抄的）
const boardLT1 = parse([
  '水殼 金元寶 水滴 金元寶 綠蛋 橘蛋',
  '橘蛋 水龜 粉靈 綠蛋 橘蛋 綠蛋',
  '橘蛋 雪靈狐 治療蛋 水滴 金元寶 治療蛋',
  '水龜 橘蛋 橘蛋 小火龍 水殼 雪靈狐',
  '橘蛋 雪靈狐 水滴 治療蛋 水滴 大水龜',
  '橘蛋 飛火龍 綠蛋 雪靈狐 葉苞 雪靈狐',
]);
const boardLT2 = parse([
  '水滴 金元寶 金元寶 綠蛋 橘蛋 水滴',
  '橘蛋 金元寶 綠蛋 橘蛋 綠蛋 水滴',
  '治療蛋 水龜 粉靈 水滴 水滴 治療蛋',
  '綠蛋 雪靈狐 治療蛋 金元寶 水殼 水滴',
  '水殼 雪靈狐 治療蛋 小火龍 大水龜 雪靈狐',
  '火團 飛火龍 綠蛋 雪靈狐 葉苞 雪靈狐',
]);

test('掉下來湊成 L/T 形：合成結果放在橫的跟直的交叉那格，空出來的話再往下掉（使用者的錄影）', () => {
  const col = (b, c) => [1, 2, 3, 4, 5, 6].map((k) => b[at(c + k)]);
  // 錄影一：丟掉 A4 的水龜 → A3–A6 四個橘蛋 + A4–C4 三個橘蛋；火團放在交叉的 A4，A5、A6 空了，掉到 A6。
  // 6 個蛋 +3 步、丟掉扣 1 步：195 → 197（錄影上的數字）
  const r1 = applyAction(boardLT1, { type: 'discard', a: at('A4') }, { ...hp5, stepsLeft: 195 }, DEFAULT_PARAMS);
  assert.equal(r1.merges.length, 1);
  assert.equal(r1.merges[0].n, 6);
  assert.equal(cellName(r1.merges[0].anchor), 'A4');
  assert.deepEqual(col(r1.board, 'A'), [UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, T.水殼, T.火團]);
  assert.deepEqual(col(r1.board, 'B').slice(1), [T.金元寶, T.水龜, T.雪靈狐, T.雪靈狐, T.飛火龍]);
  assert.deepEqual(col(r1.board, 'C').slice(1), [T.水滴, T.粉靈, T.治療蛋, T.水滴, T.綠蛋]);
  assert.equal(r1.extra, 3);
  assert.equal(r1.ctx.stepsLeft, 197);
  // 錄影二：丟掉 F3 的治療蛋 → F2–F4 三個水滴 + D3–F3 三個水滴；水殼放在交叉的 F3（不是最左邊的 D3），
  // F4 空了，掉到 F4。5 個水滴 +2 步
  const r2 = applyAction(boardLT2, { type: 'discard', a: at('F3') }, { ...hp5, stepsLeft: 20 }, DEFAULT_PARAMS);
  assert.equal(r2.merges.length, 1);
  assert.equal(r2.merges[0].n, 5);
  assert.equal(cellName(r2.merges[0].anchor), 'F3');
  assert.deepEqual(col(r2.board, 'F').slice(2), [UNKNOWN, T.水殼, T.雪靈狐, T.雪靈狐]);
  assert.deepEqual(col(r2.board, 'D').slice(1), [T.綠蛋, T.橘蛋, T.金元寶, T.小火龍, T.雪靈狐]);
  assert.equal(r2.extra, 2);
  // 同一條規則用在 └ 形（A1–A3 直的 + A3–C3 橫的）：粉靈放交叉的 A3、下面有東西不會掉
  // （舊的猜法「最下排中間」會放到 B3）
  const l = Int8Array.from(boardDiag);
  for (const x of ['A1', 'A2', 'A3', 'B3', 'C3']) l[at(x)] = T.治療蛋;
  const rl = resolve(l, null, DEFAULT_PARAMS);
  assert.equal(rl.merges.length, 1);
  assert.equal(cellName(rl.merges[0].anchor), 'A3');
  assert.deepEqual(col(rl.board, 'A').slice(2), [T.粉靈, T.綠蛋, T.金元寶, T.葉芽]);
  assert.equal(rl.board[at('B3')], T.橘蛋);
});

test('丟道具：丟掉後上面掉下來湊成 3 個也會合成', () => {
  const b = Int8Array.from(boardDiag); b[at('A3')] = T.葉芽; b[at('A4')] = T.葉芽;
  const r = applyAction(b, { type: 'discard', a: at('A5') }, { hp: 5, maxHp: 5 }, DEFAULT_PARAMS);
  assert.equal(r.merges.length, 1);
  assert.equal(r.merges[0].n, 3);
  assert.equal(r.merges[0].result, T.葉苞);
  assert.equal(r.freed, 3, '丟掉 1 格 + 合 3 個留 1 個');
});

test('Lv4 每種留幾隻：多出來的才建議丟，丟 Lv4 不扣分', () => {
  const b = Int8Array.from(boardDiag); b[at('A1')] = L4.火; b[at('F6')] = L4.火; b[at('A6')] = L4.水;
  const has = (P, ...cells) => cells.every((c) => discards(b, { ...DEFAULT_PARAMS, ...P }).includes(c));
  const none = (P, ...cells) => cells.every((c) => !discards(b, { ...DEFAULT_PARAMS, ...P }).includes(c));
  assert.ok(has({}, 'A1', 'F6', 'A6'), '預設每種留 0 隻：都可以丟');
  assert.ok(has({ keepL4_0: 1 }, 'A1', 'F6', 'A6'), '火 Lv4 有 2 隻、留 1 隻：還可以丟 1 隻');
  assert.ok(none({ keepL4_0: 2, keepL4_1: 1 }, 'A1', 'F6', 'A6'), '火留 2 隻、水留 1 隻：都不丟');
  assert.ok(has({ keepL4_0: 2 }, 'A6') && none({ keepL4_0: 2 }, 'A1', 'F6'), '只留火：水的照丟');
  const r = applyAction(b, { type: 'discard', a: at('F6') }, { hp: 5, maxHp: 5 }, { ...DEFAULT_PARAMS, discardMode: 'safe' });
  assert.equal(r.merges.length, 0);
  assert.equal(r.gain, 0, 'Lv4 不能再合成，丟掉不扣分');
  assert.ok(!listActions(r.board, hp5, { ...DEFAULT_PARAMS, keepL4_0: 1 }).some((a) => a.type === 'discard' && a.a === at('A1')), '丟掉 1 隻後只剩 1 隻：留著');
});

test('丟道具的模式：越積極，建議的路線裡丟越多；關掉就完全不丟', () => {
  const count = (mode) => {
    const top = solve(boardSpace, ctxSpace, { depth: 4, timeMs: 1e9, discardMode: mode })[0];
    return [top.action, ...top.plan.map((p) => p.action)].filter((a) => a.type === 'discard').length;
  };
  const c = Object.fromEntries(['off', 'safe', 'mid', 'bold', 'max'].map((m) => [m, count(m)]));
  console.log('   路線裡丟幾次:', JSON.stringify(c));
  assert.equal(c.off, 0);
  assert.ok(c.safe <= c.mid && c.mid <= c.bold && c.bold <= c.max && c.bold >= 1, JSON.stringify(c));
});

test('認上一步：認得出丟道具（丟道具的建議關掉、或丟了設定要留著的 Lv4 也一樣）', () => {
  const r = applyAction(boardDiag, { type: 'discard', a: at('C6') }, hp5, DEFAULT_PARAMS);
  const next = fillUnknown(r.board);
  for (const P of [DEFAULT_PARAMS, { ...DEFAULT_PARAMS, discardMode: 'off' }]) {
    const d = detectMove(boardDiag, next, hp5, P);
    assert.equal(d.kind, 'move');
    assert.deepEqual(d.steps.map((s) => fmt(s.action)), ['discard C6']);
    assert.equal(d.cost, 1);
    assert.equal(d.extra, 0);
  }
  const b = Int8Array.from(boardDiag); b[at('F6')] = L4.火;
  const r4 = applyAction(b, { type: 'discard', a: at('F6') }, hp5, DEFAULT_PARAMS);
  const d4 = detectMove(b, fillUnknown(r4.board), hp5, { ...DEFAULT_PARAMS, keepL4_0: 5 });
  assert.equal(d4.kind, 'move');
  assert.equal(fmt(d4.steps[0].action), 'discard F6');
});

test('認上一步：A1、F1 丟掉只有那 1 格會變，建議的是這一步才算，不然當作辨識誤差', () => {
  const next = Int8Array.from(boardDiag); next[at('F1')] = T.水滴;
  assert.equal(detectMove(boardDiag, next, hp5, DEFAULT_PARAMS).kind, 'noise');
  const d = detectMove(boardDiag, next, hp5, DEFAULT_PARAMS, [actionKey({ type: 'discard', a: at('F1') })]);
  assert.equal(d.kind, 'move');
  assert.equal(fmt(d.steps[0].action), 'discard F1');
});

test('第 1 排的治療蛋：滿血也可以往上消除（當成丟道具；扣 1 步、那格補 1 個新道具；缺血的話順便補 1 滴）', () => {
  // boardDiag 的 A1 是治療蛋；C1 放治療蛋、D1 放粉靈（粉靈不能往上消除）
  const b = Int8Array.from(boardDiag); b[at('C1')] = T.治療蛋; b[at('D1')] = T.粉靈;
  const ups = listActions(b, hp5, DEFAULT_PARAMS).filter((a) => a.type === 'discard' && a.up).map((a) => cellName(a.a)).sort();
  assert.deepEqual(ups, ['A1', 'C1']);
  assert.ok(discards(b).includes('C1') && !discards(b).includes('D1'), '粉靈不能往上消除');
  assert.ok(!discards(b, { ...DEFAULT_PARAMS, goal: PINK }).includes('C1'), '想做心 Lv4：治療蛋不消除');
  assert.ok(discards(b, { ...DEFAULT_PARAMS, goal: FIRE }).includes('C1'), '想做別系照常');
  assert.ok(!discards(b, { ...DEFAULT_PARAMS, discardMode: 'off' }).includes('C1'), '不丟：不建議');
  // 消除 C1：上面沒有東西，只有 C1 補新道具、其他格不動；扣 1 步、騰出 1 格、扣丟道具的分；滿血不變
  const ctx = { hp: 5, maxHp: 5, stepsLeft: 5 };
  const r = applyAction(b, { type: 'discard', a: at('C1'), up: true }, ctx, DEFAULT_PARAMS);
  assert.equal(r.board[at('C1')], UNKNOWN);
  for (let i = 0; i < 36; i++) if (i !== at('C1')) assert.equal(r.board[i], b[i], cellName(i));
  assert.equal(r.ctx.stepsLeft, 4);
  assert.equal(r.freed, 1);
  assert.equal(r.ctx.hp, 5);
  assert.ok(Math.abs(r.gain + DISCARD_MODES.mid) < 1e-9);
  // 缺血：順便補 1 滴
  assert.equal(applyAction(b, { type: 'discard', a: at('C1'), up: true }, { hp: 3, maxHp: 5, stepsLeft: 5 }, DEFAULT_PARAMS).ctx.hp, 4);
  // 自己往上消除了（滿血）：只有 1 格變，建議的是這一步就認成消除，不是的話認成補血（一樣扣 1 步）
  const next = Int8Array.from(b); next[at('C1')] = T.水滴;
  const d = detectMove(b, next, hp5, DEFAULT_PARAMS, [actionKey({ type: 'discard', a: at('C1'), up: true })]);
  assert.equal(d.kind, 'move');
  assert.equal(fmt(d.steps[0].action), 'discard C1');
  assert.equal(d.steps[0].action.up, true);
  assert.equal(d.cost, 1);
  const h = detectMove(b, next, hp5, DEFAULT_PARAMS);
  assert.equal(h.kind, 'move');
  assert.equal(fmt(h.steps[0].action), 'heal C1');
  assert.equal(h.cost, 1);
});

test('白換之後才丟的路線：直接丟一樣好時改成先丟（以前會建議先換兩下沒用的，最後才往上消除）', () => {
  // 四周都是「其他」（不能丟），中間每種最多 2 隻（永遠合不起來），只有 C1 是治療蛋：只剩往上消除 C1 有用
  const b = parse([
    '其他 橘蛋 治療蛋 水滴 綠蛋 其他',
    '其他 火團 水殼 葉芽 粉靈 其他',
    '其他 小火龍 水龜 葉苞 雪靈狐 其他',
    '其他 飛火龍 大水龜 草3 心3 其他',
    '其他 金元寶 橘蛋 水滴 綠蛋 其他',
    '其他 其他 其他 其他 其他 其他',
  ]);
  for (const depth of [3, 6]) {
    const res = solve(b, { hp: 5, maxHp: 5, guardL: true, guardR: true, stepsLeft: 5 }, { depth, timeMs: Infinity });
    assert.equal(fmt(res[0].action), 'discard C1', `往後看 ${depth} 步：${res.slice(0, 3).map((r) => fmt(r.action)).join('、')}`);
    assert.equal(res[0].action.up, true);
    // 白換的路線本來分數比較高（丟道具的扣分越後面打越多折），只差在那些折以內
    const swap = res.find((r) => r.action.type === 'swap');
    assert.ok(swap.score > res[0].score && swap.score - res[0].score <= DISCARD_MODES.mid);
  }
});

test('額外步數預設照使用者確認的：Lv0 1、Lv1 3、Lv2 9、Lv3 27', () => {
  assert.deepEqual(['ex0', 'ex1', 'ex2', 'ex3'].map((k) => DEFAULT_PARAMS[k]), [1, 3, 9, 27]);
  assert.equal(predictExtra(feat({ ex0: 2 }), DEFAULT_PARAMS), 2);
  assert.equal(predictExtra(feat({ ex3: 1 }), DEFAULT_PARAMS), 27);
});

// ---------- 現在想做的 Lv4（P.goal） ----------
const G = (o = {}) => ({ ...DEFAULT_PARAMS, ...o });

test('想做的 Lv4：設定存的字串、數字都認得；金系、不做、看不懂的當作沒有', () => {
  assert.deepEqual([null, undefined, '', 'off', false, -1, 4, '4', 5, '1.5'].map((g) => goalLineage({ goal: g })), Array(10).fill(-1));
  assert.deepEqual([0, 1, 2, 3, '0', '3'].map((g) => goalLineage({ goal: g })), [0, 1, 2, 3, 0, 3]);
});

test('想做的 Lv4：材料的分數一級比一級高，3 隻合成高一級會加分（預設 30、0.7）', () => {
  const v = [0, 1, 2, 3, 4].map((L) => goalLevelValue(L, DEFAULT_PARAMS));
  assert.deepEqual(v.map((x) => +x.toFixed(2)), [0.09, 0.38, 1.63, 7, 30]);
  for (let L = 0; L < 4; L++) assert.ok(v[L + 1] > 3 * v[L], `Lv${L} 3 隻合成 Lv${L + 1} 要加分`);
  assert.equal(+(v[4] - 3 * v[3]).toFixed(6), 9, '3 隻 Lv3 合成 Lv4 +9 分');
  assert.equal(+goalLevelValue(4, { goalValue: 100, goalQ: 0.7 }).toFixed(6), 100);
});

test('想做的 Lv4：那一系的 Lv0–3 不建議丟（Lv4 照每種留幾隻），別系照丟；認上一步還是認得出來', () => {
  // boardDiag 能丟的格子裡，心系的是 A1 治療蛋、F4 粉靈、D6 粉靈
  const all = discards(boardDiag);
  assert.ok(['A1', 'F4', 'D6'].every((c) => all.includes(c)));
  const pink = discards(boardDiag, G({ goal: PINK, discardMode: 'max' }));
  assert.deepEqual(pink, all.filter((c) => !['A1', 'F4', 'D6'].includes(c)));
  assert.deepEqual(discards(boardDiag, G({ goal: FIRE })), all.filter((c) => !['A3', 'F3', 'C6', 'F6'].includes(c)), '想做火：橘蛋、火團不丟');
  const b = Int8Array.from(boardDiag); b[at('A6')] = L4.心;
  assert.ok(discards(b, G({ goal: PINK })).includes('A6'), '已經有的心 Lv4 照「每種留幾隻」');
  assert.ok(!discards(b, G({ goal: PINK, keepL4_3: 1 })).includes('A6'));
  const r = applyAction(boardDiag, { type: 'discard', a: at('D6') }, hp5, DEFAULT_PARAMS);
  const d = detectMove(boardDiag, fillUnknown(r.board), hp5, G({ goal: PINK }));
  assert.equal(d.kind, 'move');
  assert.equal(fmt(d.steps[0].action), 'discard D6');
});

// boardDiag 加兩個選擇（在不同的直行，互不影響）：E4↔F4 湊直的 4 個水滴（+1 步）；C2↔C3 湊 3 隻雪靈狐合成心 Lv3（不給步數）
const boardGoal = (() => {
  const b = Int8Array.from(boardDiag);
  for (const c of ['F2', 'F3', 'E4']) b[at(c)] = T.水滴;
  b[at('F4')] = T.葉苞;
  for (const c of ['A3', 'B3', 'C2']) b[at(c)] = T.雪靈狐;
  return b;
})();
const pinkMerge = { type: 'swap', a: at('C2'), b: at('C3') };

test('想做的 Lv4：合成那一系加分（不算進顯示的步數），丟掉、補血、放守衛處用掉那一系扣分', () => {
  const none = applyAction(boardGoal, pinkMerge, hp5, DEFAULT_PARAMS);
  assert.equal(none.merges.length, 1);
  assert.equal(none.merges[0].result, T.心3);
  const pink = applyAction(boardGoal, pinkMerge, hp5, G({ goal: PINK }));
  const want = goalLevelValue(3, DEFAULT_PARAMS) - 3 * goalLevelValue(2, DEFAULT_PARAMS);
  assert.ok(Math.abs(pink.gain - none.gain - want) < 1e-9, `${pink.gain - none.gain} vs ${want}`);
  assert.equal(pink.steps, none.steps, '顯示的步數一樣');
  assert.equal(applyAction(boardGoal, pinkMerge, hp5, G({ goal: FIRE })).gain, none.gain, '想做火：心系合成不加分');
  // 3 隻心 Lv3 合成心 Lv4
  const P0 = DEFAULT_PARAMS;
  const b = Int8Array.from(boardGoal);
  for (const c of ['A3', 'B3', 'C2']) b[at(c)] = T.心3;
  const l4 = applyAction(b, pinkMerge, hp5, G({ goal: PINK }));
  const l4n = applyAction(b, pinkMerge, hp5, DEFAULT_PARAMS);
  assert.equal(l4.merges[0].result, L4.心);
  assert.ok(Math.abs(l4.gain - l4n.gain - (goalLevelValue(4, P0) - 3 * goalLevelValue(3, P0))) < 1e-9);
  assert.ok(Math.abs(l4.gain - l4n.gain - 9) < 1e-9, '預設 3 隻 Lv3 合成 Lv4 +9 分');
  // 用掉：丟掉（認上一步才會有）、補血（治療蛋）、放守衛處（雪靈狐）
  const P = G({ goal: PINK, discardAny: true });
  const lost = (act, ctx = hp5) => applyAction(boardGoal, act, ctx, DEFAULT_PARAMS).gain - applyAction(boardGoal, act, ctx, P).gain;
  assert.ok(Math.abs(lost({ type: 'discard', a: at('A1') }) - goalLevelValue(0, P)) < 1e-9);
  assert.ok(Math.abs(lost({ type: 'heal', a: at('A1') }, { hp: 3, maxHp: 5 }) - goalLevelValue(0, P)) < 1e-9);
  const bf = Int8Array.from(boardGoal); bf[at('F1')] = T.雪靈狐;
  const g0 = applyAction(bf, { type: 'guard', a: at('F1'), side: 'R' }, hp5, DEFAULT_PARAMS).gain;
  const g1 = applyAction(bf, { type: 'guard', a: at('F1'), side: 'R' }, hp5, G({ goal: PINK })).gain;
  assert.ok(Math.abs(g0 - g1 - goalLevelValue(2, P)) < 1e-9);
});

test('想做的 Lv4：同等級的那一系靠得越近，盤面潛力越高；沒有想做的不變', () => {
  const near = Int8Array.from(boardDiag), far = Int8Array.from(boardDiag);
  near[at('B2')] = T.雪靈狐; near[at('C2')] = T.雪靈狐;
  far[at('B2')] = T.雪靈狐; far[at('E4')] = T.雪靈狐;   // 距離 2 + 3 = 5（換掉的都不是心系）
  const P = G({ goal: PINK });
  const d = potential(near, hp5, P) - potential(far, hp5, P);
  const d0 = potential(near, hp5, DEFAULT_PARAMS) - potential(far, hp5, DEFAULT_PARAMS);
  const w = DEFAULT_PARAMS.goalNear * goalLevelValue(2, P);
  assert.ok(Math.abs(d - d0 - w * (1 - 1 / 5)) < 1e-9, `${d - d0} vs ${w * (1 - 1 / 5)}`);
  for (const goal of [null, 'off', GOLD]) assert.equal(potential(near, hp5, G({ goal })), potential(near, hp5, DEFAULT_PARAMS));
});

test('想做心 Lv4：先合成心系（雪靈狐 → 心 Lv3）；沒有想做的、想做別系的先拿步數（湊 4 個水滴）', () => {
  const top = (P) => solve(boardGoal, hp5, { depth: 3, timeMs: 1e9, ...P })[0];
  const water = top({});
  console.log('   沒有想做的:', fmt(water.action), water.plan.map((p) => fmt(p.action)).join(' '));
  assert.notEqual(fmt(water.action), 'C2↔C3');
  assert.notEqual(fmt(top({ goal: FIRE }).action), 'C2↔C3');
  assert.equal(fmt(top({ goal: PINK }).action), 'C2↔C3');
  assert.equal(fmt(top({ goal: '3' }).action), 'C2↔C3', '設定頁存的字串');
  const r = solve(boardGoal, hp5, { depth: 3, timeMs: 1e9, goal: PINK }).find((x) => fmt(x.action) === 'C2↔C3');
  assert.equal(r.extra, 0, '顯示的這一步多賺步數不含材料的分數');
  // 路線預計多賺的步數也不含材料的分數：沒有想做的時候照同一條路線走，算出來一樣
  let b = boardGoal, ctx = hp5, f = 1, want = 0;
  for (const a of [r.action, ...r.plan.map((p) => p.action)]) {
    const x = applyAction(b, a, ctx, DEFAULT_PARAMS, true);
    want += f * x.steps; f *= DEFAULT_PARAMS.discount; b = x.board; ctx = x.ctx;
  }
  assert.ok(Math.abs(r.steps - want) < 1e-9, `${r.steps} vs ${want}`);
});

test('往後每一層排前幾名：騰出的格子照走到最後的折扣算，丟道具不會把鋪路的交換擠掉（找到的路線分數比較高）', () => {
  // 以前的排名（beamKey 'next'）：丟道具馬上騰出 1 格，比白換一步高 0.15 分，每層前幾名幾乎都是丟道具
  const at6 = (b, beamKey) => solve(b, hp5, { depth: 6, timeMs: 1e9, beamKey })[0];
  const rows = [board07, board653, boardSpace, boardRoute].map((b) => [at6(b, 'leaf'), at6(b, 'next')]);
  console.log('   往後看 6 步，最好路線的分數（現在｜以前）：' + rows.map(([a, b]) => `${a.score.toFixed(2)}｜${b.score.toFixed(2)}`).join('、'));
  // 錄影的 25 個盤面裡 18 個比較高、4 個比較低；這 4 個盤面 3 個比較高（boardSpace 2.6 → 6.0），boardRoute 低 0.5
  assert.ok(rows.filter(([a, b]) => a.score > b.score + 0.1).length >= 3, '大部分找到比較好的路線');
  assert.ok(rows.reduce((t, [a, b]) => t + a.score - b.score, 0) > 1, '加起來比較高');
  const plan = (r) => [r, ...r.plan].map((x) => x.action.type);
  const discardsIn = (r) => plan(r).filter((t) => t === 'discard').length;
  console.log('   路線裡丟道具的次數（現在｜以前）：' + rows.map(([a, b]) => `${discardsIn(a)}｜${discardsIn(b)}`).join('、'));
  assert.equal(DEFAULT_PARAMS.beamKey, 'leaf');
});

console.log(`\n${pass} 項通過`);
