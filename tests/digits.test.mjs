// 讀步數（數字辨識）測試：用程式畫出類似遊戲的步數框（綠色箭頭、深色底、白字、彩色圖示裡的白色斜線）。
// 執行：node tests/digits.test.mjs
import assert from 'node:assert/strict';
import { segment, readCounter, labelGlyphs } from '../js/digits.js';

const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

// text：要畫的數字；scale：每個字型點幾個像素；big：在前面畫一個放大的字（模擬「+3」提示）
function makeBox(text, { scale = 4, big = null, tint = 1 } = {}) {
  const W = 150, H = 48;
  const px = new Float32Array(W * H * 3);
  const set = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 3; px[i] = r; px[i + 1] = g; px[i + 2] = b;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, 60, 120, 90);          // 草地
  for (let y = 8; y < 40; y++) for (let x = 0; x < 22; x++) set(x, y, 80, 200, 60);         // 綠色箭頭
  for (let y = 9; y < 39; y++) for (let x = 24; x < 118; x++) set(x, y, 32, 40, 48);        // 深色底
  for (let y = 6; y < 42; y++) for (let x = 122; x < 148; x++) set(x, y, 230, 120, 30);     // 橘色圖示
  for (let k = 0; k < 30; k++) { set(140 - Math.floor(k / 3), 8 + k, 250, 250, 250); set(141 - Math.floor(k / 3), 8 + k, 250, 250, 250); }
  const draw = (ch, x0, y0, sc) => {
    FONT[ch].forEach((row, r) => [...row].forEach((bit, c) => {
      if (bit !== '1') return;
      // 每個點畫大 1 像素，斜筆畫才會連在一起（像一般字型）
      for (let dy = -1; dy <= sc; dy++) for (let dx = -1; dx <= sc; dx++) set(x0 + c * sc + dx, y0 + r * sc + dy, 235, 235, 235);
    }));
  };
  let x = 50;
  if (big != null) { draw(big, 28, 4, 6); x = 70; }
  for (const ch of String(text)) { draw(ch, x, 10, scale); x += 6 * scale; }
  // 模糊一點，像縮放過的畫面
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x2 = 0; x2 < W; x2++) {
      for (let ch = 0; ch < 3; ch++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy, xx = x2 + dx;
          if (yy < 0 || xx < 0 || yy >= H || xx >= W) continue;
          s += px[(yy * W + xx) * 3 + ch]; n++;
        }
        out[(y * W + x2) * 4 + ch] = (s / n) * tint;
      }
      out[(y * W + x2) * 4 + 3] = 255;
    }
  }
  return { data: out, width: W, height: H };
}

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); } catch (e) { console.error('✗', name); throw e; }
}

test('切字：「12」切出 2 個字，不會切到綠色箭頭和圖示裡的白色斜線', () => {
  const seg = segment(makeBox('12'));
  assert.equal(seg.glyphs.length, 2);
  assert.ok(seg.consistent);
  assert.ok(seg.glyphs.every((g) => g.x0 > 24 && g.x1 < 118));
});

test('沒學過時：切得出字但認不得 → 要問使用者', () => {
  const r = readCounter(makeBox('7'), []);
  assert.ok(r.usable);
  assert.equal(r.value, null);
  assert.equal(r.unknown, 1);
});

test('教過「12」「7」以後：讀得出 21、17、7；沒看過的 3 會被當成認不得', () => {
  const tpl = [];
  tpl.push(...labelGlyphs(segment(makeBox('12')).glyphs, 12));
  tpl.push(...labelGlyphs(segment(makeBox('7')).glyphs, 7));
  assert.equal(readCounter(makeBox('21'), tpl).value, 21);
  assert.equal(readCounter(makeBox('17'), tpl).value, 17);
  assert.equal(readCounter(makeBox('7', { tint: 0.92 }), tpl).value, 7);
  const r = readCounter(makeBox('13'), tpl);
  assert.equal(r.value, null);
  assert.equal(r.unknown, 1);
  assert.equal(r.reads[0].d, 1);
});

test('位數對不上就不學', () => {
  assert.equal(labelGlyphs(segment(makeBox('12')).glyphs, 5).length, 0);
});

test('「+3」這類放大的提示蓋住數字：不採用', () => {
  const tpl = [...labelGlyphs(segment(makeBox('12')).glyphs, 12), ...labelGlyphs(segment(makeBox('3')).glyphs, 3)];
  const r = readCounter(makeBox('1', { big: 3 }), tpl);
  assert.equal(r.usable, false);
  assert.equal(r.value, null);
});

test('全部 0–9 教過一次後都讀得對', () => {
  const tpl = [];
  for (let d = 0; d <= 9; d++) tpl.push(...labelGlyphs(segment(makeBox(String(d))).glyphs, d));
  for (const v of [0, 5, 8, 9, 10, 14, 15, 19, 20, 36]) assert.equal(readCounter(makeBox(String(v)), tpl).value, v, String(v));
});

console.log(`\n${pass} 項通過`);
