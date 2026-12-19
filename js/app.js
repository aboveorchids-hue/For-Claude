import {
  N, UNKNOWN, OTHER, LINEAGES, DEFAULT_FOX, ALL_CODES, MAX_LEVEL, HEAL_EGG,
  typeName, typeShort, typeColor, cellName, lineageOf, levelOf,
} from './types.js';
import { solve, mergeParts, findGroups, actionKey, isChest, chainCount, chestValue, careActions, isDeadSpirit, isEggLift, discardSides, keepRoute, followOrder, goalLineage, CHAIN_MAX, DEFAULT_PARAMS } from './solver.js';
import { detectMove, ruleFromObservation, predictExtra, STEP_KEYS, STEP_MAX } from './learn.js';
import { readCounter, labelGlyphs, stepRectFromBoard, glyphDistance, GLYPH_LEN } from './digits.js';
import {
  boardFeatureSets, augmentedFeatures, classify, cluster, packFeature, unpackFeature, FEAT_LEN,
  boardMedian, gainsFromMedian, lightingChange,
} from './vision.js';
import { VERSION, FILES } from './version.js';

const $ = (id) => document.getElementById(id);
const STORE = 'm3helper.v1';
const DATA_VER = 8;     // 儲存資料的版本（v2：寶箱步數上限放寬、連鎖改成依次數；v3：步數規則問一次就固定；v4：建議只看步數；v5：蛋、Lv2、Lv3 的步數確認了、可以丟道具；v6：照一開始的路線走到合成；v7：連鎖 2 次 0 步確認了；v8：可以選想做哪一種 Lv4）
const MAX_SAMPLES_PER_TYPE = 60;
const OBSOLETE_SETTINGS = ['extraMul', 'extraOffset', 'chestBonus', 'wChest', 'cascadeBonus'];
const MAX_DIGIT_SAMPLES = 12;          // 每個數字最多留幾筆字型樣本
// 一開始就確認過的步數規則：Lv1 每多 1 個 +3（錄影實測）；蛋 1、Lv2 9、Lv3 27、連鎖 3 次 +1、寶箱 2／10／50／250（使用者說的）；
// 連鎖 2 次 0（錄影兩次都是 0，使用者說設成確認過）
const DEFAULT_CONFIRMED = ['ex0', 'ex1', 'ex2', 'ex3', 'chain2', 'chain3', 'chest1', 'chest2', 'chest3', 'chest4'];
// v5、v7 才確認的規則（舊資料要補上）
const CONFIRMED_V5 = ['ex0', 'ex2', 'ex3'];
const CONFIRMED_V7 = ['chain2'];
const BOARD_MARGIN = 20; // 棋盤圖左邊、上面留給座標文字的寬度（CSS px）

const DEFAULT_SETTINGS = {
  ...DEFAULT_PARAMS,
  scanMs: 700,
  trackSteps: true,     // 自動追蹤剩餘步數；關掉時建議不管步數
  readSteps: true,
  dawnSteps: 5,
  maxDist: 0.25,
  unsureMargin: 1.12,
  showLabels: true,
  beep: true,           // 算完發出提示音
  workers: 6,           // 同時用幾個背景執行緒（核心）算
  goal: 'off',          // 現在想做哪一種 Lv4：'off' 或系列 '0'–'3'（建議卡片最上面的按鈕、設定頁都可以選）
};

// 選了想做的 Lv4 時最多往後看幾步（設定的比這個少就照設定）。模擬（丟道具中間、16 局）做心 Lv4：
// 往後看 4 步比 6 步早 1.7 ± 0.9 天做出來、每天走的步數差不多；沒選的時候是 6 步每天多走 2 步左右，所以只有選了才少看
const GOAL_DEPTH = 4;
// 模擬遊戲（丟道具中間、16 局、做出來就停）做心 Lv4 的結果（見 README）
const GOAL_SIM = '模擬（丟道具中間、16 局）做心 Lv4：不選的話（往後看 6 步）20 天內 16 局都沒做出來，每天約走 15 步；'
  + `選了（往後看 ${GOAL_DEPTH} 步）平均約 14 天做出來，每天約走 11.6 步。選了還照樣看 6 步的話平均要 16.5 天、每天 10.7 步，所以選了會自動少看。`;
// 想做的 Lv4 的說明（設定頁）
const GOAL_DESC = '選一種：那一系的 Lv0–Lv3 不丟，建議會主動往上合（越高級越重要，同等級的會先湊近），'
  + `往後看最多 ${GOAL_DEPTH} 步（「最多往後看幾步」比 ${GOAL_DEPTH} 少就照設定）。`
  + '做出來就自動改回「不做」、那隻留著（「至少留幾隻」自動 +1），往後看的步數也回到設定的。其他系照上面的丟道具設定。'
  + GOAL_SIM;

const SETTING_DEFS = [
  { section: '搜尋' },
  { key: 'depth', label: '最多往後看幾步', min: 1, max: 16, step: 1, desc: '一定算到這麼多步才給建議（剩的步數不夠走那麼遠時會提早算完）。步數越多越久（測試用的電腦、6 個核心）：6 步約 1 秒、8 步約 3 秒、10 步約 8 秒、12 步約 20 秒，再多可能要幾分鐘；開著丟道具時每一步多了十幾種走法，會再慢一些。選了「想做 Lv4」的時候最多只看 4 步（模擬做得比較快），做出來或改回「不做」就回到這裡設定的步數' },
  { key: 'workers', label: '同時用幾個核心算', min: 1, max: 8, step: 1, desc: 'iPad Pro M2 有 8 個核心；開越多算越快，但比較耗電、比較熱，遊戲也可能稍微卡一下。1 = 只用一個' },
  { key: 'scanMs', label: '掃描間隔（毫秒）', min: 200, max: 5000, step: 100 },
  { key: 'beep', label: '算完發出提示音', type: 'bool', desc: '每次算出建議時「叮」一聲。iPad 開著靜音時聽不到' },
  { key: 'lockRoute', label: '一定照一開始的路線走到合成', type: 'bool', desc: '照著建議走、盤面跟預計的一樣時，一直照一開始的路線走到合成（或丟道具、點寶箱）那一步，掉了新道具才重新算。關掉時，別的路線明顯比較好就會換。模擬（往後看 6 步、丟道具中間、玩 10 天）：開著每天平均走 14.0 步、關掉 16.3 步——照著走一步後重新算，多看到一步、搜得更廣，常常找到更好的路線，鎖住就錯過了' },
  { section: '剩餘步數' },
  { key: 'trackSteps', label: '自動追蹤剩餘步數', type: 'bool', desc: '關掉時不讀畫面上的步數、不自動扣步數，建議也不管剩幾步（建議卡片最上面也可以切換）' },
  { key: 'readSteps', label: '讀遊戲畫面左上角的步數', type: 'bool', desc: '步數框的位置在「校正棋盤」調整' },
  { key: 'dawnSteps', label: '天亮時的步數', min: 0, max: 99, step: 1, desc: '步數歸零進入黑夜，天亮時刷新成這個數' },
  { section: '額外步數（每條規則第一次遇到時問你一次，確認後就固定）' },
  { key: 'ex0', label: '合成蛋（Lv0）每多 1 個給的步數', min: 0, max: STEP_MAX, step: 1, desc: '額外步數 =（合成數 − 3）× 這個數，等級看被合成的道具；只合 3 個不給。你確認過是 1' },
  { key: 'ex1', label: '合成 Lv1 每多 1 個給的步數', min: 0, max: STEP_MAX, step: 1, desc: '錄影實測是 3（4 個葉芽 +3、5 個火團 +6）' },
  { key: 'ex2', label: '合成 Lv2 每多 1 個給的步數', min: 0, max: STEP_MAX, step: 1, desc: '你確認過是 9' },
  { key: 'ex3', label: '合成 Lv3 每多 1 個給的步數', min: 0, max: STEP_MAX, step: 1, desc: '你確認過是 27' },
  { key: 'chain2', label: '連鎖 2 次給的步數', min: 0, max: STEP_MAX, step: 1, desc: '一次行動一共合成了幾組就算連鎖幾次：自己交換合成那組算第 1 次，同時合成兩組算 2 次，之後掉落又合成的每組再 +1。1 次不給；2 次你確認過也不給（錄影裡兩次都是 0）' },
  { key: 'chain3', label: '連鎖 3 次給的步數', min: 0, max: STEP_MAX, step: 1, desc: '你確認過是 +1' },
  { key: 'chain4', label: '連鎖 4 次給的步數', min: 0, max: STEP_MAX, step: 1 },
  { key: 'chain5', label: '連鎖 5 次給的步數', min: 0, max: STEP_MAX, step: 1 },
  { key: 'chain6', label: '連鎖 6 次以上給的步數', min: 0, max: STEP_MAX, step: 1 },
  { key: 'chest1', label: '點開寶箱 Lv1 給的步數', min: 0, max: STEP_MAX, step: 1, desc: '點寶箱不扣步數；金元寶合成寶箱本身不給步數' },
  { key: 'chest2', label: '點開寶箱 Lv2 給的步數', min: 0, max: STEP_MAX, step: 1 },
  { key: 'chest3', label: '點開寶箱 Lv3 給的步數', min: 0, max: STEP_MAX, step: 1 },
  { key: 'chest4', label: '點開寶箱 Lv4 給的步數', min: 0, max: STEP_MAX, step: 1 },
  { section: '丟道具（最左、最右一直行和最下排往外拖，扣 1 步）' },
  { key: 'discardMode', label: '多常建議丟道具', type: 'choice', options: [['safe', '保守'], ['mid', '中間'], ['bold', '積極'], ['max', '最積極'], ['off', '不丟']],
    desc: '可以丟的：最左、最右一直行和最下排的道具（往外拖出去），還有第 1 排的治療蛋（往上拖到巢穴，滿血也可以；缺血的話順便補血）。各扣 1 步。丟掉的道具本來可能合成，越積極越不在乎。模擬的每天平均走幾步（改排名方法之前量的，現在每一種都丟得比較少）：往後看 4 步玩 30 天，不丟 9.6、保守 11.4、中間 15.2、積極 22.2；往後看 6 步玩 10 天，不丟 13.6、保守 16.3、中間 16.3、積極 21.1、最積極 37.8（每天丟 9.4 個，其中 Lv2 4.0 個；有 35/160 天走到模擬的上限 80 步，實際可能更多）。越積極，盤面上留下的高等靈獸越少（天黑時的 Lv3：不丟 6.0、中間 2.2、積極 1.3、最積極 0.4），之後比較難合成 Lv4' },
  { key: 'keepL4_0', label: '火 Lv4 至少留幾隻', min: 0, max: 36, step: 1, desc: '火、水、草、心 4 種都一樣：Lv4 不能再合成，丟掉不扣分；後期關卡要用的先留著，盤面上超過這個數的才建議丟。你自己丟了也認得出來' },
  { key: 'keepL4_1', label: '水 Lv4 至少留幾隻', min: 0, max: 36, step: 1 },
  { key: 'keepL4_2', label: '草 Lv4 至少留幾隻', min: 0, max: 36, step: 1 },
  { key: 'keepL4_3', label: '心 Lv4 至少留幾隻', min: 0, max: 36, step: 1 },
  { section: '想做的 Lv4（建議卡片最上面也可以一按就換）' },
  { key: 'goal', label: '現在想做哪一種 Lv4', type: 'choice', options: [['off', '不做'], ['0', '火 Lv4'], ['1', '水 Lv4'], ['2', '草 Lv4'], ['3', '心 Lv4']],
    desc: GOAL_DESC },
  { section: '辨識' },
  { key: 'maxDist', label: '認不得的門檻', min: 0.03, max: 0.6, step: 0.01, desc: '和學過的樣本差距大於這個數，就當作看不清楚' },
  { key: 'unsureMargin', label: '不確定的門檻', min: 1, max: 2, step: 0.01, desc: '第二像的種類差距在這個倍數以內，就標黃圈' },
  { key: 'showLabels', label: '在棋盤上顯示辨識標籤', type: 'bool' },
  { key: 'foxCode', label: '哪一種是雪靈狐（可放守衛處）', type: 'code' },
];

const STEP_LABELS = {
  ex0: '合成蛋每多 1 個', ex1: '合成 Lv1 每多 1 個', ex2: '合成 Lv2 每多 1 個', ex3: '合成 Lv3 每多 1 個',
  chain2: '連鎖 2 次', chain3: '連鎖 3 次', chain4: '連鎖 4 次', chain5: '連鎖 5 次', chain6: '連鎖 6 次以上',
  chest1: '寶箱 Lv1', chest2: '寶箱 Lv2', chest3: '寶箱 Lv3', chest4: '寶箱 Lv4',
};

// ---------- 狀態 ----------
const S = {
  source: null,          // 'screen' | 'image'
  stream: null,
  timer: 0,
  rect: null,            // 正規化 {x, y, w, h, ar}
  samples: [],           // {code, f}
  icons: {},             // code → dataURL
  refMedian: null,       // 白天棋盤的參考色（標記時記下），用來判斷夜晚
  settings: { ...DEFAULT_SETTINGS },
  game: { hp: 5, maxHp: 5, guardL: false, guardR: false, stepsLeft: null },
  lastKey: '', stable: 0, solvedKey: '',
  cur: null,             // 目前棋盤：{img, ox, oy, rect, canvas, feats, cls, codes}
  results: [], altIndex: 0,
  view: 'main',
  cal: null, teach: null,
  wakeLock: null,
  // 步數追蹤
  prevStable: null,      // 上一個穩定盤面 {codes：比對用（看不清楚的格子用更早的盤面補上）, key：那次畫面的原始代碼, steps}
  trackedKey: '',        // 已經比對過的盤面
  lastMove: null,        // 剛剛偵測到的行動（見 trackMove）
  confirmed: new Set(DEFAULT_CONFIRMED), // 確認過的額外步數規則（之後固定，不再自動改）
  recent: [],            // 最近走過的盤面（見 rememberBoard）
  follow: [],            // 看過的建議照著走的話預計的盤面和路線的下一步（見 rememberFollow）
  routeId: null,         // 正在看的那條路線（S.follow 裡的編號）
  dark: null,            // 棋盤被蓋住的期間 {since, steps}
  note: null,            // 'newday' | 'check'
  // 讀畫面上的步數
  stepRect: null,        // 步數框（正規化，null = 跟著棋盤位置自動算）
  digits: [],            // 學過的數字字型 {d, f}
  ocr: { key: '', sig: '', n: 0, rd: null },  // 最近一次讀到的結果和連續相同的次數
  ask: null,             // 正在問使用者畫面上的步數 {key, kind, glyphs, sugg, R, img}
  nightSeen: false,      // 步數用完後看過棋盤變暗（過了一晚）
  migrated: [],          // 載入舊版資料時自動修正的項目（顯示一次）
  // 計算建議（在背景執行緒）
  solving: 0,            // 正在算的工作編號（0 = 沒有）
  solveInfo: null,       // {depth, ms, final}
  goalDone: null,        // 剛做出想做的 Lv4：{gl, keep}（建議卡片最上面顯示，選別的或下一步之後消失）
  // 新版本（見 checkUpdate）
  newVersion: null,      // 伺服器上的版本跟這頁不一樣時，是伺服器上的版本
  updateLater: null,     // 按了「稍後」的那個版本：同一版不再提示
};

const frame = document.createElement('canvas');
const fctx = frame.getContext('2d', { willReadFrequently: true });
let hasFrame = false;

