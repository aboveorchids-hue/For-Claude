// 在背景執行緒計算建議，讓分享畫面和按鈕不會因為往後看很多步、模擬掉落而卡住。
import { solve } from './solver.js';
import { solveWithDrops, spawnDist } from './mc.js';

self.onmessage = (e) => {
  const { id, board, ctx, params, spawn, drops } = e.data;
  const t0 = performance.now();
  let lastPost = 0;
  const info = {};
  // 一層一層加深：超過 0.3 秒還沒算完時，先送出目前最深那層的結果（模擬掉落的版本之後再用剩下的時間模擬）
  const onIter = (res, depth) => {
    const t = performance.now();
    if (t - t0 > 300 && t - lastPost > 300) {
      lastPost = t;
      self.postMessage({ id, results: res, depth, ms: t - t0, final: false });
    }
  };
  const results = drops
    ? solveWithDrops(board, ctx, params, info, onIter, { dist: spawnDist(spawn) })
    : solve(board, ctx, params, info, onIter);
  self.postMessage({ id, results, depth: info.depth, ms: info.ms, mcN: info.mcN, final: true });
};
