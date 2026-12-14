// 让 localStorage 及时落盘（桌宠的位置 lulupet.petWindow 等）。
//
// 渲染进程的 localStorage.setItem 只是交给 Chromium 的存储服务；存储服务攒一会儿再写进 LevelDB：至少等 5 秒，写得多时
// 还按「每小时最多 60 次」限速，可能要等半分钟以上才真的写盘。正常退出时 Chromium 会把攒着的写下去；可注销时进程不一定
// 能正常退出：systemd 结束整组进程（子进程同时没了，主进程接着 FATAL「GPU process isn't usable」），AppImage 版的挂载点
// 也跟着没了（主进程 SIGBUS），攒着的就丢了 → 下次登录桌宠回到「放回右下角」之前的位置（Fedora KDE 实测碰到过一次，
// design/linux-fedora/README.md）。
// 所以：窗口挪动后（拖动结束、放回右下角、串门回来……）停下来一会儿就主动 flush 一次，「放回右下角」当场 flush，
// 退出 / 注销前再 flush 一次。flush = session.flushStorageData()（Electron 自带，把没写的 DOMStorage 写下去）。

const SETTLE_MS = 1500;   // 窗口停下来 1.5 秒后写：拖动结束后渲染进程 300 毫秒才记位置（web/js/ui/petmode.js remember）
const FOLLOW_UP_MS = 250;

/**
 * @param {{ flush: () => void, delay?: number, followUp?: number, setTimeout?: Function, clearTimeout?: Function, log?: (msg: string) => void }} deps
 * @returns {{ soon(): void, now(): void, readonly pending: boolean }}
 *   soon()：（重新）计时，停下 delay 毫秒后 flush 一次（拖动时窗口一直在动，只在最后写一次）；
 *   now()：马上 flush，再过 followUp 毫秒补一次（已经排着 soon() 就不另排）——渲染进程的 setItem 和「请 flush」走的是
 *   两条不同的通道，先后没保证，刚写的那一条可能还在路上。
 */
function createStorageFlusher({ flush, delay = SETTLE_MS, followUp = FOLLOW_UP_MS, setTimeout: st = setTimeout, clearTimeout: ct = clearTimeout, log } = {}) {
  let timer = null;
  function write() {
    try { flush(); } catch (e) { if (log) log(`[storage] flush 失败: ${(e && e.message) || e}`); }
  }
  function arm(ms) {
    if (timer) ct(timer);
    timer = st(() => { timer = null; write(); }, ms);
    if (timer && typeof timer.unref === "function") timer.unref();
  }
  return {
    soon: () => arm(delay),
    now() { write(); if (!timer) arm(followUp); },
    get pending() { return timer != null; },
  };
}

module.exports = { createStorageFlusher, SETTLE_MS, FOLLOW_UP_MS };
