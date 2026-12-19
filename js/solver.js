// 遊戲規則模擬 + 搜尋最佳行動。純函式，瀏覽器和 Node 都能跑。
//
// 規則（根據玩法說明和錄影整理）：
// - 每次行動扣 1 步：交換上下左右相鄰的兩格（不必湊成三消）、
//   把最上排的治療蛋拖到巢穴補血、把守衛處正下方（最上排最左或最右）的雪靈狐放上守衛處、
//   把最左一直行、最右一直行或最下排的道具往外丟掉（上面的往下掉，最上面補新道具；使用者說的）。
// - 點一下寶箱：寶箱消失、給步數，不扣步數（使用者回報：Lv1 +2、Lv2 +10、Lv3 +50、Lv4 +250）。
//   步數歸零就天黑，所以要在用掉最後一步之前點開。
// - 同一橫排或直行 3 個以上相同道具會合成 1 個高一級的道具，
//   落在交換過去的那一格；其餘格子空出，上方道具往下掉，最上面補新道具（無法預知）。
//   掉下來湊成的（連鎖、丟道具後）：橫的落在最左邊那格，直的落在最上面、再往下掉到最下面（使用者說的）；
//   L 形、T 形落在橫的跟直的交叉那格，下面空出來的話一樣往下掉（使用者的錄影）。
// - 額外步數：(合成數量 − 3) × 每多 1 個的步數，依被合成的道具等級而定（蛋 = Lv0）。
//   使用者確認：Lv0 1、Lv1 3、Lv2 9、Lv3 27；錄影實測：4 個葉芽(Lv1) +3、5 個火團(Lv1) +6。
//   金元寶合成寶箱本身不給步數，要點開才給。
//   連鎖：一次行動裡一共合成了幾組（自己交換那次算第 1 次，同時合成兩組算 2 次，
//   之後掉落又合成的每一組再 +1）。1 次不加、3 次 +1（使用者確認），其他第一次遇到時問使用者。

import {
  N, EMPTY, UNKNOWN, OTHER, HEAL_EGG, DEFAULT_FOX, GOLD, MAX_LEVEL,
  isMatchable, lineageOf, levelOf,
} from './types.js';

export const DEFAULT_PARAMS = {
  depth: 6,            // 最多往後看幾步
  timeMs: 1500,        // 每次最多想多久（毫秒）：一層一層加深，時間到就用算完的最深那層
  beam: 12,            // 往後每一層只展開最好的幾個（越後面越少，見 beamAt）
  rootBeam: 20,        // 看 3 步以上時，第一步只深入算前幾名
  // 往後每一層只展開前幾名時怎麼排（見 bestValue）：'leaf' = 這一步騰出的格子照走到最後才算的折扣算（路線的分數本來就是這樣算）。
  // 以前照下一步就算（'next'）：丟道具馬上騰出 1 格，排名比白換一步高 0.15 分（−0.7 + 0.85），
  // 錄影的 25 個盤面每層前 12 名平均 8.3 個是丟道具、只有 0.5 個是沒合成的交換（鋪路、之後才合成的走法幾乎排不進去），
  // 看越多步越常規劃成一連串丟道具；往上消除治療蛋又多了幾個這種選項。改了之後同樣 25 個盤面往後看 6 步，
  // 找到的最好路線 18 個分數比較高、4 個比較低（平均 +0.5 分）。模擬（丟道具中間、16 局、20 天）見 README
  beamKey: 'leaf',
  discount: 0.85,      // 越後面的步驟越不確定（會有新道具掉下來）
  // 額外步數：合成數量每多 1 個（超過 3 個的部分）給的步數，依被合成的道具等級
  ex0: 1, ex1: 3, ex2: 9, ex3: 27, // 使用者確認（一級是前一級的 3 倍）
  // 連鎖 k 次（一次行動合成了 k 組，自己那次算第 1 組）給的步數；6 = 6 次以上
  // 2 次 0（錄影兩次都是 0，使用者確認）、3 次 1（使用者確認）；4、5、6 次以上是猜的，第一次遇到時問
  chain2: 0, chain3: 1, chain4: 1, chain5: 1, chain6: 2,
  // 點開寶箱給的步數（使用者回報）
  chest1: 2, chest2: 10, chest3: 50, chest4: 250,
  chestMerge: 0.7,     // 寶箱留著湊 3 個合成高一級的把握（0 = 只算點開給的步數）
  // 分數就是「多賺幾步」（使用者選了只看步數）。下面只有兩個很小的平手參考：
  wStep: 1,            // 1 步 = 1 分
  wMerge: 0.07,        // 合成本身（步數一樣時，先合成比較好）
  wGrowth: 1,          // 不管等級
  wPair: 0.08,         // 盤面潛力：相鄰同種道具（之後比較容易合成多個）
  // 合成、點開寶箱空出來的格子會掉新道具（無法預知，搜尋裡當作不會合成）。新道具之後會帶來合成的機會，
  // 所以路線走完時盤面上每多 1 格新道具，算它值 wFresh 步。用模擬遊戲（新道具照錄影的比例隨機掉）找出來的：
  // 往後看 4 步、連續玩 10 天（24 局）每天平均走 0 → 11.9 步、0.7 → 20.0、1 → 19.0、1.5 → 18.7、2 → 18.2；
  // 往後看 6 步（8 局）0 → 19.4、0.7 → 22.4、1 → 25.8；連續玩 30 天 0 → 9.2、1 → 13.5。
  // 沒有這一項時，只合 3 個（不給步數）看起來沒用，建議會一直花好幾步準備湊 4 個以上，盤面越來越塞（後面空間太少）。
  wFresh: 1,
  chestHold: 0.9,      // 寶箱一做出來就先算它 9 成的價值（點開才拿到剩下的）
  // 補血、雪靈狐放守衛處要花 1 步、不給步數：不算進建議，另外提醒（見 careActions）
  wHeal: 0,            // 補 1 滴血的價值（缺越多越高）；0 = 不建議
  wGuard: 0,           // 雪靈狐放上守衛處的價值；0 = 不建議
  wHeartKeep: 0,       // 缺血時消耗治療蛋的懲罰（每顆）
  // 走回最近走過的盤面（例如把剛剛的交換換回來，等於白走兩步）：要比別的走法多這麼多分才建議
  undoPenalty: 0.3,
  // 照著上一個建議走了（沒合成，盤面跟預計的一樣）：原路線的下一步排名時加這麼多分，
  // 別的路線要明顯比較好才換，免得每一步都換方向、準備好的又不用
  followBonus: 0.3,
  // 一定照一開始的路線走到第一次掉新道具（合成、丟道具、點寶箱）為止：盤面跟預計的一樣時不換路線（見 routeOf）。
  // false = 只加 followBonus（別的路線明顯比較好就換）。模擬（往後看 6 步、丟道具中間、10 天、16 局）：
  // true 每天平均走 13.96 步、false 16.30 步（−2.34 ± 1.00，16 局裡 10 局比較少）：照著走一步後重新算，
  // 多看到一步、第一步也搜得比較廣，常常找到更好的路線。使用者要一定照原路線走，所以預設 true
  lockRoute: true,
  foxCode: DEFAULT_FOX,
  // 丟道具（最左、最右一直行和最下排往外丟，扣 1 步）：discardMode 決定多常丟（見 DISCARD_MODES）。
  // 丟掉的道具本身也有價值（之後可能合成），所以每丟 1 個扣這麼多分；不能再合成的 Lv4 不扣。
  discardMode: 'mid',
  // 火、水、草、心 Lv4 每種至少留幾隻（後期關卡會用到）：多出來的才建議丟
  keepL4_0: 0, keepL4_1: 0, keepL4_2: 0, keepL4_3: 0,
  // 現在想做哪一種 Lv4（使用者一次選一種：0 火、1 水、2 草、3 心；null = 沒有，只看步數）。
  // 那一系的 Lv0–3 不丟，盤面上的每一隻都算「做 Lv4 的材料」的分數（見 goalLevelValue）：
  // 3 隻合成高一級分數會變多，所以會主動往上合；同等級的靠得越近也加分（goalNear），散開的才會湊到一起
  goal: null,
  // 做出 1 隻想要的 Lv4 算幾分（1 步 = 1 分）。模擬（丟道具中間、16 局）做出心 Lv4 平均要幾天、每天走幾步：
  // 往後看 4 步：不選 12.7 步（40 天內 2/16 局做出來）、只是不丟 17.6 天 11.1 步；10 → 14.8 天 11.6 步、30 → 14.2 天 11.6 步、
  //   100 → 15.7 天 9.6 步、300 → 17.7 天 8.2 步（太大的話為了往上合少賺步數，每天走得少、掉下來的新道具也少，材料反而來得慢）
  // 往後看 6 步：不選 15.0 步（20 天內 0/16 局）；3 → 19.1 天 11.2 步、10 → 17.2 天 11.3 步、30 → 16.5 天 10.7 步、100 → 16.1 天 9.9 步
  //   （比往後看 4 步慢 1.7 ± 0.9 天：同樣的盤面跟新道具 48 局裡 29 局比較慢）
  // 試過一次合 4 隻以上時再扣浪費的材料（每顆蛋 1 分、2.5 分）：每天少走 2.3、3.4 步，反而慢 0.8、1.9 天，沒有用
  goalValue: 30,
  goalQ: 0.7,          // 每低一級，3 隻的分數是高一級的幾成（< 1 才會想往上合）
  goalNear: 0.1,       // 同等級兩隻靠近的分數（× 那個等級的分數，相鄰 1 倍、距離 d 是 1/d 倍）
};

