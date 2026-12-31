// Entry (web v2, spec §3–§4): the shell around W5's world and W3's channel. W1 / W3 / W5 are reached only through
// js/ui/deps.js. Two layouts: 桌宠模式 (installed app default, and the 桌宠小窗 popup a plain tab opens: a pet-sized window, the panel in its own small window —
// js/ui/petmode.js) and 展开面板 (tabs / phones: world on top or left, panel tabs 传话 · 记录 · 小工具 · 设置); 🍊 menu;
// 置顶小窗 (PiP) moves the world element; controllers for 勿扰 / 番茄钟 / 换装 / 喝水站立 / 眼药水 live in js/ui.

import "./ui/lang.js";   // first: the language is set before any module below draws something
import { setTaProvider } from "./core/i18n.js";
import { DEV, loadNet, v2, TZ, build, msgKey, allowsIntimate, allowsIntimateAutomatically, prefersFriendActions, decodeReply, SEATS, dndActive, focusActive, createScheduler, createToolsSync,
  isSolo, tabsFor, tabFor, pairFeatures, SoloChannel, isWebDevice, effectiveMode, needsPicker, pickerTitle, recipientRows, sendsDirect,
  switcherRows, viewedAfter, initialViewed, historyOnScreen, readOnView } from "./ui/deps.js";
import { h, $, setChildren, toast, nameOf, clockTime, setToastDoc } from "./ui/dom.js";
import { store, deviceId, loadConfig } from "./ui/store.js";
import { loadManifest, stickerById, outfitOf, getManifest } from "./ui/assets.js";
import { describe } from "./ui/describe.js";
import { createCompose } from "./ui/compose.js";
import { pickRecipient, sheetHost } from "./ui/recipient-picker.js";
import { pickSticker, replySheet } from "./ui/sticker-pick.js";
import { PAIR_GONE, replyParts, replyPreview } from "./core/reply.js";
import { createWeatherCard, snapshotFor } from "./ui/weather-card.js";
import { createAwayCard } from "./ui/away-card.js";
import { createSetup, noteHostedPartner, watchBlindSeat, deleteRelayData } from "./ui/setup.js";
import { createSoloSetup } from "./ui/solo-setup.js";
import { helpButton } from "./ui/help.js";
import { createPip, pipSupported } from "./ui/pip.js";
import { connectionLine, connChildren, partnerBadge, partnerPresence, partnerNote, linkFor } from "./ui/status.js";
import { watchInput, idlePermission, startIdle, onActiveChange, isActive, lastActiveAt } from "./ui/activity.js";
import { createReminders } from "./ui/reminders.js";
import { createEyedrops } from "./ui/eyedrops.js";
import { createCustomReminders } from "./ui/custom-reminders.js";
import { createCustomRemindersSync } from "./net/custom-reminders-sync.js";
import { createPomodoro } from "./ui/pomodoro.js";
import { createDnd } from "./ui/dnd.js";
import { createOutfits } from "./ui/outfits.js";
import { openWardrobe, refreshWardrobe } from "./ui/wardrobe.js";
import { createHistoryTab } from "./ui/history-tab.js";
import { createHistorySwitcher } from "./ui/history-switcher.js";
import { createHelperSlot } from "./ui/unsent.js";
import { createToolsTab } from "./ui/tools-tab.js";
import { createSettingsTab, versionLine } from "./ui/settings-tab.js";
import { widgetSnapshot, weatherLine, myLookIn } from "./ui/native-snapshot.js";
import { createGroupFeature } from "./ui/lounge/group-feature.js";
import { openMenu, closeMenu, menuOpen } from "./ui/menu.js";
import { openFeedback, startFeedbackReplies } from "./ui/feedback.js";
import { openSheet, closeSheet, openTodos, openChangelog, setupTodos, whatsNew, isStandalone, setSheetDoc, canInstall, onInstallable, promptInstall, installHow } from "./ui/sheets.js";
import { createBackdrop } from "./ui/backdrop.js";
import { createPetMode, layoutFor } from "./ui/petmode.js";
import { isPetPopup, popupSupported, openPetPopup, petPopupOpen, claimPetWindow, onPetOpened, askPetBack, whenPetGone } from "./ui/petpopup.js";
import { prefs, SIZES, VOLUMES } from "./ui/prefs.js";
import { prefetch, prefetchList } from "./ui/prefetch.js";
import { migrateV1 } from "./ui/migrate.js";
import { bootPairs, profileCharacter, setProfileCharacter } from "./ui/pairs-store.js";
import { createPairsRuntime, pairForId, pairForRemind, remindOwner } from "./ui/pairs-runtime.js";
import { pairsSection, deleteOurRelayData } from "./ui/pairs-section.js";
import * as notify from "./ui/notify.js";
import { stopPairPush } from "./ui/push-section.js";
import { watchVersion } from "./ui/version.js";
import { createUpgradeNudge, PING_BUTTON } from "./ui/upgrade-nudge.js";
import { createCutoff } from "./ui/cutoff-banner.js";
import { relayURL as hostedRelayURL } from "./ui/deps.js";
import { setClientVersion } from "./net/relay-socket.js";
import { setAppVersion } from "./net/channel.js";
import { minimalPrefs, finePointer, switchMode, setFavicon } from "./ui/minimal/mode.js";
import { useMinimal, shouldOffer, titleText } from "./ui/minimal/logic.js";
import { modeSection } from "./ui/minimal/settings-section.js";
import * as i18n from "./core/i18n.js";
window.__luluBooted = true;   // js/boot.js: the module graph loaded (no reload needed)

const view = {
  setup: $("#setup-view"),
  main: $("#main-view"),
  conn: $("#conn"),
  ta: $("#ta-line"),
  update: $("#update"),
  blocked: $("#blocked"),
  parked: $("#parked"),
  desk: $("#desk"),
  boot: $("#boot"),
  worldFrame: $("#world-frame"),
  worldHost: $("#world-host"),
  strip: $("#world-strip"),
  pinBtn: $("#pin-btn"),
  menuBtn: $("#menu-btn"),
  composeBtn: $("#compose-btn"),
  tabbar: $("#tabbar"),
};
const TABS = ["compose", "history", "lounge", "tools", "settings"];
const HIDE_FOR = [{ label: i18n.tk("5 分钟"), ms: 5 * 60_000 }, { label: i18n.tk("30 分钟"), ms: 30 * 60_000 }, { label: i18n.tk("1 小时"), ms: 60 * 60_000 }];
const VISIT_COOLDOWN_MS = 10_000;
const PRESENCE_CHECK_MS = 1500;   // PairChannel.refreshPartnerPresence(timeout: 1.5)
const hhmm = (ms) => clockTime(ms);
let version = null;

async function main() {
  migrateV1(store);
  const pairs = await bootPairs();
  watchInput(document);
  notify.registerSW();
  watchVersion({
    onVersion: (v) => { version = v; setClientVersion(v); setAppVersion(v); },   // §38: the socket says web-<version>; §45: presence `app`
    onUpdate: () => {
      setChildren(view.update, i18n.t("网页版有更新 · "), h("button.link", { type: "button", onclick: () => location.reload() }, i18n.t("刷新")));
      view.update.hidden = false;
    },
  });
  // 极简模式 (js/ui/minimal): per device, never on a phone; no pet, so the 桌宠小窗 handover doesn't apply.
  const mini = minimalPrefs.get();
  const solo = isSolo(loadConfig());   // 一个人用: no pair inbox to show, so never 极简模式
  let minimal = !solo && useMinimal(mini, { phone: isPhone() });
  if (minimal) {
    if (mini.discreet) { document.title = titleText({ discreet: true }); setFavicon(true); }
    if (isPetPopup()) { store.set("petPopup", false); window.close(); }   // a pet popup from before: the tab takes over
  }
  // 桌宠小窗: the popup owns everything while it is open; a normal tab steps aside (js/ui/petpopup.js).
  else if (isPetPopup() && popupSupported()) await claimPetWindow();
  else if (popupSupported() && loadConfig() && await petPopupOpen()) return showParked();
  if (await idlePermission() === "granted") startIdle();

  try {
    await loadManifest();
  } catch (e) {
    console.error(e);
    view.boot.hidden = true;
    setChildren(view.main, h("p.fatal", i18n.t("素材没加载出来，请刷新试试。")));
    view.main.hidden = false;
    return;
  }
  view.boot.hidden = true;

  const config = loadConfig();
  if (!config) return showSetup();
  if (!minimal && !solo && shouldOffer(mini, { phone: isPhone(), fine: finePointer(), popup: isPetPopup() })) {
    minimal = await (await import("./ui/minimal/choice.js")).chooseMode(view.setup);
  }
  if (minimal) {
    view.main.hidden = true;
    const { runMinimal } = await import("./ui/minimal/run.js");
    return runMinimal(config, { version: () => version, pairs: pairsFor(pairFeatures(config), pairs) });
  }
  run(config, pairs);
}

/** The pet is in its popup: this tab shows only that, and takes over again as soon as the popup is gone. */
function showParked() {
  view.boot.hidden = true;
  document.body.classList.add("is-parked");
  document.title = i18n.t("噜噜 · 在桌宠小窗里");
  view.parked.hidden = false;
  const hint = $("#parked-hint");
  $("#parked-back").onclick = () => {
    askPetBack();
    setTimeout(() => { hint.textContent = i18n.t("小窗没有自己关上：直接关掉那个小窗就行。"); }, 2500);
  };
  whenPetGone(() => {
    // The popup closed while this tab is still here = the user brought the pet back. (Wait a moment: when Chrome
    // quits, both go, and the wish to have the pet out should survive that.)
    setTimeout(() => { store.set("petPopup", false); location.reload(); }, 800);
  });
}

async function showSetup() {
  if (isStandalone()) try { window.resizeTo(440, 700); } catch { /* not allowed */ }   // a pet-sized window from before
  const seatsReader = DEV ? (await import("./ui/dev/fake-channel.js")).fakeReadSeats : undefined;
  // Two ways in: 和 TA 配对 (the pairing form, as before) or 一个人用 / 只加群 (js/ui/solo-setup.js), like the Mac's
  // welcome window offers 一个人 next to 情侣 / 朋友.
  const pair = createSetup({ current: null, seatsReader, heading: i18n.t("和 TA 配对"), onSave: () => location.reload() });
  const solo = createSoloSetup({ onSave: () => location.reload() });
  let path = new URLSearchParams(location.search).get("setup") === "solo" ? "solo" : "pair";
  const show = () => { pair.el.hidden = path !== "pair"; solo.el.hidden = path !== "solo"; };
  const choice = (value, title, sub) => {
    const radio = h("input", { type: "radio", name: "path", value, checked: path === value });
    radio.addEventListener("change", () => { path = value; show(); });
    return h("label.seat-option", radio, h("span.seat-text", h("b", title), h("div.muted.small", sub)));
  };
  const pick = h("section.first-choice", { "aria-label": i18n.t("怎么用") },
    h("h2", i18n.t("第一次用噜噜")),
    choice("pair", i18n.t("和 TA 配对"), i18n.t("两个人各有一只，能传话、串门、偷看")),
    choice("solo", i18n.t("一个人用 / 只加群（不用配对）"), i18n.t("桌面上住一只自己的宠物；有群邀请的话可以直接加入")));
  const foot = h("div.setup-foot", h("span.muted.small", i18n.t("不知道怎么选？")), helpButton(i18n.t("帮助 / 常见问题"), "", "button.link"));
  setChildren(view.setup, pick, pair.el, solo.el, foot);
  show();
  document.body.classList.add("first-run");
  view.setup.hidden = false;
}

