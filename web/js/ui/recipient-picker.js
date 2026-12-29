// 发给谁？ / 去找谁串门？ (multi-pair phase 2): a sheet listing every pair, the current one preselected. ↑ / ↓ move,
// Enter (or a click) answers, Esc / ✕ / a tap outside answers null. Every row is selectable; the 情侣 / 朋友 tag is
// information only. The rules are js/core/recipients.js; pickerController is the DOM-free part (tested).
// Pictures: each row shows the partner's current outfit with the wardrobe's still thumbnail — requested only while
// this sheet is open. 极简 (pictures: false) never fetches pictures: 🍊 / 🎀 avatars instead.

import { h, setChildren } from "./dom.js";
import { openSheet, closeSheet, setSheetDoc } from "./sheets.js";
import { outfitThumb } from "./wardrobe.js";
import { initialPick, movePick, reselect, pickerTitle } from "../core/recipients.js";
import { t } from "../core/i18n.js";

const THUMB_PX = 40;
const AVATAR = { lulu: "🍊", lumei: "🎀" };

/** DOM-free state machine: selection, keys, the first answer wins. key() → true when the key was the picker's. */
export function pickerController(rows, finish, initial = null) {
  let list = rows;
  let pick = initialPick(rows, initial);
  let done = false;
  const answer = (id) => {
    if (done) return;
    done = true;
    finish(id);
  };
  return {
    selected: () => pick,
    finished: () => done,
    key(name) {
      if (done) return false;
      if (name === "ArrowUp" || name === "ArrowDown") pick = movePick(list, pick, name === "ArrowUp" ? -1 : 1);
      else if (name === "Enter") answer(pick);
      else if (name === "Escape") answer(null);
      else return false;
      return true;
    },
    click(id) {
      if (done || !list.some((r) => r.id === id)) return;
      pick = id;
      answer(id);
    },
    /** Same pair ids → keeps the selection (true). A changed set → answers null (false). */
    update(next) {
      if (done) return false;
      const keep = reselect(pick, list, next);
      if (keep === undefined) { answer(null); return false; }
      list = next;
      pick = keep;
      return true;
    },
  };
}

/**
 * Where the sheet opens: the 置顶小窗 (Document PiP) when the send came from it (it has the focus, or the page behind it
 * is hidden); null = where sheets open anyway (the main page, or the 桌宠模式 panel window).
 */
export function sheetHost(pipDoc, mainDoc) {
  return pipDoc && pipDoc !== mainDoc && (pipDoc.hasFocus?.() || mainDoc.hidden) ? pipDoc : null;
}

/**
 * Opens the sheet and resolves with the picked pair id, or null (Esc, ✕, outside tap, replaced, the pair set changed,
 * or `doc`'s window closed). doc: open it in that document (the 置顶小窗) instead of where sheets open anyway.
 * initial: a pair id to preselect instead of the current one (ignored when it is not a row).
 */