// 丟掉 1 個道具扣幾分（越小越常丟）。用模擬遊戲（使用者確認的額外步數、16 局）比較每天平均走幾步：
// 往後看 4 步連續玩 30 天：不丟 9.6；1 → 11.4、0.7 → 15.2、0.5 → 22.2（天黑時盤上的 Lv3：3.9 → 4.6、3.7、0.7）
// 往後看 6 步玩 10 天：不丟 13.6；1 → 16.3、0.7 → 16.3、0.5 → 21.1、0.3 → 37.8（每天丟 0.5、1.7、3.7、9.4 個；
// Lv3：6.0 → 4.7、2.2、1.3、0.4）。0.3 有 35/160 天走到模擬的上限 80 步，實際可能更多
export const DISCARD_MODES = { safe: 1, mid: 0.7, bold: 0.5, max: 0.3 };
export const discardPenalty = (P) => (P.discardMode === 'off' ? null : DISCARD_MODES[P.discardMode] ?? DISCARD_MODES.mid);

// 可以丟道具的格子：最左一直行、最右一直行、最下排
export const DISCARD_CELLS = [];
for (let i = 0; i < N * N; i++) if (i % N === 0 || i % N === N - 1 || i >= N * (N - 1)) DISCARD_CELLS.push(i);

// 不能再合成的靈獸（Lv4，寶箱除外）
export const isDeadSpirit = (c) => c >= 0 && c < 25 && levelOf(c) === MAX_LEVEL && lineageOf(c) !== GOLD;

// 現在想做的 Lv4 是哪一系（0–3），沒有的話 −1（設定頁存的是字串 '0'–'3'，'off' = 沒有）
export function goalLineage(P) {
  const g = P ? P.goal : null;
  if (g == null || g === '' || typeof g === 'boolean') return -1;
  const n = Number(g);
  return Number.isInteger(n) && n >= 0 && n < GOLD ? n : -1;
}

// 想做的那一系 Lv L 的道具算幾分：goalValue × (goalQ / 3)^(4 − L)。
// 例：30、0.7 → Lv0 0.09、Lv1 0.38、Lv2 1.63、Lv3 7、Lv4 30；3 隻 Lv3 合成 Lv4 +9 分、3 隻 Lv2 合成 Lv3 +2.1 分
export function goalLevelValue(L, P) {
  const q = Math.min(1, Math.max(0, Number(P.goalQ) || 0));
  return (Number(P.goalValue) || 0) * Math.pow(q / 3, MAX_LEVEL - L);
}

// 想做的那一系還能往上合的（Lv0–3）
const isGoalPiece = (c, gl) => gl >= 0 && lineageOf(c) === gl && levelOf(c) < MAX_LEVEL;