/** 展开面板 as an installed app window, first time: 380×680 in the bottom-right corner (Chrome remembers it afterwards). */
function placeWindow(force = false) {
  if (petMode) return petMode.place(force);
  if (!isStandalone() || (!force && store.get("windowPlaced", false))) return;
  try {
    const w = 380, hgt = 680, s = window.screen;
    window.resizeTo(w, hgt);
    window.moveTo((s.availLeft ?? 0) + s.availWidth - w - 16, (s.availTop ?? 0) + s.availHeight - hgt - 16);
    store.set("windowPlaced", true);
  } catch { /* not allowed here (a normal tab) */ }
}

let petMode = null;
const backdrop = createBackdrop();
const isPhone = () => matchMedia("(pointer: coarse) and (max-width: 479px)").matches;
const layout = () => layoutFor({ standalone: isStandalone(), phone: isPhone(), pref: store.get("layout", null), petWindow: isPetPopup(),
  dev: DEV ? new URLSearchParams(location.search).get("layout") : null });

/** A pair's own state (as ui/pairs-runtime.js keeps it for each pair). */
const newPairState = () => ({ partner: null, partnerKnown: false, online: false, wasOnline: null, connected: false, link: null, unread: new Set(), pendingReminds: new Map() });
const otherSeat = (seat) => SEATS.find((s) => s !== seat);
/**
 * The pairs this page runs: none for 一个人用; else bootPairs' list, or, when that could not be built (bootPairs never
 * throws), the single `lulupet.config` as the primary, in memory only, as before.
 */
function pairsFor(can, booted) {
  if (!can.channel) return { v: 1, current: null, items: [] };
  if (booted?.items?.length) return booted;
  return { v: 1, current: "primary", items: [{ id: "primary", config: store.get("config"), addedAt: 0 }] };
}

