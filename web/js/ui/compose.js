// 传话 (ComposeWindow compose tab): a text box (500 UTF-16 units, Enter sends), the 快捷栏 (8 favourites, each with its
// name under it, like the Mac quick bar), small ❤️ 爱心 · 💧 喝水 · 🧍 动动 buttons (+ 🏃 去找TA · 👀 偷看 in the tab) and
// 「全部表情 ›」 for the grouped grid. v0.26 friend mode lists intimate stickers after the friend ones (「朋友动作优先」). 装上 / 拿下 the quick bar with right-click
// (long-press on phones) or in 设置 → 表情. The same element moves into the PiP window / the 传话 popup (`.compact`).

import { h, setChildren, toast } from "./dom.js";
import { stickerList, thumbEl, defaultFavorites } from "./assets.js";
import { stickerRules, clampText } from "./deps.js";
import { store } from "./store.js";
import { retryButton, unsentHelpEl, unsentLabel } from "./unsent.js";
import * as i18n from "../core/i18n.js";

const MAX = 500;

/** Shared quick-bar state (also used by 设置 → 表情). */
export function quickBar() {
  const counts = () => store.get("stickerSendCounts", {}) || {};
  const recent = () => store.get("stickerRecent", {}) || {};
  function stored() {
    let bar = store.get("stickerQuickBar");
    if (!Array.isArray(bar)) {
      bar = stickerRules.seedQuickBar(defaultFavorites(), counts(), recent(), stickerList().map((s) => s.id));
      store.set("stickerQuickBar", bar);
    }
    return bar;
  }
  return {
    counts, recent, stored,
    shown: (visible, demoted = []) => stickerRules.shownBar(stored(), visible, counts(), recent(), demoted),
    toggle(s, visible) {
      const bar = stored();
      if (bar.includes(s.id)) {
        store.set("stickerQuickBar", stickerRules.removed(s.id, bar));
        return i18n.t("「{label}」从快捷栏拿下了", { label: i18n.t(s.label) });
      }
      const { list, replaced } = stickerRules.equipped(s.id, bar, visible);
      store.set("stickerQuickBar", list);
      const old = replaced && stickerList().find((x) => x.id === replaced);
      return old ? i18n.t("快捷栏满了，「{old}」换成了「{label}」", { old: i18n.t(old.label), label: i18n.t(s.label) }) : i18n.t("「{label}」放进快捷栏了", { label: i18n.t(s.label) });
    },
  };
}

/**
 * 搜表情: a search box for the sticker lists (全部表情 here, the 极简 name picker). Filters on every input (also
 * while an IME is composing: pinyin letters match too); Enter (not mid-IME) = `onEnter`; Esc clears, or calls
 * `onEscape` when already empty. `results(visible)` = the matching stickers of the catalog, best first.
 */
export function stickerSearch({ onInput, onEnter, onEscape, cls = "sticker-search" }) {
  const bar = quickBar();
  const input = h("input", { type: "search", placeholder: i18n.t("搜表情：名字或拼音，如 bb"), "aria-label": i18n.t("搜表情（名字或拼音）"),
    enterkeyhint: "send", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  input.addEventListener("input", () => onInput());
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); onEnter(); }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (input.value) { input.value = ""; onInput(); } else onEscape?.();
    }
  });
  const el = h("label." + cls, h("span.search-icon", { "aria-hidden": "true" }, "🔍"), input);
  return {
    el, input,
    query: () => input.value,
    active: () => stickerRules.normalizeQuery(input.value) !== "",
    clear() { input.value = ""; },
    results: (visible, demoted = []) => stickerRules.searchResults(input.value, stickerList(), visible, bar.counts(), bar.recent(), demoted),
  };
}

/**
 * send({kind, …}) → may return a Promise<boolean>: false = nothing went out (发给谁？ cancelled), anything else = sent.
 * act("heart" | "visit" | "peek" | "water" | "stand").
 */