// 這次行動讓「做 Lv4 的材料」的分數改變多少：合成 +（高一級的分數 − 用掉的），用掉（丟掉、補血、放守衛處）−
function goalDelta(merges, used, P) {
  const gl = goalLineage(P);
  if (gl < 0) return 0;
  let v = 0;
  if (isGoalPiece(used, gl)) v -= goalLevelValue(levelOf(used), P);
  for (const m of merges) {
    if (lineageOf(m.code) === gl) v += goalLevelValue(levelOf(m.result), P) - m.n * goalLevelValue(levelOf(m.code), P);
  }
  return v;
}

// 想做的那一系同等級的兩隻靠得越近越好（之後才湊得成 3 隻一排）：每一對加 goalNear × 那個等級的分數 ÷ 距離
// （距離 = 橫的格數 + 直的格數，相鄰 = 1）。搜尋時每個盤面都要算，所以用先配好的陣列
const NEAR_POS = new Int8Array(MAX_LEVEL * N * N), NEAR_CNT = new Int8Array(MAX_LEVEL);
function goalNearValue(b, P) {
  const gl = goalLineage(P), w = Number(P.goalNear) || 0;
  if (gl < 0 || w <= 0) return 0;
  const base = gl * 5;
  NEAR_CNT.fill(0);
  for (let i = 0; i < N * N; i++) {
    const L = b[i] - base;
    if (L >= 0 && L < MAX_LEVEL) NEAR_POS[L * N * N + NEAR_CNT[L]++] = i;
  }
  let p = 0;
  for (let L = 0; L < MAX_LEVEL; L++) {
    const n = NEAR_CNT[L];
    if (n < 2) continue;
    const wl = w * goalLevelValue(L, P), o = L * N * N;
    for (let x = 0; x < n; x++) {
      const i = NEAR_POS[o + x], rx = Math.floor(i / N), cx = i % N;
      for (let y = x + 1; y < n; y++) {
        const j = NEAR_POS[o + y];
        p += wl / (Math.abs(rx - Math.floor(j / N)) + Math.abs(cx - (j % N)));
      }
    }
  }
  return p;
}

// 往哪邊丟：最左一直行往左、最右一直行往右、最下排往下（角落兩邊都可以）
// 第 1 排的治療蛋可以往上拖到巢穴消除（滿血也可以；丟道具的建議裡當成丟道具，見 listActions 的 up）
export const isEggLift = (code, i) => code === HEAL_EGG && i >= 0 && i < N;

export function discardSides(i) {
  const c = i % N, r = Math.floor(i / N), s = [];
  if (c === 0) s.push('左');
  if (c === N - 1) s.push('右');
  if (r === N - 1) s.push('下');
  return s;
}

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

// 掉落湊成的合成（連鎖、丟道具或點寶箱後掉下來湊成的，不是自己交換那格）結果放哪一格：
// - 橫的一排放最左邊那格；直的一排放最上面那格（使用者說的）。
// - L 形、T 形（橫的跟直的連在一起）放在交叉那格（使用者的錄影：A3–A6 + A4–C4 的橘蛋 → 火團在 A4；
//   F2–F4 + D3–F3 的水滴 → 水殼在 F3）。交叉不只一格時（很少見）取最上面、再來最左邊的那格。
// 放好後跟其他格子一起往下掉：直的那排都空出來了，所以結果會掉到那排最下面
// （錄影裡 A4 的火團掉到 A6、F3 的水殼掉到 F4）。
function pickAnchor(g) {
  const s = new Set(g);
  // i 所在的橫排（dc = 1）或直行（dr = 1）上連續幾格屬於這組
  const run = (i, dr, dc) => {
    const r = Math.floor(i / N), c = i % N;
    let n = 1;
    for (const d of [1, -1]) {
      for (let k = 1; ; k++) {
        const rr = r + d * dr * k, cc = c + d * dc * k;
        if (rr < 0 || rr >= N || cc < 0 || cc >= N || !s.has(rr * N + cc)) break;
        n++;
      }
    }
    return n;
  };
  let cross = -1;
  for (const i of g) if ((cross < 0 || i < cross) && run(i, 0, 1) >= 3 && run(i, 1, 0) >= 3) cross = i;
  // 沒有交叉 = 只有一排：最小的格子就是橫的最左邊、直的最上面
  return cross >= 0 ? cross : Math.min(...g);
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

export function perExtra(L, P) {
  const v = L === 0 ? P.ex0 : L === 1 ? P.ex1 : L === 2 ? P.ex2 : L === 3 ? P.ex3 : 0;
  return +v || 0;
}

// 合成 n 個（等級看被合成的道具）給的額外步數；只合 3 個不給
export function extraFor(code, n, P) {
  return n > 3 ? (n - 3) * perExtra(levelOf(code), P) : 0;
}

export const CHAIN_MAX = 6;
export const chainKey = (k) => 'chain' + Math.min(CHAIN_MAX, k);

// 一次行動的連鎖次數：一共合成了幾組（同時合成兩組算 2 次，掉落後又合成的每組再 +1）
export function chainCount(merges) {
  return merges ? merges.length : 0;
}

// 連鎖 k 次給的步數（自己那次算第 1 次）
export function chainBonus(k, P) {
  if (k < 2) return 0;
  return +P[chainKey(k)] || 0;
}

export const isChest = (c) => lineageOf(c) === GOLD && levelOf(c) >= 1;

function chestRewardL(L, P) {
  const v = L === 1 ? P.chest1 : L === 2 ? P.chest2 : L === 3 ? P.chest3 : L === 4 ? P.chest4 : undefined;
  return v != null && Number.isFinite(+v) ? +v : 2 * L;
}

// 點開寶箱給的步數
export function chestReward(code, P) {
  return chestRewardL(levelOf(code), P);
}

// 寶箱留在盤面上值幾步：點開給的步數，或留著湊 3 個合成高一級（乘上把握），取大的。
// 例：Lv1 2、Lv2 10、Lv3 50、Lv4 250，把握 0.7 → Lv3 值 58、Lv2 值 13.6、Lv1 值 3.2。
export function chestValue(code, P) {
  const L = levelOf(code);
  const q = Math.min(1, Math.max(0, Number(P.chestMerge) || 0));
  let v = chestRewardL(MAX_LEVEL, P);
  for (let l = MAX_LEVEL - 1; l >= L; l--) v = Math.max(chestRewardL(l, P), (q * v) / 3);
  return v;
}

// 這次行動讓盤面上寶箱「先算進去的價值」改變多少（做出寶箱 +、用掉或點開寶箱 −）
function chestHoldDelta(merges, openedCode, P) {
  let v = 0;
  if (openedCode != null) v -= chestValue(openedCode, P);
  for (const m of merges) {
    if (isChest(m.result)) v += chestValue(m.result, P);
    if (isChest(m.code)) v -= chestValue(m.code, P) * m.n;
  }
  return v * P.wStep * P.chestHold;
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
      const ex = extraFor(code, g.length, P);
      extra += ex;
      merges.push({ code, result: code + 1, n: g.length, wave, anchor, cells: g, extra: ex });
      for (const i of g) b[i] = EMPTY;
      b[anchor] = code + 1;
    }
    gravity(b);
  }
  const chain = chainBonus(chainCount(merges), P);
  extra += chain;
  return { board: b, extra, merges, chain };
}

