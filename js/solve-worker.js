// 在背景執行緒計算建議（app 會同時開好幾個，各算一部分第一步：params.part），讓分享畫面和按鈕不會因為往後看很多步而卡住。
import { solve } from './solver.js';

self.onmessage = (e) => {
  const { id, board, ctx, params, i } = e.data;
  const t0 = performance.now();
  const info = {};
  // 一層一層加深：每算完一層只回報進度（看到第幾步），算到設定的步數才送出建議
  const results = solve(board, ctx, params, info, (res, depth) => {
    self.postMessage({ id, i, depth, ms: performance.now() - t0, final: false });
  });
  self.postMessage({ id, i, results, depth: info.depth, ms: info.ms, final: true });
};