// ---------- 儲存 ----------
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE) || '{}');
    if (d.rect) S.rect = d.rect;
    const ver = d.ver || 1;
    if (d.settings) S.settings = { ...DEFAULT_SETTINGS, ...d.settings };
    if (d.settings && ver < 2) migrateSettingsV2(S.settings);
    for (const k of OBSOLETE_SETTINGS) delete S.settings[k];
    // 設定頁沒有的內部參數（例如每層展開幾個）一律用程式的預設值
    const editable = new Set(SETTING_DEFS.map((x) => x.key).filter(Boolean));
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (!editable.has(k)) S.settings[k] = DEFAULT_SETTINGS[k];
    if (d.game) S.game = { ...S.game, ...d.game };
    if (Array.isArray(d.samples)) {
      S.samples = d.samples
        .map((s) => ({ code: s.c, f: unpackFeature(s.f) }))
        .filter((s) => s.f.length === FEAT_LEN);
    }
    if (d.icons) S.icons = d.icons;
    if (Array.isArray(d.refMedian)) S.refMedian = d.refMedian;
    if (d.stepRect) S.stepRect = d.stepRect;
    if (Array.isArray(d.digits)) {
      S.digits = d.digits.map((t) => ({ d: t.d, f: unpackFeature(t.f), h: t.h })).filter((t) => t.f.length === GLYPH_LEN);
    }
    const stored = Array.isArray(d.confirmed) ? d.confirmed.filter((k) => STEP_KEYS.includes(k)) : [];
    if (Array.isArray(d.confirmed)) S.confirmed = new Set(stored);
    if (d.settings && ver < 3) migrateRulesV3(ver, Array.isArray(d.stepLog) && d.stepLog.length > 0);
    // v4：價值權重拿掉了（設定頁沒有的參數上面已經恢復成程式的預設值：只看步數）
    if (d.settings && ver < 4) S.migrated.push('建議改成只看「預計多賺幾步」，價值權重拿掉了；補血、放守衛處改成另外提醒');
    if (d.settings && ver < 5) migrateStepsV5(stored);
    if (d.settings && ver < 6) {
      S.migrated.push('照著建議走時，會一直照一開始的路線走到合成（或丟道具、點寶箱），掉了新道具才重新算（設定裡可以關）'
        + (ver === 5 ? '；丟道具多了「最積極」' : ''));
    }
    if (d.settings && ver < 7) migrateChainV7(stored);
    if (d.settings && ver < 8) S.migrated.push('新增「想做哪一種 Lv4」：建議卡片最上面選一種，那一系不丟、建議會主動往上合，做出來自動改回「不做」、那隻留著');
  } catch (e) {
    console.warn('讀取儲存資料失敗', e);
  }
}

// v1 → v2：寶箱 Lv2–4 的上限原本是 30（填 50、250 會被截成 30）；往後看幾步的上限原本是 4
// 舊版的預設值（v1 的 4、6、8 是猜的）或被截成 30 的值，改成新的預設值
function migrateSettingsV2(st) {
  const fixed = [];
  const OLD = { chest2: 4, chest3: 6, chest4: 8 };
  for (const [k, old] of Object.entries(OLD)) {
    const nv = DEFAULT_PARAMS[k];
    if (st[k] === old || (st[k] >= 30 && st[k] < nv)) { st[k] = nv; fixed.push(`${STEP_LABELS[k]} → ${nv} 步`); }
  }
  if (st.depth === 3 || st.depth === 4) { st.depth = DEFAULT_PARAMS.depth; fixed.push(`最多往後看 ${st.depth} 步`); }
  if (fixed.length) S.migrated.push(fixed.join('、'));
}

// v1／v2 → v3：額外步數原本從每一步的結果一直重新估計（運氣好的連鎖會讓數字跑掉），
// 改成每條規則第一次遇到時問一次、確認後固定。只有使用者說過的規則算已確認。
// v1 自動學的數字有天亮時記錯的紀錄，恢復預設；v2 的保留，但標成還沒確認，下次遇到會再問。
function migrateRulesV3(ver, hadLog) {
  S.confirmed = new Set(DEFAULT_CONFIRMED);
  const learned = STEP_KEYS.filter((k) => !S.confirmed.has(k) && S.settings[k] !== DEFAULT_PARAMS[k]);
  let msg = '額外步數改成每條規則第一次遇到時問你一次，確認後就固定';
  if (learned.length && ver < 2 && hadLog) {
    for (const k of learned) S.settings[k] = DEFAULT_PARAMS[k];
    msg += `；以前自動學的 ${learned.map((k) => STEP_LABELS[k]).join('、')} 恢復預設`;
  } else if (learned.length) {
    msg += `；以前自動學的 ${learned.map((k) => `${STEP_LABELS[k]} ${S.settings[k]} 步`).join('、')} 還沒確認，下次遇到會再問`;
  }
  S.migrated.push(msg);
}

// 舊資料補上新確認的規則：還沒在這頁確認過的改成確認的數字並標成確認；
// 這頁問過你、你確認了別的數字的保留。回傳 {set: 改了的, kept: 保留的, added: 新標成確認的}
function confirmDefaults(keys, stored) {
  const set = [], kept = [], added = [];
  for (const k of keys) {
    const v = DEFAULT_PARAMS[k];
    if (stored.includes(k) && S.settings[k] !== v) { kept.push(`${STEP_LABELS[k]} ${S.settings[k]} 步`); continue; }
    if (S.settings[k] !== v) set.push(`${STEP_LABELS[k]} ${S.settings[k]} → ${v} 步`);
    if (!stored.includes(k)) added.push(k);
    S.settings[k] = v;
    S.confirmed.add(k);
  }
  return { set, kept, added };
}

// v4 → v5：你確認了蛋、Lv2、Lv3 每多 1 個給的步數（1、9、27；以前的預設 2、4、5 是猜的），
// 還沒在這頁確認過的改成確認的數字；這頁問過你、你確認了別的數字的保留。也告訴你可以丟道具了
function migrateStepsV5(stored) {
  const { set, kept } = confirmDefaults(CONFIRMED_V5, stored);
  let msg = '';
  if (set.length) msg += `額外步數照你確認的改了：${set.join('、')}`;
  if (kept.length) msg += `${msg ? '；' : ''}你在這頁確認過的 ${kept.join('、')} 沒改（跟你說的不一樣的話請到設定改）`;
  S.migrated.push(`${msg ? msg + '；' : ''}新增丟道具的建議（設定裡選保守、中間、積極、最積極，Lv4 每種留幾隻）`);
}

// v6 → v7：你確認了連鎖 2 次不給步數（錄影兩次都是 0）。還沒在這頁確認過的改成 0 並標成確認，之後不再問；
// 這頁問過你、你確認了別的數字的保留。本來就確認過是 0 的不用說
function migrateChainV7(stored) {
  const { set, kept, added } = confirmDefaults(CONFIRMED_V7, stored);
  if (kept.length) S.migrated.push(`你在這頁確認過的 ${kept.join('、')} 沒改（錄影裡看到的是 0 步，不一樣的話請到設定改）`);
  else if (set.length || added.length) {
    S.migrated.push(`連鎖 2 次不給步數改成確認過了（錄影裡兩次都是 0），之後遇到不會再問${set.length ? `（${set.join('、')}）` : ''}`);
  }
}

function serialize() {
  return JSON.stringify({
    v: 1,
    ver: DATA_VER,
    rect: S.rect,
    settings: S.settings,
    game: S.game,
    samples: S.samples.map((s) => ({ c: s.code, f: packFeature(s.f) })),
    icons: S.icons,
    refMedian: S.refMedian,
    confirmed: [...S.confirmed],
    stepRect: S.stepRect,
    digits: S.digits.map((t) => ({ d: t.d, f: packFeature(t.f), h: Math.round(t.h * 1000) / 1000 })),
  });
}

function save() {
  try {
    localStorage.setItem(STORE, serialize());
  } catch (e) {
    setStatus('儲存空間不足，請到設定清除部分學習資料', 'warn');
  }
}

// ---------- 小工具 ----------
function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (cls ? ' ' + cls : '');
}

function show(view) {
  S.view = view;
  for (const v of ['Main', 'Calib', 'Teach', 'Settings']) $('view' + v).hidden = view !== v.toLowerCase();
  window.scrollTo({ top: 0 });
}

function rectPx() {
  const r = S.rect;
  return { x: r.x * frame.width, y: r.y * frame.height, w: r.w * frame.width, h: r.h * frame.height };
}

function aspectChanged() {
  return S.rect && Math.abs(S.rect.ar - frame.width / frame.height) > 0.02;
}

function snapshot() {
  const r = rectPx();
  const m = 0.06;
  const ox = Math.max(0, Math.floor(r.x - r.w * m));
  const oy = Math.max(0, Math.floor(r.y - r.h * m));
  const ex = Math.min(frame.width, Math.ceil(r.x + r.w * (1 + m)));
  const ey = Math.min(frame.height, Math.ceil(r.y + r.h * (1 + m)));
  const img = fctx.getImageData(ox, oy, ex - ox, ey - oy);
  const canvas = document.createElement('canvas');
  canvas.width = img.width; canvas.height = img.height;
  canvas.getContext('2d').putImageData(img, 0, 0);
  return { img, ox, oy, rect: r, canvas };
}

function drawCell(g, snap, i, dx, dy, dw, dh, inset = 0.06) {
  const cw = snap.rect.w / N, ch = snap.rect.h / N;
  const r = Math.floor(i / N), c = i % N;
  g.drawImage(
    snap.canvas,
    snap.rect.x - snap.ox + (c + inset) * cw, snap.rect.y - snap.oy + (r + inset) * ch,
    cw * (1 - 2 * inset), ch * (1 - 2 * inset),
    dx, dy, dw, dh,
  );
}

function cellIcon(snap, i) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  drawCell(c.getContext('2d'), snap, i, 0, 0, 64, 64);
  return c.toDataURL('image/jpeg', 0.8);
}

function addSamples(snap, i, code) {
  for (const f of augmentedFeatures(snap.img, snap.ox, snap.oy, snap.rect, i)) S.samples.push({ code, f });
  // 每種保留最新的一批
  const same = S.samples.filter((s) => s.code === code);
  if (same.length > MAX_SAMPLES_PER_TYPE) {
    const drop = new Set(same.slice(0, same.length - MAX_SAMPLES_PER_TYPE));
    S.samples = S.samples.filter((s) => !drop.has(s));
  }
}

// 自動追蹤剩餘步數（使用者可以關掉：關掉時建議不管剩幾步）
const tracking = () => S.settings.trackSteps !== false;

function gameCtx() {
  return { ...S.game, stepsLeft: tracking() ? S.game.stepsLeft : null };
}

function gameKey() {
  const g = gameCtx();
  return [g.hp, g.maxHp, g.guardL, g.guardR, g.stepsLeft, JSON.stringify(S.settings)].join('|');
}

// 最近走過的盤面：建議時避開「走回去」的交換（把剛剛的交換換回來、兩組交換輪流換，都等於白走）
const RECENT_BOARDS = 12;
function rememberBoard(key) {
  S.recent = S.recent.filter((k) => k !== key);
  S.recent.push(key);
  if (S.recent.length > RECENT_BOARDS) S.recent.shift();
}

// ---------- 畫面來源 ----------
async function startShare() {
  if (S.stream) { stopShare('已停止分享'); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    setStatus('這個瀏覽器不能分享螢幕，請改用截圖', 'warn');
    alert('這個瀏覽器目前不支援在網頁裡分享螢幕。\n\n請確認系統和 Safari 已更新到最新版；或改按「用截圖」，選一張遊戲截圖來分析。');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch (err) {
    setStatus('沒有開始分享（' + (err && err.name ? err.name : '已取消') + '）', 'warn');
    return;
  }
  const v = $('video');
  v.srcObject = stream;
  try { await v.play(); } catch (e) { /* 有些瀏覽器 autoplay 就會開始 */ }
  S.stream = stream;
  S.source = 'screen';
  const track = stream.getVideoTracks()[0];
  if (track) track.addEventListener('ended', () => stopShare('分享已結束'));
  $('btnShare').textContent = '停止分享';
  $('btnShare').classList.remove('primary');
  requestWakeLock();
  setStatus('等待畫面…');
  const t0 = performance.now();
  while (!v.videoWidth && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 100));
  if (!grabFromVideo()) { setStatus('收不到畫面', 'warn'); return; }
  afterNewSource();
  restartTimer();
}

function stopShare(msg) {
  if (S.stream) for (const t of S.stream.getTracks()) t.stop();
  S.stream = null;
  if (S.source === 'screen') S.source = null;
  $('video').srcObject = null;
  clearInterval(S.timer); S.timer = 0;
  $('btnShare').textContent = '分享螢幕';
  $('btnShare').classList.add('primary');
  if (S.wakeLock) { S.wakeLock.release().catch(() => {}); S.wakeLock = null; }
  if (msg) setStatus(msg);
}

async function requestWakeLock() {
  try { if ('wakeLock' in navigator) S.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* 不支援就算了 */ }
}

function restartTimer() {
  clearInterval(S.timer);
  if (S.source === 'screen') S.timer = setInterval(tick, Math.max(200, Number(S.settings.scanMs) || 700));
}

function grabFromVideo() {
  const v = $('video');
  if (!v.videoWidth) return false;
  if (frame.width !== v.videoWidth || frame.height !== v.videoHeight) {
    frame.width = v.videoWidth; frame.height = v.videoHeight;
  }
  fctx.drawImage(v, 0, 0);
  hasFrame = true;
  return true;
}

function loadImageBlob(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    if (S.stream) stopShare();
    frame.width = img.naturalWidth; frame.height = img.naturalHeight;
    fctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    hasFrame = true;
    S.source = 'image';
    S.lastKey = ''; S.solvedKey = '';
    afterNewSource();
  };
  img.onerror = () => setStatus('讀不到這張圖片', 'warn');
  img.src = url;
}

function afterNewSource() {
  if (!S.rect || aspectChanged()) { openCalib(); return; }
  if (!S.samples.length) { openTeach(); return; }
  show('main');
  scanOnce(true);
}

function tick() {
  if (S.view !== 'main' || document.hidden) return;
  if (!grabFromVideo()) return;
  scanOnce(false);
}

// ---------- 辨識 + 計算 ----------
function classifyAll(feats) {
  const st = S.settings;
  const cls = feats.map((f) => classify(f, S.samples));
  const codes = cls.map((c) => (c.code < 0 || c.d > st.maxDist ? UNKNOWN : c.code));
  return { cls, codes };
}

function scanOnce(force) {
  if (!hasFrame) return;
  if (!S.rect) { setStatus('請先校正棋盤', 'warn'); return; }
  if (aspectChanged()) { setStatus('畫面比例變了，請重新校正棋盤', 'warn'); return; }
  const snap = snapshot();
  const med = boardMedian(snap.img, snap.ox, snap.oy, snap.rect);
  if (S.refMedian && S.samples.length) {
    const lc = lightingChange(med, S.refMedian);
    if (lc.ratio < 0.8 || lc.ratio > 1.25 || lc.shift > 0.06) {
      if (!S.dark) S.dark = { since: Date.now(), steps: S.game.stepsLeft };
      // 步數快用完時變暗，多半是天黑了（白天跳出對話框不算）
      if (S.game.stepsLeft == null || S.game.stepsLeft <= 1) S.nightSeen = true;
      S.lastKey = '';
      S.cur = { ...snap, feats: null, cls: null, codes: null, dark: true };
      S.results = []; S.solving = 0; S.solveInfo = null;
      renderAll();
      setStatus('棋盤變暗或被蓋住（夜晚／對話框），白天會自動繼續', 'warn');
      return;
    }
  }
  if (S.dark) afterDark();
  const feats = boardFeatureSets(snap.img, snap.ox, snap.oy, snap.rect, 0.07, gainsFromMedian(med));
  if (!S.samples.length) {
    S.cur = { ...snap, feats, cls: null, codes: null };
    S.results = []; S.solving = 0; S.solveInfo = null;
    renderAll();
    setStatus('請先標記道具', 'warn');
    return;
  }
  const { cls, codes } = classifyAll(feats);
  const key = codes.join(',');
  if (key === S.lastKey) S.stable++; else { S.stable = 0; S.lastKey = key; }
  if (!force && S.stable < 1) { setStatus('畫面變動中…'); return; }
  const unknownN = codes.filter((c) => c === UNKNOWN).length;
  if (unknownN > 12) {
    S.cur = { ...snap, feats, cls, codes };
    S.results = []; S.solving = 0; S.solveInfo = null;
    renderAll();
    setStatus('看不到白天的棋盤（夜晚、對話框，或沒對齊？）', 'warn');
    return;
  }
  if (key !== S.trackedKey) { S.trackedKey = key; trackMove(codes); }
  stepReading(key, force);
  const solveKey = key + '#' + gameKey();
  S.cur = { ...snap, feats, cls, codes };
  if (force || solveKey !== S.solvedKey) {
    S.solvedKey = solveKey;
    runSolve();
  } else {
    // 步數讀到了、要問使用者之類的變化，不一定會重算建議，但卡片要更新
    renderAsk(); renderMove(); renderGame();
  }
  setStatus(unknownN ? `已辨識（${unknownN} 格看不清楚）` : '已辨識，畫面穩定', unknownN ? 'warn' : 'ok');
}