// 交換後這一格有沒有連成 3 個（盤面本來是穩定的才可以只看這兩格）
function lineAt(b, i) {
  const v = b[i];
  if (!isMatchable(v)) return false;
  const r = Math.floor(i / N), c = i % N;
  let n = 1;
  for (let x = c - 1; x >= 0 && b[r * N + x] === v; x--) n++;
  for (let x = c + 1; x < N && b[r * N + x] === v; x++) n++;
  if (n >= 3) return true;
  n = 1;
  for (let y = r - 1; y >= 0 && b[y * N + c] === v; y--) n++;
  for (let y = r + 1; y < N && b[y * N + c] === v; y++) n++;
  return n >= 3;
}

// ---------- 行動 ----------

// withChests：是否列出「點開寶箱」（不扣步數）。搜尋樹裡面不展開它，只在第一步考慮。
export function listActions(b, ctx, P, withChests = false) {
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
  if (withChests) for (let i = 0; i < N * N; i++) if (isChest(b[i])) acts.push({ type: 'chest', a: i });
  // 丟道具：寶箱不丟（點開不扣步數還給步數）；看不清楚、其他的不丟；Lv4 每種留夠 keepL4_* 隻，多的才丟；
  // 現在想做的那一系（P.goal）Lv0–3 不丟。P.discardAny：認上一步用，什麼都算（使用者可能自己丟了留著的 Lv4）
  if (P.discardAny || discardPenalty(P) != null) {
    let l4 = null;
    const gl = goalLineage(P);
    for (const i of DISCARD_CELLS) {
      const v = b[i];
      if (v < 0 || v === OTHER || isChest(v)) continue;
      if (isGoalPiece(v, gl) && !P.discardAny) continue;
      if (isDeadSpirit(v) && !P.discardAny) {
        if (!l4) { l4 = [0, 0, 0, 0]; for (let k = 0; k < N * N; k++) if (isDeadSpirit(b[k])) l4[lineageOf(b[k])]++; }
        if (l4[lineageOf(v)] <= (Number(P['keepL4_' + lineageOf(v)]) || 0)) continue;
      }
      acts.push(v === HEAL_EGG && i < N ? { type: 'discard', a: i, up: true } : { type: 'discard', a: i });
    }
    // 第 1 排的治療蛋：滿血也可以拖上去巢穴消除（扣 1 步、那格補 1 個新道具，跟丟道具一樣算；缺血的話順便補 1 滴）。
    // up：往上消除（A1、F1 在上面的最左、最右一直行裡已經有了，也是往上）
    // P.eggLift = false：不考慮（模擬比較用）
    if (P.eggLift !== false && (P.discardAny || !isGoalPiece(HEAL_EGG, gl))) {
      for (let c = 1; c < N - 1; c++) if (b[c] === HEAL_EGG) acts.push({ type: 'discard', a: c, up: true });
    }
  }
  return acts;
}

// 搜尋時考慮的行動：補血、放守衛處只有在給了價值時才考慮（預設只看步數，不考慮）
function searchActions(b, ctx, P, withChests = false) {
  const acts = listActions(b, ctx, P, withChests);
  if (P.wHeal > 0 && P.wGuard > 0) return acts;
  return acts.filter((a) => (a.type !== 'heal' || P.wHeal > 0) && (a.type !== 'guard' || P.wGuard > 0));
}

// 現在可以補血、放守衛處的行動（給提醒用，不影響建議）
export function careActions(b, ctx, P) {
  return listActions(b, makeCtx(ctx), { ...DEFAULT_PARAMS, ...P }).filter((a) => a.type === 'heal' || a.type === 'guard');
}

export const actionCost = (act) => (act.type === 'chest' ? 0 : 1);
export const actionKey = (act) => act.type + ':' + act.a + ':' + (act.b ?? act.side ?? '');

function countCode(b, code) {
  let n = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === code) n++;
  return n;
}

export function mergeValue(resultCode, P) {
  // 寶箱的價值另外算（見 chestHoldValue），這裡只算靈獸
  if (lineageOf(resultCode) === GOLD) return 0;
  const L = levelOf(resultCode);
  return P.wMerge * Math.pow(P.wGrowth, L - 1);
}