export function pickRecipient({ title, rows, pictures = true, doc = null, initial = null }) {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let settled = false;
  let closed = false;
  const finish = (id) => {
    if (settled) return;
    settled = true;
    resolve(id);
    if (!closed) closeSheet();
  };
  const ctl = pickerController(rows, finish, initial);
  let shown = rows;

  const list = h("div.rp-list", { role: "listbox", "aria-label": title });
  // Rows are built once and patched in place (presence refreshes arrive any time: a rebuilt row under the pointer
  // would swallow the click). Only the thumbnail is swapped, and only when that pair's outfit changed.
  const picture = (r) => (pictures ? outfitThumb(r.character, r.outfit, THUMB_PX) : h("span.rp-avatar", { "aria-hidden": "true" }, AVATAR[r.character] ?? "🍊"));
  const els = new Map();   // pair id -> { row, look, pic, name, dot, tag }
  const makeRow = (r) => {
    const parts = { look: `${r.character}|${r.outfit}`, pic: picture(r), name: h("span.rp-name"), dot: h("span.rp-dot", { role: "img" }), tag: h("span.rp-tag") };
    parts.row = h("button.rp-row", { type: "button", role: "option", onclick: () => ctl.click(r.id) }, parts.pic, parts.name, parts.dot, parts.tag);
    return parts;
  };
  const patchRow = (p, r) => {
    const look = `${r.character}|${r.outfit}`;
    if (look !== p.look) { const pic = picture(r); p.pic.replaceWith(pic); p.pic = pic; p.look = look; }
    Object.assign(p.row.dataset, { pair: r.id, character: r.character ?? "", outfit: r.outfit ?? "", tag: r.tag, current: String(!!r.current) });
    p.name.textContent = r.name;
    p.dot.classList.toggle("on", !!r.online);
    p.dot.classList.toggle("off", !r.online);
    p.dot.setAttribute("aria-label", r.online ? t("在线") : t("不在线"));
    p.tag.textContent = t(r.tag);
  };
  const renderRows = () => {
    for (const r of shown) { if (!els.has(r.id)) els.set(r.id, makeRow(r)); patchRow(els.get(r.id), r); }
    const order = shown.map((r) => els.get(r.id).row);
    if (order.some((el, i) => list.children?.[i] !== el) || list.children?.length !== order.length) setChildren(list, order);
  };
  /** The selection: aria-selected / tabindex, the keys (focus), and in view (a small window shows only a few rows). */
  const select = ({ focus = true } = {}) => {
    let on = null;
    for (const [id, p] of els) {
      const sel = id === ctl.selected();
      p.row.setAttribute("aria-selected", String(sel));
      p.row.setAttribute("tabindex", sel ? "0" : "-1");
      if (sel) on = p.row;
    }
    if (!focus || !on) return;
    on.focus({ preventScroll: true });
    on.scrollIntoView?.({ block: "nearest" });
  };

  const was = doc ? setSheetDoc(doc) : null;
  let sheet;
  try {
    sheet = openSheet({
      icon: title === pickerTitle({ kind: "visit" }) ? "🏃" : "💌",
      title,
      body: [list, h("div.rp-hint", globalThis.matchMedia?.("(pointer: coarse)")?.matches ? t("点一下就发送") : t("回车发送 · Esc 取消"))],
      onClose: () => { closed = true; if (!ctl.finished()) finish(null); },
    });
  } finally {
    if (doc) setSheetDoc(was);   // only this sheet: the next one opens where sheets open anyway
  }
  // The 置顶小窗 closed with the sheet in it: nothing was picked.
  doc?.defaultView?.addEventListener("pagehide", () => finish(null), { once: true });
  sheet.el.classList.add("rp-sheet");
  const card = sheet.el;
  card.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown" && e.key !== "Enter") return;
    // Enter answers only from a row (the selected one has the keys); on ✕ it does what ✕ does: nothing is sent.
    if (e.key === "Enter" && e.target !== card && !e.target?.closest?.(".rp-row")) return;
    e.preventDefault();          // Enter on a row never also clicks it
    e.stopPropagation();
    if (e.repeat && e.key === "Enter") return;   // a held Enter (from the text box) never sends
    ctl.key(e.key);
    if (!ctl.finished()) select();
  });
  // A press on a blank part of the card keeps the keys on the selected row (else focus drops to the page behind and
  // Enter / ↑↓ stop answering).
  const blank = (e) => !e.target?.closest?.("button");
  card.addEventListener("mousedown", (e) => { if (blank(e)) e.preventDefault(); });
  card.addEventListener("click", (e) => { if (blank(e) && !ctl.finished()) select(); });
  renderRows();
  select();

  return {
    done,
    update(next) {
      if (!ctl.update(next)) return;
      shown = next;
      renderRows();
      select({ focus: false });   // a presence refresh never moves the keys
    },
  };
}
