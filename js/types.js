// 道具種類定義：5 個系列 × 等級 0–4，加上「其他」。
// 代碼 code = 系列索引 × 5 + 等級。等級 0 是蛋/元寶這類基本道具。

export const N = 6;            // 棋盤 6 × 6
export const MAX_LEVEL = 4;    // 等級 4 視為無法再合成
export const UNKNOWN = -1;     // 看不清楚或剛掉下來、還不知道是什麼
export const EMPTY = -2;       // 模擬時暫時空出的格子
export const OTHER = 25;       // 其他（不會參與合成的東西）

export const LINEAGES = [
  { key: 'fire',  name: '火', color: '#f08a24', levels: ['橘蛋', '火團', '小火龍', '飛火龍', '火 Lv4'] },
  { key: 'water', name: '水', color: '#2f8be0', levels: ['水滴', '水殼', '水龜', '大水龜', '水 Lv4'] },
  { key: 'grass', name: '草', color: '#33a852', levels: ['綠蛋', '葉芽', '葉苞', '花靈蟾', '草 Lv4'] },
  { key: 'pink',  name: '心', color: '#ec5f93', levels: ['治療蛋', '粉靈', '雪靈狐', '心 Lv3', '心 Lv4'] },
  { key: 'gold',  name: '金', color: '#d6a514', levels: ['金元寶', '寶箱', '寶箱 Lv2', '寶箱 Lv3', '寶箱 Lv4'] },
];

export const FIRE = 0, WATER = 1, GRASS = 2, PINK = 3, GOLD = 4;
export const HEAL_EGG = PINK * 5 + 0;      // 治療蛋
export const DEFAULT_FOX = PINK * 5 + 2;   // 雪靈狐（預設；可在設定裡改）

export const code = (lineage, level) => lineage * 5 + level;
export const lineageOf = (c) => (c >= 0 && c < 25 ? Math.floor(c / 5) : -1);
export const levelOf = (c) => (c >= 0 && c < 25 ? c % 5 : -1);
export const isMatchable = (c) => c >= 0 && c < 25 && c % 5 < MAX_LEVEL;

export function typeName(c) {
  if (c === OTHER) return '其他';
  if (c === UNKNOWN) return '？';
  if (c < 0 || c >= 25) return '';
  return LINEAGES[lineageOf(c)].levels[levelOf(c)];
}

export function typeShort(c) {
  if (c === OTHER) return '×';
  if (c === UNKNOWN) return '?';
  if (c < 0 || c >= 25) return '';
  return LINEAGES[lineageOf(c)].name + levelOf(c);
}

export function typeColor(c) {
  if (c < 0 || c >= 25) return '#888';
  return LINEAGES[lineageOf(c)].color;
}

export const ALL_CODES = [...Array(25).keys(), OTHER];

// 格子座標：直行 A–F（由左到右），橫排 1–6（由上到下），例如 C4。
export const cellName = (i) => 'ABCDEF'[i % N] + (Math.floor(i / N) + 1);