async function run(config, booted) {
  const me = config.seat;   // my seat in the primary pair (each pair has its own: pair.config.seat)
  // 一个人用 (core/solo.js): no pair channel, no 传话 / 记录 / 去找TA / 偷看 / TA's line; the pet, the tools, the
  // 客厅 and the settings stay. Paired configs get every feature, exactly as before.
  const solo = isSolo(config);
  const can = pairFeatures(config);
  const TABS_SHOWN = tabsFor(config);
  view.main.hidden = false;
  backdrop.load();

  // ---- pairs (ui/pairs-runtime.js): one channel per pair, all heard. Automatic behaviour (TA's line, weather, 想 TA,
  // cheer, automatic intimate choices) and sends follow the current pair; my seat, the tools and "the outfit follows the
  // Mac" follow the primary; each incoming message carries the pair it came from (msg.via). ----
  const { createChannel, createStore } = await loadNet();
  const rt = createPairsRuntime({ pairs: pairsFor(can, booted), createChannel, createStore, deviceId: deviceId(),
    defaultOutfits: { lulu: outfitOf("lulu"), lumei: outfitOf("lumei") }, character: profileCharacter(),
    // a removed pair's push record goes; the browser's subscription stays while another pair still has push on
    disablePush: (pair) => stopPairPush(pair, { keepSubscription: rt.list().some((p) => p.id !== pair.id && p.store.get("push", null)) }) });
  // 一个人用: no pairs; a stand-in pair around SoloChannel, so the code below reads one shape.
  const soloPair = can.channel ? null : { id: null, primary: true, config, store, item: {}, dbName: "lulupet",
    channel: new SoloChannel({ config }), st: newPairState(), name: () => nameOf(otherSeat(me)) };
  const cur = () => rt.current() ?? soloPair;
  const primary = () => rt.primary() ?? soloPair;
  const allPairs = () => (soloPair ? [soloPair] : rt.list());
  const chan = () => cur().channel;   // the current pair's channel
  /** The pair a message belongs to (msg.via, attached below); no via = the current one; a removed pair = null. */
  const pairOf = (msg) => pairForId(rt, msg?.via?.pairId, cur);
  // 噜噜中转 (v0.30): written only while my seat has a push subscription (net/devices.js createPushGate); per pair, as
  // push is routed per room.
  // Each writer is kept (pair id → Promise<handle>) so removing a pair stops its writer (the "removed" handler below).
  const deviceWriters = new Map();
  const deviceActivity = (pair) => {
    if (can.channel && DEV !== "fake" && DEV !== "pip") {   // which device I'm using → push routing
      deviceWriters.set(pair.id, import("./net/devices.js").then((m) => m.startDeviceActivity({ config: pair.config, deviceId: deviceId() }))
        .catch((e) => { console.error(e); return null; }));
    }
  };
  rt.list().forEach(deviceActivity);

  const state = {
    mine: null, yielding: true, identity: null,   // my seat in the primary pair
    // the current pair's (pair.st)
    get partner() { return cur().st.partner; },
    get partnerKnown() { return cur().st.partnerKnown; },
    get online() { return cur().st.online; },
    get wasOnline() { return cur().st.wasOnline; },
    get connected() { return cur().st.connected; },
    get link() { return cur().st.link; },   // v0.26: {trouble, hosted} while the pair can't reach its server (TA's badge is not 🟢 then)
    worldPose: "idle",
    hiddenUntil: 0,
    held: { dnd: [], focus: [], hidden: [] },
    lastVisit: 0,
  };
  const scheduler = createScheduler({ tickMs: 15_000 });
  const myCharacter = () => {
    const p = state.identity || state.mine;
    return p?.character === "lulu" || p?.character === "lumei" ? p.character : me;
  };
  /** My mode in a pair: the primary's from my seat (as before); another pair's as it was added. */
  const modeOf = (pair) => ((pair.primary ? (state.identity || state.mine)?.mode : pair.item.mode) === "friend" ? "friend" : "couple");
  const myMode = () => modeOf(cur());
  const lookOf = (pair) => {
    const p = pair.st.partner;
    const character = p?.character === "lulu" || p?.character === "lumei" ? p.character : otherSeat(pair.config.seat);
    return { character, outfit: outfitOf(character, p?.outfit), mode: p?.mode === "friend" ? "friend" : "couple" };
  };
  const partnerLook = () => lookOf(cur());
  // With 2+ pairs the current pair's shown name (备注, else the character), so 传话 / TA's line say who gets it.
  const taName = () => (rt.count() > 1 ? cur().name() : nameOf(partnerLook().character));
  const intimate = () => allowsIntimate(myMode(), partnerLook().mode);
  // v0.26 「朋友动作优先」: friend mode lists intimate stickers last; only couple mode picks intimate clips by itself.
  const friendFirst = () => prefersFriendActions(myMode(), partnerLook().mode);
  // {ta} in English texts: the current pair's own name, else 「your partner / friend」 (docs/i18n.md)
  setTaProvider(() => {
    const p = cur();
    return p?.id != null ? { name: p.item.alias ?? null, friend: effectiveMode(modeOf(p), lookOf(p).mode) !== "couple" } : null;
  });
  const autoIntimate = () => allowsIntimateAutomatically(myMode(), partnerLook().mode);
  // Like the Mac's PairChannel.partnerNeverSeen: a presence with any lastSeen (0 = signed off) or a dnd means TA has paired.
  // (st: a pair's state; the current pair's by default)
  const everSeen = (st = cur().st) => !!(st.partner && (typeof st.partner.lastSeen === "number" || st.partner.dnd || st.online));
  const partnerDnd = (st = cur().st) => (st.online && dndActive(st.partner?.dnd, Date.now()) ? st.partner.dnd : null);
  const partnerFocus = (st = cur().st) => (st.online && focusActive(st.partner?.focus, Date.now()) ? st.partner.focus : null);
  /** msg.via (world/visitor.js policyFor): who sent it, drawn, named and voiced by that pair's rules. In memory only. */
  function viaFor(pair) {
    const look = lookOf(pair), mine = modeOf(pair);
    return { pairId: pair.id, name: pair.name(), character: look.character, outfit: look.outfit,
      allowsIntimate: allowsIntimate(mine, look.mode), autoIntimate: allowsIntimateAutomatically(mine, look.mode) };
  }
  const log =(line) => console.log("[lulu]", line);

  let started = false;   // set once every piece below exists (controllers may call back while being built)
  let world = null;
  // ---- controllers ----
  const dnd = createDnd({ scheduler, onChange: () => { renderMood(); publishLook(); refreshUi(); }, onEnded: () => flushHeld("dnd") });
  const outfits = createOutfits({ scheduler, onChange: () => { applyLook(); publishLook(); refreshUi(); } });
  const reminders = createReminders({ onFire: (kind, o) => showOwnReminder(kind, o) });   // 勿扰 / 专注 don't block (user decision)
  const pomodoro = createPomodoro({
    scheduler,
    config: () => reminders.settings().pomodoro,
    onChange: () => { renderMood(); publishLook(); refreshUi(); if (!pomodoro.focusing()) flushHeld("focus"); },
    onEvent: (e) => pomodoroEvent(e),
  });
  const eyedrops = createEyedrops({
    sync: can.toolsSync ? createToolsSync({ config: rt.primary().config, deviceId: deviceId() }) : null,   // solo: this browser only
    deviceId: deviceId(), scheduler, log,
    show: ({ slot, copy, shown, notify: n }) => {
      if (shown === 1) world.playTool("eyedrops");
      world.bubble({ header: copy.header, line: copy.line, tag: "eyedrops", replace: true, urgent: true, sound: "eyedrops",
        buttons: [{ title: copy.done, primary: true }, { title: copy.later }] })
        .then((i) => { if (i === 0) eyedrops.markDone(slot); else if (i === 1) eyedrops.later(); });
      if (n) notify.notify("eyedrops", { title: copy.header, body: copy.line, slot });
      refreshUi();
    },
    hide: () => { world.closeBubble("eyedrops"); notify.closeFor("eyedrops"); refreshUi(); },
    onChange: () => refreshUi(),
  });

  // ⏰ 自定义提醒 (upgrade-compat §39): synced with my other devices in a pair; only the device in use shows one.
  const custom = createCustomReminders({
    sync: can.toolsSync ? createCustomRemindersSync({ config: rt.primary().config }) : null,   // solo: this browser only
    deviceId: deviceId(), scheduler, store, tz: TZ, log, inUse: isActive, activeAt: lastActiveAt,
    show: (rem, occ) => showCustomReminder(rem, occ),
    hide: (id) => { world?.closeBubble("custom-" + id); notify.closeFor("own-custom:" + id); refreshUi(); },
    onChange: () => refreshUi(),
  });

  // ---- sound + world (W5) ----
  const sound = v2.createSound({ manifest: getManifest(), log: DEV ? (l) => console.log(l) : undefined });
  sound.setPrefs(prefs.get().sound);
  sound.unlock(document);
  world = v2.createWorld({
    manifest: getManifest(),
    sound,
    log: DEV ? (l) => console.log("[world]", l) : null,
    policy: () => {
      const p = partnerLook();
      return { allowsIntimate: intimate(), autoIntimate: autoIntimate(), allowsCoupleClips: p.character !== myCharacter(), partnerCharacter: p.character, partnerOutfit: p.outfit };
    },
    onReply: (msg, answer) => reply(msg, answer),
    onQuickReply: can.channel ? (msg, r) => quickReply(msg, r) : null,
    onPickSticker: (msg) => pickReplySticker(msg),
    onUnpickSticker: () => replyPick?.close(),
    // Android 悬浮的噜噜 cannot take the keyboard (PetOverlay.kt FLAG_NOT_FOCUSABLE): 「回复」 asks in the panel window.
    replyInSheet: () => window.luluDesktop?.platform === "android" && !!petMode,
    onReplySheet: (msg, draft, onDraft) => askReply(msg, draft, onDraft),
    onRead: (m) => markRead(m),
    // 「看看」 on a card: the history of the pair its messages came through (mixed / unknown → the current pair's)
    onCompose: (t, o = {}) => {
      if (t !== "history") return petMode ? petMode.togglePanel("compose") : showPanel("compose");
      viewPair(o.pair);
      showPanel("history");
    },
    onMenu: (pt) => orangeMenu(pt),
    onPeekDone: () => {},
  });
  view.worldHost.append(world.element);
  world.mountIn(document);
  world.on("pose", (p) => { state.worldPose = typeof p === "string" ? p : "idle"; publishLook(); });
  world.on("dragged", ({ x }) => { if (!petMode) store.set("petX", x); });
  world.on("scaled", (s) => { prefs.set({ petScale: s }); settings?.render(); petMode?.fit(); });
  world.on("wantThink", (reason) => { if (state.partner) world.think(reason, partnerScene(state.partner, reason)); });
  world.on("collision", (c) => log(`collision: ${c?.winner ?? "?"} goes first`));

  // ---- 待设置 ----
  let todoCount = 0;
  const todoCtx = { macApp: () => (typeof state.mine?.app === "string" && !String(state.mine?.device ?? "").startsWith("web-") ? state.mine.app : null),
    partnerUpgrade: () => upgradeTodo(cur()) };
  const setTodoCount = (n) => { todoCount = n; };
  const countTodos = () => setupTodos(todoCtx).then((t) => setTodoCount(t.length));

  // ---- panel ----
  const compose = createCompose({ send: sendExplicit, act, onExpand: () => petMode?.composeExpanded() });
  let partnerLookWas = { look: null, had: false };
  const weather = createWeatherCard({ onChange: () => {
    world.setWeather(v2.weatherlook.weatherLook(withCondition(snapshotFor(state.mine?.place))));
    // TA's weather turned rainy / snowy / hot: a 想 TA bubble (ThinkRules.weatherTrigger; ignores the cooldown).
    const snap = withCondition(snapshotFor(state.partner?.place));
    const look = v2.weatherlook.weatherLook(snap);
    const trig = v2.think.weatherTrigger(partnerLookWas.look, partnerLookWas.had, look);
    partnerLookWas = { look, had: partnerLookWas.had || !!snap };
    if (trig && state.online) world.think("weather:" + trig, partnerScene(state.partner, "weather:" + trig));
  } });
  const away = createAwayCard({
    onReply: reply,
    onDone: (msgs) => { for (const m of msgs.slice().sort((a, b) => a.ts - b.ts)) markRead(m); },
  });
  const yieldNote = h("div.yield-note", { hidden: true }, i18n.t("家里的 Mac 在线，TA 看到的是 Mac 上的状态"));
  // v0.26 「没发出去 · 重发」: my messages that did not go out (never sent later by themselves) + the helper, once.
  const unsentSlot = createHelperSlot();
  const unsentIdsOf = (pair) => new Set((pair.channel?.unsent ?? []).map((m) => m.id));
  // 记录 shows the viewed pair's history (multi-pair phase 3): the current pair's unless the person switcher picked
  // another one (memory only; with one pair it is always the current one). Rebuilt when the viewed pair changes.
  let viewed = cur();
  const unreadMsgs = new Map();   // key → msg (TA's, any pair, not read yet); the keys are also in pair.st.unread
  const makeHistory = (pair) => (can.history ? createHistoryTab({ config: pair.config, me: pair.config.seat,
    partnerName: () => (pair === cur() ? taName() : pair.name()),
    unsent: () => unsentIdsOf(pair), onResend: (id) => resendUnsent(id, pair), helperFor: (id) => unsentSlot.forId(id), dbName: pair.dbName, archiveDb: pair.archiveDb })
    : { el: h("div"), add() {}, open() {}, refresh() {}, remove() {}, close() {} });
  let history = makeHistory(viewed);
  const switcher = createHistorySwitcher({ onPick: (id) => viewPair(id) });
  /** The person switcher's pills (hidden with fewer than 2 pairs): names, unread counts, the viewed one pressed. */
  function renderSwitcher() {
    if (soloPair || !can.history) return;
    switcher.render(switcherRows(rt.list().map((p) => ({ id: p.id, name: p.name(), unread: p.st.unread.size })), { viewed: viewed?.id, current: cur()?.id }));
  }
  /** 记录 shows another pair's history: the old tab lets go of its database first. */
  function reopenHistory() {
    const was = history.el;
    history.close();
    history = makeHistory(viewed);
    panes.history = history.el;
    was.replaceWith(history.el);   // the switcher stays put: a pill picked with the keyboard keeps the focus
    if (tab === "history") history.open();
    renderSwitcher();
    readViewed();
  }
  /** 记录 shows pair `id` (none / gone → the current pair); the current pair does not change. */
  function viewPair(id) {
    const next = rt.get(initialViewed({ requested: id, current: cur()?.id, ids: rt.list().map((p) => p.id) }));
    if (!next || next === viewed) return renderSwitcher();   // (一个人用, or the last pair removed: the page reloads)
    viewed = next;
    reopenHistory();
  }
  /** 记录 on screen (the showing tab, the panel up, its window visible and focused): the viewed pair's unread is read,
   * as reading each message does (markRead: the read cursor, its notification, the counts). Never another pair's. */
  function readViewed() {
    if (!started || !can.history) return;
    const doc = petMode?.panelDoc() ?? document;
    const onScreen = historyOnScreen({ tab, panelUp: petMode ? petMode.panelOpen() : true, visible: !doc.hidden, focused: doc.hasFocus() });
    const unread = [...unreadMsgs].map(([key, m]) => ({ key, pairId: pairOf(m)?.id ?? null, ts: m.ts }));
    for (const k of readOnView(unread, { viewed: viewed?.id, onScreen })) markRead(unreadMsgs.get(k));
  }
  /** The 🍊 menu and the 记录 switcher follow a pair's unread / name / the set of pairs. */
  const pairsChanged = () => { menuRefresh?.(); renderSwitcher(); };
  /** A pair's messages into its 记录: the open tab's for the viewed pair, else straight into its database. */
  function record(pair, msgs, opts) {
    if (!msgs.length) return;
    return pair === viewed ? history.add(msgs, opts) : rt.history(pair).then((h) => h.put(msgs)).catch(console.error);
  }
  const tools = createToolsTab({ pomodoro, reminders, eyedrops, custom, onSettingsChange: () => refreshUi() });
  // ---- 群 / 客厅 (separate from the pair: own config, channel, lock and record) ----
  const desktopBridge = window.luluDesktop?.isDesktop ? window.luluDesktop : null;
  const group = createGroupFeature({
    deviceId: deviceId(),
    isQuiet: () => dnd.isOn() || pomodoro.focusing(),
    // 开黑集合 opens the room by itself (Windows: the 客厅 window, without taking the keyboard focus)
    openRoom: (o = {}) => (desktopBridge?.openLounge ? desktopBridge.openLounge({ focus: !o.gather }) : showPanel("lounge")),
    onBadge: (n) => { view.tabbar.querySelector('[data-tab="lounge"]')?.classList.toggle("has-badge", n > 0); desktopBridge?.setLoungeBadge?.(n); },
    openSettings: () => showPanel("settings"),
    desktop: desktopBridge,
    look: () => groupLook(),
    myLook: () => ({ character: myCharacter(), outfit: outfits.current() }),
  });
  const groupLook = () => ({ pose: dnd.isOn() ? "dnd" : pomodoro.focusing() ? "focus" : state.worldPose, dnd: dnd.status(), focus: pomodoro.focus() });
  // 噜噜中转 data deleted (the only pair): like the Mac (back to the welcome window), this tab leaves the pair. The
  // channel stops first (no heartbeat, no sign-off on unload), else it would write its presence into the emptied room
  // again. The runtime is frozen: nothing writes the deleted pair back into lulupet.config before the reload.
  // The chat history in this browser stays.
  const leaveRelay = () => { rt.freeze(); primary().channel.stop(); store.remove("config"); setTimeout(() => location.reload(), 1200); };
  // 清除本机设置 (ui/setup.js): nothing runs or writes any more, and the other pairs' push records go (the primary's
  // push stays, as before multi-pair); setup then deletes every pair's history and push key and reloads.
  const clearHere = async () => {
    if (soloPair) return;
    rt.freeze();
    rt.stopAll();
    await Promise.allSettled(rt.list().filter((p) => !p.primary).map((p) => stopPairPush(p, { keepSubscription: true })));
  };
  // removing the pair 记录 shows: its tab lets go of the database first, so deleting / moving it is not blocked
  const historyHooks = {
    onRemoving: (pair) => { if (pair === viewed) history.close(); },
    onRemoveFailed: (pair) => { if (pair === viewed) reopenHistory(); },
  };
  const settings = createSettingsTab({
    config, me, groupSection: (rerender) => group.settingsSection(rerender),
    seatInfo: () => ({ character: myCharacter(), mode: modeOf(primary()), place: state.mine?.place }),
    outfitLabel: () => outfits.label(), openWardrobe: () => wardrobe(),
    editConnection: () => openSheet({ icon: "🔗", title: i18n.t("连接"), body: createSetup({ current: config, heading: solo ? i18n.t("和 TA 配对") : null, onSave: () => location.reload(), onClear: clearHere }).el }),
    leaveRelay,
    // 2+ pairs: the primary goes through the runtime instead (relay delete first, then the next pair is promoted)
    deleteRelay: () => deleteOurRelayData({ rt: soloPair ? null : rt, config, deleteRelayData, leaveRelay, ...historyHooks }),
    setCharacter: (c) => { store.set("config", { server: "solo", character: c }); location.reload(); },   // 一个人用 only
    placeWindow, canPlaceWindow: () => isStandalone() || !!petMode,
    backdrop, layout: () => (petMode ? "pet" : "panel"),
    canChooseLayout: () => (isStandalone() || !!DEV) && !isPhone(),
    canChooseBackdrop: () => !isPhone() && (popupSupported() || pipSupported()),
    setLayout: (v) => { store.set("layout", v); petMode?.closePanel(); location.reload(); },
    openTodos: (page) => openTodos(todoCtx, setTodoCount, page === "set" ? "set" : "todo"),
    openChangelog: () => openChangelog(version),
    todoCount: () => todoCount,
    version: () => versionLine(version, window.luluDesktop),
    appVersion: () => version,
    onPrefs: (o = {}) => applyPrefs(o),
    downloadAll: (onProgress) => prefetch(prefetchList(looks(), { full: true }), { onProgress }),
    intimate, friendFirst,
    modeSection: () => (isPhone() || !can.minimal ? null : modeSection({ minimal: false })),
    // 设置 → 配对: 添加配对 / 设为当前 / 改备注 / 解除 (一个人用: none; 连接 →「和 TA 配对…」 adds the first pair)
    pushPairs: soloPair ? [] : rt.list(),
    pairsSection: (rerender) => (soloPair ? null : pairsSection({ rt, openSheet, closeSheet, rerender, modeOf, ...historyHooks })),
  });
  const loungePane = h("div.pane-lounge-inner");
  const panes = {
    compose: h("div.pane-stack", compose.el, yieldNote, away.el, weather.el),
    history: history.el,
    lounge: loungePane,
    tools: tools.el,
    settings: settings.el,
  };
  const paneEls = Object.fromEntries(TABS.map((t) => [t, $("#tab-" + t)]));   // kept: the panel may move to its own window
  for (const t of TABS) paneEls[t].append(panes[t]);
  paneEls.history.prepend(switcher.el);
  renderSwitcher();
  compose.render();

  const askedTab = new URLSearchParams(location.search).get("tab");   // manifest shortcuts: ?tab=compose / ?tab=tools
  for (const b of view.tabbar.querySelectorAll("[role=tab]")) b.hidden = !TABS_SHOWN.includes(b.dataset.tab);
  const shownTab = (t) => tabFor(config, t, { inGroup: !!group.config });   // solo: 传话 / 记录 → 客厅 or 小工具
  let tab = shownTab(TABS.includes(askedTab) ? askedTab : TABS.includes(store.get("panelTab")) ? store.get("panelTab") : "compose");
  function selectTab(t) {
    t = shownTab(t);
    tab = t;
    store.set("panelTab", t);
    for (const b of view.tabbar.querySelectorAll("[role=tab]")) {
      const on = b.dataset.tab === t;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const x of TABS) paneEls[x].hidden = x !== t;
    if (t === "history") history.open();
    if (t === "tools") tools.show(); else tools.hide();
    if (t === "settings") settings.show(); else settings.hide();
    group.paneVisibility();
    readViewed();
  }
  view.tabbar.addEventListener("click", (e) => { const b = e.target.closest("[role=tab]"); if (b) selectTab(b.dataset.tab); });
  view.tabbar.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = TABS_SHOWN.indexOf(tab) + (e.key === "ArrowRight" ? 1 : -1);
    selectTab(TABS_SHOWN[(i + TABS_SHOWN.length) % TABS_SHOWN.length]);
    view.tabbar.querySelector(`[data-tab="${tab}"]`).focus();
  });
  group.mountPane(loungePane, () => tab === "lounge");
  group.onChange(() => { settings.render(); desktopBridge?.setInGroup?.(!!group.config); });   // Windows: 「打开客厅」 or 「群…」 in the tray
  // 一个人用, just joined on the first-run page (core/solo.js saveSolo): Windows opens the 客厅 window once (the web
  // page already lands on the 客厅 tab)
  const openLoungeOnce = store.get("openLoungeOnce", false) === true;
  if (openLoungeOnce) store.set("openLoungeOnce", false);
  group.start().then(() => { if (openLoungeOnce && group.config && desktopBridge?.openLounge) desktopBridge.openLounge({ focus: true }); }).catch(console.error);
  selectTab(tab);

  // ---- 桌宠模式 / where the panel shows ----
  if (layout() === "pet") {
    petMode = createPetMode({
      world, panel: $(".panel"), compose, selectTab, backdrop, scale: () => prefs.get().petScale,
      setDocHost: (doc) => { setSheetDoc(doc); setToastDoc(doc); },
      // the panel's own window: 记录 there is read when that window is in front (as this one's, below)
      onPanel: (open) => {
        const w = open ? petMode?.panelDoc()?.defaultView : null;
        if (w) { w.addEventListener("focus", readViewed); w.document.addEventListener("visibilitychange", readViewed); }
        readViewed();
      },
    });
    petMode.start();
  } else placeWindow();
  view.composeBtn.hidden = !petMode || !can.compose;
  view.composeBtn.onclick = () => showPanel("compose", { compact: true });
  /** The panel at a tab: its own small window in 桌宠模式 (compact = just the 传话 box), else the tab here. */
  function showPanel(t, { compact = false } = {}) {
    t = shownTab(t);
    if (t !== "compose") compact = false;   // the small window is only the 传话 box
    if (petMode) return petMode.openPanel(t, { compact });
    selectTab(t);
    if (t === "compose") compose.focus();
  }

  // ---- PiP ----
  const pip = createPip({
    world, worldHome: view.worldHost, compose, composeHome: panes.compose, backdrop, paired: can.compose,
    onHeart: () => act("heart"),
    eyeLabel: () => eyedrops.titleBit(),
    onEye: () => {
      const slot = eyedrops.showing();
      if (slot) eyedrops.markDone(slot);
      else world.bubble({ header: i18n.t("👁️💧 眼药水"), line: eyedrops.settings().enabled ? i18n.t("今天 {done}/{total}", { done: eyedrops.progress().done, total: eyedrops.progress().total }) : i18n.t("眼药水提醒没开"), tag: "eye-peek", autoHide: 3000, sound: null });
    },
    onDoc: (doc) => { watchInput(doc); sound.unlock(doc); },
    onState: (open) => { document.body.classList.toggle("pip-open", open); renderStrip(); view.pinBtn.setAttribute("aria-pressed", String(open));
      $("#desk-pip-title").textContent = open ? i18n.t("收回置顶小窗") : i18n.t("置顶小窗"); placeInsets(); },
  });
  const pipAvailable = (pipSupported() && !isPhone()) || DEV === "pip";   // no 置顶小窗 on phones
  view.pinBtn.hidden = !pipAvailable;
  function togglePip() {
    if (pip.isOpen()) pip.close();
    else if (DEV === "pip") pip.openSim($("#pip-sim-host"));
    else pip.open().catch((e) => { console.warn(e); toast(i18n.t("小窗没打开：要在 Chrome 116 以上点按钮打开")); });
  }
  view.pinBtn.onclick = togglePip;

  // ---- 桌宠小窗 (a Chrome popup; js/ui/petpopup.js) ----
  // In a normal tab (the panel layout) the landing shows two big buttons; opening the popup hands everything over.
  const canPopup = !petMode && !isPhone() && popupSupported();
  view.desk.hidden = !canPopup;
  if (canPopup) {
    onPetOpened(() => location.reload());   // the popup took the pet: this tab steps aside (parked page)
    const again = () => store.get("petPopup", false) === true;   // Chrome was quit with the pet out
    const renderDesk = () => {
      $("#desk-again").hidden = !again();
      $("#popup-title").textContent = again() ? i18n.t("再打开桌宠小窗") : i18n.t("打开桌宠小窗");
      $("#desk-pip").hidden = !pipAvailable;
      // Installing is the best pet (桌宠模式 in its own window); a suggestion, dismissable like any 待设置 item.
      const dismissed = (store.get("setupTodoDismissed", []) || []).includes("install");
      $("#desk-install").hidden = dismissed;
      $("#install-btn").textContent = canInstall() ? i18n.t("安装") : i18n.t("怎么装？");
    };
    $("#install-btn").onclick = async () => {
      if (!(await promptInstall())) openSheet({ icon: "🍊", title: i18n.t("装成桌宠 App"), subtitle: i18n.t("装好后噜噜就有自己的小窗口"),
        body: [h("p", installHow()), h("p.muted.small", i18n.t("不想装也没关系：「打开桌宠小窗」差不多，只是窗口上面多一条细细的地址栏。"))] });
      renderDesk();
    };
    onInstallable(() => renderDesk());
    $("#popup-btn").onclick = () => {
      if (!openPetPopup({ scale: prefs.get().petScale })) toast(i18n.t("Chrome 拦住了小窗：点地址栏右边的图标 →「始终允许」，再点一次"), 6000);
    };
    $("#desk-pip").onclick = togglePip;
    $("#desk-nope").onclick = () => { store.set("petPopup", false); renderDesk(); };
    renderDesk();
  }
  /** In the popup: 「回到网页」 closes it; the tab that opened it (if still there) takes over. */
  function backToTab() {
    store.set("petPopup", false);
    try { if (window.opener && !window.opener.closed) window.opener.focus(); } catch { /* ignore */ }
    window.close();
  }
  /** Bubbles keep clear of 📌 / 🍊 (top-right of the world); in the PiP window there are no corner buttons. */
  function placeInsets() {
    if (petMode) return world.setInsets({});   // the hover buttons fade away; the small window needs all its room
    const tools = view.worldFrame.querySelector(".world-tools");
    const f = view.worldHost.getBoundingClientRect(), t = tools.getBoundingClientRect();
    if (pip.isOpen() || !t.width || !f.width) return world.setInsets({});
    world.setInsets({ top: Math.ceil(t.bottom - f.top + 4), right: Math.ceil(f.right - t.left + 4) });
  }
  window.addEventListener("resize", placeInsets);
  view.menuBtn.onclick = () => orangeMenu({ anchor: view.menuBtn });
  $("#title-menu-btn").onclick = (e) => orangeMenu({ anchor: e.currentTarget });   // window-controls-overlay title area

  // ---- sending ----
  // Like the Mac's send(): with the pet on screen and the database reachable, TA's presence is read fresh first
  // (1.5 s at most) so a TA who just quit is seen as away and the pet bounces. Sends stay in order.
  let sendChain = Promise.resolve();
  // `pair`: the pair this send is for (the current one unless 发给谁？ chose another), even if another becomes current
  // while TA's presence is read.
  function send(partial, pair = cur()) {
    const fresh = worldVisible() && pair.st.connected;
    if (!fresh) { dispatchSend(partial, pair); return; }
    sendChain = sendChain.then(async () => {
      try {
        await Promise.race([pair.channel.peekPartner?.(), new Promise((r) => setTimeout(r, PRESENCE_CHECK_MS))]);
      } catch { /* go by what we know */ }
      dispatchSend(partial, pair);
    });
  }

  function dispatchSend(partial, pair = cur()) {
    const seat = pair.config.seat, st = pair.st;
    let msg;
    if (partial.kind === "text") msg = build.text(partial.text, seat);
    else if (partial.kind === "sticker") msg = build.sticker(partial.stickerId, partial.label, seat);
    else if (partial.kind === "poke") msg = build.poke(seat);
    else if (partial.kind === "visit") msg = build.visit(seat);
    if (msg && partial.extra) msg.extra = { ...partial.extra };   // 叫 TA 升级: `upgradeTo` (an additive field, §14)
    else if (partial.kind === "remind") msg = build.remind(partial.remind, seat);
    if (!msg) return;
    // Like the Mac's dispatchSend: the world decides the trip (deliver / bounce / meeting / cooldown) and sets
    // msg.trip synchronously ("deliver" | "local" | null = don't send); the message goes out right after.
    const V = v2.visits;
    const pd = partnerDnd(st), pf = !pd && partnerFocus(st);
    const visible = worldVisible();
    // A visitor from another pair is on my desk (multi-pair phase 2): this send goes straight out. No local meeting
    // with that visitor, and my pet stays home.
    const direct = sendsDirect({ target: pair.id, current: cur().id, visitorHere: world.visitorHere(), visitorPair: world.visitorPairId() });
    if (direct) msg.trip = "local";
    else {
      const verdict = {
        visible, reachable: st.online && st.connected && !pd && !pf,
        partnerDND: !!pd, partnerFocus: !!pf, notPaired: !everSeen(st), bounceLine: pd ? v2.dnd.bounceLine(pd) : null,
      };
      const trip = world.goDeliver(msg, verdict);
      trip.catch(() => {});
      if (msg.trip == null) {
        if (!visible) toast(i18n.t(V.OFFLINE_LINE), 3000);
        return;
      }
    }
    try {
      const sent = pair.channel.send(msg, { trip: msg.trip });
      record(pair, [sent]);
      feedWidget(sent, pair);
    } catch (e) {
      console.error(e);
      toast(i18n.t("没发出去，等会儿再试试"));
      return;
    }
    if (direct) { toast(i18n.t("发出去啦 ✓"), 2000); return; }
    if (visible) return;
    // No pet on screen to run: a line instead.
    if (!everSeen(st)) toast(i18n.t(V.sendsWhenOffline(msg.kind) ? V.NOT_PAIRED_QUEUED_LINE : V.NOT_PAIRED_LINE), 3000);
    else if (pd) toast(v2.dnd.bounceLine(pd), 3000);
    else if (pf) toast(i18n.t(V.FOCUS_BOUNCE_LINE), 3000);
    else if (!st.online) toast(i18n.t(V.OFFLINE_QUEUED_LINE), 3000);
    else toast(partial.kind === "poke" ? i18n.t("❤️ 送出去啦") : i18n.t("发出去啦 ✓"), 2000);
  }

  // ---- 叫 TA 升级 (ui/upgrade-nudge.js): per pair, once per TA version, beside the pet ----
  // 停用旧版本 (ui/cutoff-banner.js): the relay announces the day it stops serving old versions; a red strip says so for
  // me and for each TA, and the notice below uses the same words
  const cutoff = createCutoff({
    el: $("#cutoff-banner"), store, fetchFn: (...a) => fetch(...a), base: () => hostedRelayURL(), list: () => allPairs(),
    mine: () => (window.luluDesktop?.isDesktop && window.luluDesktop.version) || version,
    update: () => (window.luluDesktop?.isDesktop ? window.luluDesktop.installUpdate?.() : location.reload()),
    changed: () => syncUpgradeTodo(),
  });
  const upgrade = createUpgradeNudge({
    mine: () => version,
    show: ({ pair, line, button = i18n.t(PING_BUTTON), onShown }) => world.bubble({ header: pair.name(), line, tag: "upgrade-" + pair.id, sound: null, onShown,
      buttons: [{ title: button, primary: true }, { title: i18n.t("知道啦") }] }),
    send: (partial, pair) => send(partial, pair),
    quiet: () => !worldVisible() || dnd.isOn() || pomodoro.focusing(),
    toast, cutoff: cutoff.source,
  });
  cutoff.attach(upgrade);
  let upgradeTodoKey = "null";
  /** 待设置's 「TA 的版本比你旧」 follows the current pair (presence reads, the notice, the minute re-check). */
  function syncUpgradeTodo() {
    const pair = cur(), k = pair ? JSON.stringify(upgrade.status(pair)) : "null";
    if (k !== upgradeTodoKey) { upgradeTodoKey = k; countTodos(); }
  }
  function upgradeTodo(pair) {
    const s = pair && !solo ? upgrade.status(pair) : null;
    return s && { ...s, ping: () => {
      if (s.cutoff) upgrade.press(pair, s.state === "copy" ? "copy" : "ping"); else upgrade.ping(pair);
      countTodos();
    } };
  }

  // ---- 发给谁？ (multi-pair phase 2): every explicit send (传话, stickers, ❤️, 喝水 / 动动, 去找TA; the tray too) ----
  // With one pair it sends at once, as before. With 2+ a sheet asks which pair (the current one preselected); Esc
  // sends nothing. Replies and automatic sends never ask: they stay on their pair.
  const pickers = new Set();   // the open sheet's refresh (presence, pairs added / removed, the current pair)
  const refreshPickers = () => { for (const f of pickers) f(); };
  function candidateOf(pair) {
    const look = lookOf(pair);
    return { id: pair.id, name: pair.name(), character: look.character, outfit: look.outfit, online: !!pair.st.online,
      couple: effectiveMode(modeOf(pair), look.mode) === "couple" };
  }
  /** → true when it was sent (or queued), false when nothing went out (cancelled, the pair gone, 一个人用). */
  async function sendExplicit(partial) {
    if (!can.channel) return false;
    if (!needsPicker(rt.count())) { send(partial); return true; }
    // 桌宠模式: the sheet opens in the panel window (an open panel stays as it is; a small 传话 window grows to fit it)
    const unhost = petMode?.hostSheet();
    let id, refresh;
    try {
      const item = { kind: partial.kind };
      const rows = () => recipientRows(rt.list().map(candidateOf), { current: cur().id, item });
      // from the 置顶小窗: the sheet opens there (its keys work there; the main page may be behind it)
      const live = pickRecipient({ title: pickerTitle(item), rows: rows(), doc: sheetHost(pip.doc(), document) });
      refresh = () => live.update(rows());
      pickers.add(refresh);
      id = await live.done;
    } finally { if (refresh) pickers.delete(refresh); unhost?.(); }
    if (id == null) return false;
    const pair = rt.get(id);
    if (!pair) return false;   // removed meanwhile: dropped, never sent to another pair
    send(partial, pair);
    return true;
  }

  async function act(kind) {
    if (!can.channel) return;   // 一个人用: nobody to send to (the Windows tray / PiP don't offer these then)
    if (kind === "heart") return sendExplicit({ kind: "poke" });
    if (kind === "water" || kind === "stand") return sendExplicit({ kind: "remind", remind: kind });
    if (kind === "visit") {
      if (Date.now() - state.lastVisit < VISIT_COOLDOWN_MS) return toast(i18n.t("刚去过啦，歇一会儿再去"));
      if (await sendExplicit({ kind: "visit" })) state.lastVisit = Date.now();   // the cooldown starts once a pair was chosen
      return;
    }
    if (kind === "peek") return peek();
  }

  // The Windows / Linux tray's 「💬 意见反馈…」: the panel at 设置 with the feedback sheet over it.
  window.__luluOpenFeedback = () => { showPanel("settings"); openFeedback({ version: () => version }); };
  // v0.30 👗 造型衣橱: 🍊 menu, 设置 →「我」, and the Windows / Linux tray's 「👗 造型衣橱…」 (the panel at 设置 under it).
  const wardrobe = () => { if (petMode) showPanel("settings"); openWardrobe({ outfits }); };
  window.__luluOpenWardrobe = () => { showPanel("settings"); openWardrobe({ outfits }); };
  window.__luluAct = act;   // the Windows tray's 去找 TA / 偷看 TA call this before any menu has ever been opened
  // The Windows / Linux tray's pair list (和谁玩) and its choice.
  window.__luluPairs = () => rt.list().map((p) => ({ id: p.id, name: p.name(), online: !!p.st.online, unread: p.st.unread.size, current: p === cur() }));
  window.__luluSetPair = (id) => rt.setCurrent(id);
  /** 偷看: one fresh GET of TA's presence, then a 9 s cloud (the world says 「还看不到 TA」 / 「TA 正在你这儿呢」 itself). */
  async function peek() {
    if (worldVisible()) toast(i18n.t(v2.think.PEEK_CHECKING_TOAST), 1500);   // the press is acknowledged at once (the read can take a moment)
    let p = state.partner;
    try { p = (await chan().peekPartner?.()) ?? p; } catch { /* use what we have */ }
    if (!worldVisible()) return toast(everSeen() ? i18n.t("把宠物放出来才能偷看哦") : i18n.t(v2.think.PEEK_NEVER_SEEN_TOAST));
    world.peek(partnerScene(p, "peek"));
  }

  /** What the 想 TA / 偷看 cloud draws (world/think.js scene). */
  function partnerScene(p = state.partner, reason = "idle") {
    const look = partnerLook();
    const online = state.online && !!p;
    const snap = withCondition(snapshotFor(p?.place));
    const now = Date.now();
    const dnd = online && dndActive(p?.dnd, now) ? p.dnd : null;
    return {
      character: look.character, outfit: outfitOf(look.character, p?.outfit),
      // offline: the pet is drawn dozing (like the Mac's think bubble for an absent partner)
      pose: !online ? "doze" : dnd ? "dnd" : (p?.pose ?? "idle"),
      dndSign: dnd ? v2.pose.dndSign(dnd) : null,
      bar: reason === "peek" ? v2.think.peekBarText(online, p?.place ?? null, snap, now) : v2.think.barText(reason, p?.place ?? null, snap, now),
      flourish: v2.think.flourish(snap),
      everSeen: everSeen(),
    };
  }
  const withCondition = (snap) => (snap ? { ...snap, condition: snap.condition ?? null } : null);

  /** 「回复」 on TA's bubble: to the pair it came from (never 发给谁？, the current pair stays); a removed pair gets
   * nothing, and I am told. Words and a sticker are two messages, words first. */
  function quickReply(msg, r) {
    const pair = pairOf(msg);
    if (!pair) { toast(i18n.t(PAIR_GONE)); return; }
    const label = msg.kind === "sticker" ? stickerById(msg.stickerId)?.label : null;
    for (const part of replyParts(r, msg.id, replyPreview(msg, label))) send(part, pair);
  }
  /** A sheet (`open` = pickSticker / replySheet) for answering `msg`, by that pair's 情侣 / 朋友 rules → its result. */
  let replyPick = null;   // the open one, so the bubble's Esc / 发送 closes it
  async function askAbout(msg, open, title, extra = {}) {
    const pair = pairOf(msg);
    if (!pair) { toast(i18n.t(PAIR_GONE)); return null; }
    const mine = modeOf(pair), theirs = lookOf(pair).mode;
    const name = msg.via?.name || taName();
    const unhost = petMode?.hostSheet();   // 桌宠模式: in the panel window, never over the pet
    try {
      const sheet = open({ title: title(name), partner: name, intimate: allowsIntimate(mine, theirs),
        friend: prefersFriendActions(mine, theirs), doc: sheetHost(pip.doc(), document), ...extra });
      replyPick = sheet;
      return await sheet.done;
    } finally { unhost?.(); }
  }
  /** 「表情」 in the reply row → {id, label} or null. */
  const pickReplySticker = (msg) => askAbout(msg, pickSticker, (name) => i18n.t("回{name}一个表情", { name }));
  /** 「回复」 where the bubble has no keyboard → {text, sticker} or null. */
  const askReply = (msg, draft, onDraft) => askAbout(msg, replySheet, (name) => i18n.t("回复{name}", { name }),
    { draft, onDraft, quote: replyPreview(msg, msg.kind === "sticker" ? stickerById(msg.stickerId)?.label : null) });

  /** TA's reminder answered: to the pair it came from (msg.via), whichever pair is current now. */
  function reply(msg, answer, late = false) {
    const pair = pairOf(msg);
    const kind = msg.remind === "stand" ? "stand" : "water";
    const key = msgKey(msg);
    if (!pair) {   // that pair was removed: nothing is sent (never to another pair); its reminder just goes away
      notify.closeFor("msg-" + key);
      away.resolved(key);
      world.closeBubble(key);
      return;
    }
    try {
      const sent = pair.channel.send(build.reply(kind, answer, pair.config.seat, key, late));
      record(pair, [sent]);
    } catch (e) {
      console.error(e);
      toast(i18n.t("没发出去，等会儿再试试"));
      return;
    }
    pair.st.pendingReminds.delete(key);
    pair.store.set("answeredReminds", [...(pair.store.get("answeredReminds", []) || []), key].slice(-50));
    notify.closeFor("msg-" + key);
    away.resolved(key);
    world.closeBubble(key);
    if (answer === "later") { reminders.partnerSnoozed(kind, key); notePairOfRemind(key, pair); }
    else if (!late) reminders.partnerDone(kind);
  }

  function markRead(msg) {
    const pair = pairOf(msg);
    notify.closeFor("msg-" + msgKey(msg));
    unreadMsgs.delete(msgKey(msg));
    if (!pair) return;   // removed with its unread
    try { pair.channel.markRead(msg); } catch (e) { console.error(e); }
    pair.st.unread.delete(msgKey(msg));
    renderTitle();
    pairsChanged();
  }

  // 「等会儿」 on TA's reminder: the follow-up 10 minutes later (ui/reminders.js) names that pair and answers it.
  // `lulupet.remindPairs` (profile-level: it outlives removing the primary) = {[message key]: pair id}, the last 20.
  function notePairOfRemind(key, pair) {
    if (!pair.id) return;
    const was = store.get("remindPairs", {});
    const map = was && typeof was === "object" && !Array.isArray(was) ? { ...was } : {};
    delete map[key];
    map[key] = pair.id;
    store.set("remindPairs", Object.fromEntries(Object.entries(map).slice(-20)));
  }
  /** The pair a snoozed reminder came from (pairForRemind): a removed pair, or none recorded with 2+ pairs = null (no ack). */
  const pairOfRemind = (key) => {
    const map = store.get("remindPairs", {});
    return pairForRemind(rt, map && typeof map === "object" ? map[key] : undefined, cur);
  };

  // ---- my reminders / pomodoro bubbles ----
  function showOwnReminder(kind, { partnerAck } = {}) {
    const copy = reminders.copy(kind);
    const header = kind === "water" ? i18n.t("💧 喝水") : i18n.t("🧍 站立");
    const from = partnerAck ? pairOfRemind(partnerAck) : null;   // null: that pair was removed → my own plain reminder
    const line = from ? (kind === "water" ? i18n.t("{name}刚才叫你喝水，现在去吧～", { name: from.name() }) : i18n.t("{name}刚才叫你起来动动，现在去吧～", { name: from.name() })) : copy.title;
    const done = () => {
      const ack = reminders.done(kind);
      notify.closeFor("own-" + kind);
      const to = ack ? pairOfRemind(ack) : null;
      if (to) reply({ id: ack, remind: kind, via: { pairId: to.id } }, "now", true);
    };
    const later = () => { reminders.snooze(kind); notify.closeFor("own-" + kind); };
    world.playTool(kind);
    world.bubble({ header, line, tag: "own-" + kind, replace: true, urgent: true, sound: "remind",
      buttons: [{ title: copy.comply + " ✓", primary: true }, { title: copy.snooze }] })
      .then((i) => { if (i === 0) done(); else if (i === 1) later(); });
    notify.notify("own-remind", { title: line, body: i18n.t("「{button}」10 分钟后再提醒", { button: copy.snooze }), remind: kind, comply: copy.comply });
    ownHandlers[kind] = { done, later };
  }
  const ownHandlers = {};

  function showCustomReminder(rem, occ) {
    if (!world) return;
    world.bubble({ header: i18n.t("⏰ 自定义提醒@@bubble"), line: rem.title, tag: "custom-" + rem.id, replace: true, urgent: true, sound: "remind",
      buttons: [{ title: i18n.t("完成了"), primary: true }, { title: i18n.t("等会儿") }] })
      .then((i) => { if (i === 0) custom.done(rem.id); else if (i === 1) custom.snooze(rem.id); });
    notify.notify("own-remind", { title: `⏰ ${rem.title}`, body: i18n.t("「等会儿」10 分钟后再提醒"), remind: "custom:" + rem.id, comply: i18n.t("完成了"), slot: String(occ) });
    refreshUi();
  }

  function pomodoroEvent(e) {
    if (!world) return;
    if (e.type === "focusDone") {
      const text = e.breakMinutes >= 1 ? i18n.t("专注完成！休息 {n} 分钟吧", { n: e.breakMinutes }) : i18n.t("专注完成！休息一下吧");
      world.playTool("breakTime");
      world.bubble({ header: i18n.t("🍅 番茄钟"), line: text, tag: "pomodoro", replace: true, urgent: true, autoHide: 8000, sound: "pomodoro" });
      notify.notify("pomodoro", { title: i18n.t("🍅 番茄钟"), body: text });
    } else {
      world.playTool("breakTime");
      world.bubble({ header: i18n.t("🍅 番茄钟"), line: i18n.t("休息好啦，开始下一个番茄？"), tag: "pomodoro", replace: true, urgent: true, sound: "pomodoro",
        buttons: [{ title: i18n.t("开始"), primary: true }, { title: i18n.t("先不了") }] })
        .then((i) => { if (i === 0) pomodoro.start(); });
      notify.notify("pomodoro", { title: i18n.t("🍅 番茄钟"), body: i18n.t("休息好啦，开始下一个番茄？") });
    }
  }

  // ---- 隐藏 (the world folds into one line; spec §4.3) ----
  let hideTimer = null;
  function hideFor(ms) {
    state.hiddenUntil = Date.now() + ms;
    if (hideTimer != null) scheduler.clearTimeout(hideTimer);
    hideTimer = scheduler.setTimeout(unhide, ms);
    renderMood(); publishLook(); renderStrip();
  }
  function unhide() {
    if (!state.hiddenUntil) return;
    state.hiddenUntil = 0;
    if (hideTimer != null) scheduler.clearTimeout(hideTimer);
    hideTimer = null;
    renderMood(); publishLook(); renderStrip();
    flushHeld("hidden");
  }
  const worldVisible = () => !state.hiddenUntil && (pip.isOpen() || !document.hidden);

  function renderStrip() {
    const hidden = !!state.hiddenUntil;
    view.worldFrame.classList.toggle("folded", hidden || pip.isOpen());
    if (hidden) {
      setChildren(view.strip, h("span", i18n.t("{name}藏起来了 · {time} 自动出来", { name: nameOf(myCharacter()), time: hhmm(state.hiddenUntil) })), h("button.link", { type: "button", onclick: unhide }, i18n.t("现在出来")));
    } else if (pip.isOpen()) {
      setChildren(view.strip, h("span", i18n.t("{name}在置顶小窗里", { name: nameOf(myCharacter()) })), h("button.link", { type: "button", onclick: () => pip.close() }, i18n.t("收回来")));
    }
    view.strip.hidden = !hidden && !pip.isOpen();
  }

  // ---- held partner messages (勿扰 / 专注 / 隐藏) ----
  function holdReason() {
    if (dnd.isOn()) return "dnd";
    if (pomodoro.focusing()) return "focus";
    if (state.hiddenUntil) return "hidden";
    return null;
  }
  function flushHeld(kind) {
    if (!started) return;
    const msgs = state.held[kind];
    state.held[kind] = [];
    if (!msgs.length) return;
    const next = holdReason();
    if (next) { state.held[next].push(...msgs); return; }
    world.card(kind, msgs);
  }

  // ---- look / mood / presence ----
  function applyLook() { if (!started) return;
    const x = store.get("petX", null);
    // 桌宠模式: the pet stands in the middle (the window widens evenly for visits, so it doesn't jump)
    world.setMe({ character: myCharacter(), outfit: outfits.current(), scale: prefs.get().petScale, seat: me, x: petMode ? 0.5 : Number.isFinite(x) ? x : undefined });
    feedWidget();
  }
  function renderMood() { if (!started) return;
    const d = dnd.status();
    world.setMood({ dnd: d ? { ...d, sign: dnd.sign() } : null, focus: pomodoro.focusing(),
      pomodoroLabel: pomodoro.focusing() ? `🍅 ${pomodoro.minutesLeft()}` : null, hidden: !!state.hiddenUntil });
  }
  function publishLook() { if (!started) return;
    // The world derives its pose (PetPose.derive) from the mood it was given; this only guards the order of updates.
    const pose = state.hiddenUntil ? "hidden" : dnd.isOn() ? "dnd" : pomodoro.focusing() ? "focus" : state.worldPose;
    for (const pair of allPairs()) {
      // the primary's outfit follows my Mac while the Mac holds my seat (outfits.setSeat); the other pairs see what I wear
      pair.channel.setLook?.({ outfit: pair.primary && outfits.yielding() ? undefined : outfits.current(), pose });
      pair.channel.setDnd?.(dnd.status());
      pair.channel.setFocus?.(pomodoro.focus());
    }
    group.setLook(groupLook());
  }
  setInterval(renderMood, 60_000);   // the 🍅 minutes under the pet

  function applyPrefs({ preview } = {}) {
    const p = prefs.get();
    sound.setPrefs(p.sound);
    applyLook();
    petMode?.fit();
    if (preview && p.sound.on) sound.play("click", { preview: true });
  }

  // ---- title / badge / ui refresh ----
  function renderTitle() { if (!started) return;
    const n = rt.totalUnread();
    const eye = eyedrops.titleBit();
    document.title = `${n ? `(${n}) ` : ""}${i18n.t("噜噜")}${eye ? " · " + eye : ""}`;
    notify.setBadge(n);
    pip.refresh();
  }
  function refreshUi() { if (!started) return;
    renderTitle();
    tools.render();
    settings.render();
    refreshWardrobe();
    yieldNote.hidden = !(state.yielding && primary().st.connected && (dnd.isOn() || pomodoro.focusing()));
  }

  function renderPartner() {
    if (!can.partnerLine) { view.ta.textContent = ""; return; }   // 一个人用: no TA
    const now = Date.now();
    // Before the first presence read, "还没上线过" would be a false alarm.
    const b = state.partnerKnown ? partnerBadge(state.partner, state.online, now, state.link) : { dot: "⏳", text: i18n.t("看看 TA 在不在…") };
    view.ta.textContent = `${taName()} · ${b.dot} ${b.text}`;
    // for code that needs the state, not the words (windows/renderer/desktop-early.js)
    view.ta.dataset.presence = state.partnerKnown ? partnerPresence(state.partner, state.online, state.link) : "";
    compose.setPartner(taName(), partnerNote(state.partner, state.online, now));
    compose.setPolicy(intimate(), friendFirst());
    weather.set(
      { place: state.mine?.place, avatar: myCharacter() === "lumei" ? "🎀" : "🍊" },
      { place: state.partner?.place, badge: b, avatar: partnerLook().character === "lumei" ? "🎀" : "🍊" });
    feedWidget();
  }
  setInterval(renderPartner, 60_000);

  // ---- the iOS app's home-screen widget: a small snapshot through its bridge (ui/native-snapshot.js; ios/README.md) ----
  // pair.st.lastLine = {mine, line, at}: the latest message either way, kept per pair so a switch never mixes two pairs
  let feedTimer = 0;
  // The widget follows the current pair ("me" too: what TA sees on my seat there); other pairs' messages don't touch it.
  const myLookFor = (pair) => myLookIn({ own: { character: myCharacter(), outfit: outfits.current() }, primary: pair.primary, mine: pair.st.mine });
  function feedWidget(msg = null, pair = cur()) {
    if (typeof desktopBridge?.widgetSnapshot !== "function") return;
    if (msg && !(msg.from === pair.config.seat && decodeReply(msg))) {   // my 「喝了 / 等会儿」 answers are not news on a widget
      const line = msg.kind === "sticker" ? i18n.t("［表情］{label}", { label: i18n.t(stickerById(msg.stickerId)?.label ?? "") }) : describe(msg).line;
      pair.st.lastLine = { mine: msg.from === pair.config.seat, line, at: msg.ts || Date.now() };
    }
    clearTimeout(feedTimer);
    feedTimer = setTimeout(() => {
      const b = state.partnerKnown ? partnerBadge(state.partner, state.online, Date.now(), state.link) : { dot: "⏳", text: i18n.t("看看 TA 在不在…") };
      try {
        desktopBridge.widgetSnapshot(widgetSnapshot({ solo, me: myLookFor(cur()), ta: partnerLook(),
          taName: taName(), badge: b, online: state.online, place: state.partner?.place,
          weather: weatherLine(snapshotFor(state.partner?.place)), last: cur().st.lastLine ?? null }));
      } catch (e) { console.warn("[lulu] widget", e); }
    }, 400);
  }

  // ---- 🍊 menu ----
  function orangeMenu({ anchor, x, y, doc } = {}) {
    const items = () => {
      const s = reminders.settings();
      const b = state.partnerKnown ? partnerBadge(state.partner, state.online, Date.now(), state.link) : { dot: "⏳", text: i18n.t("看看 TA 在不在…") };
      const ps = pomodoro.state();
      const p = prefs.get();
      const dndOn = dnd.isOn();
      const yieldHint = outfits.yielding() ? i18n.t("家里的 Mac 在线，造型跟着 Mac") : null;
      return [
        can.partnerLine ? { note: `${taName()}${i18n.getLang() === "en" ? ": " : "："}${b.dot} ${b.text}` } : null,
        rt.count() >= 2 ? { label: i18n.t("和谁玩"), submenu: rt.list().map((p) => ({
          label: `${p.name()}${p.st.online ? " ●" : ""}${p.st.unread.size ? (i18n.getLang() === "en" ? ` (${p.st.unread.size})` : `（${p.st.unread.size}）`) : ""}`,
          checked: p === cur(), radio: true, onClick: () => rt.setCurrent(p.id).catch(console.error) }))
          .concat({ separator: true }, { label: i18n.t("添加配对…"), disabled: rt.count() >= 5, onClick: () => showPanel("settings") }) } : null,
        dndOn ? { note: dnd.statusLine() } : null,
        pomodoro.state().phase !== "idle" ? { note: `🍅 ${pomodoro.stateLine()}` } : null,
        can.partnerLine || dndOn || pomodoro.state().phase !== "idle" ? { separator: true } : null,
        can.compose ? { label: i18n.t("传话…"), onClick: () => showPanel("compose", { compact: true }) } : null,
        petMode ? { label: i18n.t("打开面板…"), onClick: () => showPanel(tab) } : null,
        can.visit ? { label: i18n.t("去找TA 🏃"), act: "visit", onClick: () => act("visit"),
          disabled: rt.count() >= 2 ? !rt.list().some((p) => p.st.online) : !state.online } : null,
        can.peek ? { label: i18n.t("偷看 TA 👀"), act: "peek", onClick: () => act("peek") } : null,
        can.compose || petMode ? { separator: true } : null,
        { label: dndOn ? i18n.t("勿扰模式（开）") : i18n.t("勿扰模式"), submenu: [
          dndOn ? { label: dnd.offTitle(), onClick: () => dnd.turnOff() } : null,
          { header: i18n.t("心情") },
          ...dnd.moods.map((m) => ({ label: m.title, checked: dnd.mood() === m.id, radio: true, keepOpen: true, onClick: () => dnd.setMood(m.id) })),
          { header: i18n.t("开启") },
          ...dnd.durations.map((d) => ({ label: d.title, onClick: () => dnd.turnOn(d.id) })),
        ] },
        { label: ps.phase === "idle" ? i18n.t("番茄钟") : ps.phase === "focus" ? i18n.t("番茄钟（专注中）") : i18n.t("番茄钟（休息中）"), submenu: [
          { note: pomodoro.stateLine() },
          { label: ps.phase === "focus" ? i18n.t("重新开始专注") : i18n.t("开始专注"), onClick: () => pomodoro.start() },
          ps.phase !== "idle" ? { label: pomodoro.isPaused() ? i18n.t("继续") : i18n.t("暂停"), onClick: () => pomodoro.pauseResume() } : null,
          ps.phase === "shortBreak" || ps.phase === "longBreak" ? { label: i18n.t("跳过休息"), onClick: () => pomodoro.skipBreak() } : null,
          ps.phase !== "idle" ? { label: i18n.t("结束"), onClick: () => pomodoro.stop() } : null,
        ] },
        { label: i18n.t("提醒"), submenu: [
          { label: i18n.t("喝水提醒 💧"), checked: s.waterEnabled, keepOpen: true, onClick: () => reminders.update({ ...s, waterEnabled: !s.waterEnabled }) },
          { label: i18n.t("站立提醒 🧍"), checked: s.standEnabled, keepOpen: true, onClick: () => reminders.update({ ...s, standEnabled: !s.standEnabled }) },
          { label: eyedrops.settings().enabled ? i18n.t("眼药水 {progress}", { progress: eyedrops.titleBit() }) : i18n.t("眼药水 👁️"), checked: eyedrops.settings().enabled, onClick: () => showPanel("tools") },
          { note: i18n.t("今天喝了 {n} 杯", { n: reminders.cups() }) },
        ] },
        { separator: true },
        { label: i18n.t("造型衣橱 👗…"), hint: outfits.label(), onClick: () => wardrobe() },
        { label: i18n.t("换个造型"), disabled: outfits.yielding(), title: yieldHint, onClick: () => outfits.change() },
        { label: i18n.t("换回上一个"), disabled: !outfits.canGoBack(), onClick: () => outfits.back() },
        { label: i18n.t("选择造型"), disabled: outfits.yielding(), submenu: v2.outfits.outfitMenu(outfits.list(), outfits.current(), (id) => outfits.choose(id)) },
        { label: i18n.t("固定这套造型"), checked: outfits.isPinned(), disabled: outfits.yielding(), onClick: () => outfits.togglePin() },
        yieldHint ? { note: yieldHint } : null,
        { separator: true },
        { label: i18n.t("大小"), submenu: SIZES.map((z) => ({ label: i18n.t(z.label), checked: Math.abs(p.petScale - z.value) < 0.01, radio: true, keepOpen: true, onClick: () => { prefs.set({ petScale: z.value }); applyPrefs(); } })) },
        { label: i18n.t("声音"), hint: p.sound.on ? i18n.t("开") : i18n.t("关"), submenu: [
          { label: i18n.t("开"), checked: p.sound.on, radio: true, keepOpen: true, onClick: () => { prefs.set({ sound: { on: true } }); applyPrefs(); settings.render(); } },
          { label: i18n.t("关"), checked: !p.sound.on, radio: true, keepOpen: true, onClick: () => { prefs.set({ sound: { on: false } }); applyPrefs(); settings.render(); } },
          { header: i18n.t("音量") },
          ...VOLUMES.map((v) => ({ label: i18n.t(v.key), checked: p.sound.volume === v.value, radio: true, keepOpen: true, onClick: () => { prefs.set({ sound: { volume: v.value } }); applyPrefs({ preview: true }); } })),
          { label: i18n.t("背景音乐"), checked: p.sound.bgm, keepOpen: true, onClick: () => { prefs.set({ sound: { bgm: !p.sound.bgm } }); applyPrefs(); } },
        ] },
        state.hiddenUntil ? { label: i18n.t("显示{name}（{time} 自动出现）", { name: nameOf(myCharacter()), time: hhmm(state.hiddenUntil) }), onClick: unhide }
          : { label: i18n.t("隐藏"), submenu: HIDE_FOR.map((x) => ({ label: i18n.t(x.label), onClick: () => hideFor(x.ms) })) },
        pipAvailable ? { label: pip.isOpen() ? i18n.t("收回置顶小窗") : i18n.t("置顶小窗 📌"), webOnly: true, onClick: togglePip } : null,
        canPopup ? { label: i18n.t("打开桌宠小窗 🪟"), webOnly: true, onClick: () => $("#popup-btn").click() } : null,
        isPetPopup() ? { label: i18n.t("收回到网页"), webOnly: true, onClick: backToTab } : null,
        { separator: true },
        { label: i18n.t("设置…"), onClick: () => showPanel("settings") },
        !isPhone() && can.minimal ? { label: i18n.t("极简模式（适合上班）"), onClick: () => switchMode(true) } : null,
        { label: todoCount ? i18n.t("待设置（{n}）", { n: todoCount }) : i18n.t("待设置"), onClick: () => { if (petMode) showPanel("settings"); openTodos(todoCtx, setTodoCount); } },
        { label: i18n.t("更新日志…"), onClick: () => { if (petMode) showPanel("settings"); openChangelog(version); } },
      ];
    };
    const m = openMenu(items, { anchor, x, y, doc: doc || pip.doc() || document });
    menuRefresh = () => { if (menuOpen()) m.refresh(); };   // pairs' presence / unread change while it is open
  }
  let menuRefresh = null;
  view.worldFrame.addEventListener("contextmenu", (e) => { if (!e.defaultPrevented) { e.preventDefault(); orangeMenu({ x: e.clientX, y: e.clientY }); } });

  // ---- channel events (every pair's; 一个人用: the stand-in's), each with the pair it came from ----
  function onPair(type, fn) {
    if (!soloPair) return rt.on(type, fn);
    soloPair.channel.addEventListener(type, (e) => { try { fn(e.detail || {}, soloPair); } catch (err) { console.error(err); } });
  }
  // 桌宠 window: the pill shows the short form under 💬 / 🍊; a tap shows the whole sentence (again: short).
  view.conn.addEventListener("click", () => { if (document.body.classList.contains("pet-mode")) view.conn.classList.toggle("open"); });
  /** The connection pill: the current pair's. */
  function renderConn() {
    const c = cur().st.conn ?? { state: "connecting" };   // a pair just added / switched to: no event yet
    if (c.error) {
      setChildren(view.conn, connChildren({ text: c.error, short: i18n.t("⚠️ 未连接") }, h));
      view.conn.title = c.error;
      view.conn.dataset.tone = "bad";
      return;
    }
    const line = connectionLine(c.state, c.reason, { trouble: c.trouble, hosted: !!cur().channel.isHosted });
    setChildren(view.conn, connChildren(c.state === "connected" ? null : line, h));   // 桌宠 window: the short form (CSS)
    if (c.state === "connected") view.conn.classList.remove("open");
    view.conn.title = line.text;
    view.conn.dataset.tone = line.tone;
  }
  onPair("connection", ({ state: s, reason, trouble }, pair) => {
    const st = pair.st;
    st.conn = { state: s, reason, trouble };
    st.connected = s === "connected" || s === "polling";
    // v0.26: while we can't reach the server, TA's badge (panel, 🍊, Windows tray) says so instead of a stale 🟢 在线.
    const linkWas = st.link;
    st.link = linkFor(s, trouble, !!pair.channel.isHosted, st.link);
    if (pair === cur()) {
      renderConn();
      if (linkWas !== st.link) renderPartner();
    } else if (linkWas !== st.link) menuRefresh?.();
    if (pair.primary) {
      // another tab holds the primary pair: this one steps aside
      const elsewhere = s === "elsewhere";
      // The pet popup waits a moment for the tab that opened it to step aside; it keeps showing the pet meanwhile.
      view.blocked.hidden = !elsewhere || isPetPopup();
      view.main.hidden = elsewhere && !isPetPopup();
    }
    refreshUi();
  });
  // a seat picked while the seats could not be read: checked once, per pair
  const blindSeats = new Map();
  const blindSeatOf = (pair) => {
    if (!blindSeats.has(pair)) blindSeats.set(pair, watchBlindSeat(pair.config, pair.store));
    return blindSeats.get(pair);
  };
  onPair("mySeat", ({ presence, yielding, identity }, pair) => {
    blindSeatOf(pair).mySeat(presence);
    pair.st.mine = { identity, yielding: !!yielding };   // what TA sees of me in this pair (the widget's "me")
    if (!pair.primary) { if (pair === cur()) feedWidget(); return; }   // below: my identity and "the outfit follows the Mac", the primary pair's only
    state.mine = presence || null;
    state.yielding = !!yielding;
    if (identity) state.identity = identity;
    // a seat my Mac wrote: its character is the profile's (a pair added later starts as it)
    const c = identity?.character;
    if (presence && !isWebDevice(presence.device) && (c === "lulu" || c === "lumei") && c !== profileCharacter()) setProfileCharacter(c);
    outfits.setSeat({ character: myCharacter(), yielding: state.yielding, outfit: state.mine?.outfit ?? state.identity?.outfit });
    applyLook();
    publishLook();
    renderPartner();
    refreshUi();
  });
  onPair("partner", ({ presence, online }, pair) => {
    const st = pair.st;
    st.partnerKnown = true;
    st.partner = presence || null;
    blindSeatOf(pair).partner(presence);
    noteHostedPartner(pair.config, presence);   // 噜噜中转: TA's Mac too old for the hosted protocol → one toast
    st.online = !!online;
    upgrade.check(pair);   // TA's Mac older than mine → 「叫 TA 升级」 once per TA version
    cutoff.refresh();      // 停用旧版本: TA's version below the announced minimum → the red strip
    const cameOnline = st.wasOnline === false && st.online;
    st.wasOnline = st.online;
    if (pair === cur()) {   // per pair: switching pairs never cheers
      if (cameOnline) world.cheer();
      renderPartner();
    }
    menuRefresh?.();
    refreshPickers();
  });
  const withVia = (pair, msgs) => { for (const m of msgs) m.via = viaFor(pair); return msgs; };
  onPair("backlog", ({ msgs }, pair) => {
    const all = withVia(pair, msgs || []);
    record(pair, all);
    const theirs = all.filter((m) => m.from !== pair.config.seat);
    for (const k of pair.store.get("answeredReminds", []) || []) away.resolved(k);
    for (const m of theirs) {
      if (m.kind === "remind" && !m.ackOf) pair.st.pendingReminds.set(msgKey(m), m);
      pair.st.unread.add(msgKey(m));
      unreadMsgs.set(msgKey(m), m);
    }
    if (theirs.length) away.add(theirs);
    renderTitle();
    pairsChanged();
    readViewed();
    const newest = all.filter((m) => !(m.from === pair.config.seat && decodeReply(m))).reduce((a, m) => (!a || (m.ts || 0) >= (a.ts || 0) ? m : a), null);
    if (newest && (!pair.st.lastLine || (newest.ts || 0) >= pair.st.lastLine.at)) feedWidget(newest, pair);
  });
  onPair("folded", ({ count }) => { if (count > 0) away.fold(count); });
  // v0.26: a message that did not go out (quick tries used up / the relay holding us / refused) is marked in 传话 and
  // 记录 with 「没发出去 · 重发」 (+ the helper the first time); it is never sent later by itself. 传话 / 记录 show the
  // current pair's; another pair's says so in a toast.
  onPair("sendFailed", ({ msg, trouble }, pair) => {
    if (!msg) return;
    unsentSlot.note(msg.id, trouble ?? null, !!pair.channel.isHosted);
    if (pair !== cur()) {
      if (pair === viewed) history.refresh();
      return toast(i18n.t("没发出去（{name}）", { name: pair.name() }));
    }
    renderUnsent();
  });
  onPair("sendOk", ({ id }, pair) => { unsentSlot.drop(id); if (pair === cur() || pair === viewed) renderUnsent(); });
  onPair("unsent", ({ id }, pair) => {
    unsentSlot.drop(id);
    // the old line leaves that pair's record: the open tab's for the viewed pair, else its database (as record())
    if (pair === viewed) history.remove([id]);
    else rt.history(pair).then((h) => h.remove([id])).catch(console.error);
    if (pair === cur() || pair === viewed) renderUnsent();
  });
  /** 传话's 「没发出去」 list is the current pair's; 记录 redraws its (the viewed pair's) marks. */
  function renderUnsent() {
    compose.setUnsent((chan().unsent ?? []).map((msg) => ({ msg, help: unsentSlot.forId(msg.id) })), resendUnsent);
    history.refresh();
  }
  /** 「重发」 (传话: the current pair's; 记录: the viewed pair's): a new copy goes out now (the old line leaves the record). */
  function resendUnsent(id, pair = cur()) {
    const sent = pair.channel.resend?.(id);
    if (sent) record(pair, [sent], { toBottom: true });
    renderUnsent();
  }
  if (can.channel) renderUnsent();   // what did not go out before this page was (re)loaded
  onPair("own", ({ msg }, pair) => {
    if (!msg) return;
    msg.via = viaFor(pair);
    record(pair, [msg]);
    feedWidget(msg, pair);
    if (msg.kind === "sticker" && msg.stickerId) compose.countSent(msg.stickerId, msg.id);
    if (decodeReply(msg) && typeof msg.ackOf === "string") {
      pair.st.pendingReminds.delete(msg.ackOf);
      away.resolved(msg.ackOf);
      world.closeBubble(msg.ackOf);
    }
  });
  // every pair's message plays in full (its sender's name, look and rules ride along in msg.via)
  onPair("message", ({ msg, live }, pair) => {
    if (!msg || msg.from === pair.config.seat || live === false) return;
    msg.via = viaFor(pair);
    record(pair, [msg]);
    feedWidget(msg, pair);
    const key = msgKey(msg);
    if (msg.kind === "remind" && !msg.ackOf) pair.st.pendingReminds.set(key, msg);
    pair.st.unread.add(key);
    unreadMsgs.set(key, msg);
    renderTitle();
    pairsChanged();
    const hold = holdReason();
    if (hold) { state.held[hold].push(msg); readViewed(); return; }
    world.incoming(msg, { live: true });
    notifyIncoming(msg);
    readViewed();   // 记录 shows this pair on screen: read (its notification closes again)
  });
  if (!soloPair) rt.on("added", (_, pair) => { deviceActivity(pair); renderTitle(); pairsChanged(); refreshPickers(); cutoff.notice.refresh(); cutoff.refresh(); });
  // A removed pair: its device-activity writer stops (no write recreates its room's devices node), its seat check goes.
  if (!soloPair) rt.on("removed", (_, pair) => {
    deviceWriters.get(pair.id)?.then((w) => w?.stop());
    deviceWriters.delete(pair.id);
    blindSeats.delete(pair);
    world.dropWaiting(pair.id);   // its messages waiting behind another pair's visitor go (never shown, never answered)
    for (const [k, m] of unreadMsgs) if (!pairOf(m)) unreadMsgs.delete(k);   // removed with its unread
    refreshPickers();   // an open 发给谁？ closes (the set of pairs changed)
    cutoff.refresh();
    if (!rt.count()) return;   // the last pair: the page reloads to the welcome page (nothing left to view)
    // 记录 viewed it: back to the current pair (never another pair's view of a gone one); else just the pills
    viewPair(viewedAfter({ viewed: viewed?.id, current: cur()?.id, ids: rt.list().map((p) => p.id) }));
    pairsChanged();
  });
  if (!soloPair) rt.on("renamed", () => { pairsChanged(); refreshPickers(); cutoff.refresh(); });   // 改备注: the 和谁玩 list shows the new name
  // Another pair is chosen (🍊 和谁玩, the tray): 记录, TA's line, the pill and 传话 follow it; nothing reloads.
  rt.onCurrentChange((pair) => {
    viewPair(pair.id);   // 记录 follows the new current pair
    partnerLookWas = { look: null, had: false };   // the switch itself is no weather change
    world.closeThink();
    renderConn();
    renderPartner();   // (also compose.setPolicy for this pair)
    renderUnsent();
    renderTitle();
    pairsChanged();
    refreshPickers();
    settings.render();   // 设置 → 配对 marks the current pair 「当前」 (waits while a field there is being typed in)
    toast(i18n.t("现在和{name}玩", { name: pair.name() }));
  });

  /** The sender pair's name; the notification keeps its pair id, so its buttons answer that pair. */
  function notifyIncoming(msg) {
    if (!document.hidden || pip.isOpen()) return;    // the pet is on screen already
    const name = msg.via?.name || taName();
    const pair = msg.via?.pairId ?? null;
    const d = describe(msg);
    const key = msgKey(msg);
    if (decodeReply(msg)) return notify.notify("message", { title: name, body: d.line, key, pair });
    if (d.remind) return notify.notify("partner-remind", { title: i18n.t("{name}说：", { name }), body: d.line, key, remind: d.remind, pair });
    let body = d.line;
    if (msg.kind === "sticker") body = i18n.t("［表情］{label}", { label: i18n.t(stickerById(msg.stickerId)?.label ?? "") });
    if (body.length > 80) body = body.slice(0, 79) + "…";
    notify.notify("message", { title: msg.kind === "text" ? i18n.t("{name}说：", { name }) : name, body, key, pair });
  }

  // ---- notification buttons ----
  function handleAction({ action, data }) {
    if (!data) return;
    // Windows: a click on TA's message opens 传话, like the tray's 「打开传话」 (the main process has already brought a
    // hidden pet back; a reminder's bubble with its buttons is on the pet). In a browser the click just focused this tab.
    // 传话 opens for the pair the message came from (data.pair): switched to first; a removed pair has nothing to answer.
    if (action === "open") {
      if (!(desktopBridge && data.kind === "message" && can.compose)) return;
      const to = pairForId(rt, data.pair, cur);
      if (!to) return;
      const open = () => showPanel("compose", { compact: true });
      if (to === cur()) open();
      else rt.setCurrent(to.id).then(() => { if (cur() === to) open(); }).catch(console.error);
      return;
    }
    if (data.kind === "eyedrops") {
      const slot = typeof data.slot === "string" ? data.slot : eyedrops.showing();
      if (action === "done" && slot) eyedrops.markDone(slot);
      else if (action === "later" || action === "close") eyedrops.later();
      return;
    }
    if (data.kind === "own-remind" && typeof data.remind === "string" && data.remind.startsWith("custom:")) {
      const id = data.remind.slice(7);
      world.closeBubble("custom-" + id);
      if (action === "done" || action === "close") custom.done(id);
      else if (action === "later") custom.snooze(id);
      return;
    }
    if (data.kind === "own-remind" && (data.remind === "water" || data.remind === "stand")) {
      const hnd = ownHandlers[data.remind];
      world.closeBubble("own-" + data.remind);
      if (action === "done" || action === "close") (hnd?.done ?? (() => reminders.done(data.remind)))();
      else if (action === "later") (hnd?.later ?? (() => reminders.snooze(data.remind)))();
      return;
    }
    if (data.kind === "partner-remind" && (action === "now" || action === "later") && typeof data.key === "string") {
      // ui/pairs-runtime.js remindOwner: the recorded pair (data.pair), or nobody once removed (reply drops it); none
      // recorded → the pair holding that reminder / the only pair; 2+ pairs and unsure → no reply, just the app.
      const who = remindOwner({ pairs: allPairs(), get: rt.get, recorded: data.pair, key: data.key });
      if (who.unsure) { try { globalThis.focus?.(); } catch { /* not allowed */ } return; }
      const owner = who.pair;
      const msg = owner?.st.pendingReminds.get(data.key) || { id: data.key, remind: data.remind, via: owner ? viaFor(owner) : { pairId: data.pair } };
      reply(msg, action);
      if (msg.ts) markRead(msg);
    }
  }
  notify.onAction(handleAction);
  onActiveChange(() => {});

  // ---- go ----
  started = true;
  applyLook();
  renderMood();
  renderPartner();
  renderStrip();
  placeInsets();
  refreshUi();
  countTodos();
  document.addEventListener("visibilitychange", () => { readViewed(); if (!document.hidden) countTodos(); });
  window.addEventListener("focus", readViewed);   // 记录 already showing a pair when the window comes to the front
  const startFailed = (pair, e) => {
    console.error(e);
    pair.st.conn = { error: i18n.t("未连接：{reason}", { reason: e?.message || i18n.t("出错了") }) };
    if (pair === cur()) renderConn();
  };
  // the primary; every other pair once this tab owns the primary (a tab showing 「在别的标签页打开」 runs none of them)
  if (soloPair) Promise.resolve(soloPair.channel.start()).catch((e) => startFailed(soloPair, e));
  else {
    rt.startAll({ onError: startFailed });
    cutoff.start();
    rt.watchOtherTabs(() => location.reload());   // another tab added / removed / promoted a pair: this copy is stale
  }
  const pendingAction = await notify.takePending();
  if (pendingAction) handleAction(pendingAction);
  // §51: the author's replies to 意见反馈 (no requests unless one was sent from here)
  startFeedbackReplies({
    show: (b) => world.bubble({ ...b, sound: null }),
    quiet: () => !worldVisible() || dnd.isOn() || pomodoro.focusing(),
    open: (thread) => { showPanel("settings"); openFeedback({ version: () => version, thread }); },
  });
  whatsNew(version, (seen) => {
    if (!petMode) return openChangelog(version, seen);
    // 桌宠模式: no room for a sheet here, and a new window needs a click — the pet says it instead
    world.bubble({ header: i18n.t("🆕 网页版更新了"), line: i18n.t("看看这次改了什么？"), tag: "whats-new", sound: null,
      buttons: [{ title: i18n.t("看看"), primary: true }, { title: i18n.t("知道了") }] })
      .then((i) => { if (i === 0) { showPanel("settings"); openChangelog(version, seen); } });
  });
  const looks = () => [{ character: myCharacter(), outfit: outfits.current() }, ...(solo ? [] : rt.list().map(lookOf))];   // every partner's
  setTimeout(() => { if (navigator.serviceWorker?.controller) prefetch(prefetchList(looks()), { background: true }); }, 8000);

  if (DEV) {
    window.__lulu = { world, compose, pip, away, reminders, get channel() { return chan(); }, eyedrops, custom, pomodoro, dnd, outfits,
      get history() { return history; }, selectTab, orangeMenu, hideFor, state, closeMenu, menu: () => menuRefresh,
      backdrop, petMode, showPanel, pairs: rt };
    if (DEV === "pip") {
      document.head.append(h("link", { rel: "stylesheet", href: "css/pip.css" }));
      pip.openSim($("#pip-sim-host"));
    }
  }
  return new Promise(() => {});   // keep the leader lock
}

main();