// ---------- 提示音 ----------
// iPad 的 Safari 要在使用者點過畫面之後才能出聲：第一次點任何按鈕時準備好
let audio = null;
function unlockAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch (e) { audio = null; }
}
let beeps = 0;
function beep() {
  if (!S.settings.beep || !audio || audio.state !== 'running') return;
  beeps++;
  const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sine'; o.frequency.value = 1320;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
  o.connect(g).connect(audio.destination);
  o.start(t); o.stop(t + 0.3);
}

// 建議在背景執行緒（solve-worker.js）計算；瀏覽器不支援時直接算（畫面會停一下）。
// 開好幾個執行緒同時算（設定「同時用幾個核心算」），第一步的候選平均分給它們，最後合起來比
let workers = [];
let workerOk = typeof Worker !== 'undefined';
let jobSeq = 0;
let job = null; // 正在算的工作 {id, n, done: [], depth: [], ms: []}

const workerCount = () => Math.max(1, Math.min(8, Math.round(Number(S.settings.workers)) || 1));

function makeWorker() {
  try {
    const w = new Worker(new URL('./solve-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = onSolved;
    w.onerror = (e) => {
      console.warn('背景計算失敗，改成直接計算', e);
      workerOk = false; stopWorkers();
      if (S.solving) { S.solving = 0; runSolve(); }
    };
    return w;
  } catch (e) {
    workerOk = false;
    return null;
  }
}

function stopWorkers() {
  for (const w of workers) w.terminate();
  workers = [];
}

// 照著建議走、還沒掉新道具（合成、丟道具、點寶箱）之前，之後的盤面完全可以預知。顯示建議時把路線上每個
// 預知的盤面和那時路線的下一步記下來（solver 的 routeOf）：之後盤面真的是其中一個（使用者照著走了），
// 就一定照一開始的路線走到掉新道具那一步（設定 lockRoute；關掉時只加 followBonus，別的路線明顯比較好才換）。
// 看過的選擇都記著（點了別的選擇再照原本的走也認得），正在看的那條優先
let routeSeq = 0;
function rememberFollow(r) {
  ({ follow: S.follow, active: S.routeId } = keepRoute(S.follow, r, ++routeSeq));
}

function runSolve() {
  if (!S.cur || !S.cur.codes) return;
  const base = { board: Array.from(S.cur.codes), ctx: { ...gameCtx(), recent: [...S.recent], follow: followOrder(S.follow, S.routeId) }, params: { ...S.settings, depth: searchDepth(), timeMs: Infinity } }; // 不限時間：一定算到設定的步數（想做 Lv4 時見 searchDepth）
  S.results = []; S.altIndex = 0; S.solveInfo = null;
  if (workerOk) {
    // 上一個還沒算完的盤面已經過時：直接停掉重開
    const n = workerCount();
    if (S.solving || workers.length !== n) stopWorkers();
    while (workers.length < n) { const w = makeWorker(); if (!w) break; workers.push(w); }
    if (workers.length === n) {
      const id = ++jobSeq;
      job = { id, n, t0: performance.now(), done: new Array(n).fill(null), depth: new Array(n).fill(1) };
      S.solving = id;
      workers.forEach((w, i) => w.postMessage({ ...base, id, params: { ...base.params, part: { i, n } }, i }));
      renderAll();
      return;
    }
    stopWorkers();
  }
  const info = {};
  S.results = solve(base.board, base.ctx, base.params, info);
  S.solveInfo = { ...info, final: true, threads: 1 };
  S.solving = 0;
  rememberFollow(S.results[0]);
  renderAll();
  if (S.results.length) beep();
}

function onSolved(e) {
  const m = e.data;
  if (!S.solving || !job || m.id !== S.solving) return;
  const ms = performance.now() - job.t0;
  if (!m.final) {
    // 還沒算到設定的步數：不給建議，只更新進度（最慢的那個執行緒看到第幾步）
    job.depth[m.i] = Math.max(job.depth[m.i], m.depth);
    S.solveInfo = { depth: Math.min(...job.depth.filter((d, k) => !job.done[k])), ms, final: false, threads: job.n };
    renderAll();
    return;
  }
  job.done[m.i] = m;
  job.depth[m.i] = m.depth;
  if (job.done.some((x) => !x)) {
    // 已算完的執行緒不再拖低進度：只看還在算的那幾個
    S.solveInfo = { depth: Math.min(...job.depth.filter((d, k) => !job.done[k])), ms, final: false, threads: job.n };
    renderAll();
    return;
  }
  S.results = mergeParts(job.done.map((x) => x.results));
  S.solveInfo = { depth: Math.max(...job.depth), ms, final: true, threads: job.n };
  S.solving = 0;
  if (S.altIndex >= S.results.length) S.altIndex = 0;
  rememberFollow(S.results[S.altIndex]);
  renderAll();
  if (S.results.length) beep();
}

function reclassifyCurrent() {
  if (!S.cur || !S.cur.feats) return;
  const oldKey = S.cur.codes ? S.cur.codes.join(',') : '';
  const { cls, codes } = classifyAll(S.cur.feats);
  S.cur.cls = cls; S.cur.codes = codes;
  S.lastKey = codes.join(',');
  if (S.lastKey !== oldKey) retrack(oldKey, codes);
  S.trackedKey = S.lastKey;
  S.solvedKey = S.lastKey + '#' + gameKey();
  runSolve();
}

// ---------- 步數追蹤與學習 ----------
// 每出現一個新的穩定盤面，就跟上一個比對，推測剛剛走了哪一步，自動更新剩餘步數（有填的話）、血量和守衛處。
function trackMove(codes) {
  if (findGroups(codes).length) return; // 盤面上還有沒消掉的三連：合成動畫還沒結束
  const prev = S.prevStable;
  S.prevStable = { codes: Array.from(codes), key: codes.join(','), steps: null };
  if (!prev) return;
  // 上一次的建議，平手時優先；正在看的那個選擇排第一（A1、F1 丟道具只有它是建議的才算，見 detectMove）
  const shown = S.results[S.altIndex];
  const hint = [shown, ...S.results.filter((r) => r !== shown)].filter(Boolean).map((r) => actionKey(r.action));
  const det = detectMove(prev.codes, codes, gameCtx(), S.settings, hint);
  if (det.kind === 'same' || det.kind === 'noise') {
    if (det.kind === 'same') {
      // 看得清楚的格子都沒變，只是有些格子這次看不清楚（手指按著、動畫還在跑）：用上一個盤面補上。
      // 不然接下來真的換好時，會拿這個看不清楚的盤面來比，認不出剛剛那一步，也記不住換之前的盤面。
      // key 還是這次畫面的原始代碼（步數讀數用它對應盤面）
      S.prevStable.codes = S.prevStable.codes.map((v, i) => (v < 0 && prev.codes[i] >= 0 ? prev.codes[i] : v));
    }
    if (prev.steps != null) S.prevStable.steps = prev.steps;
    return;
  }
  rememberBoard(prev.codes.join(','));
  const lm = {
    id: Date.now(), from: prev.codes, toKey: codes.join(','), hint, det, reported: null,
    stepsBefore: prev.steps,           // 上一個盤面時畫面上的步數（讀得到的話）
    certain: isCertain(det),           // 預計的額外步數只用到已確認的規則
  };
  S.goalDone = null; // 「做出來了」顯示到下一步（這一步又做出來的話 applyMoveEffects 會再設）
  applyMoveEffects(lm);
  S.lastMove = lm;
  S.note = null;
  save();
}

function applyMoveEffects(lm) {
  const d = lm.det, g = S.game;
  lm.effects = { steps: 0, hp: 0, guards: [], goal: null };
  lm.applied = null; // 套用到剩餘步數的額外步數；null 表示沒有連動
  if (d.kind !== 'move') return;
  goalEffect(lm);
  const extra = lm.reported ?? d.extra;
  if (g.stepsLeft != null && tracking()) {
    const before = g.stepsLeft;
    g.stepsLeft = Math.max(0, before - d.cost + extra);
    lm.effects.steps = g.stepsLeft - before;
    lm.applied = extra;
  }
  for (const st of d.steps) {
    // 往上消除第 1 排的治療蛋也是拖到巢穴：缺血的話一樣補 1 滴
    if ((st.action.type === 'heal' || isLift(st.action, st.piece)) && g.hp < g.maxHp) { g.hp++; lm.effects.hp++; }
    if (st.action.type === 'guard') {
      const k = 'guard' + st.action.side;
      if (!g[k]) { g[k] = true; lm.effects.guards.push(k); }
    }
  }
}

function revertMoveEffects(lm) {
  const g = S.game, e = lm.effects;
  if (!e) return;
  if (e.steps && g.stepsLeft != null) g.stepsLeft = Math.max(0, g.stepsLeft - e.steps);
  if (e.hp) g.hp = Math.max(0, g.hp - e.hp);
  for (const k of e.guards) g[k] = false;
  if (e.goal) {
    // 不是這步：想做的 Lv4 還沒做出來，恢復原本的設定
    S.settings.goal = e.goal.goal;
    S.settings[e.goal.key] = e.goal.keep;
    S.goalDone = null;
  }
  lm.effects = { steps: 0, hp: 0, guards: [], goal: null };
  lm.applied = null;
}

// 想做的那一系的 Lv4 代碼（沒有想做的：−1）
const goalL4 = () => { const gl = goalLineage(S.settings); return gl >= 0 ? gl * 5 + MAX_LEVEL : -1; };

// 這次搜尋最多往後看幾步：設定的步數；選了想做的 Lv4 時最多 GOAL_DEPTH 步。
// 設定本身不改，所以做出來、改回「不做」或按「不是這步」恢復時，都自動回到設定的步數
function settingDepth() { return Math.round(Number(S.settings.depth)) || DEFAULT_PARAMS.depth; }
function searchDepth() { return goalLineage(S.settings) >= 0 ? Math.min(settingDepth(), GOAL_DEPTH) : settingDepth(); }

// 剛剛那一步做出想做的 Lv4：自動改回「不做」，那隻留著（那一系「至少留幾隻」改成原本留著的 + 1）
function goalEffect(lm) {
  const L4 = goalL4();
  if (L4 < 0 || !lm.det.steps.some((st) => st.merges.some((m) => m.result === L4))) return;
  const gl = lineageOf(L4), key = 'keepL4_' + gl;
  const keep = Math.max(0, Math.round(Number(S.settings[key]) || 0));
  const before = lm.from.filter((c) => c === L4).length; // 做出來之前盤面上有幾隻（留著的是其中 min(before, keep) 隻）
  lm.effects.goal = { goal: S.settings.goal, key, keep };
  S.settings.goal = 'off';
  S.settings[key] = Math.max(keep, Math.min(before, keep) + 1);
  S.goalDone = { gl, keep: S.settings[key] };
  // 路線是照想做的 Lv4 算的：重新算
  S.follow = []; S.routeId = null;
}

// 使用者改正了目前盤面的辨識結果：重新判斷剛剛那一步
function retrack(oldKey, codes) {
  if (!S.prevStable || S.prevStable.key !== oldKey) {
    // 改正前這個盤面沒被拿來比對過（例如看起來還在動畫中）
    trackMove(codes);
    return;
  }
  S.prevStable = { codes: Array.from(codes), key: codes.join(','), steps: S.prevStable.steps };
  const lm = S.lastMove;
  if (!lm || lm.reported != null || lm.toKey !== oldKey) return;
  revertMoveEffects(lm);
  const det = detectMove(lm.from, codes, gameCtx(), S.settings, lm.hint);
  if (det.kind === 'move' || det.kind === 'unknown') {
    lm.det = det;
    lm.certain = isCertain(det);
    lm.toKey = codes.join(',');
    applyMoveEffects(lm);
  } else {
    S.lastMove = null;
  }
  save();
}

// 使用者點「實際加了幾步」
function reportExtra(v) {
  const lm = S.lastMove;
  if (!lm || lm.det.kind !== 'move' || !Number.isFinite(v) || v < 0) return;
  const g = S.game;
  if (lm.applied != null && g.stepsLeft != null) {
    const before = g.stepsLeft;
    g.stepsLeft = Math.max(0, before + v - lm.applied);
    lm.effects.steps += g.stepsLeft - before;
    lm.applied = v;
  }
  lm.reported = v;
  lm.manual = true;
  lm.showManual = false;
  observeExtra(lm, v);
  save();
  S.solvedKey = '';
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  setStatus(`已記錄：實際 +${v} 步`, 'ok');
}

// 拿到這一步實際加了幾步（畫面上的步數或使用者回報）。
// 只用到已確認的規則：不改設定（多出來的多半是新掉下來的道具又連鎖了）。
// 只用到一條還沒確認的規則：問使用者一次（見 renderMove），確認後就固定。
function observeExtra(lm, actual) {
  lm.actual = actual;
  if (lm.rule && lm.rule.state === 'locked') return; // 這一步已經用來確認過規則
  const r = ruleFromObservation(lm.det.x, actual, S.settings, S.confirmed);
  if (!r) { lm.rule = null; return; }
  const state = r.kind === 'one' && r.rest >= 0 ? 'ask' : 'info';
  lm.rule = { ...r, state };
}

// 使用者確認（或自己填）這條規則給幾步：之後固定
function confirmRule(v) {
  const lm = S.lastMove, r = lm && lm.rule;
  if (!r || r.kind !== 'one' || r.state !== 'ask' || !Number.isFinite(v) || v < 0) return;
  const key = r.key;
  v = Math.min(STEP_MAX, Math.round(v));
  lm.ruleUndo = { key, prev: S.settings[key], was: S.confirmed.has(key) };
  S.settings[key] = v;
  S.confirmed.add(key);
  r.state = 'locked'; r.value = v;
  lm.det.extra = predictExtra(lm.det.x, S.settings);
  lm.certain = isCertain(lm.det);
  save();
  S.solvedKey = '';
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  setStatus(`記住了：${STEP_LABELS[key]} 給 ${v} 步，之後固定`, 'ok');
}

// 這次不算（例如新掉下來的道具又自己合成），下次遇到再問
function skipRule() {
  const lm = S.lastMove, r = lm && lm.rule;
  if (!r || r.state !== 'ask') return;
  r.state = 'skipped';
  renderMove();
}

// 這一步的預計額外步數是不是只用到已確認的規則（例如沒合成、Lv1 合成、寶箱）
function isCertain(det) {
  if (det.kind !== 'move') return false;
  return det.x.every((v, k) => !v || S.confirmed.has(STEP_KEYS[k]));
}

// 「不是這步」：撤銷自動更新（這一步確認的規則也還原）
function undoMove() {
  const lm = S.lastMove;
  if (!lm) return;
  revertMoveEffects(lm);
  const u = lm.ruleUndo;
  if (u) {
    S.settings[u.key] = u.prev;
    if (!u.was) S.confirmed.delete(u.key);
  }
  S.lastMove = null;
  save();
  S.solvedKey = '';
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  setStatus('已撤銷上一步的自動更新');
}

// 棋盤又看得到了：如果步數已經用完，代表過了一晚，天亮時步數刷新（預設 5 步）
function afterDark() {
  const d = S.dark;
  S.dark = null;
  if (!tracking()) return;
  if (d.steps != null && d.steps <= 0) {
    const ds = Math.round(Number(S.settings.dawnSteps));
    S.game.stepsLeft = ds > 0 ? ds : null;
    S.prevStable = null; S.trackedKey = '';
    S.lastMove = null;
    S.note = 'newday';
    S.nightSeen = false;
    save();
  } else if (Date.now() - d.since > 20000 && S.game.stepsLeft != null) {
    S.note = 'check';
  }
}

// 使用者自己改了剩餘步數：之後回報實際步數時只學習，不再改動步數
function stepsEditedByHand() {
  if (S.lastMove) {
    S.lastMove.applied = null;
    if (S.lastMove.effects) S.lastMove.effects.steps = 0;
  }
  if (S.game.stepsLeft != null) S.note = null;
}

// ---------- 讀畫面上的步數 ----------
function stepRectPx() {
  const sr = S.stepRect;
  if (sr && Math.abs(sr.ar - frame.width / frame.height) <= 0.02) {
    return { x: sr.x * frame.width, y: sr.y * frame.height, w: sr.w * frame.width, h: sr.h * frame.height };
  }
  if (!S.rect || aspectChanged()) return null;
  return stepRectFromBoard(rectPx());
}

function grabStepImage(r = stepRectPx()) {
  if (!r || !hasFrame) return null;
  const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y));
  const w = Math.min(frame.width - x, Math.round(r.w)), h = Math.min(frame.height - y, Math.round(r.h));
  if (w < 8 || h < 6) return null;
  return fctx.getImageData(x, y, w, h);
}