// 套用一個行動，回傳新盤面、得分與說明資料。
// stable：盤面本來沒有待合成的三連（搜尋樹裡都是），沒連成三個的交換就不用跑完整的合成流程
export function applyAction(b, act, ctx, P, stable = false) {
  const nb = Int8Array.from(b);
  const nctx = { ...ctx };
  let gain = 0;
  let swapped = null;
  let opened = 0;     // 點開的寶箱給的步數
  let openedCode = null;
  let used = UNKNOWN; // 補血、放守衛處、丟掉用掉的道具（想做 Lv4 的那一系的話扣分，見 goalDelta）
  if (act.type !== 'swap' && act.type !== 'chest') used = b[act.a];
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
  } else if (act.type === 'chest') {
    openedCode = b[act.a];
    opened = chestReward(openedCode, P);
    nb[act.a] = EMPTY;
  } else if (act.type === 'discard') {
    // 丟掉的道具本身的價值（之後可能合成）；Lv4 不能再合成，不扣
    if (!isDeadSpirit(b[act.a])) gain -= discardPenalty(P) ?? DISCARD_MODES.safe;
    // 第 1 排的治療蛋是往上拖到巢穴消除：缺血的話也補 1 滴
    if (isEggLift(b[act.a], act.a)) nctx.hp = Math.min(ctx.maxHp, ctx.hp + 1);
    nb[act.a] = EMPTY;
  }
  if (act.type !== 'swap') gravity(nb);

  if (stable && swapped && !lineAt(nb, act.a) && !lineAt(nb, act.b)) {
    if (nctx.stepsLeft != null) nctx.stepsLeft -= 1;
    return { board: nb, ctx: nctx, gain: 0, steps: 0, extra: 0, merges: [], opened: 0, chain: 0, freed: 0 };
  }
  const heartsBefore = countCode(nb, HEAL_EGG);
  const res = resolve(nb, swapped, P);
  for (const m of res.merges) gain += mergeValue(m.result, P);
  // 想做的 Lv4：材料的分數變化（不算進顯示的步數）
  gain += goalDelta(res.merges, used, P);
  const extra = res.extra + opened;
  // 寶箱：做出來時先記 9 成價值，點開時拿到步數、扣回那 9 成
  const hold = chestHoldDelta(res.merges, openedCode, P);
  gain += extra * P.wStep + hold;
  // 這一步預計多賺幾步（寶箱照留著的價值算；不含平手參考的小分數），顯示用
  const steps = extra + (P.wStep > 0 ? hold / P.wStep : 0);

  // 缺血時把治療蛋拿去合成：只懲罰「害你不夠補血」的部分
  const missing = nctx.maxHp - nctx.hp;
  if (missing > 0) {
    const heartsAfter = countCode(res.board, HEAL_EGG);
    const short = (h) => Math.max(0, missing - h);
    gain -= P.wHeartKeep * (short(heartsAfter) - short(heartsBefore));
  }
  if (nctx.stepsLeft != null) nctx.stepsLeft = nctx.stepsLeft - actionCost(act) + extra;
  // 騰出幾格（會掉幾個新道具）：每組合成 n 個留下 1 個；點開寶箱、補血、放守衛處、丟道具各空出 1 格
  let freed = act.type === 'swap' ? 0 : 1;
  for (const m of res.merges) freed += m.n - 1;
  return { board: res.board, ctx: nctx, gain, steps, extra, merges: res.merges, opened, chain: res.chain, freed };
}

// 盤面潛力：相鄰或隔一格的同種道具越多，下一步越容易合成；雪靈狐越接近空的守衛處越好
export function potential(b, ctx, P) {
  let p = 0;
  if (P.wFresh) {
    // UNKNOWN = 這條路線上合成、點寶箱後新掉下來的格子；一開始就看不清楚的格子（ctx.fresh0 個）不算
    let u = 0;
    for (let i = 0; i < b.length; i++) if (b[i] === UNKNOWN) u++;
    p += P.wFresh * Math.max(0, u - (ctx.fresh0 || 0));
  }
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
  if (P.goal != null) p += goalNearValue(b, P);
  return p;
}

// ---------- 搜尋 ----------
// 一層一層加深（先看 1 步、2 步……），每層展開的數量越後面越少；時間到就停在算完的最深那層。

const TIMEOUT = { timeout: true };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// 第 lv 步（第一步之後）每個盤面只展開最好的幾個
function beamAt(lv, P) {
  return Math.max(2, Math.round((+P.beam || 12) * Math.pow(0.6, lv - 1)));
}

function boardKey(b, ctx, d) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i] + 48);
  return s + d + '|' + ctx.hp + (ctx.guardL ? 1 : 0) + (ctx.guardR ? 1 : 0) + '|' + ctx.stepsLeft;
}

// 步數用完時先點開哪個寶箱（少賺最少的那個）
function rescueChest(b, P) {
  let best = -1, bestG = -Infinity;
  for (let i = 0; i < N * N; i++) {
    if (!isChest(b[i])) continue;
    const g = chestReward(b[i], P) - P.chestHold * chestValue(b[i], P);
    if (g > bestG) { bestG = g; best = i; }
  }
  return best;
}

// lv：這是第一步之後的第幾步（1 起算）。st：{tt, deadline, nodes}
// 回傳 v：排名用的分數（含平手參考的小分數）；s：這條路線預計多賺幾步（一樣打折，不含盤面潛力）
function bestValue(b, ctx, d, P, lv, st) {
  if (d <= 0) return { v: potential(b, ctx, P), s: 0, plan: [] };
  if (ctx.stepsLeft != null && ctx.stepsLeft <= 0) {
    // 步數歸零就天黑。之後的步驟裡如果還有寶箱，代表可以在那之前點開（下一次計算時會提醒）；
    // 但緊接在第一步之後就沒步數的話來不及了。
    const i = lv >= 2 ? rescueChest(b, P) : -1;
    if (i < 0) return { v: potential(b, ctx, P), s: 0, plan: [] };
    const a = { type: 'chest', a: i };
    const r = applyAction(b, a, ctx, P);
    if (r.ctx.stepsLeft <= 0) return { v: r.gain + potential(r.board, r.ctx, P), s: r.steps, plan: [{ a, r }] };
    const sub = bestValue(r.board, r.ctx, d, P, lv, st);
    return { v: r.gain + sub.v, s: r.steps + sub.s, plan: [{ a, r }, ...sub.plan] };
  }
  if ((++st.nodes & 127) === 0 && now() > st.deadline) throw TIMEOUT;
  const key = d >= 2 ? boardKey(b, ctx, d) : null;
  if (key && st.tt.has(key)) return st.tt.get(key);
  const acts = searchActions(b, ctx, P);
  let best;
  if (d === 1) {
    best = { v: potential(b, ctx, P) * 0.5, s: 0, plan: [] }; // 什麼都不做的保底（避免負分亂走）
    for (const a of acts) {
      const r = applyAction(b, a, ctx, P, true);
      const v = r.gain + P.discount * potential(r.board, r.ctx, P);
      if (v > best.v) best = { v, s: r.steps, plan: [{ a, r }] };
    }
  } else {
    // 排前幾名用的分數：這一步騰出的格子（新道具）走到最後（d 步後）才算進路線的分數，照那時的折扣算，不是下一步就算
    // （P.beamKey = 'next' 是以前的算法：丟道具會排在鋪路的交換前面，見 DEFAULT_PARAMS.beamKey）
    const late = P.beamKey === 'leaf' && P.wFresh ? P.wFresh * (P.discount - Math.pow(P.discount, d)) : 0;
    const kids = acts.map((a) => {
      const r = applyAction(b, a, ctx, P, true);
      const fr = late ? Math.max(0, countCode(r.board, UNKNOWN) - (r.ctx.fresh0 || 0)) : 0;
      return { a, r, key: r.gain + P.discount * potential(r.board, r.ctx, P) - late * fr };
    });
    kids.sort((x, y) => y.key - x.key);
    const top = kids.slice(0, beamAt(lv, P));
    best = { v: -Infinity, s: 0, plan: [] };
    for (const k of top) {
      const sub = bestValue(k.r.board, k.r.ctx, d - 1, P, lv + 1, st);
      const v = k.r.gain + P.discount * sub.v;
      if (v > best.v) best = { v, s: k.r.steps + P.discount * sub.s, plan: [k, ...sub.plan] };
    }
    if (!top.length) best = { v: potential(b, ctx, P), s: 0, plan: [] };
  }
  if (key) st.tt.set(key, best);
  return best;
}

