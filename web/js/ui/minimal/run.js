// 极简模式 (work mode): the same channel, controllers and wire format as the full page (js/app.js run()), without the
// little world. Nothing animates, no sprite / sticker sheet is fetched (sticker thumbnails only behind 「显示表情小图」),
// no character sounds (an optional quiet chime for my own reminders). Messages go out exactly like the full page's
// when the pet isn't on screen: trip "local", with the offline / 勿扰 / not-paired lines as small inline notes.
// TA's messages land in the conversation list; reminders become inline cards; system notifications carry the rest.

import { settleBacklog } from "./backlog.js";
import { v2, build, msgKey, allowsIntimate, prefersFriendActions, decodeReply, isReplyable, dndActive, focusActive, createScheduler, createToolsSync, loadNet, isWebDevice, effectiveMode, needsPicker, pickerTitle, recipientRows, switcherRows, viewedAfter, initialViewed, DEV } from "../deps.js";
import { timeLabel } from "../../core/history.js";
import { h, $, setChildren, toast, nameOf } from "../dom.js";
import { store, deviceId } from "../store.js";
import { stickerById, outfitOf } from "../assets.js";
import { describe } from "../describe.js";
import { connectionLine, partnerBadge, partnerNote, linkFor } from "../status.js";
import { createHelperSlot } from "../unsent.js";
import { onActiveChange } from "../activity.js";
import { createReminders } from "../reminders.js";
import { createEyedrops } from "../eyedrops.js";
import { createPomodoro } from "../pomodoro.js";
import { createDnd } from "../dnd.js";
import { createOutfits } from "../outfits.js";
import { createHistoryTab } from "../history-tab.js";
import { createHistorySwitcher } from "../history-switcher.js";
import { createToolsTab } from "../tools-tab.js";
import { createSettingsTab, versionLine } from "../settings-tab.js";
import { createSetup, noteHostedPartner, watchBlindSeat, deleteRelayData } from "../setup.js";
import { createPairsRuntime, pairForId, pairForRemind, remindOwner } from "../pairs-runtime.js";
import { pairsSection, deleteOurRelayData } from "../pairs-section.js";
import { stopPairPush } from "../push-section.js";
import { profileCharacter, setProfileCharacter } from "../pairs-store.js";
import { openMenu } from "../menu.js";
import { pickRecipient } from "../recipient-picker.js";
import { openSheet, closeSheet, openTodos, openChangelog, setupTodos, whatsNew, isStandalone } from "../sheets.js";
import * as notify from "../notify.js";
import { minimalPrefs, switchMode, setFavicon, notifyIcon } from "./mode.js";
import { titleText, shownName, partnerNotice, stickerText, readable, notifyPartner, wantsOtherPairCard, miPlaceholder } from "./logic.js";
import { createNotices } from "./notices.js";
import { openFeedback, startFeedbackReplies } from "../feedback.js";
import { createMiniTools } from "./tools.js";
import { createMiniCompose } from "./compose.js";
import { modeSection } from "./settings-section.js";
import { setTaProvider } from "../../core/i18n.js";
import { icon } from "./icons.js";
import { createMiniLounge } from "./lounge-row.js";
import { createUpgradeNudge, PING_BUTTON } from "../upgrade-nudge.js";
import { createCutoff } from "../cutoff-banner.js";
import { relayURL as hostedRelayURL } from "../deps.js";
import * as i18n from "../../core/i18n.js";

const WIDE = "(min-width: 720px)";

/**
 * version() → web version string or null; pairs = the pairs this device holds (app.js pairsFor: bootPairs, or the one
 * legacy config). Pairs, as on the full page (js/app.js): one channel per pair, all heard; the header, 记录, sends and
 * the replies follow the current pair, the seat / outfit / tools the primary; a message from another pair gets a card
 * 「名字：…  去看看」 and a system notification with its name. With 2+ pairs the chat can show another pair's
 * conversation (the person switcher / 去看看) without changing who I play with.
 */
