// 噜噜桌宠 iOS：在网页版之前运行（WebHost.swift 用 WKUserScript 在 document start 注入，前面是 window.__luluIOSInfo）。
// 原生壳（ios/LuluPet，Swift）给页面一个 `lulu` 消息通道（webkit.messageHandlers.lulu，postMessage 返回 Promise）；
// 这里把它包成网页版认识的 window.luluDesktop（和 Windows 的 preload.js、Android 的 android-early.js 同一套接口：
// notify / onNotification / closeNotification / openExternal / copyText），再加 iOS 自己的：
//   · widgetSnapshot(s)：网页版（web/js/app.js feedWidget）给主屏幕小组件的一份小快照 → App Group
//   · 小组件上按的「发爱心 / 叫 TA 喝水」：App 回到前台、网页连上以后，取出来用 window.__luluAct 发出去
// 不改网页版的文件；只写 localStorage 里网页版自己的键（lulupet.minimal、开发用的 lulupet.devRelayURL）。

(function initLuluIOS() {
  const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.lulu;
  if (!handler) return;
  const info = window.__luluIOSInfo || {};
  const root = document.documentElement;
  root.classList.add("ios-app", info.idiom === "pad" ? "ios-pad" : "ios-phone");

  const post = (cmd, args = {}) => {
    try { return Promise.resolve(handler.postMessage({ cmd, ...args })).catch(() => null); } catch { return Promise.resolve(null); }
  };

  // debug 版：console.warn / error 和没接住的错误进系统日志（[lulu] page: …），方便在模拟器上查
  if (info.debug) {
    const fwd = (level, args) => post("log", { line: level + " " + args.map((a) => (a instanceof Error ? a.stack || String(a) : typeof a === "object" ? (() => { try { return JSON.stringify(a); } catch { return String(a); } })() : String(a))).join(" ").slice(0, 2000) });
    for (const level of ["log", "warn", "error"]) {
      const orig = console[level].bind(console);
      console[level] = (...args) => { orig(...args); fwd(level, args); };
    }
    window.addEventListener("error", (e) => fwd("uncaught", [e.message, e.filename + ":" + e.lineno]));
    window.addEventListener("unhandledrejection", (e) => fwd("unhandled", [e.reason]));
  }

  // ---- 网页版第一次打开的默认值（和 Windows / Android 一样：不问「完整 / 极简」） ----
  try {
    if (!localStorage.getItem("lulupet.minimal")) localStorage.setItem("lulupet.minimal", JSON.stringify({ on: false, discreet: false, hideBody: false }));
    // 开发 / 测试：本地中转地址（只有 debug 版会给；hosted.js 只认 http://127.0.0.1 / localhost 或 https）
    if (info.devRelay && !localStorage.getItem("lulupet.devRelayURL")) localStorage.setItem("lulupet.devRelayURL", info.devRelay);
  } catch { /* storage blocked */ }

  // ---- window.luluDesktop ----
  const notificationHandlers = new Set();
  // 语言：网页版（js/ui/lang.js）告诉原生部分现在用什么（LuluL10n.swift，小组件也读它）
  let uiPrefs = { lang: info.lang === "en" ? "en" : "zh", devI18n: info.devI18n === true };
  window.luluDesktop = {
    isDesktop: true,
    platform: "ios",
    groupDevicePrefix: "ios-",   // 群里的设备 id：ios-…（docs/upgrade-compat.md §34）；配对里照旧 web-…
    profile: "default",
    version: String(info.version || ""),
    demoConfig: null,
    notify(note = {}) {
      post("notify", { note: {
        title: String(note.title ?? ""), body: String(note.body ?? ""), silent: note.silent === true, sticky: note.sticky === true,
        tag: typeof note.tag === "string" ? note.tag : "", route: String(note.route ?? ""),
        actions: Array.isArray(note.actions) ? note.actions.slice(0, 2).map((a) => ({ id: String(a?.id ?? ""), title: String(a?.title ?? "") })) : [],
      } });
    },
    closeNotification(tag) { post("closeNotification", { tag: String(tag ?? "") }); },
    onNotification(cb) { notificationHandlers.add(cb); return () => notificationHandlers.delete(cb); },
    openExternal(url) { post("openExternal", { url: String(url ?? "") }); },
    openFirebaseGuide() {
      const url = "https://app.richzlulupet.com/help#firebase";
      post("openExternal", { url: uiPrefs.lang === "en" ? url.replace("/help", "/en/help") : url });
    },
    copyText(text) { return post("copyText", { text: String(text ?? "") }).then((v) => v === true); },
    setInGroup() {},
    setLoungeBadge() {},
    widgetSnapshot(snapshot) { post("widgetSnapshot", { snapshot }); },
    getPrefsSync() { return { ...uiPrefs }; },
    setPrefs(patch) {
      if (!patch?.lang) return Promise.resolve({});
      uiPrefs = { lang: String(patch.lang), devI18n: patch.devI18n === true };
      return post("setLang", uiPrefs);
    },
  };

  // ---- 系统通知：网页版的 notify.js 先看 Notification.permission；WKWebView 里没有 Notification，这里接到 iOS 的通知权限上 ----
  let permission = ["granted", "denied", "default"].includes(info.notificationPermission) ? info.notificationPermission : "default";
  function IOSNotification() { throw new TypeError("通知由 App 弹（luluDesktop.notify）"); }   // i18n-ignore: internal error, never shown
  Object.defineProperty(IOSNotification, "permission", { get: () => permission });
  IOSNotification.requestPermission = () => post("requestNotificationPermission").then((v) => {
    if (["granted", "denied", "default"].includes(v)) permission = v;
    return permission;
  });
  try { Object.defineProperty(window, "Notification", { configurable: true, writable: true, value: IOSNotification }); } catch { window.Notification = IOSNotification; }

  // ---- 原生 → 网页 ----
  let taking = null;
  window.__luluIOS = {
    notification(payload) {
      const e = { action: String(payload?.action ?? "open"), route: String(payload?.route ?? "") };
      for (const h of notificationHandlers) { try { h(e); } catch (err) { console.error("[ios-notification]", err); } }
    },
    permission(p) { if (["granted", "denied", "default"].includes(p)) permission = p; },
    /** App 回到前台：小组件上按过的按钮现在发出去。 */
    active() { sendQueued(); },
  };

  // 小组件的「发爱心 / 叫 TA 喝水」：等网页版配好、连上（标题行不再是「看看 TA 在不在…」，最多等 15 秒），再取出来发。
  // 一个人用 / 还没配对时 __luluAct 不在或什么都不做：按钮留在队列里（6 小时后作废），不会丢到别处。
  function sendQueued() {
    if (taking) return;
    const started = Date.now();
    taking = new Promise((resolve) => {
      const tick = () => {
        const act = window.__luluAct;
        // data-presence (web/js/app.js) is empty until TA's first presence read
        const settled = !!document.getElementById("ta-line")?.dataset.presence && document.getElementById("conn")?.dataset.tone !== "wait";
        if (typeof act === "function" && (settled || Date.now() - started > 15_000)) {
          post("takeActions").then((kinds) => {
            (Array.isArray(kinds) ? kinds : []).forEach((k, i) => setTimeout(() => { try { act(k); } catch (e) { console.error("[ios-act]", e); } }, i * 1200));
            resolve();
          });
          return;
        }
        if (Date.now() - started > 60_000) return resolve();
        setTimeout(tick, 500);
      };
      tick();
    }).finally(() => { taking = null; });
  }

  const whenReady = (fn) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", fn, { once: true }) : fn());
  whenReady(() => {
    // iOS 的样式（安全区、iPad 分栏）：同源的 CSS 文件，网页的 CSP（style-src 'self'）允许
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "ios/ios.css";
    document.head.appendChild(css);
    post("ready");
    sendQueued();
  });
})();