// 照一開始的路線：先照路線把剩下的步驟（forced，到掉新道具為止）走完，之後才自由搜尋。
// 回傳的格式跟 bestValue 一樣
function forcedValue(b, ctx, forced, d, P, lv, st) {
  if (!forced.length || d <= 0 || (ctx.stepsLeft != null && ctx.stepsLeft <= 0)) return bestValue(b, ctx, d, P, lv, st);
  const a = forced[0];
  const r = applyAction(b, a, ctx, P, true);
  const free = actionCost(a) === 0;
  const f = free ? 1 : P.discount;
  const sub = forcedValue(r.board, r.ctx, forced.slice(1), free ? d : d - 1, P, lv + 1, st);
  return { v: r.gain + f * sub.v, s: r.steps + f * sub.s, plan: [{ a, r }, ...sub.plan] };
}

// 這一步之後會掉新道具嗎（合成、丟道具、點寶箱、補血、放守衛處都會空出格子）：之後的盤面就無法預知
export const dropsNew = (x) => x.merges.length > 0 || x.action.type !== 'swap';

// 建議 r（solve 的一個結果）照著走的話，之後每個可以預知的盤面和那時路線的下一步，給下一次 solve 的 ctx.follow 用。
// 路線（r 的第一步 + r.plan）在第一次掉新道具之前，盤面完全可以預知：每個預知的盤面記下路線的下一步（next）、
// 再之後到掉新道具為止的步驟（then）和這是路線的第幾步（lock.pos，第一步 = 0；lock.len = 掉新道具那一步）。
// 第一步就會掉新道具：不用記（之後重新算）。往後看的步數內都沒掉新道具：只記下一步、不鎖（排名加 followBonus）。
// id：這條路線的編號（app 自己給）
export function routeOf(r, id = 0) {
  if (!r || !r.after || !r.plan) return [];
  const steps = [r, ...r.plan];
  const ev = steps.findIndex(dropsNew);
  if (ev === 0) return [];
  if (ev < 0) return r.plan.length ? [{ id, board: Array.from(r.after).join(','), next: actionKey(r.plan[0].action) }] : [];
  const out = [];
  let board = r.after;
  for (let i = 1; i <= ev; i++) {
    if (!board) break;
    out.push({
      id, board: Array.from(board).join(','), next: actionKey(steps[i].action),
      then: steps.slice(i + 1, ev + 1).map((x) => x.action), lock: { pos: i, len: ev },
    });
    board = steps[i].after;
  }
  return out;
}

// app 記住看過的路線（照著走的話預計的盤面，見 routeOf）：follow 是之前記的項目（新的在後面），
// r 是現在顯示的建議、id 是給它的新編號。回傳 {follow, active：正在看的路線編號}。
// r 本身就是照一開始的路線走的（lock）：路線已經記著了，不要用重新算的路線蓋掉，只丟掉已經走過的那幾步
export const FOLLOW_MAX = 40;
export function keepRoute(follow, r, id, max = FOLLOW_MAX) {
  if (!r) return { follow, active: null };
  if (r.lock) {
    const L = r.lock;
    return { follow: follow.filter((e) => !(e.id === L.id && e.lock && e.lock.pos < L.pos)), active: L.id };
  }
  const ents = routeOf(r, id);
  if (!ents.length) return { follow, active: null };
  // 同一條路線記過了（例如點了兩次同一個選擇、同一個盤面又算一次）：換成新的
  const f0 = ents[0];
  const same = new Set(follow.filter((e) => e.board === f0.board && e.next === f0.next).map((e) => e.id));
  const out = follow.filter((e) => !same.has(e.id)).concat(ents);
  while (out.length > max) {
    const i = out.findIndex((e) => e.id !== id);
    if (i < 0) break;
    out.splice(i, 1);
  }
  return { follow: out, active: id };
}

// 給 solve 的 ctx.follow：正在看的路線排第一，其他的越新越前面
export function followOrder(follow, active) {
  return [...follow.filter((e) => e.id === active), ...follow.filter((e) => e.id !== active).reverse()];
}

// 兩個盤面一樣嗎：只比兩邊都看得清楚的格子（UNKNOWN 跳過），而且要有夠多格可以比
const SAME_MIN_KNOWN = 24;
export function sameBoard(a, b) {
  let n = 0;
  for (let i = 0; i < N * N; i++) {
    const p = a[i], q = b[i];
    if (p < 0 || q < 0) continue;
    if (p !== q) return false;
    n++;
  }
  return n >= SAME_MIN_KNOWN;
}

// 好幾個執行緒各算一部分（P.part）的結果合起來：同一個走法取看得最深、分數最高的那份
export function mergeParts(lists) {
  const best = new Map();
  for (const list of lists) for (const r of list) {
    const k = actionKey(r.action), o = best.get(k);
    if (!o || r.depth > o.depth || (r.depth === o.depth && r.rank > o.rank)) best.set(k, r);
  }
  return [...best.values()].sort(byRank);
}

