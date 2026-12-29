// 记录 person switcher (multi-pair phase 3): with 2+ pairs, one pill per pair above the 记录 list — the name (备注) and
// its unread count. Picking one shows that pair's history without changing the current pair. Names only: no pictures.
// The rows come from core/history-view.js switcherRows; [] (one pair) hides the bar. The bar re-renders on every message
// / read receipt: the pills are updated in place (a focused pill keeps the keyboard focus); only a change in the set or
// order of pairs puts them in again.

import { h, setChildren } from "./dom.js";
import { t } from "../core/i18n.js";

/** createHistorySwitcher({onPick(id)}) → {el, render(rows)} */
export function createHistorySwitcher({ onPick }) {
  const el = h("div.history-switcher", { role: "group", "aria-label": t("看谁的记录"), hidden: true });
  const pills = new Map();   // pair id → {btn, row}: the row it shows now
  let order = "";
  function pill(id) {
    const p = { row: null };
    p.btn = h("button.hs-pair", { type: "button", dataset: { pair: id }, onclick: () => { if (!p.row.selected) onPick(id); } });
    return p;
  }
  function show(p, r) {
    p.row = r;
    p.btn.setAttribute("aria-pressed", String(r.selected));
    if (r.current) p.btn.setAttribute("title", t("现在和TA玩")); else p.btn.removeAttribute("title");
    setChildren(p.btn, r.name, r.unread > 0 ? h("span.hs-unread", { "aria-label": t("{n} 条未读", { n: r.unread }) }, String(r.unread)) : null);
  }
  function render(rows) {
    el.hidden = rows.length === 0;
    for (const id of [...pills.keys()]) if (!rows.some((r) => r.id === id)) pills.delete(id);
    for (const r of rows) {
      if (!pills.has(r.id)) pills.set(r.id, pill(r.id));
      show(pills.get(r.id), r);
    }
    const now = rows.map((r) => r.id).join("\n");
    if (now !== order) { order = now; setChildren(el, rows.map((r) => pills.get(r.id).btn)); }
  }
  return { el, render };
}