// 每次盤面穩定時讀一次。同一個數字連續讀到 2 次才採用（圖片 1 次）；
// 跟推算不一樣時再多等一次，避免讀到「+3」動畫途中的數字。
function stepReading(key, force) {
  const o = S.ocr;
  if (!S.settings.readSteps || !tracking()) { o.rd = null; return; }
  const img = grabStepImage();
  if (!img) { o.rd = null; return; }
  const rd = readCounter(img, S.digits);
  rd.img = img;
  const sig = !rd.usable ? 'x' : rd.value != null ? 'v' + rd.value : 'u' + rd.glyphs.length;
  if (o.key === key && o.sig === sig) o.n++; else { o.key = key; o.sig = sig; o.n = 1; }
  o.rd = rd;
  if (!rd.usable || o.n < (force ? 1 : 2)) return;
  if (rd.value == null) { setAsk(rd, key, 'unknown'); return; }
  const E = S.game.stepsLeft, R = rd.value;
  if (isDawnReading(R)) { newDay(R, key, rd); return; }
  if (E == null || R === E) { acceptSteps(R, key, rd); return; }
  if (!force && o.n < 3) return;
  const lm = S.lastMove && S.lastMove.toKey === key ? S.lastMove : null;
  // 推算很有把握，畫面卻比推算少：比較可能是數字認錯（例如沒看過的 8 被當成 6），問一下。
  // 比推算多是正常的：新掉下來的道具又連鎖了
  if (lm && lm.certain && !lm.manual && lm.auto == null && R < E) setAsk(rd, key, 'conflict', [R, E]);
  else acceptSteps(R, key, rd);
}

// 照推算步數已經用完，畫面上卻又有步數：過了一晚，天亮刷新了（不是上一步多給的）
function isDawnReading(R) {
  const E = S.game.stepsLeft;
  return E != null && E <= 0 && R > 0 && (S.nightSeen || R === Math.round(Number(S.settings.dawnSteps)));
}

// 天亮：步數以畫面為準；昨天最後一步多給了幾步已經看不到，不拿來學
function newDay(R, key, rd) {
  const g = S.game;
  if (S.ask && S.ask.key === key) S.ask = null;
  g.stepsLeft = R;
  if (rd) addDigitSamples(rd.glyphs, R, 0.01);
  S.lastMove = null;
  if (S.prevStable && S.prevStable.key === key) S.prevStable.steps = R;
  S.note = 'newday';
  S.nightSeen = false;
  save();
}

function setAsk(rd, key, kind, opts = []) {
  let E = S.game.stepsLeft;
  if (E != null && E <= 0) E = Math.round(Number(S.settings.dawnSteps)) || E; // 步數用完了：多半是天亮的步數
  const sugg = [...opts];
  if (kind === 'unknown' && E != null && String(E).length === rd.glyphs.length) sugg.push(E);
  S.ask = { key, kind, glyphs: rd.glyphs, sugg: [...new Set(sugg)], R: rd.value, E, img: rd.img };
}

// 採用畫面上的步數 R（屬於盤面 key）
function acceptSteps(R, key, rd) {
  const g = S.game;
  let dirty = false;
  if (S.ask && S.ask.key === key) S.ask = null;
  if (rd && R === g.stepsLeft && addDigitSamples(rd.glyphs, R, 0.01)) dirty = true; // 兩邊都對得上：多學一筆字型
  if (g.stepsLeft !== R) { g.stepsLeft = R; dirty = true; }
  if (R > 0) S.nightSeen = false;
  const lm = S.lastMove && S.lastMove.toKey === key ? S.lastMove : null;
  if (lm && lm.applied != null) { lm.applied = null; if (lm.effects) lm.effects.steps = 0; } // 剩餘步數以畫面為準
  if (S.prevStable && S.prevStable.key === key && S.prevStable.steps !== R) { S.prevStable.steps = R; }
  if (lm && lm.det.kind === 'move' && lm.stepsBefore != null && !lm.manual) {
    const actual = R - lm.stepsBefore + lm.det.cost;
    if (actual >= 0 && actual <= STEP_MAX && lm.auto !== actual) {
      lm.auto = actual; lm.reported = actual; lm.stepsAfter = R;
      observeExtra(lm, actual);
      dirty = true;
    }
  }
  if (dirty) save();
}

// 用已知的數字標記切出來的字，加進字型樣本。minNew：跟同一個數字現有樣本差多少以上才存
function addDigitSamples(glyphs, value, minNew = 0) {
  const add = labelGlyphs(glyphs, value);
  let n = 0;
  for (const t of add) {
    let near = Infinity;
    for (const s of S.digits) if (s.d === t.d) near = Math.min(near, glyphDistance(s.f, t.f));
    if (near <= minNew) continue;
    S.digits.push(t); n++;
    const same = S.digits.filter((s) => s.d === t.d);
    if (same.length > MAX_DIGIT_SAMPLES) S.digits.splice(S.digits.indexOf(same[0]), 1);
  }
  return n;
}

// 使用者回答「畫面上的步數是幾」
function answerAsk(v) {
  const a = S.ask;
  if (!a || !Number.isFinite(v) || v < 0) return;
  const n = addDigitSamples(a.glyphs, v, 0);
  S.ask = null;
  if (isDawnReading(v)) newDay(v, a.key, null); else acceptSteps(v, a.key, null);
  save();
  S.solvedKey = '';
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  if (n) setStatus(`記住了：畫面上的 ${v}`, 'ok');
  else setStatus(`已設定剩餘步數 ${v}（框裡的字數跟位數不同，沒有學字型）`, 'warn');
}

// ---------- 文字說明 ----------
function dirWord(a, b) {
  return Math.abs(a - b) === 1 ? '左右' : '上下';
}

// 道具名稱（不知道是什麼時寫「道具」）
const pieceName = (c) => (Number.isInteger(c) && c >= 0 && c <= OTHER ? typeName(c) : '道具');
const curPiece = (i) => (S.cur && S.cur.codes ? S.cur.codes[i] : null);
// 丟道具往哪邊拖：「往下」，角落「往左或往下」
const discardWay = (i) => discardSides(i).map((s) => '往' + s).join('或');
// 往上消除第 1 排的治療蛋（丟道具的一種：滿血也可以，缺血的話順便補 1 滴）。up 是 solver 列行動時標的
const isLift = (act, piece) => act.type === 'discard' && (!!act.up || isEggLift(piece, act.a));
const hpMissing = () => S.game.hp < S.game.maxHp;

function describeAction(act, piece = curPiece(act.a)) {
  if (act.type === 'swap') return `交換 ${cellName(act.a)} ↔ ${cellName(act.b)}（${dirWord(act.a, act.b)}）`;
  if (act.type === 'heal') return `把 ${cellName(act.a)} 的治療蛋拖到巢穴補血`;
  if (act.type === 'guard') return `把 ${cellName(act.a)} 的${typeName(S.settings.foxCode)}放上${act.side === 'L' ? '左' : '右'}邊守衛處`;
  if (act.type === 'chest') return `點一下 ${cellName(act.a)} 的寶箱`;
  if (isLift(act, piece)) return `往上消除 ${cellName(act.a)} 的治療蛋（拖到巢穴，${hpMissing() ? '順便補 1 滴血' : '滿血也可以'}）`;
  if (act.type === 'discard') return `丟掉 ${cellName(act.a)} 的${pieceName(piece)}（${discardWay(act.a)}拖出去）`;
  return '';
}

function shortAction(act) {
  if (act.type === 'swap') return `${cellName(act.a)}↔${cellName(act.b)}`;
  if (act.type === 'heal') return `${cellName(act.a)} 補血`;
  if (act.type === 'guard') return `${cellName(act.a)} 守衛`;
  if (act.type === 'chest') return `${cellName(act.a)} 開寶箱`;
  if (isLift(act)) return `往上消 ${cellName(act.a)}`;
  if (act.type === 'discard') return `丟 ${cellName(act.a)}`;
  return '';
}

function pastAction(act, piece) {
  if (act.type === 'swap') return `交換 ${cellName(act.a)} ↔ ${cellName(act.b)}`;
  if (act.type === 'heal') return `${cellName(act.a)} 的治療蛋補血`;
  if (act.type === 'guard') return `${cellName(act.a)} 的${typeName(S.settings.foxCode)}放上${act.side === 'L' ? '左' : '右'}邊守衛處`;
  if (act.type === 'chest') return `點開 ${cellName(act.a)} 的寶箱`;
  if (isLift(act, piece)) return `往上消除 ${cellName(act.a)} 的治療蛋`;
  if (act.type === 'discard') return `丟掉 ${cellName(act.a)} 的${pieceName(piece)}`;
  return '';
}

function describeMerges(ms) {
  return ms.map((m) => `${typeName(m.result)}（${typeName(m.code)}×${m.n}${m.wave > 0 ? '，連鎖' : ''}）`).join('、');
}

function detailText(r) {
  const parts = [];
  if (r.action.type === 'chest') {
    parts.push(`寶箱 +${r.opened} 步，不扣步數`);
    const keep = chestValue(S.cur.codes[r.action.a], S.settings);
    if (keep > r.opened + 0.05) parts.push(`留著湊 3 個合成的話預計值 ≈ ${Math.round(keep * 10) / 10} 步`);
    const sl = gameCtx().stepsLeft;
    if (sl != null && sl <= 1) parts.push('步數歸零就天黑，先點開才能繼續走');
  }
  if (r.merges.length) parts.push((r.action.type === 'swap' ? '合成 ' : '掉下來後合成 ') + describeMerges(r.merges) + (r.freed ? `，騰出 ${r.freed} 格` : ''));
  else if (r.action.type === 'swap') {
    const next = r.plan.find((p) => p.merges.length);
    parts.push(next ? '這步先排位置，之後才合成' : '這步不會立即合成');
  } else if (r.action.type === 'discard') {
    const piece = curPiece(r.action.a);
    parts.push((isLift(r.action, piece) ? '第 1 排上面沒有東西，只有那格補 1 個新道具' + (hpMissing() ? '，血量 +1' : '')
      : isDeadSpirit(piece) ? `${pieceName(piece)} 不能再合成，丟掉不可惜` : '上面的往下掉、最上面補 1 個新道具')
      + (r.plan.some((p) => p.merges.length) ? '，之後才合成' : ''));
  }
  const k = chainCount(r.merges);
  if (k >= 2) parts.push(`連鎖 ${k} 次`);
  if (r.action.type === 'heal') parts.push('血量 +1');
  const mergeExtra = r.extra - (r.opened || 0);
  if (mergeExtra > 0) parts.push(`額外 +${mergeExtra} 步`);
  return parts.join('，');
}

// ---------- 畫面 ----------
function renderAll() {
  renderAdvice();
  renderAsk();
  renderMove();
  renderBoard();
  renderGame();
}

const EXTRA_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

// 內容沒變就不要重畫按鈕，免得剛好按下去的按鈕被換掉、點擊沒反應
function setButtonsIn(box, sig, list) {
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.innerHTML = '';
  for (const { v, cls, text } of list) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mv-btn' + (cls ? ' ' + cls : '');
    b.dataset.v = String(v);
    b.textContent = text;
    box.appendChild(b);
  }
}

// 「教我看步數」：認不得畫面上的數字，或跟推算對不上時
function renderAsk() {
  const card = $('askCard');
  const a = S.ask;
  if (!a || !tracking() || S.view !== 'main' || (S.cur && S.cur.dark)) { card.hidden = true; return; }
  card.hidden = false;
  if (a.kind === 'conflict') {
    $('askTitle').textContent = '畫面上的步數是？';
    $('askDetail').textContent = `我讀到 ${a.R}，但照上一步推算應該是 ${a.E}。請點畫面左上角真正的數字，我會記住它的樣子。`;
  } else {
    $('askTitle').textContent = '教我看步數';
    $('askDetail').textContent = '步數框裡有我還不認得的數字。遊戲畫面左上角現在是幾步？點一次就會記住，之後自動讀。'
      + (a.sugg.length ? `（照推算應該是 ${a.sugg[0]}）` : '');
  }
  // 步數框的小圖，紅框是切出來的字
  const cv = $('askCanvas');
  if (a.img && cv.dataset.key !== a.key + a.kind + a.glyphs.length) {
    cv.dataset.key = a.key + a.kind + a.glyphs.length;
    drawStepPreview(cv, a.img, a.glyphs, 56);
  }
  const n = a.glyphs.length;
  let nums = n === 1 ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : n === 2 ? [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] : [];
  for (const v of a.sugg) if (!nums.includes(v)) nums.push(v);
  nums.sort((x, y) => x - y);
  const list = nums.map((v) => ({ v, text: String(v), cls: a.sugg.includes(v) ? 'pred' : '' }));
  list.push({ v: 'more', text: '其他…', cls: '' });
  setButtonsIn($('askBtns'), [a.key, a.kind, n, a.sugg.join(',')].join('|'), list);
}

