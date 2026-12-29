// 极简模式 传话: a text box (Enter sends, Shift+Enter = new line, 500 units), a row of quick actions (❤️ 爱心 ·
// 💧 叫 TA 喝水 · 🧍 叫 TA 动动 · 表情) and the sticker list as NAMES only (快捷栏 first, then the groups). A sticker still
// goes out as the real sticker message, so TA sees the real one on the Mac. Right-click a name: 放进 / 拿下快捷栏.

import { h, setChildren, toast } from "../dom.js";
import { stickerList } from "../assets.js";
import { stickerRules, clampText } from "../deps.js";
import { quickBar, stickerSearch } from "../compose.js";
import { store } from "../store.js";
import { icon } from "./icons.js";
import * as i18n from "../../core/i18n.js";

const MAX = 500;

/** send({kind, …}) → anything, or false when nothing went out (a cancelled 发给谁？); act("heart" | "water" | "stand"). */
export function createMiniCompose({ send, act }) {
  let intimate = true;
  let friendFirst = false;   // v0.26 friend mode: intimate stickers listed last
  let pickerOpen = false;
  const bar = quickBar();
  const visibleIds = () => stickerRules.visibleIds(stickerList(), intimate, friendFirst);
  const demoted = () => stickerRules.demotedIds(stickerList(), friendFirst);

  const note = h("div.mi-note", { role: "status", hidden: true });
  const text = h("textarea.mi-text", { rows: "1", placeholder: i18n.t("说点什么… Enter 发送"), "aria-label": i18n.t("想对TA说的话"), maxlength: "2000" });
  const sendBtn = h("button.mi-send", { type: "button", "aria-label": i18n.t("发送"), title: i18n.t("发送（Enter）"), disabled: true, onclick: () => sendText() }, icon("send", 17));
  const coarse = matchMedia("(pointer: coarse)").matches;
  // 搜表情: name or pinyin; Enter sends the first match, Esc clears (then closes the list).
  const search = stickerSearch({
    cls: "mi-search",
    onInput: () => renderPicker(),
    onEnter: () => { const first = search.active() && search.results(visibleIds(), demoted())[0]; if (first) sendSticker(first); },
    onEscape: () => { togglePicker(false); text.focus({ preventScroll: true }); },
  });
  const pickerList = h("div.mi-picker-list");
  const picker = h("div.mi-picker", { hidden: true, role: "dialog", "aria-label": i18n.t("表情") }, search.el, pickerList);
  const stickerBtn = h("button.mi-chip", { type: "button", "aria-expanded": "false", "aria-haspopup": "dialog", onclick: () => togglePicker() }, i18n.t("表情"));
  const chip = (label, title, kind) => h("button.mi-chip", { type: "button", title, onclick: () => act(kind) }, label);
  const actions = h("div.mi-actions",
    chip(i18n.t("❤️ 爱心"), i18n.t("给 TA 发一颗爱心"), "heart"),
    chip(i18n.t("💧 叫 TA 喝水"), i18n.t("叫 TA 喝水（TA 可以回 马上 / 等会儿）"), "water"),
    chip(i18n.t("🧍 叫 TA 动动"), i18n.t("叫 TA 起来动一动"), "stand"),
    stickerBtn);
  const el = h("section.mi-compose", { "aria-label": i18n.t("传话") }, picker, note,
    h("div.mi-input", text, sendBtn), actions);

  const len = () => text.value.length;
  function update() {
    sendBtn.disabled = text.value.trim() === "" || len() > MAX;
    text.classList.toggle("over", len() > MAX);
    text.style.height = "auto";
    text.style.height = Math.min(96, text.scrollHeight) + "px";
  }
  text.addEventListener("input", update);
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendText(); }
    if (e.key === "Escape" && pickerOpen) togglePicker(false);
  });

  function sendText() {
    const t = text.value.trim();
    if (!t) return;
    if (len() > MAX) { showNote(i18n.t("太长啦：最多 {n} 个字", { n: MAX })); return; }
    // The box empties once the text went out. A send that did not (Esc in 发给谁？) leaves the draft where it is.
    Promise.resolve(send({ kind: "text", text: clampText(t) })).then((sent) => {
      if (sent === false || text.value.trim() !== t) return;   // cancelled, or the box was changed meanwhile
      text.value = "";
      update();
    });
  }

  function sendSticker(s) {
    // The list closes and the text box has the keys BEFORE the send: with 2+ pairs the send opens 发给谁？, which takes
    // the keys from here (Enter / ↑↓ answer it) and gives them back to the text box when it closes.
    togglePicker(false);
    text.focus({ preventScroll: true });
    // The quick bar counts a sticker only once it went out.
    Promise.resolve(send({ kind: "sticker", stickerId: s.id, label: s.label })).then((sent) => {
      if (sent === false) return;
      const c = bar.counts();
      c[s.id] = (c[s.id] || 0) + 1;
      store.set("stickerSendCounts", c);
      store.set("stickerRecent", stickerRules.recorded(s.id, Date.now(), bar.recent()));
    });
  }

  function nameChip(s, on) {
    const b = h("button.mi-name", { type: "button", class: on ? "on-bar" : null, title: on ? i18n.t("发送（右键：从快捷栏拿下）") : i18n.t("发送（右键：放进快捷栏）"),
      onclick: () => sendSticker(s) }, i18n.t(s.label));
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); toast(bar.toggle(s, visibleIds())); renderPicker(); });
    return b;
  }

  function renderPicker() {
    const ids = visibleIds();
    const byId = new Map(stickerList().map((x) => [x.id, x]));
    const onBar = bar.shown(ids, demoted()).map((id) => byId.get(id)).filter(Boolean);
    const onSet = new Set(onBar.map((s) => s.id));
    if (search.active()) {   // 搜表情: one list, best match first
      const hits = search.results(ids, demoted());
      setChildren(pickerList, hits.length
        ? h("div.mi-picker-group", h("div.mi-picker-title", coarse ? i18n.t("找到 {n} 个", { n: hits.length }) : i18n.t("找到 {n} 个 · 回车发送第一个", { n: hits.length })),
          h("div.mi-names", hits.map((s) => nameChip(s, onSet.has(s.id)))))
        : h("div.mi-picker-hint", i18n.t("没找到，换个词试试")));
      return;
    }
    const groups = stickerRules.grouped(ids.map((id) => byId.get(id)).filter((s) => s && !onSet.has(s.id)));
    setChildren(pickerList,
      h("div.mi-picker-group", h("div.mi-picker-title", i18n.t("快捷栏")), h("div.mi-names", onBar.map((s) => nameChip(s, true)))),
      groups.map(({ title, stickers }) => h("div.mi-picker-group", h("div.mi-picker-title", i18n.t(title)), h("div.mi-names", stickers.map((s) => nameChip(s, false))))),
      h("div.mi-picker-hint", i18n.t("TA 收到的是真表情 · 右键名字：放进 / 拿下快捷栏")));
  }

  function togglePicker(force) {
    pickerOpen = typeof force === "boolean" ? force : !pickerOpen;
    picker.hidden = !pickerOpen;
    stickerBtn.setAttribute("aria-expanded", String(pickerOpen));
    stickerBtn.classList.toggle("on", pickerOpen);
    if (!pickerOpen) search.clear();
    if (pickerOpen) {
      renderPicker();
      picker.scrollTop = 0;
      if (!coarse) search.input.focus({ preventScroll: true });   // phones: no keyboard popping up over the list
    }
  }
  document.addEventListener("pointerdown", (e) => { if (pickerOpen && !picker.contains(e.target) && e.target !== stickerBtn) togglePicker(false); }, true);

  let noteTimer = null;
  /** A short line under the list (TA offline / 勿扰 / not paired); fades after a few seconds. */
  function showNote(line, ms = 4000) {
    note.textContent = line;
    note.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note.hidden = true; }, ms);
  }

  return {
    el,
    focus: () => text.focus({ preventScroll: true }),
    showNote,
    setPolicy(v, friend = false) { intimate = v; friendFirst = !!friend; if (pickerOpen) renderPicker(); },
    setPartner(name) { text.placeholder = i18n.t("对{name}说点什么… Enter 发送", { name }); },
    /** With 2+ pairs the box names the person 极简 shows (logic.js miPlaceholder). */
    setPlaceholder(t) { text.placeholder = t; },
  };
}