export function createCompose({ send, act, onExpand, onText }) {
  let allowIntimate = true;
  let friendFirst = false;   // v0.26 friend mode: intimate stickers listed last
  let expanded = false;
  const bar = quickBar();
  const visibleIds = () => stickerRules.visibleIds(stickerList(), allowIntimate, friendFirst);
  const demoted = () => stickerRules.demotedIds(stickerList(), friendFirst);

  const coarse = matchMedia("(pointer: coarse)").matches;
  const hint = h("div.compose-hint", { hidden: true, role: "status" });
  const quick = h("div.quickbar", { role: "list", "aria-label": i18n.t("快捷栏") });
  const moreBtn = h("button.link.more", { type: "button", "aria-expanded": "false", onclick: () => toggleMore() }, i18n.t("全部表情 ›"));
  const search = stickerSearch({
    onInput: () => renderAll(),
    onEnter: () => { const first = search.active() && search.results(visibleIds(), demoted())[0]; if (first) sendSticker(first); },
    onEscape: () => { toggleMore(false); text.focus({ preventScroll: true }); },
  });
  const allList = h("div.all-list");
  const all = h("div.all-stickers", { hidden: true }, search.el, allList);
  const text = h("textarea.compose-text", { rows: "2", placeholder: i18n.t("想对TA说点什么…"), "aria-label": i18n.t("想对TA说点什么"), maxlength: "2000" });
  const counter = h("span.counter", "0/500");
  const sendBtn = h("button.btn.primary.send", { type: "button", disabled: true, onclick: () => sendText() }, i18n.t("发送"));
  const actBtn = (label, title, kind, cls = "") => h("button.mini-act" + cls, { type: "button", title, "aria-label": title, dataset: { act: kind }, onclick: () => act(kind) }, label);

  // Like the Mac compose window: text first, the 8 favourites with their names, a row of small actions, the full grid on demand.
  // `.compact` (PiP / the small 传话 popup) hides the hints and the 去找TA / 偷看 extras.
  const unsentBox = h("div.compose-unsent", { hidden: true, role: "status" });   // v0.26 「没发出去 · 重发」
  const el = h("section.compose", { "aria-label": i18n.t("传话") },
    unsentBox,
    hint,
    h("div.text-box", text, h("div.text-foot",
      coarse ? null : h("span.enter-hint", i18n.t("Enter 发送 · Shift+Enter 换行")), counter, sendBtn)),
    quick,
    h("div.mini-row",
      actBtn(i18n.t("❤️ 爱心"), i18n.t("给TA发一颗爱心"), "heart", ".heart"),
      actBtn(i18n.t("💧 喝水"), i18n.t("让 TA 的宠物跑过去叫 TA 喝水"), "water"),
      actBtn(i18n.t("🧍 动动"), i18n.t("让 TA 的宠物跑过去叫 TA 起来动动"), "stand"),
      actBtn(i18n.t("🏃 去找TA"), i18n.t("跑去TA的桌面串门（TA不在线时会跑回来）"), "visit", ".extra"),
      actBtn(i18n.t("👀 偷看"), i18n.t("马上看看 TA 这会儿在干嘛（TA 不会知道哦）"), "peek", ".extra"),
      moreBtn),
    h("div.bar-hint", coarse ? i18n.t("长按表情：放进 / 拿下快捷栏") : i18n.t("右键表情：放进 / 拿下快捷栏")),
    all);

  const length = () => text.value.length;   // UTF-16 units, like the Firebase rule
  function updateCounter() {
    const n = length();
    counter.textContent = `${n}/${MAX}`;
    counter.classList.toggle("over", n > MAX);
    sendBtn.disabled = text.value.trim() === "" || n > MAX;
  }
  text.addEventListener("input", () => { updateCounter(); onText?.(text.value); });
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {   // not while the IME is composing
      e.preventDefault();
      sendText();
    }
  });

  // The box empties once the text went out. A send that did not (Esc in 发给谁？) leaves the draft where it is.
  function sendText() {
    const t = text.value.trim();
    if (!t || length() > MAX) return;
    Promise.resolve(send({ kind: "text", text: clampText(t) })).then((sent) => {
      if (sent === false || text.value.trim() !== t) return;   // cancelled, or the box was changed meanwhile
      text.value = "";
      updateCounter();
    });
  }

  // The quick bar counts a sticker only once it went out.
  function sendSticker(s) {
    Promise.resolve(send({ kind: "sticker", stickerId: s.id, label: s.label })).then((sent) => {
      if (sent === false) return;
      const c = bar.counts();
      c[s.id] = (c[s.id] || 0) + 1;
      store.set("stickerSendCounts", c);
      store.set("stickerRecent", stickerRules.recorded(s.id, Date.now(), bar.recent()));
    });
    if (search.query()) { search.clear(); if (expanded) renderAll(); }
  }

  function stickerButton(s, onBar) {
    const b = h("button.sticker", { type: "button", title: onBar ? i18n.t("发送「{label}」（右键：从快捷栏拿下）", { label: i18n.t(s.label) }) : i18n.t("发送「{label}」（右键：放进 / 拿下快捷栏）", { label: i18n.t(s.label) }),
      "aria-label": i18n.t("发送「{label}」", { label: i18n.t(s.label) }), role: onBar ? "listitem" : null, onclick: () => sendSticker(s) },
    thumbEl(s, onBar ? 32 : 40, document), h("span.sticker-label", i18n.t(s.label)));
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); toast(bar.toggle(s, visibleIds())); render(); });
    return b;
  }

  function toggleMore(force) {
    const next = typeof force === "boolean" ? force : !expanded;
    if (next === expanded) return;
    expanded = next;
    all.hidden = !expanded;
    moreBtn.textContent = expanded ? i18n.t("收起 ‹") : i18n.t("全部表情 ›");
    moreBtn.setAttribute("aria-expanded", String(expanded));
    if (expanded) renderAll();
    else if (search.query()) search.clear();
    onExpand?.(expanded);
    // Desktop: type right away. Phones: no focus (the keyboard would cover the grid).
    if (expanded && !coarse) search.input.focus({ preventScroll: true });
  }

  function renderAll() {
    const ids = visibleIds();
    const visible = new Set(ids);
    const on = new Set(bar.stored());
    const tile = (s) => {
      const b = stickerButton(s, false);
      if (on.has(s.id)) b.classList.add("on-bar");
      return b;
    };
    if (search.active()) {   // 搜表情: one flat grid, best match first; Enter sends the first
      const hits = search.results(ids, demoted());
      setChildren(allList, hits.length
        ? [h("div.group-title", coarse ? i18n.t("找到 {n} 个", { n: hits.length }) : i18n.t("找到 {n} 个 · 回车发送第一个", { n: hits.length })), h("div.sticker-grid", hits.map(tile))]
        : h("div.search-empty", i18n.t("没找到，换个词试试")));
      return;
    }
    const byId = new Map(stickerList().map((s) => [s.id, s]));
    const list = ids.map((id) => byId.get(id)).filter(Boolean);   // panel order (friend: intimate ones last in each group)
    setChildren(allList, stickerRules.grouped(list).map(({ title, stickers }) =>
      h("div.sticker-group", h("div.group-title", i18n.t(title)), h("div.sticker-grid", stickers.map(tile)))));
  }

  function render() {
    const byId = new Map(stickerList().map((s) => [s.id, s]));
    setChildren(quick, bar.shown(visibleIds(), demoted()).map((id) => byId.get(id)).filter(Boolean).map((s) => stickerButton(s, true)));
    if (expanded) renderAll();
  }

  return {
    el,
    focus: () => text.focus({ preventScroll: true }),
    setText(v) { text.value = v; updateCounter(); },
    render,
    /** compact = PiP / the small 传话 window: no hints, no 去找TA / 偷看 (they're in 🍊), the grid folded. */
    setCompact(on) { el.classList.toggle("compact", !!on); if (on) toggleMore(false); },
    showAll: (on) => toggleMore(on),
    isExpanded: () => expanded,
    /** intimate: intimate stickers may be used (couple / friend); friend: v0.26 「朋友动作优先」 (list them last). */
    setPolicy(intimate, friend = false) {
      if (intimate === allowIntimate && !!friend === friendFirst) return;
      allowIntimate = intimate;
      friendFirst = !!friend;
      render();
    },
    /** name: 噜噜 / 噜妹; note: 「TA 开了勿扰，消息会先放在 TA 那儿」 or null. */
    setPartner(name, note) {
      text.placeholder = name === "TA" ? i18n.t("想对TA说点什么…") : i18n.t("想对{name}说点什么…", { name });
      hint.hidden = !note;
      hint.textContent = note || "";
    },
    /**
     * v0.26: my messages that did not go out, newest last: [{msg, help: {trouble, hosted}|null}] — the newest 2 as
     * 「“晚上吃啥” 没发出去 · 重发」 (+ the helper once per session); [] hides the strip.
     */
    setUnsent(items, onResend) {
      const shown = (items || []).slice(-2);
      unsentBox.hidden = !shown.length;
      setChildren(unsentBox, shown.map(({ msg, help }) => h("div.unsent-line",
        h("span.unsent-what", unsentLabel(msg)), " ", retryButton(() => onResend(msg.id)),
        help ? unsentHelpEl(help.trouble, help.hosted) : null)),
      (items || []).length > 2 ? h("div.unsent-more", i18n.t("还有 {n} 条没发出去，在「记录」里", { n: items.length - 2 })) : null);
    },
    /** A sticker my seat sent from elsewhere (the channel's `own` event); counted once per message key. */
    countSent(id, key) {
      const seen = store.get("stickerCountedKeys", []) || [];
      if (key && seen.includes(key)) return;
      const c = bar.counts();
      c[id] = (c[id] || 0) + 1;
      store.set("stickerSendCounts", c);
      if (key) store.set("stickerCountedKeys", [...seen, key].slice(-200));
    },
  };
}