function drawStepPreview(cv, img, glyphs, cssH) {
  const tmp = document.createElement('canvas');
  tmp.width = img.width; tmp.height = img.height;
  tmp.getContext('2d').putImageData(img, 0, 0);
  const s = cssH / img.height;
  const dpr = window.devicePixelRatio || 1;
  cv.style.width = img.width * s + 'px'; cv.style.height = cssH + 'px';
  cv.width = Math.round(img.width * s * dpr); cv.height = Math.round(cssH * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
  g.drawImage(tmp, 0, 0);
  g.strokeStyle = '#ff3d6e'; g.lineWidth = 1.5 / s;
  for (const b of glyphs || []) g.strokeRect(b.x0 - 1, b.y0 - 1, b.x1 - b.x0 + 3, b.y1 - b.y0 + 3);
}

// 規則的說法：「合成 Lv2 每多 1 個給 4 步」「連鎖 2 次給 1 步」「寶箱 Lv2 給 10 步」
function ruleSentence(key, v) {
  return key.startsWith('chest') ? `點開${STEP_LABELS[key]} 給 ${v} 步` : `${STEP_LABELS[key]}給 ${v} 步`;
}

// 這條規則這一步用到幾次的說法
function ruleUse(r) {
  if (r.key.startsWith('ex')) {
    const L = Number(r.key.slice(2));
    return `合成${L ? ' Lv' + L + ' ' : '蛋'}比 3 個多了 ${r.count} 個`;
  }
  if (r.key.startsWith('chain')) {
    const k = Number(r.key.slice(5));
    return `一共合成 ${k} 組${k >= CHAIN_MAX ? '以上' : ''}` + (r.count > 1 ? `（${r.count} 回）` : '');
  }
  return r.count > 1 ? `點開 ${r.count} 個${STEP_LABELS[r.key]}` : `點開${STEP_LABELS[r.key]}`;
}

function ruleQuestion(lm) {
  const r = lm.rule;
  const head = `第一次遇到「${STEP_LABELS[r.key]}」：這步${ruleUse(r)}，實際 +${lm.actual} 步` +
    (r.known ? `，扣掉已確認的 +${r.known} 剩 ${r.rest} 步` : '');
  if (r.value == null) return `${head}，${r.count} 個除不盡，多半是新掉下來的道具又連鎖了。知道正確的數字可以自己填，不然這次先不算。`;
  return `${head} → ${ruleSentence(r.key, r.value)}，對嗎？（新掉下來的道具又自己合成的話，選「這次不算」）`;
}

// 實際步數跟預計比較的說明（剩餘步數照畫面或回報；確認過的規則不會因為這樣改掉）
function extraNote(lm, actual) {
  const r = lm.rule, pred = lm.det.extra;
  if (r && r.state === 'locked') return `記住了：${ruleSentence(r.key, r.value)}，之後固定`;
  if (r && r.state === 'skipped') return `這次不算，下次遇到「${STEP_LABELS[r.key]}」再問`;
  if (r && r.kind === 'many') return `這步同時用到還沒確認的${r.keys.map((k) => `「${STEP_LABELS[k]}」`).join('')}，分不開，這次不問`;
  if (r && r.state === 'ask') return `「${STEP_LABELS[r.key]}」還沒確認`;
  if (r && r.kind === 'one') return `比已確認的規則算出來的 +${r.known} 還少，可能認錯了上一步，這次不問`;
  if (actual === pred) return '跟預計一樣';
  if (actual > pred) return `比預計多 ${actual - pred} 步，多半是新掉下來的道具又連鎖了；設定不會改`;
  return `比預計少 ${pred - actual} 步，可能認錯了上一步或數字；設定不會改`;
}

function renderMove() {
  const card = $('moveCard');
  const lm = S.lastMove;
  const btns = $('mvBtns');
  const setButtons = (sig, list) => setButtonsIn(btns, sig, list);
  $('mvUndo').hidden = true;
  $('mvAsk').textContent = '';
  if (!lm || lm.det.kind !== 'move' || !tracking()) setButtons('', []);
  if (!tracking()) { card.hidden = true; return; } // 不追蹤步數：上一步加了幾步不用問
  if (!lm) {
    if (S.note === 'newday') {
      card.hidden = false;
      $('mvTitle').textContent = '天亮了';
      $('mvDetail').textContent = S.game.stepsLeft != null
        ? `步數刷新成 ${S.game.stepsLeft} 步` + (S.settings.readSteps ? '；畫面上的數字不一樣時，會以畫面為準。' : '；不對的話可以在下面修改。')
        : '昨天的步數用完了。請在下面填今天的剩餘步數，之後每走一步會自動更新。';
    } else if (S.note === 'check') {
      card.hidden = false;
      $('mvTitle').textContent = '棋盤剛剛被蓋住一陣子';
      $('mvDetail').textContent = '如果已經過了一晚，請重新填剩餘步數。';
    } else {
      card.hidden = true;
    }
    return;
  }
  card.hidden = false;
  const d = lm.det;
  if (d.kind === 'unknown') {
    $('mvTitle').textContent = '盤面變了，但認不出上一步';
    $('mvDetail').textContent = '剩餘步數沒有自動更新。可能有格子認錯：點棋盤改正後會重新判斷；或直接用下面的 −／＋ 修正步數。';
    return;
  }
  $('mvUndo').hidden = false;
  $('mvTitle').textContent = (d.steps.length > 1 ? '上兩步：' : '上一步：') + d.steps.map((st) => pastAction(st.action, st.piece)).join('，再');
  const parts = [];
  const merges = d.steps.flatMap((st) => st.merges);
  if (merges.length) parts.push('合成 ' + describeMerges(merges));
  parts.push(`預計 +${d.extra} 步` + (d.cost ? '' : '（不扣步數）'));
  const g = S.game;
  const auto = lm.auto != null && !lm.manual;
  if (auto) parts.push(`實際 +${lm.auto} 步（畫面 ${lm.stepsBefore} → ${lm.stepsAfter}）`);
  else if (g.stepsLeft == null) parts.push('填了剩餘步數就會自動追蹤');
  else if (lm.applied != null) parts.push(`剩 ${g.stepsLeft} 步`);
  $('mvDetail').textContent = parts.join('，');
  const r = lm.rule;
  if (r && r.state === 'ask' && !lm.showManual) {
    // 第一次遇到這條規則：問一次，確認後固定
    $('mvAsk').textContent = ruleQuestion(lm);
    const list = [];
    if (r.value != null) list.push({ v: 'ruleOk', text: `對，記住 ${r.value} 步`, cls: 'pred' });
    list.push({ v: 'ruleFill', text: r.value != null ? '不對，我自己填' : '我自己填', cls: '' });
    list.push({ v: 'ruleSkip', text: '運氣好又連鎖，這次不算', cls: '' });
    setButtons(['rule', lm.id, r.key, r.value].join('|'), list);
    return;
  }
  const waiting = !auto && !lm.manual && lm.stepsBefore != null && S.settings.readSteps;
  if ((auto || waiting) && !lm.showManual) {
    // 讀得到畫面上的步數：剩餘步數照畫面，不用點
    $('mvAsk').textContent = waiting ? '等畫面上的步數停下來…' : extraNote(lm, lm.auto);
    setButtons('fix|' + (waiting ? 'w' : 'a'), [{ v: 'fix', text: waiting ? '自己填' : '讀錯了？', cls: '' }]);
    return;
  }
  $('mvAsk').textContent = lm.reported == null
    ? '實際加了幾步？點一下就會記錄'
    : `已記錄：實際 +${lm.reported} 步。` + extraNote(lm, lm.reported) + '。點別的數字可以改';
  const choices = [...EXTRA_CHOICES];
  for (const v of [d.extra, lm.reported]) if (v != null && !choices.includes(v)) choices.push(v);
  choices.sort((a, b) => a - b);
  const list = choices.map((v) => ({
    v, text: '+' + v,
    cls: [v === d.extra ? 'pred' : '', v === lm.reported ? 'chosen' : ''].filter(Boolean).join(' '),
  }));
  list.push({ v: 'more', text: '更多…', cls: '' });
  setButtons([lm.id, d.extra, lm.reported, choices.join(',')].join('|'), list);
}

// 設定的丟道具模式（保守／中間／積極／不丟）
function discardModeLabel() {
  const d = SETTING_DEFS.find((x) => x.key === 'discardMode');
  const o = d.options.find(([v]) => v === S.settings.discardMode) || d.options.find(([v]) => v === DEFAULT_SETTINGS.discardMode);
  return o[1];
}

// 預計多賺幾步（越後面的步驟打越多折、做出來的寶箱照留著的價值算，所以有小數）
function fmtSteps(v) {
  if (!Number.isFinite(v)) return '—';
  const x = Math.round(v * 10) / 10;
  return x < 0 ? `≈ −${-x} 步` : `≈ +${x} 步`;
}

// 補血、雪靈狐放守衛處：不算進建議（只看步數），可以做的時候另外提醒
function careText() {
  if (!S.cur || !S.cur.codes) return '';
  const g = gameCtx();
  const acts = careActions(S.cur.codes, g, S.settings);
  if (!acts.length) return '';
  const last = g.stepsLeft === 1 ? '只剩 1 步，用掉就天黑。' : '';
  const lines = [];
  // 想做的 Lv4 是同一系：註明會用掉多少材料（Lv k = 3^k 顆蛋），要不要做還是使用者決定
  const gl = goalLineage(S.settings);
  const use = (c) => (gl >= 0 && lineageOf(c) === gl && levelOf(c) < MAX_LEVEL
    ? `（想做${LINEAGES[gl].name} Lv4：會用掉 ${3 ** levelOf(c)} 顆蛋的材料，做 1 隻要 81 顆）` : '');
  const heals = acts.filter((a) => a.type === 'heal').map((a) => cellName(a.a));
  if (heals.length) lines.push(`缺血（${g.hp}/${g.maxHp}）：${heals.join('、')} 的治療蛋可以拖到巢穴補血${use(HEAL_EGG)}。`);
  for (const a of acts.filter((x) => x.type === 'guard')) {
    lines.push(`${cellName(a.a)} 的雪靈狐可以放上${a.side === 'L' ? '左' : '右'}邊的守衛處${use(S.settings.foxCode)}。`);
  }
  return `提醒：${lines.join('')}要花 1 步、不會多給步數，所以沒算進上面的建議，做不做你決定。${last}`;
}

// 盤面上想做的那一系各等級有幾隻
function goalStock(codes, gl) {
  const lv = [0, 0, 0, 0, 0];
  for (const c of codes) if (lineageOf(c) === gl) lv[levelOf(c)]++;
  return lv;
}

// 建議卡片最上面：想做哪一種 Lv4 的按鈕、材料進度、做出來了
function renderGoal() {
  const gl = goalLineage(S.settings);
  for (const b of document.querySelectorAll('.goal-btn')) {
    const on = b.dataset.goal === (gl >= 0 ? String(gl) : 'off');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  const note = $('goalNote');
  const d = S.goalDone;
  note.classList.toggle('done', !!d && gl < 0);
  if (d && gl < 0) {
    const name = LINEAGES[d.gl].name;
    note.textContent = `做出${name} Lv4 了！已經改回「不做」，這隻會留著（設定：${name} Lv4 至少留 ${d.keep} 隻）。想再做一隻就再按一次「${name}」。`;
    return;
  }
  if (gl < 0) { note.textContent = ''; return; }
  const name = LINEAGES[gl].name;
  // 往後看的步數：設定的比 GOAL_DEPTH 多就自動少看；代價照平常看幾步寫（模擬：平常 6 步每天約 15 步、4 步約 12.7 步）
  const cap = searchDepth() < settingDepth();
  let txt = `想做${name} Lv4：${name}系不丟，建議會先往上合` + (cap ? `，往後看改成最多 ${searchDepth()} 步（模擬做得比較快）` : '')
    + '，做出來自動改回「不做」。代價是每天少走'
    + (settingDepth() > GOAL_DEPTH ? '約 3–4 步（模擬：平常往後看 6 步每天約 15 步，想做時約 11.6 步）。' : ' 1–2 步（模擬：往後看 4 步每天約 12.7 → 11.6 步）。');
  if (S.cur && S.cur.codes && !S.cur.dark) {
    const lv = goalStock(S.cur.codes, gl);
    const eggs = lv[0] + 3 * lv[1] + 9 * lv[2] + 27 * lv[3];
    const parts = [3, 2, 1, 0].filter((L) => lv[L]).map((L) => `${typeName(gl * 5 + L)} ×${lv[L]}`);
    txt += `盤面上的材料：${parts.length ? parts.join('、') : '沒有'}（約 ${eggs} 顆蛋，做 1 隻要 81 顆）`
      + (lv[MAX_LEVEL] ? `，已經有 ${lv[MAX_LEVEL]} 隻${name} Lv4` : '') + '。';
  }
  note.textContent = txt;
}

// 換想做的 Lv4（主畫面的按鈕、設定頁）：路線是照原本的算的，重新算
function setGoal(v) {
  const prev = goalLineage(S.settings);
  S.settings.goal = v;
  S.goalDone = null;
  if (goalLineage(S.settings) !== prev) { S.follow = []; S.routeId = null; }
  save();
  if (S.view === 'main' && S.cur && S.cur.codes && !S.cur.dark) {
    S.solvedKey = S.lastKey + '#' + gameKey();
    runSolve();
  } else {
    S.solvedKey = '';
    renderAll();
  }
}

function renderAdvice() {
  const card = $('adviceCard'), alt = $('altCard');
  const has = S.cur && S.cur.codes;
  renderGoal();
  $('onboarding').hidden = !!S.cur;
  if (S.cur && S.cur.dark) {
    card.hidden = false; alt.hidden = true;
    card.classList.add('idle');
    $('adviceTitle').textContent = '現在看不到白天的棋盤';
    $('adviceDetail').textContent = '可能是夜晚（靈獸防守中）或被對話框蓋住。白天一開始就會自動顯示建議。';
    $('advicePlan').textContent = '';
    $('adviceMeta').textContent = '';
    $('adviceCare').textContent = '';
    return;
  }
  if (!has) { card.hidden = true; alt.hidden = true; return; }
  $('adviceCare').textContent = careText();
  card.hidden = false;
  const res = S.results;
  const meta = $('adviceMeta');
  const si = S.solveInfo;
  // 設定的「最多往後看幾步」比預設少、而且就是停在那裡：寫出來（看得淺比較容易來回換）；想做 Lv4 時自動少看也寫出來
  const setD = settingDepth(), maxD = searchDepth(), goalCap = maxD < setD;
  const capped = si && si.final && si.depth >= maxD && (goalCap || maxD < DEFAULT_PARAMS.depth);
  meta.textContent = si && si.final
    ? `往後看了 ${si.depth} 步` + (!capped ? '' : goalCap ? `（想做 Lv4 時最多看 ${maxD} 步，設定是 ${setD} 步）` : `（設定的上限，預設是 ${DEFAULT_PARAMS.depth} 步）`)
      + `・${(si.ms / 1000).toFixed(1)} 秒` + (si.threads > 1 ? `（${si.threads} 核心）` : '') + `・丟道具：${discardModeLabel()}・v${VERSION}`
    : '';
  if (!res.length && S.solving) {
    card.classList.add('idle');
    $('adviceTitle').textContent = '計算中…';
    $('adviceDetail').textContent = si
      ? `已經看到 ${si.depth}／${maxD} 步・${(si.ms / 1000).toFixed(1)} 秒，算到 ${maxD} 步才給建議`
      : `算到 ${maxD} 步才給建議`;
    $('advicePlan').textContent = '';
    alt.hidden = true;
    return;
  }
  if (!res.length) {
    card.classList.add('idle');
    $('adviceTitle').textContent = '目前沒有建議';
    $('adviceDetail').textContent = '辨識不到可以行動的棋盤。';
    $('advicePlan').textContent = '';
    alt.hidden = true;
    return;
  }
  card.classList.remove('idle');
  const r = res[S.altIndex] || res[0];
  $('adviceTitle').textContent = (S.altIndex ? `第 ${S.altIndex + 1} 選擇：` : '') + describeAction(r.action);
  $('adviceDetail').textContent = detailText(r);
  const keepChest = r.action.type !== 'chest' && S.cur.codes.some(isChest)
    ? '盤面上的寶箱先留著湊 3 個合成（比較划算），快沒步數時會提醒你點開。' : '';
  // 路線只寫到第一次合成（或點寶箱、丟道具）：在那之前盤面完全可以預知；之後會掉新道具，到時候再算
  const changes = (p) => p.merges.length || p.opened || p.action.type === 'chest' || p.action.type === 'discard';
  const dropOnly = (p) => p.action.type === 'discard' && !p.merges.length;
  let shown = [], tail;
  if (changes(r)) {
    tail = r.action.type === 'chest' ? '點開後上面會掉新道具，下一步到時候再算。'
      : dropOnly(r) ? (isLift(r.action, curPiece(r.action.a)) ? '消除後那格會補新道具' : '丟掉後最上面會補新道具') + '，下一步到時候再算。'
      : '這步合成後會掉新道具，下一步到時候再算。';
  } else {
    const k = r.plan.findIndex(changes);
    shown = k >= 0 ? r.plan.slice(0, k + 1) : r.plan.slice(0, 1);
    tail = k < 0 ? '往後看的步數內沒有合成。' : shown[k].action.type === 'chest' ? ''
      : dropOnly(shown[k]) ? (isLift(shown[k].action) ? '消除後' : '丟掉後') + '會補新道具，之後到時候再算。' : '合成後會掉新道具，之後到時候再算。';
  }
  // 照一開始的路線走（還沒走到掉新道具那一步）：寫出這是路線的第幾步。
  // 沒鎖住、換了路線時寫出兩條各自還能多賺幾步、騰出幾格（原路線已經走掉的那步兩條都一樣，都從現在的盤面算起）。
  // 排名也看騰出的空間（1 格新道具算 ≈ 1 步），所以步數差不多時，換路線多半是因為騰出比較多格
  const fr = res.find((x) => x.follow);
  const gain = `這條路線預計多賺 ${fmtSteps(r.steps)}。`;
  const freed = (x) => x.freed + x.plan.reduce((s, p) => s + (p.freed || 0), 0);
  const route = r.lock ? `照一開始的路線：第 ${r.lock.pos + 1}／${r.lock.len + 1} 步。` + gain
    : fr && fr.lock ? `（一開始的路線是第 ${res.indexOf(fr) + 1} 選擇）` + gain
    : fr && r === fr ? '照上一步的路線。' + gain
    : fr && S.altIndex === 0 ? `換了路線：原本的路線接下來預計多賺 ${fmtSteps(fr.steps)}、騰出 ${freed(fr)} 格，這條 ${fmtSteps(r.steps)}、騰出 ${freed(r)} 格。`
    : gain;
  // 想做的 Lv4：這條路線會做出來的話說一聲；為了往上合排在多賺比較多步的路線前面時也說
  const gl = goalLineage(S.settings);
  let goalLine = '';
  if (gl >= 0) {
    const L4 = gl * 5 + MAX_LEVEL, name = LINEAGES[gl].name;
    const makes = (x) => x.merges.some((m) => m.result === L4);
    if (makes(r)) goalLine = `這步做出${name} Lv4！`;
    else if (r.plan.some(makes)) goalLine = `照這條路線會做出${name} Lv4。`;
    // 排在多賺比較多步的路線前面、而且這條路線有合成那一系的：多半是為了往上合（不然是騰出的空間之類的）
    const most = Math.max(...res.map((x) => x.steps));
    const grows = [r, ...r.plan].some((x) => x.merges.some((m) => lineageOf(m.code) === gl));
    if (S.altIndex === 0 && grows && most - r.steps >= 0.5) goalLine += `為了往上合${name}系，排在多賺 ${fmtSteps(most)} 的路線前面。`;
  }
  $('advicePlan').textContent = goalLine + route + (shown.length
    ? `之後：${shown.map((p) => shortAction(p.action) + (p.merges.length ? `（${describeMerges(p.merges)}，騰出 ${p.freed} 格）` : '')).join(' → ')}。`
    : '') + tail + keepChest;
  const list = $('altList');
  list.innerHTML = '';
  res.slice(0, 5).forEach((x, i) => {
    const li = document.createElement('li');
    if (i === S.altIndex) li.classList.add('active');
    const t = document.createElement('span');
    t.textContent = `${i + 1}. ${shortAction(x.action)} · ${detailText(x) || '—'}`;
    const sc = document.createElement('span');
    sc.className = 'alt-score';
    sc.textContent = fmtSteps(x.steps);
    li.append(t, sc);
    li.addEventListener('click', () => { S.altIndex = i; rememberFollow(res[i]); renderAdvice(); renderBoard(); });
    list.appendChild(li);
  });
  alt.hidden = false;
}

function boardGeom(cv) {
  const r = S.cur.rect;
  const cssW = Math.min(cv.parentElement.clientWidth || 360, 560);
  const bw = cssW - BOARD_MARGIN;
  const bh = bw * (r.h / r.w);
  return { cssW, cssH: bh + BOARD_MARGIN, bw, bh, cw: bw / N, ch: bh / N, x0: BOARD_MARGIN, y0: BOARD_MARGIN };
}

function renderBoard() {
  const wrap = $('boardWrap');
  if (!S.cur) { wrap.hidden = true; return; }
  wrap.hidden = false;
  const cv = $('boardCanvas');
  const G = boardGeom(cv);
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(G.cssW * dpr); cv.height = Math.round(G.cssH * dpr);
  cv.style.height = G.cssH + 'px';
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = getComputedStyle(document.body).backgroundColor;
  g.fillRect(0, 0, G.cssW, G.cssH);
  const cur = S.cur, r = cur.rect;
  g.drawImage(cur.canvas, r.x - cur.ox, r.y - cur.oy, r.w, r.h, G.x0, G.y0, G.bw, G.bh);

  // 座標
  g.fillStyle = getComputedStyle(document.body).color;
  g.font = '600 12px -apple-system, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let c = 0; c < N; c++) g.fillText('ABCDEF'[c], G.x0 + (c + 0.5) * G.cw, BOARD_MARGIN / 2);
  for (let rr = 0; rr < N; rr++) g.fillText(String(rr + 1), BOARD_MARGIN / 2, G.y0 + (rr + 0.5) * G.ch);

  const cellRect = (i) => ({ x: G.x0 + (i % N) * G.cw, y: G.y0 + Math.floor(i / N) * G.ch });
  const center = (i) => { const p = cellRect(i); return { x: p.x + G.cw / 2, y: p.y + G.ch / 2 }; };

  // 選中的建議
  const res = S.results[S.altIndex];
  if (res) {
    for (const m of res.action.type === 'swap' ? res.merges : []) {
      if (m.wave > 0) continue;
      g.fillStyle = 'rgba(255, 61, 110, 0.22)';
      for (const i of m.cells) { const p = cellRect(i); g.fillRect(p.x + 1, p.y + 1, G.cw - 2, G.ch - 2); }
    }
    // 預計的下一步：這一步沒合成時才畫（合成後會掉新道具，到時候再算）
    if (res.plan[0] && res.action.type === 'swap' && !res.merges.length) drawAction(g, res.plan[0].action, G, cellRect, center, true);
    drawAction(g, res.action, G, cellRect, center, false);
  }

  // 辨識標籤
  if (cur.codes) {
    for (let i = 0; i < N * N; i++) {
      const p = cellRect(i);
      const code = cur.codes[i], cl = cur.cls[i];
      const unsure = code === UNKNOWN || cl.margin < S.settings.unsureMargin || cl.d > S.settings.maxDist * 0.8;
      if (unsure) {
        g.strokeStyle = '#f5b400'; g.lineWidth = 3;
        g.beginPath(); g.arc(p.x + G.cw / 2, p.y + G.ch / 2, Math.min(G.cw, G.ch) * 0.42, 0, Math.PI * 2); g.stroke();
      }
      if (S.settings.showLabels || code === UNKNOWN) {
        const label = typeShort(code);
        g.font = '700 11px -apple-system, sans-serif';
        const tw = g.measureText(label).width + 8;
        g.fillStyle = code === UNKNOWN ? '#f5b400' : typeColor(code);
        roundRect(g, p.x + 2, p.y + 2, tw, 16, 5); g.fill();
        g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle';
        g.fillText(label, p.x + 6, p.y + 10.5);
      }
    }
  }
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function drawAction(g, act, G, cellRect, center, secondary) {
  const color = secondary ? 'rgba(255,255,255,0.9)' : '#ff3d6e';
  g.save();
  g.lineWidth = secondary ? 2.5 : 4;
  g.strokeStyle = color;
  if (secondary) g.setLineDash([6, 5]);
  const box = (i) => { const p = cellRect(i); roundRect(g, p.x + 2, p.y + 2, G.cw - 4, G.ch - 4, 8); g.stroke(); };
  box(act.a);
  let tip = null;
  if (act.type === 'swap') {
    box(act.b);
    arrow(g, center(act.a), center(act.b), color, secondary, true);
    tip = center(act.b);
  } else if (act.type === 'chest') {
    const c = center(act.a);
    g.setLineDash([]);
    g.font = '22px -apple-system, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('👆', c.x + G.cw * 0.12, c.y + G.ch * 0.12);
    tip = c;
  } else if (act.type === 'discard' && !isLift(act, secondary ? undefined : curPiece(act.a))) {
    // 往外拖出棋盤：最左一直行往左、最右一直行往右、最下排往下（角落畫左右那邊）。
    // 垃圾桶畫在格子裡靠內側，箭頭從格子中間畫到棋盤邊
    const c = center(act.a), side = discardSides(act.a)[0];
    const d = side === '左' ? { x: -1, y: 0 } : side === '右' ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const to = side === '左' ? { x: G.x0 + 1, y: c.y } : side === '右' ? { x: G.x0 + G.bw - 1, y: c.y } : { x: c.x, y: G.y0 + G.bh - 1 };
    arrow(g, c, to, color, secondary, false);
    g.setLineDash([]);
    g.font = '18px -apple-system, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('🗑️', c.x - d.x * G.cw * 0.22, c.y - d.y * G.ch * 0.22);
    tip = c;
  } else {
    // 補血、往上消除治療蛋：往上拖到巢穴；放守衛處：拖到左上、右上
    const c = center(act.a);
    const to = { x: act.type === 'guard' ? (act.side === 'L' ? G.x0 + 4 : G.x0 + G.bw - 4) : c.x, y: G.y0 - 2 };
    arrow(g, c, to, color, secondary, false);
    g.setLineDash([]);
    g.font = '18px -apple-system, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(act.type === 'guard' ? '🛡️' : act.type === 'heal' || hpMissing() ? '❤️' : '🗑️', c.x, c.y);
    tip = c;
  }
  if (secondary) {
    g.setLineDash([]);
    g.fillStyle = 'rgba(0,0,0,0.65)';
    g.beginPath(); g.arc(tip.x + G.cw * 0.3, tip.y - G.ch * 0.3, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = '700 12px -apple-system, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('2', tip.x + G.cw * 0.3, tip.y - G.ch * 0.3);
  }
  g.restore();
}

function arrow(g, p, q, color, secondary, both) {
  const ang = Math.atan2(q.y - p.y, q.x - p.x);
  const len = Math.hypot(q.x - p.x, q.y - p.y);
  const pad = both ? Math.min(14, len * 0.2) : 0;
  const a = { x: p.x + Math.cos(ang) * pad, y: p.y + Math.sin(ang) * pad };
  const b = { x: q.x - Math.cos(ang) * pad, y: q.y - Math.sin(ang) * pad };
  const head = (tip, dir) => {
    const s = secondary ? 8 : 11;
    g.beginPath();
    g.moveTo(tip.x, tip.y);
    g.lineTo(tip.x - Math.cos(dir - 0.5) * s, tip.y - Math.sin(dir - 0.5) * s);
    g.lineTo(tip.x - Math.cos(dir + 0.5) * s, tip.y - Math.sin(dir + 0.5) * s);
    g.closePath(); g.fill();
  };
  if (!secondary) {
    g.save(); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 8; g.setLineDash([]);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.restore();
  }
  g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  g.fillStyle = color;
  head(b, ang);
  if (both) head(a, ang + Math.PI);
}

// 建議卡片最上面的大字：剩幾步、自動追蹤開關
function renderStepsBig() {
  const on = tracking(), n = S.game.stepsLeft;
  const big = $('stepsBig');
  big.textContent = !on ? '不追蹤步數' : n == null ? '剩 ? 步' : `剩 ${n} 步`;
  big.classList.toggle('off', !on);
  big.classList.toggle('low', on && n != null && n <= 1);
  $('stepsBigNote').textContent = !on ? '建議不管剩幾步'
    : n == null ? (S.settings.readSteps ? '還沒讀到畫面上的步數，也可以在下面填' : '在下面填一次，之後每步自動更新') : '';
  const t = $('trackSteps');
  t.textContent = '自動追蹤：' + (on ? '開' : '關');
  t.classList.toggle('on', on);
  t.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function renderGame() {
  renderStepsBig();
  $('stepsRow').hidden = !tracking();
  const gm = S.game;
  $('hpText').textContent = `${gm.hp} / ${gm.maxHp}`;
  $('guardL').textContent = '左：' + (gm.guardL ? '有' : '空');
  $('guardR').textContent = '右：' + (gm.guardR ? '有' : '空');
  $('guardL').classList.toggle('on', gm.guardL);
  $('guardR').classList.toggle('on', gm.guardR);
  const si = $('stepsInput');
  // 正在輸入時不要蓋掉使用者打的字；但如果還沒改過，就跟著自動追蹤的數字更新
  const want = gm.stepsLeft == null ? '' : String(gm.stepsLeft);
  if (document.activeElement !== si || si.value === si.dataset.shown) si.value = want;
  si.dataset.shown = want;
  si.classList.toggle('need', S.note === 'newday' && gm.stepsLeft == null);
  const rd = S.settings.readSteps ? S.ocr.rd : null;
  const fromScreen = rd && rd.value != null && rd.value === gm.stepsLeft;
  $('stepsNote').textContent = fromScreen ? '讀自遊戲畫面'
    : rd && !rd.glyphs.length ? '步數框裡找不到數字（到「校正棋盤」調整黃色框）'
      : gm.stepsLeft == null ? '填一次，之後每步自動更新' : '自動追蹤中';
}

function onGameChange() {
  save();
  if (S.cur && S.cur.codes) runSolve(); else { renderGame(); renderMove(); }
}

// ---------- 改正單一格 ----------
async function onBoardTap(ev) {
  if (!S.cur || S.cur.dark) return;
  const cv = $('boardCanvas');
  const G = boardGeom(cv);
  const box = cv.getBoundingClientRect();
  const x = ev.clientX - box.left - G.x0, y = ev.clientY - box.top - G.y0;
  if (x < 0 || y < 0 || x >= G.bw || y >= G.bh) return;
  const i = Math.floor(y / G.ch) * N + Math.floor(x / G.cw);
  const curCode = S.cur.codes ? S.cur.codes[i] : null;
  const code = await pickType(`${cellName(i)} 是什麼？`, curCode, S.cur, i);
  if (code == null) return;
  addSamples(S.cur, i, code);
  if (!S.icons[code]) S.icons[code] = cellIcon(S.cur, i);
  save();
  reclassifyCurrent();
  setStatus(`已學會：${cellName(i)} 是${typeName(code)}`, 'ok');
}

// ---------- 種類選單 ----------
let paletteFinish = null;

function pickType(title, current, snap, cellIndex) {
  const dlg = $('palette');
  $('paletteTitle').textContent = title;
  const grid = $('paletteGrid');
  grid.innerHTML = '';
  if (snap && cellIndex != null) {
    // 標題旁放一張這格的小圖，方便對照
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    c.style.cssText = 'width:44px;height:44px;border-radius:8px;vertical-align:middle;margin-left:8px';
    drawCell(c.getContext('2d'), snap, cellIndex, 0, 0, 64, 64);
    $('paletteTitle').appendChild(c);
  }
  LINEAGES.forEach((lin, li) => {
    const head = document.createElement('div');
    head.className = 'lin';
    head.textContent = lin.name;
    head.style.color = lin.color;
    grid.appendChild(head);
    lin.levels.forEach((name, lv) => {
      const code = li * 5 + lv;
      const b = document.createElement('button');
      b.value = String(code);
      if (code === current) b.classList.add('current');
      if (S.icons[code]) {
        const im = document.createElement('img');
        im.src = S.icons[code]; im.alt = '';
        b.appendChild(im);
      } else {
        const d = document.createElement('span');
        d.className = 'dot';
        d.style.background = lin.color;
        d.textContent = lv;
        b.appendChild(d);
      }
      const t = document.createElement('span');
      t.textContent = `${name}`;
      b.appendChild(t);
      grid.appendChild(b);
    });
  });
  // 前一次還沒結束的選單（例如它的 close 事件還沒送到）一律當作取消，避免答案送錯格
  if (paletteFinish) paletteFinish(null);
  return new Promise((resolve) => {
    dlg.returnValue = '';
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      dlg.removeEventListener('close', onClose);
      if (paletteFinish === finish) paletteFinish = null;
      resolve(v);
    };
    const onClose = () => {
      // 晚到的舊 close 事件：選單其實已經重新打開了，忽略
      if (dlg.open) return;
      const v = dlg.returnValue;
      finish(!v || v === 'cancel' ? null : v === 'other' ? OTHER : Number(v));
    };
    paletteFinish = finish;
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

// ---------- 校正棋盤 ----------
function ensureFrame() {
  if (S.source === 'screen') grabFromVideo();
  if (!hasFrame) {
    setStatus('請先分享螢幕或選一張截圖', 'warn');
    return false;
  }
  return true;
}

function openCalib() {
  if (!ensureFrame()) return;
  const W = frame.width, H = frame.height;
  let rect;
  if (S.rect && !aspectChanged()) rect = rectPx();
  else {
    const s = Math.min(W, H) * 0.5;
    rect = { x: (W - s) / 2, y: (H - s) / 2, w: s, h: s };
  }
  const sr = S.stepRect && Math.abs(S.stepRect.ar - W / H) <= 0.02
    ? { x: S.stepRect.x * W, y: S.stepRect.y * H, w: S.stepRect.w * W, h: S.stepRect.h * H } : null;
  // 步數框沒動過時跟著棋盤位置自動算
  S.cal = { rect, step: sr, stepAuto: !sr, view: { x: 0, y: 0, w: W, h: H }, drag: null, zoomed: false };
  $('calibZoom').textContent = '放大到棋盤';
  show('calib');
  setStatus('校正棋盤');
  renderCalib();
}

function calibGeom() {
  const cv = $('calibCanvas');
  const v = S.cal.view;
  let cssW = cv.parentElement.clientWidth || 360;
  const maxH = window.innerHeight * 0.68;
  if (cssW * (v.h / v.w) > maxH) cssW = maxH * (v.w / v.h);
  return { cssW, cssH: cssW * (v.h / v.w), s: cssW / v.w };
}

function calStep() {
  return S.cal.stepAuto ? stepRectFromBoard(S.cal.rect) : S.cal.step;
}

function calHandles() {
  const r = S.cal.rect, st = calStep();
  return {
    tl: { x: r.x, y: r.y }, br: { x: r.x + r.w, y: r.y + r.h },
    stl: { x: st.x, y: st.y }, sbr: { x: st.x + st.w, y: st.y + st.h },
  };
}

function renderCalib() {
  const cv = $('calibCanvas');
  const G = calibGeom();
  const dpr = window.devicePixelRatio || 1;
  cv.style.width = G.cssW + 'px'; cv.style.height = G.cssH + 'px';
  cv.width = Math.round(G.cssW * dpr); cv.height = Math.round(G.cssH * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const v = S.cal.view, r = S.cal.rect;
  g.drawImage(frame, v.x, v.y, v.w, v.h, 0, 0, G.cssW, G.cssH);
  const X = (x) => (x - v.x) * G.s, Y = (y) => (y - v.y) * G.s;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(0, 0, G.cssW, Y(r.y));
  g.fillRect(0, Y(r.y + r.h), G.cssW, G.cssH);
  g.fillRect(0, Y(r.y), X(r.x), Y(r.y + r.h) - Y(r.y));
  g.fillRect(X(r.x + r.w), Y(r.y), G.cssW, Y(r.y + r.h) - Y(r.y));
  g.strokeStyle = '#3cff8a'; g.lineWidth = 1.5;
  for (let k = 0; k <= N; k++) {
    g.beginPath(); g.moveTo(X(r.x + (r.w * k) / N), Y(r.y)); g.lineTo(X(r.x + (r.w * k) / N), Y(r.y + r.h)); g.stroke();
    g.beginPath(); g.moveTo(X(r.x), Y(r.y + (r.h * k) / N)); g.lineTo(X(r.x + r.w), Y(r.y + (r.h * k) / N)); g.stroke();
  }
  for (const [hx, hy] of [[r.x, r.y], [r.x + r.w, r.y + r.h]]) {
    g.beginPath(); g.arc(X(hx), Y(hy), 11, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,61,110,0.85)'; g.fill();
    g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
  }
  // 步數框（黃色）
  const st = calStep();
  g.save();
  g.strokeStyle = '#ffd400'; g.lineWidth = 2; g.setLineDash([6, 4]);
  g.strokeRect(X(st.x), Y(st.y), X(st.x + st.w) - X(st.x), Y(st.y + st.h) - Y(st.y));
  g.setLineDash([]);
  g.font = '700 12px -apple-system, sans-serif'; g.textBaseline = 'bottom'; g.textAlign = 'left';
  g.fillStyle = '#ffd400';
  g.fillText('步數', X(st.x), Y(st.y) - 3);
  for (const [hx, hy] of [[st.x, st.y], [st.x + st.w, st.y + st.h]]) {
    g.beginPath(); g.arc(X(hx), Y(hy), 8, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,212,0,0.9)'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
  }
  g.restore();
  renderCalibStep(st);
}

// 校正畫面下方：步數框的小圖和讀到的結果，方便對準
function renderCalibStep(st) {
  const img = grabStepImage(st);
  const txt = $('calibStepText');
  if (!S.settings.readSteps) { $('calibStep').hidden = true; return; }
  $('calibStep').hidden = false;
  if (!img) { txt.textContent = '步數框太小或超出畫面'; return; }
  const rd = readCounter(img, S.digits);
  drawStepPreview($('calibStepCanvas'), img, rd.glyphs, 48);
  if (!rd.glyphs.length) txt.textContent = '框裡找不到數字：把黃色框拖到遊戲左上角綠色箭頭旁的步數上';
  else if (!rd.usable) txt.textContent = '看不清楚（可能被提示蓋住，或框住了別的東西）';
  else if (rd.value != null) txt.textContent = `讀到 ${rd.value} 步`;
  else txt.textContent = `找到 ${rd.glyphs.length} 個字；回主畫面後會請你教一次是幾`;
}

function calibPoint(ev) {
  const cv = $('calibCanvas');
  const box = cv.getBoundingClientRect();
  const G = calibGeom();
  return { x: S.cal.view.x + (ev.clientX - box.left) / G.s, y: S.cal.view.y + (ev.clientY - box.top) / G.s, s: G.s };
}

function setCorner(which, x, y) {
  if (which === 'stl' || which === 'sbr') {
    const st = calStep();
    S.cal.stepAuto = false;
    const min = Math.max(8, Math.min(frame.width, frame.height) * 0.01);
    let x0 = st.x, y0 = st.y, x1 = st.x + st.w, y1 = st.y + st.h;
    if (which === 'stl') { x0 = Math.min(x, x1 - min); y0 = Math.min(y, y1 - min); }
    else { x1 = Math.max(x, x0 + min); y1 = Math.max(y, y0 + min); }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0);
    x1 = Math.min(frame.width, x1); y1 = Math.min(frame.height, y1);
    S.cal.step = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    return;
  }
  const r = S.cal.rect;
  const minSize = Math.min(frame.width, frame.height) * 0.05;
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (which === 'tl') { x0 = Math.min(x, x1 - minSize); y0 = Math.min(y, y1 - minSize); }
  else { x1 = Math.max(x, x0 + minSize); y1 = Math.max(y, y0 + minSize); }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0);
  x1 = Math.min(frame.width, x1); y1 = Math.min(frame.height, y1);
  S.cal.rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function onCalibDown(ev) {
  if (!S.cal) return;
  ev.preventDefault();
  const p = calibPoint(ev);
  // 找最近的圓點（棋盤的兩個紅點、步數框的兩個黃點）
  const hs = calHandles();
  let which = 'tl', dmin = Infinity;
  for (const [k, h] of Object.entries(hs)) {
    const d = Math.hypot(p.x - h.x, p.y - h.y) * p.s;
    if (d < dmin) { dmin = d; which = k; }
  }
  const near = dmin < 36;
  const cr = hs[which];
  S.cal.drag = { which, dx: near ? cr.x - p.x : 0, dy: near ? cr.y - p.y : 0 };
  $('nudgeWhich').value = which;
  setCorner(which, p.x + S.cal.drag.dx, p.y + S.cal.drag.dy);
  $('calibCanvas').setPointerCapture(ev.pointerId);
  renderCalib();
}

function onCalibMove(ev) {
  if (!S.cal || !S.cal.drag) return;
  ev.preventDefault();
  const p = calibPoint(ev);
  setCorner(S.cal.drag.which, p.x + S.cal.drag.dx, p.y + S.cal.drag.dy);
  renderCalib();
}

function onCalibUp() { if (S.cal) S.cal.drag = null; }

function calibZoom() {
  const c = S.cal;
  if (c.zoomed) {
    c.view = { x: 0, y: 0, w: frame.width, h: frame.height };
    c.zoomed = false;
    $('calibZoom').textContent = '放大到棋盤';
  } else {
    const m = 0.12, r = c.rect;
    const x = Math.max(0, r.x - r.w * m), y = Math.max(0, r.y - r.h * m);
    c.view = { x, y, w: Math.min(frame.width, r.x + r.w * (1 + m)) - x, h: Math.min(frame.height, r.y + r.h * (1 + m)) - y };
    c.zoomed = true;
    $('calibZoom').textContent = '顯示整個畫面';
  }
  renderCalib();
}

function calibNudge(dx, dy) {
  const which = $('nudgeWhich').value;
  const step = Math.max(1, Math.round(frame.width / 900));
  const h = calHandles()[which];
  setCorner(which, h.x + dx * step, h.y + dy * step);
  renderCalib();
}

function calibDone() {
  const r = S.cal.rect;
  const W = frame.width, H = frame.height;
  S.rect = { x: r.x / W, y: r.y / H, w: r.w / W, h: r.h / H, ar: W / H };
  const st = S.cal.step;
  const newStep = S.cal.stepAuto || !st ? null : { x: st.x / W, y: st.y / H, w: st.w / W, h: st.h / H, ar: W / H };
  // 步數框大小變了，字高比例就不能比了（字型樣本照用）
  if (JSON.stringify(newStep) !== JSON.stringify(S.stepRect)) for (const t of S.digits) t.h = 0;
  S.stepRect = newStep;
  S.ocr = { key: '', sig: '', n: 0, rd: null };
  S.ask = null;
  S.cal = null;
  S.lastKey = ''; S.solvedKey = '';
  S.prevStable = null; S.trackedKey = '';
  save();
  if (!S.samples.length) openTeach();
  else { show('main'); scanOnce(true); }
}

// ---------- 標記道具 ----------
function openTeach() {
  if (!ensureFrame()) return;
  if (!S.rect) { openCalib(); return; }
  if (aspectChanged()) { setStatus('畫面比例變了，請重新校正棋盤', 'warn'); openCalib(); return; }
  const snap = snapshot();
  const feats = boardFeatureSets(snap.img, snap.ox, snap.oy, snap.rect);
  S.teach = { snap, feats, groups: [], codes: [] };
  regroup();
  show('teach');
  setStatus('標記道具');
}

function predictGroup(g) {
  if (!S.samples.length) return null;
  const votes = new Map();
  for (const i of g) {
    const c = classify(S.teach.feats[i], S.samples);
    if (c.code >= 0 && c.d <= S.settings.maxDist) votes.set(c.code, (votes.get(c.code) || 0) + 1);
  }
  let best = null, bn = 0;
  for (const [c, n] of votes) if (n > bn) { bn = n; best = c; }
  return bn * 2 > g.length ? best : null;
}

function regroup() {
  const t = S.teach;
  const thr = Number($('clusterSlider').value);
  t.groups = cluster(t.feats, thr);
  t.codes = t.groups.map(predictGroup);
  t.auto = t.codes.map((c) => c != null);
  renderTeach();
}

function renderTeach() {
  const t = S.teach;
  const list = $('clusterList');
  list.innerHTML = '';
  $('clusterCount').textContent = `${t.groups.length} 組`;
  t.groups.forEach((g, gi) => {
    const div = document.createElement('div');
    div.className = 'cluster' + (t.codes[gi] != null ? ' done' : '');
    const head = document.createElement('div');
    head.className = 'cluster-head';
    const name = document.createElement('span');
    const code = t.codes[gi];
    name.className = 'cluster-name' + (code == null ? ' unset' : '');
    name.textContent = code == null ? '還沒選' : typeName(code) + (t.auto[gi] ? '（自動帶入）' : '');
    const cnt = document.createElement('span');
    cnt.className = 'cluster-count';
    cnt.textContent = `${g.length} 格`;
    const sp = document.createElement('span');
    sp.className = 'spacer';
    const btn = document.createElement('button');
    btn.textContent = '選種類';
    btn.addEventListener('click', async () => {
      const c = await pickType(`這一組（${g.length} 格）是什麼？`, code, t.snap, g[0]);
      if (c == null) return;
      t.codes[gi] = c; t.auto[gi] = false;
      renderTeach();
    });
    head.append(name, cnt, sp, btn);
    const cells = document.createElement('div');
    cells.className = 'cluster-cells';
    for (const i of g) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      c.title = cellName(i) + '：點一下移到新的一組';
      drawCell(c.getContext('2d'), t.snap, i, 0, 0, 64, 64);
      if (g.length > 1) {
        c.addEventListener('click', () => {
          t.groups[gi] = g.filter((x) => x !== i);
          t.groups.push([i]);
          t.codes.push(predictGroup([i]));
          t.auto.push(t.codes[t.codes.length - 1] != null);
          renderTeach();
        });
      }
      cells.appendChild(c);
    }
    div.append(head, cells);
    list.appendChild(div);
  });
}

function teachSave() {
  const t = S.teach;
  let n = 0;
  t.groups.forEach((g, gi) => {
    const code = t.codes[gi];
    if (code == null) return;
    for (const i of g) { addSamples(t.snap, i, code); n++; }
    S.icons[code] = cellIcon(t.snap, g[0]);
  });
  if (!n) { alert('還沒有選任何一組的種類。'); return; }
  S.refMedian = boardMedian(t.snap.img, t.snap.ox, t.snap.oy, t.snap.rect);
  const left = t.codes.filter((c) => c == null).length;
  save();
  S.teach = null;
  S.lastKey = ''; S.solvedKey = '';
  S.prevStable = null; S.trackedKey = '';
  show('main');
  scanOnce(true);
  if (left) setStatus(`已儲存；還有 ${left} 組沒選，之後可以點格子補上`, 'warn');
}

// ---------- 設定 ----------
function renderSettings() {
  const form = $('settingsForm');
  form.innerHTML = '';
  for (const d of SETTING_DEFS) {
    if (d.section) {
      const s = document.createElement('div');
      s.className = 'section'; s.textContent = d.section;
      form.appendChild(s);
      continue;
    }
    const id = 'set_' + d.key;
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = d.label;
    const isRule = STEP_KEYS.includes(d.key);
    if (isRule) {
      const tag = document.createElement('span');
      const ok = S.confirmed.has(d.key);
      tag.className = 'rule-tag' + (ok ? ' ok' : '');
      tag.textContent = ok ? '已確認' : '還沒確認';
      lab.append(' ', tag);
    }
    let input;
    if (d.type === 'bool') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!S.settings[d.key];
      input.addEventListener('change', () => { S.settings[d.key] = input.checked; settingsChanged(); });
    } else if (d.type === 'code') {
      input = document.createElement('select');
      for (const c of ALL_CODES) {
        if (c === OTHER) continue;
        const o = document.createElement('option');
        o.value = String(c); o.textContent = `${LINEAGES[Math.floor(c / 5)].name} · ${typeName(c)}`;
        input.appendChild(o);
      }
      input.value = String(S.settings[d.key] ?? DEFAULT_FOX);
      input.addEventListener('change', () => { S.settings[d.key] = Number(input.value); settingsChanged(); });
    } else if (d.type === 'choice') {
      input = document.createElement('select');
      for (const [v, t] of d.options) {
        const o = document.createElement('option');
        o.value = v; o.textContent = t;
        input.appendChild(o);
      }
      input.value = String(S.settings[d.key] ?? DEFAULT_SETTINGS[d.key]);
      if (d.key === 'goal') input.value = goalLineage(S.settings) >= 0 ? String(goalLineage(S.settings)) : 'off';
      input.addEventListener('change', () => {
        if (d.key === 'goal') { setGoal(input.value); return; }
        S.settings[d.key] = input.value; settingsChanged();
      });
    } else {
      input = document.createElement('input');
      input.type = 'number';
      input.min = d.min; input.max = d.max; input.step = d.step;
      input.value = S.settings[d.key];
      input.addEventListener('change', () => {
        const v = Number(input.value);
        if (!Number.isFinite(v)) { input.value = S.settings[d.key]; return; }
        const c = Math.min(d.max, Math.max(d.min, v));
        S.settings[d.key] = c;
        if (c !== v) { input.value = c; setStatus(`「${d.label}」只能填 ${d.min}～${d.max}，已改成 ${c}`, 'warn'); }
        if (isRule && !S.confirmed.has(d.key)) {
          // 自己填的規則就算確認了，之後不會再問
          S.confirmed.add(d.key);
          const tag = lab.querySelector('.rule-tag');
          if (tag) { tag.className = 'rule-tag ok'; tag.textContent = '已確認'; }
        }
        settingsChanged();
      });
    }
    input.id = id;
    form.append(lab, input);
    if (d.desc) {
      const ds = document.createElement('div');
      ds.className = 'desc'; ds.textContent = d.desc;
      form.appendChild(ds);
    }
  }
  const counts = new Map();
  for (const s of S.samples) counts.set(s.code, (counts.get(s.code) || 0) + 1);
  $('sampleInfo').textContent = S.samples.length
    ? `已學會 ${counts.size} 種道具，共 ${S.samples.length} 筆樣本。資料只存在這台裝置的瀏覽器裡。`
    : '還沒有學習資料。';
  const ds = [...new Set(S.digits.map((t) => t.d))].sort((a, b) => a - b);
  $('digitInfo').textContent = ds.length
    ? `已學會畫面上的數字：${ds.join(' ')}（共 ${S.digits.length} 筆樣本）。`
    : '還沒學過畫面上的數字；第一次讀步數時會請你教一次。';
  const open = STEP_KEYS.filter((k) => !S.confirmed.has(k));
  $('stepLogInfo').textContent = open.length
    ? `額外步數還沒確認的規則：${open.map((k) => STEP_LABELS[k]).join('、')}。第一次遇到時會在「上一步」卡片問你一次，確認後就固定；運氣好掉下來又連鎖多給的步數不會改到設定。`
    : '額外步數的規則都確認過了，之後只會照畫面更新剩餘步數，不會再改設定。';
}

function settingsChanged() {
  if (S.settings.trackSteps === false) stopTracking();
  save();
  restartTimer();
  S.solvedKey = '';
}

// 關掉自動追蹤：忘掉剩餘步數（之後再打開時重新讀畫面或重填，不會用到過時的數字），不再問步數
function stopTracking() {
  S.game.stepsLeft = null;
  S.ask = null;
  S.note = null;
  S.ocr.rd = null; S.ocr.key = ''; S.ocr.n = 0;
}

function setTracking(on) {
  S.settings.trackSteps = on;
  if (on) { S.ocr.key = ''; S.ocr.n = 0; } // 下一次盤面穩定時重新讀畫面上的步數
  settingsChanged();
  if (S.cur && S.cur.codes) runSolve(); else renderAll();
  setStatus(on ? '自動追蹤剩餘步數：開' : '不追蹤剩餘步數：建議不管剩幾步', 'ok');
}

// ---------- 事件 ----------
// ---------- 新版本 ----------
// Safari 有時重新整理後還是用舊的快取。網頁定時讀伺服器上的 version.js（不用快取），
// 版本跟自己不一樣就提示；按「更新」先重新下載每個檔案（蓋掉舊快取），再用新網址打開。
const UPDATE_EVERY = 10 * 60 * 1000;
let updateAt = 0;

async function checkUpdate(force = false) {
  if (!force && Date.now() - updateAt < 60 * 1000) return S.newVersion;
  updateAt = Date.now();
  try {
    const res = await fetch(`js/version.js?t=${Date.now()}`, { cache: 'no-store' });
    const m = res.ok ? /VERSION\s*=\s*'([^']+)'/.exec(await res.text()) : null;
    if (m) S.newVersion = m[1] !== VERSION ? m[1] : null;
  } catch (e) {
    // 離線或伺服器沒回應：下次再看
  }
  renderUpdate();
  return S.newVersion;
}

function renderUpdate() {
  const bar = $('updateBar'), v = S.newVersion;
  bar.hidden = !v || v === S.updateLater;
  if (!bar.hidden) {
    $('updateNow').disabled = false;
    $('updateText').textContent = `網頁有新版本（v${v}，現在這頁是 v${VERSION}）。按「更新」載入，之後要再按一次「分享螢幕」。`;
  }
}

async function applyUpdate() {
  const v = S.newVersion;
  if (!v) return;
  save();
  $('updateNow').disabled = true;
  $('updateText').textContent = '下載新版本中…';
  await Promise.all(FILES.map((f) => fetch(f, { cache: 'reload' }).catch(() => null)));
  location.replace(location.pathname + '?v=' + encodeURIComponent(v));
}

function bind() {
  document.addEventListener('pointerdown', unlockAudio, true);
  $('updateNow').addEventListener('click', applyUpdate);
  $('updateLater').addEventListener('click', () => { S.updateLater = S.newVersion; renderUpdate(); });
  $('btnShare').addEventListener('click', startShare);
  $('btnImage').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadImageBlob(f);
    e.target.value = '';
  });
  document.addEventListener('paste', (e) => {
    const items = e.clipboardData ? [...e.clipboardData.items] : [];
    const it = items.find((x) => x.type && x.type.startsWith('image/'));
    if (it) { e.preventDefault(); loadImageBlob(it.getAsFile()); }
  });
  $('btnCalibrate').addEventListener('click', openCalib);
  $('btnTeach').addEventListener('click', openTeach);
  $('btnSettings').addEventListener('click', () => { renderSettings(); $('dataBox').hidden = true; show('settings'); });
  for (const b of document.querySelectorAll('.goal-btn')) b.addEventListener('click', () => setGoal(b.dataset.goal));

  const cc = $('calibCanvas');
  cc.addEventListener('pointerdown', onCalibDown);
  cc.addEventListener('pointermove', onCalibMove);
  cc.addEventListener('pointerup', onCalibUp);
  cc.addEventListener('pointercancel', onCalibUp);
  $('calibZoom').addEventListener('click', calibZoom);
  $('calibRefresh').addEventListener('click', () => { if (S.source === 'screen') grabFromVideo(); renderCalib(); });
  for (const b of document.querySelectorAll('button.nudge')) {
    b.addEventListener('click', () => calibNudge(Number(b.dataset.dx), Number(b.dataset.dy)));
  }
  $('calibCancel').addEventListener('click', () => { S.cal = null; show('main'); if (S.cur) renderAll(); });
  $('calibDone').addEventListener('click', calibDone);

  $('clusterSlider').addEventListener('input', () => { if (S.teach) regroup(); });
  $('teachCancel').addEventListener('click', () => { S.teach = null; show('main'); });
  $('teachSave').addEventListener('click', teachSave);

  $('settingsDone').addEventListener('click', () => {
    show('main');
    if (S.cur && S.cur.codes) reclassifyCurrent(); else if (hasFrame) scanOnce(true);
  });
  $('clearSamples').addEventListener('click', () => {
    if (!confirm('確定要清除所有學過的道具樣本嗎？')) return;
    S.samples = []; S.icons = {}; S.refMedian = null; save(); renderSettings();
  });
  $('clearDigits').addEventListener('click', () => {
    if (!confirm('確定要清除學過的步數數字嗎？之後會重新請你教。')) return;
    S.digits = []; S.ask = null; save(); renderSettings();
  });
  $('clearStepLog').addEventListener('click', () => {
    if (!confirm('額外步數恢復預設值，只保留一開始就確認過的規則（蛋、Lv1、Lv2、Lv3 每多 1 個 +1／+3／+9／+27、連鎖 3 次 +1、寶箱 2／10／50／250），其他之後重新問你。確定嗎？')) return;
    S.confirmed = new Set(DEFAULT_CONFIRMED);
    for (const k of STEP_KEYS) S.settings[k] = DEFAULT_SETTINGS[k];
    save(); renderSettings(); S.solvedKey = '';
  });
  $('resetSettings').addEventListener('click', () => {
    S.settings = { ...DEFAULT_SETTINGS }; S.confirmed = new Set(DEFAULT_CONFIRMED);
    save(); renderSettings(); restartTimer(); S.solvedKey = '';
  });
  $('exportData').addEventListener('click', () => {
    const box = $('dataBox');
    box.hidden = false; box.value = serialize(); box.focus(); box.select();
    if (navigator.clipboard) navigator.clipboard.writeText(box.value).then(() => setStatus('已複製到剪貼簿', 'ok')).catch(() => {});
  });
  $('importData').addEventListener('click', () => {
    const box = $('dataBox');
    if (box.hidden || !box.value.trim()) { box.hidden = false; box.value = ''; box.focus(); return; }
    try {
      JSON.parse(box.value);
      localStorage.setItem(STORE, box.value.trim());
      load(); renderSettings(); restartTimer();
      setStatus('匯入完成', 'ok');
    } catch (e) {
      alert('這段文字不是正確的匯出資料。');
    }
  });

  $('boardCanvas').addEventListener('click', onBoardTap);
  $('trackSteps').addEventListener('click', () => setTracking(!tracking()));

  document.querySelector('.gamestate').addEventListener('click', (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (!act) return;
    const g = S.game;
    if (act === 'hp-') g.hp = Math.max(0, g.hp - 1);
    if (act === 'hp+') g.hp = Math.min(g.maxHp, g.hp + 1);
    if (act === 'max-') { g.maxHp = Math.max(1, g.maxHp - 1); g.hp = Math.min(g.hp, g.maxHp); }
    if (act === 'max+') g.maxHp = Math.min(30, g.maxHp + 1);
    if (act === 'guardL') g.guardL = !g.guardL;
    if (act === 'guardR') g.guardR = !g.guardR;
    if (act === 'steps-' || act === 'steps+') {
      g.stepsLeft = Math.max(0, (g.stepsLeft ?? 0) + (act === 'steps+' ? 1 : -1));
      stepsEditedByHand();
    }
    onGameChange();
  });
  $('stepsInput').addEventListener('change', () => {
    const si = $('stepsInput');
    const v = si.value.trim();
    // 失去焦點時瀏覽器可能送出沒有實際修改的 change（例如自動追蹤已經更新過數字），忽略
    if (v === si.dataset.shown) return;
    const n = v === '' ? null : Math.max(0, Math.round(Number(v)) || 0);
    const rd = S.ocr.rd;
    if (n != null && rd && rd.usable && S.ocr.key === S.trackedKey) {
      // 填的就是畫面上的數字：順便教字型，也用來學上一步加了幾步
      S.ask = { key: S.ocr.key, kind: 'unknown', glyphs: rd.glyphs, sugg: [], R: rd.value, E: S.game.stepsLeft, img: rd.img };
      si.blur();
      answerAsk(n);
      return;
    }
    S.game.stepsLeft = n;
    stepsEditedByHand();
    onGameChange();
  });
  $('stepsInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('mvBtns').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const lm = S.lastMove;
    if (!lm || lm.det.kind !== 'move') return;
    if (b.dataset.v === 'fix') { lm.showManual = true; renderMove(); return; }
    if (b.dataset.v === 'ruleOk') { confirmRule(lm.rule && lm.rule.value); return; }
    if (b.dataset.v === 'ruleSkip') { skipRule(); return; }
    if (b.dataset.v === 'ruleFill') {
      const r = lm.rule;
      if (!r) return;
      const t = prompt(`${STEP_LABELS[r.key]}給幾步？確認後就固定（之後可以在設定改）`, String(r.value ?? S.settings[r.key]));
      if (t == null || t.trim() === '') return;
      const v = Math.round(Number(t));
      if (Number.isFinite(v) && v >= 0) confirmRule(v);
      return;
    }
    if (b.dataset.v === 'more') {
      const t = prompt('實際加了幾步？', String(lm.reported ?? lm.det.extra));
      if (t == null) return;
      const v = Math.round(Number(t));
      if (Number.isFinite(v) && v >= 0) reportExtra(v);
    } else {
      reportExtra(Number(b.dataset.v));
    }
  });
  $('mvUndo').addEventListener('click', undoMove);
  $('askBtns').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !S.ask) return;
    if (b.dataset.v === 'more') {
      const t = prompt('遊戲畫面左上角現在是幾步？', S.ask.sugg.length ? String(S.ask.sugg[0]) : '');
      if (t == null || t.trim() === '') return;
      answerAsk(Math.round(Number(t)));
    } else {
      answerAsk(Number(b.dataset.v));
    }
  });
  $('askCalib').addEventListener('click', openCalib);

  let rt = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (S.view === 'calib' && S.cal) renderCalib();
      if (S.view === 'main' && S.cur) renderBoard();
    }, 120);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.stream && !S.wakeLock) requestWakeLock();
    if (!document.hidden) checkUpdate();
  });
}

load();
bind();
renderGame();
$('appVer').textContent = 'v' + VERSION;
setTimeout(() => checkUpdate(true), 3000);
setInterval(() => { if (!document.hidden) checkUpdate(true); }, UPDATE_EVERY);
if (S.migrated.length) {
  save();
  setStatus(`已更新：${S.migrated.join('；')}`, 'ok');
} else if (S.rect && S.samples.length) setStatus('按「分享螢幕」開始');

// 測試和除錯用：idle() 等建議算完
const idle = () => new Promise((res) => { const w = () => (S.solving ? setTimeout(w, 20) : res()); w(); });
window.__m3 = { S, frame, scanOnce, runSolve, loadImageBlob, reportExtra, answerAsk, confirmRule, skipRule, idle, trackMove, gameCtx, checkUpdate, VERSION, beeps: () => beeps };
