// 在背景執行緒計算建議，讓分享畫面和按鈕不會因為往後看很多步而卡住。
import { solve } from './solver.js';

self.onmessage = (e) => {
  const { id, board, ctx, params } = e.data;
  const t0 = performance.now();
  let lastPost = 0;
  const info = {};
  // 一層一層加深：超過 0.3 秒還沒算完時，先送出目前最深那層的結果
  const results = solve(board, ctx, params, info, (res, depth) => {
    const t = performance.now();
    if (t - t0 > 300 && t - lastPost > 300) {
      lastPost = t;
      self.postMessage({ id, results: res, depth, ms: t - t0, final: false });
    }
  });
  self.postMessage({ id, results, depth: info.depth, ms: info.ms, final: true });
};