// 分數一樣時照產生的順序排：一個或好幾個執行緒算，順序都一樣
const byRank = (x, y) => (y.rank - x.rank) || (x.ord - y.ord);
// 照一開始的路線（lock）的下一步排名加這麼多：一定排第一
const LOCK_BONUS = 1e6;

// 路線的第一步是沒合成的交換，之後第一次掉新道具的是丟道具（中間都是沒合成的交換）：回傳那個丟道具在 plan 裡的位置，不是的話 −1
function delayedDiscard(k) {
  if (k.a.type !== 'swap' || k.r.merges.length) return -1;
  for (let j = 0; j < k.plan.length; j++) {
    const p = k.plan[j];
    if (p.a.type === 'swap' && !p.r.merges.length) continue;
    return p.a.type === 'discard' ? j : -1;
  }
  return -1;
}

// 丟道具扣的分越後面打越多折，所以「先白換幾步、最後才丟」常常排在「直接丟」前面（例如盤面上沒什麼好合成、
// 只有往上消除治療蛋有用時，建議先換兩下沒用的）。照路線走的話前面那幾步就白走了。
// 直接丟的分數只差在扣分少打的那些折以內（白換的那幾步其實沒用）：改成先丟，排在那條路線前面一點
function promoteDiscards(roots, D, P, rankOf) {
  for (const k of roots) k.promo = 0;
  for (const k of roots) {
    if (k.depth !== D || k.lock || k.follow) continue;
    const j = delayedDiscard(k);
    if (j < 0) continue;
    const act = k.plan[j].a, before = j === 0 ? k.r.board : k.plan[j - 1].r.board;
    const d = roots.find((x) => x !== k && x.depth === D && actionKey(x.a) === actionKey(act));
    if (!d || d.a.type !== 'discard') continue;
    const cost = isDeadSpirit(before[act.a]) ? 0 : (discardPenalty(P) ?? DISCARD_MODES.safe);
    const t = j + 2; // 那個丟道具是路線的第幾步
    const slack = cost * (1 - Math.pow(P.discount, t - 1)) + 1e-9;
    const gap = rankOf(k) - rankOf(d);
    if (gap <= slack) d.promo = Math.max(d.promo || 0, Math.max(0, gap) + 1e-6);
  }
}

