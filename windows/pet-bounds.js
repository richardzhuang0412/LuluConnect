// 桌宠窗口的位置 / 大小：拖动时窗口不许越拖越大（GitHub issue #7「鼠标拖拽后，桌宠会变大」）。
//
// 拖动桌宠 = 渲染进程连续 window.moveTo（web/js/ui/petmode.js dragWindow → windows/renderer/desktop-early.js），
// 只带 x / y。原来主进程每次都 getBounds() 拿当前宽高、再 setBounds() 写回去。Windows 显示缩放是 125% / 150% 这类
// 非整数倍时，Chromium 在 DIP 和物理像素之间换算用的是「包住」的取整（ScaleToEnclosingRect，两个方向都向外取整），
// 同一个宽高 set 下去再 get 回来，会因窗口位置不同多出 1～2 个 DIP；拖动时每挪一下就读一次、写一次，误差一直累积：
// 窗口越来越大，宠物（贴底）和左上角的 💬 / 🍊 越离越远。
//
// 办法：记住「该有的」大小（最后一次明确要的宽高），只挪位置时总是用它，而不是用读回来的（带取整误差的）宽高。
// 这样误差最多 1～2 个 DIP、不会累积。读回来的大小跟记住的差得多（> tolerance），说明是别处改的（用户拖窗口边框、
// 系统换显示器 DPI 时调整……），那就以读回来的为准。100% 缩放 / Linux 上读回来的跟写下去的一样，行为不变。

const TOLERANCE = 4;

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const sizeOk = (v) => fin(v) && v > 40;

/**
 * @param {{ tolerance?: number }} [opts]
 * @returns {{ resolve(cur: {x:number,y:number,width:number,height:number}, req?: object): {x:number,y:number,width:number,height:number}, readonly size: {width:number,height:number}|null }}
 *   resolve(cur, req)：req 里没给的部分怎么补 → 要 setBounds 的完整矩形；给了宽高就记下来当「该有的」大小。
 */
function createBoundsKeeper({ tolerance = TOLERANCE } = {}) {
  let size = null;
  return {
    resolve(cur, req = {}) {
      const r = req || {};
      let width, height;
      if (sizeOk(r.width) && sizeOk(r.height)) {
        width = Math.round(r.width);
        height = Math.round(r.height);
      } else {
        const drift = size && Math.abs(cur.width - size.width) <= tolerance && Math.abs(cur.height - size.height) <= tolerance;
        width = sizeOk(r.width) ? Math.round(r.width) : drift ? size.width : cur.width;
        height = sizeOk(r.height) ? Math.round(r.height) : drift ? size.height : cur.height;
      }
      size = { width, height };
      return {
        x: fin(r.x) ? Math.round(r.x) : cur.x,
        y: fin(r.y) ? Math.round(r.y) : cur.y,
        width,
        height,
      };
    },
    get size() { return size && { ...size }; },
  };
}

module.exports = { createBoundsKeeper, TOLERANCE };