export async function runMinimal(config, { version, pairs }) {
  const me = config.seat;   // my seat in the primary pair (each pair has its own: pair.config.seat)
  document.body.classList.add("minimal");
  const host = $("#minimal-view");
  host.hidden = false;
  placeWindow();
  // The installed app's title bar takes the panel's header colour (light / dark).
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const darkQ = matchMedia("(prefers-color-scheme: dark)");
  const setTheme = () => themeMeta?.setAttribute("content", darkQ.matches ? "#1d2126" : "#ffffff");
  setTheme();
  darkQ.addEventListener("change", setTheme);

  // runtime, below: rt / cur() / primary() exist before anything that calls them runs
  let rt;
  const cur = () => rt.current();
  const primary = () => rt.primary();
  const state = {
    mine: null, identity: null, yielding: true,   // my seat in the primary pair
    // the current pair's (pair.st)
    get partner() { return cur().st.partner; },
    get partnerKnown() { return cur().st.partnerKnown; },
    get online() { return cur().st.online; },
    get connected() { return cur().st.connected; },
    get link() { return cur().st.link; },
  };
  const unreadMsgs = new Map();   // key → msg (TA's, any pair, not yet seen); the keys are also in pair.st.unread
  /** The pairs' answered reminders (pair.store "answeredReminds", as the full page keeps them). */
  const answeredSets = new Map();
  const answeredOf = (pair) => {
    if (!answeredSets.has(pair)) answeredSets.set(pair, new Set(pair.store.get("answeredReminds", []) || []));
    return answeredSets.get(pair);
  };
  const prefs = () => minimalPrefs.get();
  const scheduler = createScheduler({ tickMs: 15_000 });
  const myCharacter = () => { const p = state.identity || state.mine; return p?.character === "lulu" || p?.character === "lumei" ? p.character : me; };
  /** My mode in a pair: the primary's from my seat (as before); another pair's as it was added. */
  const modeOf = (pair) => ((pair.primary ? (state.identity || state.mine)?.mode : pair.item.mode) === "friend" ? "friend" : "couple");
  const myMode = () => modeOf(cur());
  /** A pair's name as shown (alias || the character), or 「TA」 with 低调标题. */
  const nameFor = (pair) => shownName(pair.name(), prefs().discreet);
  const taName = () => nameFor(cur());
  const intimate = () => allowsIntimate(myMode(), state.partner?.mode === "friend" ? "friend" : "couple");
  const friendFirst = () => prefersFriendActions(myMode(), state.partner?.mode === "friend" ? "friend" : "couple");   // v0.26
  // {ta} in English texts (docs/i18n.md): the current pair's own name, else 「your partner / friend」
  setTaProvider(() => {
    const p = cur();
    return p ? { name: p.item.alias ?? null, friend: effectiveMode(myMode(), state.partner?.mode === "friend" ? "friend" : "couple") !== "couple" } : null;
  });
  // A pair's state (pair.st): the current pair's by default, the one a send goes to when it is another.
  const everSeen = (st = cur().st) => !!(st.partner && (typeof st.partner.lastSeen === "number" || st.partner.dnd || st.online));
  const partnerDnd = (st = cur().st) => (st.online && dndActive(st.partner?.dnd, Date.now()) ? st.partner.dnd : null);
  const partnerFocus = (st = cur().st) => (st.online && focusActive(st.partner?.focus, Date.now()) ? st.partner.focus : null);
  const looking = () => ({ visible: !document.hidden, focused: document.hasFocus() });

  const { createChannel, createStore } = await loadNet();
  rt = createPairsRuntime({ pairs, createChannel, createStore, deviceId: deviceId(),
    defaultOutfits: { lulu: outfitOf("lulu"), lumei: outfitOf("lumei") }, character: profileCharacter(),
    // a removed pair's push record goes; the browser's subscription stays while another pair still has push on
    disablePush: (pair) => stopPairPush(pair, { keepSubscription: rt.list().some((p) => p.id !== pair.id && p.store.get("push", null)) }) });
  /** The pair a message belongs to (msg.via, attached below); no via = the current one; a removed pair = null. */
  const pairOf = (msg) => pairForId(rt, msg?.via?.pairId, cur);
  const viaFor = (pair) => ({ pairId: pair.id, name: pair.name() });
  // which device I'm using → push routing (same hook as the full app in app.js), per pair: push is routed per room
  // Each writer is kept (pair id → Promise<handle>) so removing a pair stops its writer (the "removed" handler below).
  const deviceWriters = new Map();
  const deviceActivity = (pair) => {
    if (DEV !== "fake" && DEV !== "pip") {
      deviceWriters.set(pair.id, import("../../net/devices.js").then((m) => m.startDeviceActivity({ config: pair.config, deviceId: deviceId() }))
        .catch((e) => { console.error(e); return null; }));
    }
  };
  rt.list().forEach(deviceActivity);
  const log = (line) => console.log("[lulu]", line);

  // ---- chime (my own reminders only) ----
  const sound = v2.createSound({});
  sound.unlock(document);
  const chime = () => { if (prefs().chime) { sound.setPrefs({ on: true, volume: 0.25 }); sound.play("remind"); } };

  let started = false;
  let toolsOpen = store.get("minimalToolsOpen", false) === true;   // 小工具 open on a narrow window
  const notices = createNotices({ onAdd: () => { if (started && toolsOpen && !matchMedia(WIDE).matches) toggleTools(false); } });
  const nIcon = () => notifyIcon(prefs().discreet) || undefined;

  // ---- controllers (same as the full page) ----
  const dnd = createDnd({ scheduler, onChange: () => { publishLook(); refresh(); }, onEnded: () => {} });
  const outfits = createOutfits({ scheduler, onChange: () => publishLook() });
  const reminders = createReminders({ onFire: (kind, o) => showOwnReminder(kind, o) });
  const pomodoro = createPomodoro({
    scheduler, config: () => reminders.settings().pomodoro,
    onChange: () => { publishLook(); refresh(); },
    onEvent: (e) => pomodoroEvent(e),
  });
  const eyedrops = createEyedrops({
    sync: createToolsSync({ config: rt.primary().config, deviceId: deviceId() }), deviceId: deviceId(), scheduler, log,
    show: ({ slot, copy, notify: n }) => {
      chime();
      notices.add({ tag: "eyedrops", title: copy.header, line: copy.line, buttons: [{ title: copy.done, primary: true }, { title: copy.later }] })
        .then((i) => { if (i === 0) eyedrops.markDone(slot); else if (i === 1) eyedrops.later(); });
      // 极简模式 has no pet to look at: the system notification always comes along.
      void n;
      notify.notify("eyedrops", { title: copy.header, body: copy.line, slot, icon: nIcon() });
      refresh();
    },
    hide: () => { notices.close("eyedrops"); notify.closeFor("eyedrops"); refresh(); },
    onChange: () => refresh(),
  });

  // ---- panel ----
  const dot = h("span.mi-dot", { "aria-hidden": "true" });
  const nameEl = h("span.mi-name-ta");
  const statusEl = h("span.mi-status");
  const connEl = h("span.mi-conn", { role: "status" });
  const dndBtn = h("button.mi-icon-btn", { type: "button", "aria-label": i18n.t("勿扰"), title: i18n.t("勿扰"), "aria-pressed": "false", "aria-expanded": "false", onclick: () => toggleDndRow() }, icon("moon"));
  const menuBtn = h("button.mi-icon-btn", { type: "button", "aria-label": i18n.t("菜单"), title: i18n.t("菜单"), "aria-haspopup": "menu", onclick: () => moreMenu() }, icon("more"));
  const update = $("#update");
  const head = h("header.mi-head",
    h("div.mi-who", { role: "status", "aria-live": "polite" }, dot, nameEl, statusEl),
    connEl, update, dndBtn, menuBtn);
  const dndRow = h("div.mi-dndrow", { hidden: true, role: "group", "aria-label": i18n.t("勿扰") });
  const banner = h("div.mi-banner", { hidden: true, role: "status" });

  const unsentSlot = createHelperSlot();   // v0.26 「没发出去 · 重发」 + the helper once (ui/unsent.js)
  // The chat shows the viewed pair's conversation (multi-pair phase 3): the current pair's unless the person switcher
  // or 去看看 picked another one (memory only; with one pair it is always the current one). Rebuilt when it changes.
  let viewed = cur();
  const makeHistory = (pair) => {
    const el = createHistoryTab({ config: pair.config, me: pair.config.seat, partnerName: () => nameFor(pair), stickerThumbs: () => prefs().thumbs, thumbPx: 22,
      unsent: () => new Set((pair.channel.unsent ?? []).map((m) => m.id)), onResend: (id) => resendUnsent(id, pair), helperFor: (id) => unsentSlot.forId(id),
      dbName: pair.dbName, archiveDb: pair.archiveDb });
    el.el.classList.add("mi-history");
    return el;
  };
  let history = makeHistory(viewed);
  const switcher = createHistorySwitcher({ onPick: (id) => viewPair(id) });
  switcher.el.classList.add("mi-switcher");
  const chat = h("div.mi-chat", switcher.el, history.el);
  /** The person switcher's pills above the chat (hidden with fewer than 2 pairs): names, unread, the viewed one pressed. */
  function renderSwitcher() {
    switcher.render(switcherRows(rt.list().map((p) => ({ id: p.id, name: nameFor(p), unread: p.st.unread.size })), { viewed: viewed?.id, current: cur()?.id }));
  }
  /** The text box: with 2+ pairs it names the person shown (TA's name as before with one). */
  function renderPlaceholder() {
    if (rt.count() >= 2) compose.setPlaceholder(miPlaceholder(rt.count(), nameFor(viewed)));
    else compose.setPartner(taName());
  }
  /** The chat shows another pair's conversation: the old one lets go of its database first. */
  function reopenHistory() {
    const was = history.el;
    history.close();
    history = makeHistory(viewed);
    was.replaceWith(history.el);   // the switcher stays put: a pill picked with the keyboard keeps the focus
    history.open();
    renderSwitcher();
  }
  /** The chat shows pair `id` (none / gone → the current pair); the current pair does not change. */
  function viewPair(id) {
    const next = rt.get(initialViewed({ requested: id, current: cur()?.id, ids: rt.list().map((p) => p.id) }));
    if (next) notices.close("from-" + next.id);   // its 「名字：…」 card: what it said is in front of me now
    if (next && next !== viewed) {
      viewed = next;
      reopenHistory();
      renderPlaceholder();
    }
    readSeen();
    renderSwitcher();
  }
  /** A pair's messages into its 记录: the open one for the viewed pair, else straight into its database. */
  function record(pair, msgs, opts) {
    if (!msgs.length) return;
    return pair === viewed ? history.add(msgs, opts) : rt.history(pair).then((hist) => hist.put(msgs)).catch(console.error);
  }
  const compose = createMiniCompose({ send: sendExplicit, act });
  const fullTools = createToolsTab({ pomodoro, reminders, eyedrops, onSettingsChange: () => refresh() });
  const openToolsMore = () => { openSheet({ icon: "🧰", title: i18n.t("小工具设置"), body: fullTools.el }); fullTools.show(); };
  const tools = createMiniTools({ pomodoro, reminders, eyedrops, onSettingsChange: () => refresh(), openMore: openToolsMore });
  const stripBits = h("span.mi-strip-bits");
  const stripBtn = h("button.mi-strip", { type: "button", "aria-expanded": "false", onclick: () => toggleTools() },
    h("span.mi-strip-label", i18n.t("小工具")), stripBits, icon("chevron", 16));
  const toolsAside = h("aside.mi-tools", { "aria-label": i18n.t("小工具") }, stripBtn, tools.el);
  // 群 / 客厅: one plain row 「🏠 客厅 · N 人在」 (js/ui/minimal/lounge-row.js), the room itself only when clicked
  const lounge = createMiniLounge({
    deviceId: deviceId(),
    isQuiet: () => dnd.isOn() || pomodoro.focusing(),
    look: () => groupLook(),
    openSettings: () => openSettings(),
  });
  const groupLook = () => ({ pose: dnd.isOn() ? "dnd" : pomodoro.focusing() ? "focus" : "idle", dnd: dnd.status(), focus: pomodoro.focus() });
  const main = h("div.mi-main", lounge.el, chat, notices.el, compose.el);
  setChildren(host, head, banner, dndRow, h("div.mi-body", toolsAside, main));

  // 噜噜中转 data deleted (the only pair): this tab leaves the pair like the full page (app.js leaveRelay): the channel
  // stops first (no heartbeat / sign-off rewriting the emptied room), the runtime is frozen, then the welcome page.
  const leaveRelay = () => { rt.freeze(); primary().channel.stop(); store.remove("config"); setTimeout(() => location.reload(), 1200); };
  // 清除本机设置 (ui/setup.js): nothing runs or writes any more, and the other pairs' push records go (the primary's
  // push stays, as before multi-pair); setup then deletes every pair's history and push key and reloads.
  const clearHere = async () => {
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
    config, me, minimal: true, groupSection: (rerender) => lounge.settingsSection(rerender),
    modeSection: () => modeSection({ minimal: true, onChange: () => { applyPrefs(); settings.render(); } }),
    seatInfo: () => ({ character: myCharacter(), mode: modeOf(primary()), place: state.mine?.place }),
    editConnection: () => openSheet({ icon: "🔗", title: i18n.t("连接"), body: createSetup({ current: config, onSave: () => location.reload(), onClear: clearHere }).el }),
    leaveRelay,
    // 2+ pairs: the primary goes through the runtime instead (relay delete first, then the next pair is promoted)
    deleteRelay: () => deleteOurRelayData({ rt, config, deleteRelayData, leaveRelay, ...historyHooks }),
    // 设置 → 配对 (添加 / 设为当前 / 改备注 / 解除) and Web Push for every pair
    pushPairs: rt.list(),
    pairsSection: (rerender) => pairsSection({ rt, openSheet, closeSheet, rerender, modeOf, ...historyHooks }),
    placeWindow: () => placeWindow(true), canPlaceWindow: () => isStandalone(),
    openTodos: (page) => openTodos(todoCtx, () => {}, page === "set" ? "set" : "todo"),
    openChangelog: () => openChangelog(version()),
    todoCount: () => todoCount,
    version: () => versionLine(version(), window.luluDesktop),
    onPrefs: () => {}, downloadAll: async () => {}, intimate, friendFirst,
    backdrop: null, layout: () => "panel", canChooseLayout: () => false, setLayout: () => {},
  });
  const openSettings = () => { openSheet({ icon: "⚙️", title: i18n.t("设置"), body: settings.el }); settings.show(); };

  let todoCount = 0;
  const todoCtx = { macApp: () => (typeof state.mine?.app === "string" && !String(state.mine?.device ?? "").startsWith("web-") ? state.mine.app : null),
    partnerUpgrade: () => upgradeTodo(cur()) };
  const countTodos = () => setupTodos(todoCtx).then((t) => { todoCount = t.length; });

  // 小工具: a one-line strip that opens on narrow windows; always open beside the chat on wide ones.
  const wide = matchMedia(WIDE);
  function toggleTools(force) {
    toolsOpen = typeof force === "boolean" ? force : !toolsOpen;
    store.set("minimalToolsOpen", toolsOpen);
    layoutTools();
  }
  function layoutTools() {
    const open = wide.matches || toolsOpen;
    toolsAside.classList.toggle("open", open);
    stripBtn.setAttribute("aria-expanded", String(open));
    tools.el.hidden = !open;
    if (open) tools.render();
  }
  wide.addEventListener("change", layoutTools);

  // 勿扰: duration chips under the header (presence dnd, as on the full page).
  let dndOpen = false;
  function toggleDndRow(force) { dndOpen = typeof force === "boolean" ? force : !dndOpen; renderDnd(); }
  function renderDnd() {
    const on = dnd.isOn();
    dndBtn.setAttribute("aria-pressed", String(on));
    dndBtn.setAttribute("aria-expanded", String(dndOpen));
    dndBtn.classList.toggle("on", on);
    dndRow.hidden = !dndOpen;
    if (!dndOpen) return;
    setChildren(dndRow,
      h("span.mi-dnd-label", on ? dnd.statusLine() : i18n.t("勿扰多久？")),
      h("span.mi-dnd-chips",
        dnd.durations.map((d) => h("button.mi-chip.small", { type: "button", onclick: () => { dnd.turnOn(d.id); toggleDndRow(false); } }, d.title)),
        on ? h("button.mi-chip.small.strong", { type: "button", onclick: () => { dnd.turnOff(); toggleDndRow(false); } }, i18n.t("关掉勿扰")) : null));
  }

  // ---- sending (like the full page with the pet off screen: trip "local") ----
  function send(partial, pair = cur()) {   // pair: the one this send is for
    const seat = pair.config.seat;
    let msg;
    if (partial.kind === "text") msg = build.text(partial.text, seat);
    else if (partial.kind === "sticker") msg = build.sticker(partial.stickerId, partial.label, seat);
    else if (partial.kind === "poke") msg = build.poke(seat);
    else if (partial.kind === "remind") msg = build.remind(partial.remind, seat);
    if (!msg) return;
    if (partial.extra) msg.extra = { ...partial.extra };   // 叫 TA 升级: `upgradeTo` (an additive field, §14)
    try {
      const sent = pair.channel.send(msg, { trip: "local" });
      record(pair, [sent], { toBottom: true });
    } catch (e) {
      console.error(e);
      compose.showNote(i18n.t("没发出去，等会儿再试试"));
      return;
    }
    const V = v2.visits;
    const pd = partnerDnd(pair.st), pf = !pd && partnerFocus(pair.st);
    if (!everSeen(pair.st)) compose.showNote(i18n.t(V.sendsWhenOffline(msg.kind) ? V.NOT_PAIRED_QUEUED_LINE : V.NOT_PAIRED_LINE));
    else if (pd) compose.showNote(v2.dnd.bounceLine(pd));
    else if (pf) compose.showNote(i18n.t(V.FOCUS_BOUNCE_LINE));
    else if (!pair.st.online) compose.showNote(i18n.t(V.OFFLINE_QUEUED_LINE));
    else if (partial.kind === "poke") compose.showNote(i18n.t("❤️ 送出去啦"), 2000);
    else if (partial.kind === "remind") compose.showNote(partial.remind === "water" ? i18n.t("叫 TA 喝水了 ✓") : i18n.t("叫 TA 动动了 ✓"), 2000);
  }

  // ---- 叫 TA 升级 (ui/upgrade-nudge.js): per pair, once per TA version, as a card ----
  // 停用旧版本 (ui/cutoff-banner.js): the same red strip as the panel's
  const cutoff = createCutoff({
    el: $("#cutoff-banner"), store, fetchFn: (...a) => fetch(...a), base: () => hostedRelayURL(), list: () => rt.list(),
    mine: () => (window.luluDesktop?.isDesktop && window.luluDesktop.version) || version(),
    update: () => (window.luluDesktop?.isDesktop ? window.luluDesktop.installUpdate?.() : location.reload()),
    changed: () => syncUpgradeTodo(),
  });
  const upgrade = createUpgradeNudge({
    mine: () => version(),
    show: ({ pair, line, button = i18n.t(PING_BUTTON), onShown }) => {
      const done = notices.add({ tag: "upgrade-" + pair.id, tone: "ta", title: nameFor(pair), line,
        buttons: [{ title: button, primary: true }, { title: i18n.t("知道啦") }] });
      onShown();   // a card is on screen as soon as it is added
      return done;
    },
    send: (partial, pair) => send(partial, pair),
    quiet: () => document.hidden || dnd.isOn() || pomodoro.focusing(),
    toast, name: nameFor, cutoff: cutoff.source,
  });
  cutoff.attach(upgrade);
  let upgradeTodoKey = "null";
  /** 待设置's 「TA 的版本比你旧」 follows the current pair (presence reads, the notice, the minute re-check). */
  function syncUpgradeTodo() {
    const pair = cur(), k = pair ? JSON.stringify(upgrade.status(pair)) : "null";
    if (k !== upgradeTodoKey) { upgradeTodoKey = k; countTodos(); }
  }
  function upgradeTodo(pair) {
    const s = pair ? upgrade.status(pair) : null;
    return s && { ...s, ping: () => {
      if (s.cutoff) upgrade.press(pair, s.state === "copy" ? "copy" : "ping"); else upgrade.ping(pair);
      countTodos();
    } };
  }

  // ---- 发给谁？ (multi-pair phase 2): every explicit send (传话, stickers, ❤️, 喝水 / 动动) ----
  // With one pair it sends at once, as before. With 2+ a sheet asks which pair (the current one preselected, 🍊 / 🎀
  // instead of pictures); Esc sends nothing. Replies and automatic sends never ask: they stay on their pair.
  const pickers = new Set();   // the open sheet's refresh (presence, pairs added / removed, the current pair)
  const refreshPickers = () => { for (const f of pickers) f(); };
  function candidateOf(pair) {
    const p = pair.st.partner;
    const character = p?.character === "lulu" || p?.character === "lumei" ? p.character : (pair.config.seat === "lulu" ? "lumei" : "lulu");
    return { id: pair.id, name: nameFor(pair), character, outfit: null, online: !!pair.st.online,
      couple: effectiveMode(modeOf(pair), p?.mode === "friend" ? "friend" : "couple") === "couple" };
  }
  /** → true when it was sent (or queued), false when nothing went out (cancelled, the pair gone). */
  async function sendExplicit(partial) {
    if (!needsPicker(rt.count())) { send(partial); return true; }
    const item = { kind: partial.kind };
    const rows = () => recipientRows(rt.list().map(candidateOf), { current: cur().id, item });
    // the person the chat shows is preselected (the current pair unless another one is viewed)
    const live = pickRecipient({ title: pickerTitle(item), rows: rows(), pictures: false, initial: viewed.id });
    const refresh = () => live.update(rows());
    pickers.add(refresh);
    let id;
    try { id = await live.done; } finally { pickers.delete(refresh); }
    if (id == null) return false;
    const pair = rt.get(id);
    if (!pair) return false;   // removed meanwhile: dropped, never sent to another pair
    send(partial, pair);
    return true;
  }
  async function act(kind) {
    if (kind === "heart") return sendExplicit({ kind: "poke" });
    if (kind === "water" || kind === "stand") return sendExplicit({ kind: "remind", remind: kind });
  }

  // A reply goes back to the pair its message came from; a pair removed since → nothing is sent (never to another pair).
  function reply(msg, answer, late = false) {
    const pair = pairOf(msg);
    const kind = msg.remind === "stand" ? "stand" : "water";
    const key = msgKey(msg);
    if (!pair) {
      notify.closeFor("msg-" + key);
      notices.close(key);
      return;
    }
    try {
      record(pair, [pair.channel.send(build.reply(kind, answer, pair.config.seat, key, late))]);
    } catch (e) {
      console.error(e);
      toast(i18n.t("没发出去，等会儿再试试"));
      return;
    }
    pair.st.pendingReminds.delete(key);
    answeredOf(pair).add(key);
    pair.store.set("answeredReminds", [...(pair.store.get("answeredReminds", []) || []), key].slice(-50));
    notify.closeFor("msg-" + key);
    notices.close(key);
    if (answer === "later") { reminders.partnerSnoozed(kind, key); notePairOfRemind(key, pair); }
    else if (!late) reminders.partnerDone(kind);
  }

  // 「等会儿」 on TA's reminder: the follow-up 10 minutes later (ui/reminders.js) names that pair and answers it.
  // `lulupet.remindPairs` (profile-level: it outlives removing the primary) = {[message key]: pair id}, the last 20
  // (as on the full page).
  function notePairOfRemind(key, pair) {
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

  function markRead(msg) {
    const pair = pairOf(msg);
    notify.closeFor("msg-" + msgKey(msg));
    unreadMsgs.delete(msgKey(msg));
    if (!pair) return;   // removed with its unread
    try { pair.channel.markRead(msg); } catch (e) { console.error(e); }
    pair.st.unread.delete(msgKey(msg));
  }
  /** Everything the viewed pair's TA sent is read once the panel is really in front of me (reminder cards stay until
   * answered). Another pair's stays unread — counted in the title — until it is shown (去看看 / the switcher). */
  function readSeen() {
    const mine = [...unreadMsgs].filter(([, m]) => pairOf(m) === viewed).map(([k]) => k);
    for (const k of readable(mine, looking())) markRead(unreadMsgs.get(k));
    renderTitle();
  }

  // ---- TA's reminders → a card with 马上 / 等会儿 ----
  /** → true when the reminder's card is up (just added, or already there), false when it gets none. */
  function remindCard(msg, pair) {
    const key = msgKey(msg);
    if (notices.has(key)) return true;
    if (answeredOf(pair).has(key) || !isReplyable(msg, Date.now())) return false;
    const who = nameFor(pair);
    const at = timeLabel(msg.ts || Date.now());
    notices.add({ tag: key, tone: "ta", title: msg.remind === "stand" ? i18n.t("{name}叫你起来动动 🧍", { name: who }) : i18n.t("{name}叫你喝水啦 💧", { name: who }), line: i18n.t("{time} · 回 TA 一声", { time: at }),
      buttons: [{ title: i18n.t("马上"), primary: true }, { title: i18n.t("等会儿") }] })
      .then((i) => { if (i === 0) reply(msg, "now"); else if (i === 1) reply(msg, "later"); });
    return true;
  }

  // ---- my reminders ----
  const ownHandlers = {};
  function showOwnReminder(kind, { partnerAck } = {}) {
    const copy = reminders.copy(kind);
    const from = partnerAck ? pairOfRemind(partnerAck) : null;   // null: that pair was removed → my own plain reminder
    const name = from ? nameFor(from) : "";
    const line = !from ? copy.title : kind === "water" ? i18n.t("{name}刚才叫你喝水，现在去吧～", { name }) : i18n.t("{name}刚才叫你起来动动，现在去吧～", { name });
    const done = () => {
      const ack = reminders.done(kind);
      notify.closeFor("own-" + kind);
      notices.close("own-" + kind);
      const to = ack ? pairOfRemind(ack) : null;
      if (to) reply({ id: ack, remind: kind, via: { pairId: to.id } }, "now", true);
      refresh();
    };
    const later = () => { reminders.snooze(kind); notify.closeFor("own-" + kind); notices.close("own-" + kind); refresh(); };
    ownHandlers[kind] = { done, later };
    chime();
    notices.add({ tag: "own-" + kind, title: kind === "water" ? i18n.t("💧 喝水") : i18n.t("🧍 站立"), line, buttons: [{ title: copy.comply, primary: true }, { title: copy.snooze }] })
      .then((i) => { if (i === 0) done(); else if (i === 1) later(); });
    notify.notify("own-remind", { title: line, body: i18n.t("「{button}」10 分钟后再提醒", { button: copy.snooze }), remind: kind, comply: copy.comply, icon: nIcon() });
    refresh();
  }

  function pomodoroEvent(e) {
    chime();
    if (e.type === "focusDone") {
      const text = e.breakMinutes >= 1 ? i18n.t("专注完成！休息 {n} 分钟吧", { n: e.breakMinutes }) : i18n.t("专注完成！休息一下吧");
      notices.add({ tag: "pomodoro", title: i18n.t("🍅 番茄钟"), line: text, closable: true });
      notify.notify("pomodoro", { title: i18n.t("🍅 番茄钟"), body: text, icon: nIcon() });
    } else {
      notices.add({ tag: "pomodoro", title: i18n.t("🍅 番茄钟"), line: i18n.t("休息好啦，开始下一个番茄？"), buttons: [{ title: i18n.t("开始"), primary: true }, { title: i18n.t("先不了") }] })
        .then((i) => { if (i === 0) pomodoro.start(); });
      notify.notify("pomodoro", { title: i18n.t("🍅 番茄钟"), body: i18n.t("休息好啦，开始下一个番茄？"), icon: nIcon() });
    }
    refresh();
  }

  // ---- presence ----
  function publishLook() {
    if (!started) return;
    const pose = dnd.isOn() ? "dnd" : pomodoro.focusing() ? "focus" : "idle";
    for (const pair of rt.list()) {
      // the primary's outfit follows my Mac while the Mac holds my seat (outfits.setSeat); the other pairs see what I wear
      pair.channel.setLook?.({ outfit: pair.primary && outfits.yielding() ? undefined : outfits.current(), pose });
      pair.channel.setDnd?.(dnd.status());
      pair.channel.setFocus?.(pomodoro.focus());
    }
    lounge.setLook(groupLook());
  }

  // ---- header / title / strip ----
  function renderPartner() {
    const b = state.partnerKnown ? partnerBadge(state.partner, state.online, Date.now(), state.link) : { dot: "⏳", text: i18n.t("看看 TA 在不在…") };
    dot.dataset.tone = b.dot === "🟢" ? "ok" : b.dot === "⚪️" || b.dot === "⏳" ? "off" : "busy";
    nameEl.textContent = taName();
    statusEl.textContent = b.text;
    renderPlaceholder();
    compose.setPolicy(intimate(), friendFirst());
    const note = partnerNote(state.partner, state.online, Date.now());
    statusEl.title = note || b.text;
  }
  function renderTitle() {
    if (!started) return;
    const p = prefs();
    document.title = titleText({ unread: rt.totalUnread(), eye: eyedrops.titleBit(), discreet: p.discreet });
    setFavicon(p.discreet);
    notify.setBadge(rt.totalUnread());
    renderSwitcher();   // its unread counts
  }
  function renderBanner() {
    const perm = notify.permission();
    const yieldOn = state.yielding && state.connected && (dnd.isOn() || pomodoro.focusing());
    if (perm === "default") {
      setChildren(banner, h("span", i18n.t("提醒靠系统通知：允许后，页面在后台也能弹出来。")),
        h("button.mi-btn.primary.small", { type: "button", onclick: async () => { await notify.requestPermission(); renderBanner(); } }, i18n.t("允许通知")));
      banner.hidden = false;
    } else if (perm === "denied") {
      setChildren(banner, h("span", i18n.t("通知被拦住了：地址栏左边的图标 → 网站设置 → 通知 → 允许。")));
      banner.hidden = false;
    } else if (yieldOn) {
      setChildren(banner, h("span", i18n.t("家里的 Mac 在线，TA 看到的是 Mac 上的状态")));
      banner.hidden = false;
    } else banner.hidden = true;
  }
  function refresh() {
    if (!started) return;
    renderTitle();
    renderBanner();
    renderDnd();
    tools.render();
    setChildren(stripBits, tools.bits().map((b) => h("span.mi-bit", { class: b.due ? "due" : null }, b.text)));
    if (!stripBits.childNodes.length) stripBits.append(h("span.mi-bit.muted", i18n.t("喝水 · 站立 · 眼药水 · 番茄钟")));
    settings.render();
  }
  function applyPrefs() {
    renderPartner();
    renderTitle();
    history.refresh();
  }
  setInterval(() => { renderPartner(); refresh(); }, 30_000);
  setInterval(() => { if (pomodoro.state().phase !== "idle" && !document.hidden) { tools.render(); setChildren(stripBits, tools.bits().map((b) => h("span.mi-bit", { class: b.due ? "due" : null }, b.text))); } }, 1000);

  // ---- ⋯ menu ----
  function moreMenu() {
    openMenu(() => {
      const ps = pomodoro.state();
      return [
        rt.count() >= 2 ? { label: i18n.t("和谁玩"), submenu: rt.list().map((p) => ({
          label: `${nameFor(p)}${p.st.online ? " ●" : ""}${p.st.unread.size ? (i18n.getLang() === "en" ? ` (${p.st.unread.size})` : `（${p.st.unread.size}）`) : ""}`,
          checked: p === cur(), radio: true, onClick: () => rt.setCurrent(p.id).catch(console.error) }))
          .concat({ separator: true }, { label: i18n.t("添加配对…"), disabled: rt.count() >= 5, onClick: openSettings }) } : null,
        { label: i18n.t("设置…"), onClick: openSettings },
        { label: i18n.t("小工具设置…"), onClick: openToolsMore },
        { label: ps.phase === "idle" ? i18n.t("开始专注 🍅") : i18n.t("结束番茄钟"), onClick: () => (ps.phase === "idle" ? pomodoro.start() : pomodoro.stop()) },
        { label: dnd.isOn() ? i18n.t("关掉勿扰") : i18n.t("勿扰…"), onClick: () => (dnd.isOn() ? dnd.turnOff() : toggleDndRow(true)) },
        { separator: true },
        { label: todoCount ? i18n.t("待设置（{n}）", { n: todoCount }) : i18n.t("待设置"), onClick: () => openTodos(todoCtx, (n) => { todoCount = n; }) },
        { label: i18n.t("更新日志…"), onClick: () => openChangelog(version()) },
        { separator: true },
        { label: i18n.t("切回完整宠物"), onClick: () => switchMode(false) },
      ];
    }, { anchor: menuBtn });
  }

  // ---- channel events (every pair's), each with the pair it came from ----
  const onPair = (type, fn) => rt.on(type, (detail, pair) => fn(detail || {}, pair));
  /** The connection pill: the current pair's. */
  function renderConn() {
    const c = cur().st.conn;
    if (!c) { connEl.textContent = ""; return; }
    if (c.error) {
      connEl.textContent = c.error;
      connEl.dataset.tone = "bad";
      return;
    }
    const line = connectionLine(c.state, c.reason, { trouble: c.trouble, hosted: !!cur().channel.isHosted });
    connEl.textContent = c.state === "connected" ? "" : line.text;
    connEl.title = line.text;
    connEl.dataset.tone = line.tone;
  }
  onPair("connection", ({ state: s, reason, trouble }, pair) => {
    const st = pair.st;
    st.conn = { state: s, reason, trouble };
    st.connected = s === "connected" || s === "polling";
    const linkWas = st.link;
    st.link = linkFor(s, trouble, !!pair.channel.isHosted, st.link);   // v0.26: TA's line says 「连不上中转」, not a stale 在线
    if (pair === cur()) {
      renderConn();
      if (linkWas !== st.link) renderPartner();
    }
    if (pair.primary) {
      // another tab holds the primary pair: this one steps aside
      const elsewhere = s === "elsewhere";
      $("#blocked").hidden = !elsewhere;
      host.hidden = elsewhere;
    }
    refresh();
  });
  // a seat picked while the seats could not be read: checked once, per pair
  const blindSeats = new Map();
  const blindSeatOf = (pair) => {
    if (!blindSeats.has(pair)) blindSeats.set(pair, watchBlindSeat(pair.config, pair.store));
    return blindSeats.get(pair);
  };
  onPair("mySeat", ({ presence, yielding, identity }, pair) => {
    blindSeatOf(pair).mySeat(presence);
    if (!pair.primary) return;   // my seat, identity and "the outfit follows the Mac": the primary pair's only
    state.mine = presence || null;
    state.yielding = !!yielding;
    if (identity) state.identity = identity;
    // a seat my Mac wrote: its character is the profile's (a pair added later starts as it)
    const c = identity?.character;
    if (presence && !isWebDevice(presence.device) && (c === "lulu" || c === "lumei") && c !== profileCharacter()) setProfileCharacter(c);
    outfits.setSeat({ character: myCharacter(), yielding: state.yielding, outfit: state.mine?.outfit ?? state.identity?.outfit });
    publishLook();
    renderPartner();
    refresh();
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
    if (pair === cur()) renderPartner();
    refreshPickers();
  });
  const withVia = (pair, msgs) => { for (const m of msgs) m.via = viaFor(pair); return msgs; };
  onPair("backlog", ({ msgs }, pair) => {
    const all = withVia(pair, msgs || []);
    record(pair, all);
    const answered = answeredOf(pair);
    const fresh = settleBacklog(all, pair.config.seat, answered, msgKey);
    const carded = new Set();   // keys whose reminder card is up
    for (const m of all.filter((x) => x.from !== pair.config.seat)) {
      if (m.kind === "remind" && !m.ackOf) { pair.st.pendingReminds.set(msgKey(m), m); if (remindCard(m, pair)) carded.add(msgKey(m)); }
      pair.st.unread.add(msgKey(m));
      unreadMsgs.set(msgKey(m), m);
    }
    if (fresh.length) {
      partnerNotify(fresh, pair);
      const last = fresh[fresh.length - 1];
      // after a reconnect too: a reminder that has its card gets no second 「名字：…」 one; the chat on screen needs none
      if (wantsOtherPairCard({ current: pair === viewed, remindCard: carded.has(msgKey(last)) })) otherPairNotice(pair, last);
    }
    readSeen();
  });
  onPair("folded", ({ count }, pair) => { if (count > 0 && pair === cur()) compose.showNote(i18n.t("还有 {n} 条更早的消息，已经算看过了", { n: count }), 6000); });
  // v0.26: a message that did not go out: 「没发出去 · 重发」 in the log (+ the helper the first time), never sent later.
  // The chat marks the viewed pair's; another pair than the current one says so in a toast.
  onPair("sendFailed", ({ msg, trouble }, pair) => {
    if (!msg) return;
    unsentSlot.note(msg.id, trouble ?? null, !!pair.channel.isHosted);
    if (pair === viewed) history.refresh();
    if (pair !== cur()) toast(i18n.t("没发出去（{name}）", { name: pair.name() }));
  });
  onPair("sendOk", ({ id }, pair) => { unsentSlot.drop(id); if (pair === viewed) history.refresh(); });
  onPair("unsent", ({ id }, pair) => {
    unsentSlot.drop(id);
    // the old line leaves that pair's record: the open one for the viewed pair, else its database (as record())
    if (pair === viewed) history.remove([id]);
    else rt.history(pair).then((hist) => hist.remove([id])).catch(console.error);
  });
  /** 「重发」 in the chat (the viewed pair's): a new copy goes out now (the old line leaves the record). */
  function resendUnsent(id, pair) {
    const sent = pair.channel.resend?.(id);
    if (sent) record(pair, [sent], { toBottom: true });
  }
  onPair("own", ({ msg }, pair) => {
    if (!msg) return;
    msg.via = viaFor(pair);
    record(pair, [msg]);
    if (decodeReply(msg) && typeof msg.ackOf === "string") {
      pair.st.pendingReminds.delete(msg.ackOf);
      answeredOf(pair).add(msg.ackOf);
      notices.close(msg.ackOf);
    }
  });
  // every pair's message comes in with its sender's name (msg.via); the current pair's lands in the list, another's in
  // its own record, the title count and a card that offers 去看看
  onPair("message", ({ msg, live }, pair) => {
    if (!msg || msg.from === pair.config.seat || live === false) return;
    msg.via = viaFor(pair);
    record(pair, [msg]);
    const key = msgKey(msg);
    let carded = false;   // its reminder card is up: no second 「名字：…」 card
    if (msg.kind === "remind" && !msg.ackOf) { pair.st.pendingReminds.set(key, msg); carded = remindCard(msg, pair); }
    pair.st.unread.add(key);
    unreadMsgs.set(key, msg);
    partnerNotify([msg], pair);
    // the pair whose chat is on screen shows it there (no 去看看 card), as the current pair's did before
    if (wantsOtherPairCard({ current: pair === viewed, remindCard: carded })) otherPairNotice(pair, msg);
    readSeen();
  });
  onPair("added", (_, pair) => { deviceActivity(pair); publishLook(); renderTitle(); renderPlaceholder(); refreshPickers(); });
  // A removed pair: its device-activity writer stops (no write recreates its room's devices node), its seat check goes.
  onPair("removed", (_, pair) => {
    deviceWriters.get(pair.id)?.then((w) => w?.stop());
    deviceWriters.delete(pair.id);
    blindSeats.delete(pair);
    refreshPickers();   // an open 发给谁？ closes (the set of pairs changed)
    if (!rt.count()) return;   // the last pair: the page reloads to the welcome page (nothing left to view)
    // the chat showed it: back to the current pair (never a gone pair's view); else just the pills
    viewPair(viewedAfter({ viewed: viewed?.id, current: cur()?.id, ids: rt.list().map((p) => p.id) }));
    renderPlaceholder();
  });
  onPair("renamed", () => { renderPartner(); renderSwitcher(); history.refresh(); refreshPickers(); });   // 改备注: the header and the 和谁玩 list show the new name
  // Another pair is chosen (⋯ → 和谁玩, 设置 → 配对, a notification): the header, the chat and sends follow it; nothing reloads.
  rt.onCurrentChange((pair) => {
    viewPair(pair.id);   // the chat follows the new current pair (also closes its 「名字：…」 card)
    renderConn();
    renderPartner();
    readSeen();
    refresh();
    refreshPickers();
    toast(i18n.t("现在和{name}玩", { name: nameFor(pair) }));
  });

  /** A message from a pair whose chat is not on screen: 「名字：…」 with 去看看, which shows that pair's chat (the current
   * pair stays). One card per pair. */
  function otherPairNotice(pair, msg) {
    const d = describe(msg);
    const line = msg.kind === "sticker" ? stickerText(stickerById(msg.stickerId)?.label ?? "") : d.line;
    const name = nameFor(pair);
    notices.add({ tag: "from-" + pair.id, tone: "ta", title: name, line: prefs().hideContent ? i18n.t("{name}：发来一条消息", { name }) : i18n.getLang() === "en" ? `${name}: ${line}` : `${name}：${line}`,
      buttons: [{ title: i18n.t("去看看"), primary: true }], closable: true })
      .then((i) => { if (i === 0) viewPair(pair.id); });
  }

  /** TA's messages → system notifications, unless I'm looking at the panel or in 勿扰 / 专注 (then just the list). */
  function partnerNotify(msgs, pair) {
    const held = dnd.isOn() || pomodoro.focusing();
    for (const msg of msgs) {
      const remind = !!describe(msg).remind && isReplyable(msg, Date.now());
      // A reminder card is the thing to answer: its notification comes even while held, so it isn't missed.
      if (!notifyPartner({ ...looking(), held: held && !remind })) continue;
      if (!remind && Date.now() - msg.ts > 10 * 60_000) continue;     // old backlog: the list is enough
      const d = describe(msg);
      const key = msgKey(msg);
      const line = msg.kind === "sticker" ? stickerText(stickerById(msg.stickerId)?.label ?? "") : d.line.replace(nameOf(msg.character || msg.from), nameFor(pair));
      const kind = remind ? "partner-remind" : "message";
      const t = partnerNotice(kind, { name: pair.name(), line, isText: msg.kind === "text" }, prefs());
      notify.notify(kind, { title: t.title, body: t.body, key, remind: remind ? d.remind : undefined, pair: pair.id, icon: nIcon() });
    }
  }

  // ---- notification buttons (same contract as the full page) ----
  function handleAction({ action, data }) {
    if (!data) return;
    // Windows: the main process has already brought this panel up; TA's message → the 传话 box (a browser just focused the tab),
    // for the pair the message came from (data.pair: switched to first; a removed pair has nothing to answer)
    if (action === "open") {
      if (!(window.luluDesktop?.isDesktop && data.kind === "message")) return;
      const to = pairForId(rt, data.pair, cur);
      if (!to) return;
      if (to === cur()) compose.focus();
      else rt.setCurrent(to.id).then(() => { if (cur() === to) compose.focus(); }).catch(console.error);
      return;
    }
    if (data.kind === "eyedrops") {
      const slot = typeof data.slot === "string" ? data.slot : eyedrops.showing();
      if (action === "done" && slot) eyedrops.markDone(slot);
      else if (action === "later" || action === "close") eyedrops.later();
      return;
    }
    if (data.kind === "own-remind" && (data.remind === "water" || data.remind === "stand")) {
      const hnd = ownHandlers[data.remind];
      if (action === "done" || action === "close") (hnd?.done ?? (() => reminders.done(data.remind)))();
      else if (action === "later") (hnd?.later ?? (() => reminders.snooze(data.remind)))();
      return;
    }
    if (data.kind === "partner-remind" && (action === "now" || action === "later") && typeof data.key === "string") {
      // ui/pairs-runtime.js remindOwner: the recorded pair (data.pair), or nobody once removed (reply drops it); none
      // recorded → the pair holding that reminder / the only pair; 2+ pairs and unsure → no reply, just the app.
      const who = remindOwner({ pairs: rt.list(), get: rt.get, recorded: data.pair, key: data.key });
      if (who.unsure) { try { globalThis.focus?.(); } catch { /* not allowed */ } return; }
      const owner = who.pair;
      const msg = owner?.st.pendingReminds.get(data.key) || { id: data.key, remind: data.remind, via: owner ? viaFor(owner) : { pairId: data.pair } };
      reply(msg, action);
      if (msg.ts) markRead(msg);
    }
  }
  notify.onAction(handleAction);
  onActiveChange(() => {});
  const seen = () => { readSeen(); if (!document.hidden) countTodos(); };
  document.addEventListener("visibilitychange", seen);
  window.addEventListener("focus", seen);

  // ---- go ----
  started = true;
  renderPartner();
  layoutTools();
  refresh();
  countTodos();
  history.open();
  lounge.group.onChange(() => settings.render());
  lounge.start().catch(console.error);
  // the primary; every other pair once this tab owns the primary (a tab showing 「在别的标签页打开」 runs none of them)
  rt.startAll({ onError: (pair, e) => {
    console.error(e);
    pair.st.conn = { error: i18n.t("未连接：{reason}", { reason: e?.message || i18n.t("出错了") }) };
    if (pair === cur()) renderConn();
  } });
  cutoff.start();
  rt.watchOtherTabs(() => location.reload());   // another tab added / removed / promoted a pair: this copy is stale
  const pendingAction = await notify.takePending();
  if (pendingAction) handleAction(pendingAction);
  // §51: the author's replies to 意见反馈, as a card here (the full layout says it with the pet's bubble)
  startFeedbackReplies({
    show: ({ header, line, tag, onShown, buttons }) => {
      const done = notices.add({ tag, title: header, line, buttons });
      onShown();   // a card is on screen as soon as it is added
      return done;
    },
    quiet: () => document.hidden || dnd.isOn() || pomodoro.focusing(),
    open: (thread) => openFeedback({ version, thread }),
  });
  whatsNew(version(), (seenV) => openChangelog(version(), seenV));
  compose.focus();

  if (DEV) {
    window.__lulu = { minimal: true, rt, get channel() { return cur().channel; }, reminders, eyedrops, pomodoro, dnd, get history() { return history; }, notices, state, showOwnReminder, pomodoroEvent, openSettings, refresh };
  }
  return new Promise(() => {});   // keep the leader lock
}

/** As an installed app: 360×600 in the bottom-right corner the first time (Chrome remembers it afterwards). */
function placeWindow(force = false) {
  if (!isStandalone() || (!force && store.get("minimalWindowPlaced", false))) return;
  try {
    const w = 360, hgt = 600, s = window.screen;
    window.resizeTo(w, hgt);
    window.moveTo((s.availLeft ?? 0) + s.availWidth - w - 16, (s.availTop ?? 0) + s.availHeight - hgt - 16);
    store.set("minimalWindowPlaced", true);
  } catch { /* not allowed (a normal tab) */ }
}