// 主入口：回傳所有第一步行動依總分排序的結果。
// info（選填）會寫入 {depth: 實際看了幾步, ms}；onIter(results, depth) 每算完一層呼叫一次。
export function solve(board, ctxIn, paramsIn = {}, info = {}, onIter = null) {
  const P = { ...DEFAULT_PARAMS, ...paramsIn };
  const gl = goalLineage(P);
  P.goal = gl >= 0 ? gl : null; // 搜尋時每個盤面都看 P.goal，先換成數字或 null
  const ctx = makeCtx(ctxIn);
  const b = Int8Array.from(board);
  // ctxIn.follow：之前的建議照著走的話預計的盤面和路線的下一步（見 routeOf；排前面的優先）。
  // 現在的盤面就是其中一個（使用者照著走了）時，路線的下一步排名加 followBonus；有 lock 的（還沒走到掉新道具）
  // 一定排第一、之後也照原路線走（P.lockRoute = false 時只加 followBonus）
  const fws = (ctxIn && ctxIn.follow ? [].concat(ctxIn.follow) : [])
    .filter((fw) => fw && fw.next && fw.board)
    .map((fw) => ({ fw, want: Int8Array.from(String(fw.board).split(','), Number) }))
    .filter((x) => x.want.length === N * N && sameBoard(b, x.want));
  if (P.lockRoute !== false && fws.length && fws[0].fw.lock) {
    // 照著路線走，盤面完全可以預知：這次看不清楚的格子（手指按著、動畫還在跑）用預計的補上
    const w = fws[0].want;
    for (let i = 0; i < N * N; i++) if (b[i] === UNKNOWN && w[i] >= 0) b[i] = w[i];
  }
  ctx.fresh0 = countCode(b, UNKNOWN); // 一開始就看不清楚的格子：不算新道具（見 potential）
  const t0 = now();
  const budget = Math.max(50, Number(P.timeMs) || 0);
  const maxD = Math.max(1, Math.min(16, Math.round(Number(P.depth) || 1)));
  const stable = findGroups(b).length === 0;
  const roots = searchActions(b, ctx, P, true).map((a, ord) => {
    const r = applyAction(b, a, ctx, P, stable);
    const free = actionCost(a) === 0;
    return { a, r, free, ord, score: r.gain + (free ? 1 : P.discount) * potential(r.board, r.ctx, P), steps: r.steps, plan: [], depth: 1 };
  });
  // ctxIn.recent：最近走過的盤面（app 記的，代碼用逗號接起來）。沒合成的交換如果會回到其中一個盤面
  // （把剛剛的交換換回來、兩組交換輪流換……），等於白走，排名時扣分，避免來回換。
  // 看不清楚的格子不算差異（見 sameBoard）：換的時候有一兩格沒看清楚，也認得出是走回去
  const seen = (Array.isArray(ctxIn && ctxIn.recent) ? ctxIn.recent : [])
    .map((k) => Int8Array.from(String(k).split(','), Number))
    .filter((r) => r.length === N * N);
  for (const k of roots) {
    k.undo = seen.length > 0 && k.a.type === 'swap' && !k.r.merges.length && seen.some((r) => sameBoard(k.r.board, r));
  }
  const pen = Number(P.undoPenalty) || 0;
  // 盤面一樣的預計盤面裡，第一個下一步還能走的（例如設定改成不丟道具，路線的丟道具就不能走了）
  for (const { fw, want } of fws) {
    if (!sameBoard(b, want)) continue;
    const k = roots.find((x) => actionKey(x.a) === fw.next);
    if (!k) continue;
    k.follow = true;
    if (fw.lock && P.lockRoute !== false) {
      k.lock = { id: fw.id ?? 0, pos: fw.lock.pos, len: fw.lock.len };
      k.forced = Array.isArray(fw.then) ? fw.then : [];
    }
    break;
  }
  const keep = Number(P.followBonus) || 0;
  const baseRank = (k) => k.score - (k.undo ? pen : 0) + (k.lock ? LOCK_BONUS : k.follow ? keep : 0);
  const rank = (k) => baseRank(k) + (k.promo || 0);
  const byRoot = (x, y) => (rank(y) - rank(x)) || (x.ord - y.ord);
  // P.part = {i, n}：分給 n 個背景執行緒同時算時，這個執行緒負責第一步排名的第 i、i+n、i+2n… 個
  // （好的第一步平均分到每個執行緒），每個執行緒深入算的名額也分成 n 份
  const part = P.part && P.part.n > 1 ? P.part : { i: 0, n: 1 };
  roots.sort(byRoot);
  // 之後分數一樣時照這個順序（只看一步的排名）排，跟以前一樣，也跟分幾個執行緒無關
  roots.forEach((k, idx) => { k.ord = idx; k.mine = idx % part.n === part.i; });
  const st = { tt: new Map(), deadline: Infinity, nodes: 0 };
  let reached = 1, lastTook = 0;
  const pack = () => roots
    .filter((k) => k.mine || k.depth > 1)
    .map((k) => ({
      action: k.a,
      gain: k.r.gain,
      extra: k.r.extra,
      opened: k.r.opened,
      chain: k.r.chain,
      merges: k.r.merges,
      freed: k.r.freed,
      follow: !!k.follow,
      lock: k.lock || null, // 照一開始的路線：{id, pos: 這是路線的第幾步（第一步 = 0）, len: 掉新道具的是第幾步}
      after: k.r.board,
      score: k.score,
      steps: k.steps,      // 這樣走（照預計的路線）預計多賺幾步，越後面打越多折
      depth: k.depth,
      plan: k.plan.map((p) => ({ action: p.a, gain: p.r.gain, extra: p.r.extra, opened: p.r.opened, chain: p.r.chain, merges: p.r.merges, freed: p.r.freed, after: p.r.board })),
      rank: rank(k),
      ord: k.ord,
    }))
    .sort(byRank);
  // P.lockOnly：照一開始的路線走、盤面跟預計的一樣時不重算，只把路線剩下的步驟（到掉新道具為止）走完，
  // 回傳只有這一個結果（沒有其他選擇）；沒有照路線走的話回傳 []（app 再照平常算）。
  // 步數快用完、盤面上有寶箱時不走這條（平常的計算會提醒在最後一步之前點開）
  if (P.lockOnly) {
    const k = roots.find((x) => x.lock);
    const cost = k ? [k.a, ...k.forced].filter((a) => actionCost(a) > 0).length : 0;
    const chestRisk = ctx.stepsLeft != null && ctx.stepsLeft <= cost + 1 && b.some((v) => isChest(v));
    if (!k || chestRisk) { info.depth = 0; info.ms = now() - t0; return []; }
    const sub = forcedValue(k.r.board, k.r.ctx, k.forced, k.free ? cost : cost - 1, P, 1, st);
    const f = k.free ? 1 : P.discount;
    k.score = k.r.gain + f * sub.v; k.plan = sub.plan; k.steps = k.r.steps + f * sub.s; k.depth = cost;
    for (const x of roots) x.mine = x === k;
    info.depth = cost; info.ms = now() - t0; info.locked = true;
    return pack().filter((x) => x.lock);
  }
  for (let D = 2; D <= maxD; D++) {
    const t = now();
    if (D >= 3) {
      // 下一層通常要多花好幾倍時間：估計來不及就不開始
      if (t - t0 + lastTook * 3 > budget) break;
      st.deadline = t0 + budget;
    }
    roots.sort(byRoot);
    // 點寶箱（不扣步數）一定深入算：步數快用完時，點開後能走多遠要看得到
    const nb = Math.max(1, Math.ceil((Math.max(1, +P.rootBeam || 20) - part.i) / part.n)); // 分完加起來剛好是 rootBeam，跟一個執行緒算的一樣多
    const mine = roots.filter((k) => k.mine);
    // 前幾名路線的下一步也一定深入算：交換常常可以調換順序，先白走一步再做的路線，
    // 跟直接做的路線一樣好；直接做的那個第一步要看得到（才會因為早合成、少打折而勝出）
    const inPlans = new Set();
    // （不是這個執行緒負責的也算：合併時同一個走法取看得最深的）
    if (D >= 3) for (const k of mine.slice(0, 5)) {
      if (k.plan.length) inPlans.add(actionKey(k.plan[0].a));
      const j = delayedDiscard(k);
      if (j > 0) inPlans.add(actionKey(k.plan[j].a)); // 白換之後才丟的那個丟道具（直接丟一樣好的話改成先丟，見 promoteDiscards）
    }
    const top = new Set(mine.slice(0, nb));
    const deep = D >= 3 ? roots.filter((k) => top.has(k) || (k.mine && (k.free || k.follow || k.lock)) || inPlans.has(actionKey(k.a))) : mine;
    const next = [];
    let changed = false;
    try {
      for (const k of deep) {
        // 點寶箱不扣步數：之後還能走滿同樣多步，也不打折。照一開始的路線的：先照路線走到掉新道具
        const sub = k.lock
          ? forcedValue(k.r.board, k.r.ctx, k.forced, k.free ? D : D - 1, P, 1, st)
          : bestValue(k.r.board, k.r.ctx, k.free ? D : D - 1, P, 1, st);
        const f = k.free ? 1 : P.discount;
        next.push([k, k.r.gain + f * sub.v, sub.plan, k.r.steps + f * sub.s]);
      }
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      break;
    }
    for (const [k, score, plan, steps] of next) {
      if (Math.abs(score - k.score) > 1e-9 || plan.length !== k.plan.length) changed = true;
      k.score = score; k.plan = plan; k.depth = D; k.steps = steps;
    }
    if (P.discardFirst !== false) promoteDiscards(roots, D, P, baseRank);
    reached = D;
    lastTook = now() - t;
    if (onIter) onIter(pack(), D);
    if (!changed && D >= 3) break; // 步數不夠走更遠，再深也一樣
  }
  info.depth = reached;
  info.ms = now() - t0;
  return pack();
}
