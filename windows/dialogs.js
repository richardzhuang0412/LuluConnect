// 原生对话框（一键更新的确认框 / 失败框、启动失败……）都从这里开，不直接用 Electron 的 dialog。
//
// 为什么：开着「始终置顶」时桌宠、面板、客厅都在普通窗口上面，对话框却是没有父窗口的普通窗口，被它们盖住一部分
// （Fedora GNOME 虚拟机实测）。不把对话框挂到桌宠窗口上：桌宠可能藏着、在屏幕角落里，对话框会跟着它摆到边上。
// 办法：有对话框开着时 isOpen() 是 true，main.js 的 wantOnTop() 就让自己的窗口都先不置顶，关了再按设置恢复。
// 这里只数开着几个，不记「原来是不是置顶」：恢复时看的是当时的设置，所以对话框出错、同时开两个、开着的时候改了置顶都不会错。
"use strict";

/** dialog: Electron 的 dialog；onChange(): 第一个对话框要打开之前、最后一个关掉以后各叫一次（isOpen() 已经是新的值）。 */
function createDialogs(dialog, onChange) {
  let open = 0;
  const begin = () => { if (++open === 1) onChange(); };
  const end = () => { if (--open === 0) onChange(); };
  return {
    isOpen: () => open > 0,
    async showMessageBox(...args) {
      begin();
      try { return await dialog.showMessageBox(...args); } finally { end(); }
    },
    showErrorBox(...args) {
      begin();
      try { dialog.showErrorBox(...args); } finally { end(); }
    },
  };
}

module.exports = { createDialogs };
