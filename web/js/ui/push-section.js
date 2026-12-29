// 设置 → 「手机 / 后台提醒」 (Web Push, spec docs/superpowers/specs/2026-10-22-web-push.md §4). Self-contained:
// settings-tab.js calls initPush once at start (re-stores a renewed subscription, phones report page visibility)
// and pushSection(rerender) while it renders.
//
// Every pair (multi-pair phase 1): a browser holds one push subscription with one applicationServerKey, and each pair's
// room needs its own record of it (push/{seat}/{subId}). So one switch, driven by the primary pair, fans out to every
// pair whose pushes come from the same sender (the same relay key / the same Firebase); a pair on another server gets
// a note instead (no background pushes for it; the open page still tells you).

import { h, toast } from "./dom.js";
import { store, deviceId } from "./store.js";
import { toggle } from "./tools-tab.js";
import { segmented } from "./settings-tab.js";
import { createPush, fetchRelayPushKey } from "../net/push.js";
import { PUBLIC_SITE } from "../site.js";
import { t, tk } from "../core/i18n.js";

let members = [];   // [{pair, push}]: the primary's first, then each pair on the same push sender
let skipped = [];   // pairs on another push sender
let fan = null;     // the switch (below), once the primary's push is made
let started = null;
let busy = false;
let publicSiteNote = false;
let hosted = false;

const keyIdOf = (pair) => (pair.primary ? "pair" : "pair:" + pair.id);
const pushable = (pair) => !!pair?.config?.pairCode && (pair.config.seat === "lulu" || pair.config.seat === "lumei");

/**
 * Who sends a pair's pushes: hosted → the relay, by its VAPID key (fetched, cached); self-hosted → its own Cloud
 * Functions, which sign with this deployment's key (none on the public copy). Pairs share the subscription only when
 * this matches the primary's.
 */
async function senderOf(pair, fetchKey) {
  if (pair.config.server === "hosted") {
    const key = await fetchKey({ relayURL: pair.config.databaseURL, store });
    return { key, id: "relay " + key };
  }
  return { key: undefined, id: PUBLIC_SITE ? null : "firebase " + pair.config.databaseURL };
}

/** The switch: the primary's status; enable / setPrefs / refresh go to every pair in order, disable the extras first. */
const fanOut = {
  support: () => members[0].push.support(),
  status: () => members[0].push.status(),
  notes: () => skipped.map((p) => t("{name}：这一对收不到后台推送（不在同一个服务器上）", { name: p.name() })),
  async enable(prefs) {
    await members[0].push.enable(prefs);
    await eachExtra((push) => push.enable(extraPrefs(fanOut.status().prefs)));
  },
  async disable() {
    await eachExtra((push) => push.disable({ keepSubscription: true }));
    await members[0].push.disable();
  },
  async setPrefs(patch) {
    await members[0].push.setPrefs(patch);
    await eachExtra((push) => push.setPrefs(extraPrefs(patch)));
  },
  /** At start; a pair added while push was on is signed up here (no prompt: only with permission already granted). */
  async refresh() {
    const r = await members[0].push.refresh();
    const on = fanOut.status().on;
    await eachExtra((push) => (on && !push.status().on && globalThis.Notification?.permission === "granted"
      ? push.enable(extraPrefs(fanOut.status().prefs)) : push.refresh()));
    return r;
  },
};
/** Eye drops are the primary pair's only (its tools room): never pushed from another pair's room. */
const extraPrefs = (prefs) => ({ ...prefs, eyedrops: false });
/** An extra pair that fails is logged and left off (the next start signs it up again); the primary's error is shown. */
async function eachExtra(fn) {
  for (const { push } of members.slice(1)) {
    try { await fn(push); } catch (e) { console.warn("[lulu] push", e); }
  }
}

/**
 * Once per page, with the page's pairs (pairs-runtime pairs: {id, primary, config, store, name}; paired modes only).
 * 噜噜中转 (v0.30, §40): the relay sends the pushes with its own key, fetched from it (cached); works on any copy of
 * the web app. `onReady` re-renders once the keys are known. Resolves to the switch (null when there is none).
 */
export function initPush(pairsList, onReady = () => {}, { make = createPush, fetchKey = fetchRelayPushKey } = {}) {
  if (started) return started;
  const pairs = (Array.isArray(pairsList) ? pairsList : []).filter(pushable);
  const primary = pairs.find((p) => p.primary);
  if (!primary) return (started = Promise.resolve(null));
  hosted = primary.config.server === "hosted";
  // The public copy (site.js): a self-hosted pair's pushes come from its own Cloud Functions with its own VAPID key,
  // which cannot sign for subscriptions made here — explain instead of offering a switch that would never ring.
  if (!hosted && PUBLIC_SITE) { publicSiteNote = true; return (started = Promise.resolve(null)); }
  const ordered = [primary, ...pairs.filter((p) => p !== primary)];
  started = (async () => {
    try {
      const senders = await Promise.all(ordered.map((p) => senderOf(p, fetchKey)));
      ordered.forEach((pair, i) => {
        if (i > 0 && senders[i].id !== senders[0].id) { skipped.push(pair); return; }
        const key = senders[i].key;
        const push = make({ config: pair.config, deviceId: deviceId(), store: pair.store, keyId: keyIdOf(pair), ...(key !== undefined ? { key } : {}) });
        members.push({ pair, push });
      });
      fan = fanOut;
      if (fan.support() === "ok") fan.refresh().then((r) => { if (r === "lost") toast(t("手机 / 后台提醒断开了，到 设置 里重新打开"), 6000); });
    } catch (e) {
      console.warn("[lulu] push", e);
      members = []; skipped = []; fan = null;
    }
    onReady();
    return fan;
  })();
  return started;
}

