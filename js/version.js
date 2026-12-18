// 網頁的版本：每次更新網頁都要改這裡。
// 網頁會定時讀這個檔案（不用快取），發現伺服器上的版本跟自己不一樣，就提示「有新版本」。
export const VERSION = '1218.1';

// 按「更新」時先重新下載這些檔案（蓋掉 Safari 的舊快取），再重新打開網頁
export const FILES = [
  './', 'index.html', 'css/app.css',
  'js/app.js', 'js/version.js', 'js/types.js', 'js/solver.js', 'js/learn.js',
  'js/digits.js', 'js/vision.js', 'js/solve-worker.js',
];