/**
 * A pair is removed from this device: its room record and key record go. `keepSubscription` while another pair still
 * uses the browser's subscription.
 */
export async function stopPairPush(pair, { keepSubscription = true, make = createPush } = {}) {
  skipped = skipped.filter((p) => p.id !== pair.id);
  const i = members.findIndex((m) => m.pair.id === pair.id);
  const push = i >= 0 ? members.splice(i, 1)[0].push : make({ config: pair.config, deviceId: deviceId(), store: pair.store, keyId: keyIdOf(pair) });
  if (!members.length) fan = null;
  await push.disable({ keepSubscription });
}

export const PUBLIC_SITE_NOTE = tk("这个公共网页版收不到手机 / 后台推送：自己的 Firebase 的推送要用你们自己部署的网页版和 Cloud Functions（见 GitHub 上的「网页版」说明）。页面开着时的提醒照常。");

const NOTES = {
  "no-key": tk("推送服务还没开通（或者现在连不上中转，过一会儿再打开设置看看）。"),
  app: tk("App 版本不支持网页推送：App 开着时自己会提醒你。想在手机上收到推送，用 iPhone 的主屏幕网页版或手机浏览器打开网页版。"),
  "ios-install": tk("iPhone / iPad：先在 Safari 里点 分享 → 「添加到主屏幕」，再从主屏幕打开噜噜，回到这里打开（需要 iOS 16.4 以上）。"),
  unsupported: tk("这个浏览器不支持推送通知。"),
};

export function pushSection(rerender) {
  const push = fan;
  if (!push) {
    return publicSiteNote ? h("section.set-section", h("h3.set-title", t("手机 / 后台提醒")), h("div.set-note", t(PUBLIC_SITE_NOTE))) : null;
  }
  const sup = push.support();
  const st = push.status();
  const run = async (fn, ok) => {
    if (busy) return;
    busy = true;
    try { await fn(); if (ok) toast(ok); } catch (e) { toast(e?.message || t("没弄好，稍后再试"), 6000); }
    try { globalThis.dispatchEvent?.(new Event("lulupet-push-changed")); } catch { /* no window */ }   // net/devices.js
    busy = false;
    rerender();
  };
  const check = (label, on, onChange) => h("label.set-row.check-row", h("span.set-label", label), toggle(on, label, onChange));
  const pref = (k) => (v) => run(() => push.setPrefs({ [k]: v }));
  const p = st.prefs;
  return h("section.set-section", h("h3.set-title", t("手机 / 后台提醒")),
    sup !== "ok" ? h("div.set-note", t(NOTES[sup])) : [
      check(t("手机 / 后台也提醒我"), st.on, (v) => run(() => (v ? push.enable() : push.disable()), v ? t("打开啦：页面关着也能收到 ✓") : t("关掉了"))),
      h("div.set-note", st.on
        ? t("这台设备会收到推送，页面关着也行。你在 Mac 或开着的噜噜页面前时不重复提醒。iPhone 上通知没有按钮，点一下就打开噜噜。")
        : hosted
          ? t("打开后，TA 的消息、TA 叫你喝水，页面关着时也会推到这台设备（手机要先添加到主屏幕）。推送由噜噜中转发出，内容仍然是加密的，只有这台设备能解开。")
          : t("打开后，TA 的消息、TA 叫你喝水，还有眼药水提醒，页面关着时也会推到这台设备（手机要先添加到主屏幕）。")),
      push.notes().map((n) => h("div.set-note", n)),
      st.on ? [
        check(t("TA 的消息（文字、表情、爱心）"), p.messages, pref("messages")),
        check(t("TA 叫我喝水 / 起来动动，和 TA 的回复"), p.reminders, pref("reminders")),
        hosted ? null : check(t("眼药水（我的设备都不在线时）"), p.eyedrops, pref("eyedrops")),
        check(t("只在我不在电脑前时推送"), p.onlyWhenAway, pref("onlyWhenAway")),
        h("div.set-row", h("span.set-label", t("我开着勿扰 / 专注时")),
          h("span.set-right", segmented(t("勿扰时"), [{ value: "silent", label: t("静音推送") }, { value: "skip", label: t("不推送") }], p.dnd, pref("dnd")))),
      ] : null,
    ]);
}
