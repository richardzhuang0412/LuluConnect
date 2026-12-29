// Recipient picker rules (multi-pair phase 2). Pure: which rows the sheet shows, which one is selected, and when a send
// to another pair skips the local visit. The item being sent never changes a row (it only sets the title): every pair
// is selectable, and the 情侣 / 朋友 tag is information only.
import { t, tk } from "./i18n.js";

/** The sheet only opens when there is a choice to make. */
export const needsPicker = (count) => count >= 2;

/** item: {kind: "text"|"sticker"|"poke"|"remind"|"visit"} */
export function pickerTitle(item) {
  return item?.kind === "visit" ? t("去找谁串门？") : t("发给谁？");
}

/** cands: [{id, name, character, outfit, online, couple}] -> rows in the same order (couple only sets the tag). */
export function recipientRows(cands, { current }) {
  return cands.map((c) => ({
    id: c.id, name: c.name, character: c.character, outfit: c.outfit, online: c.online,
    tag: c.couple ? tk("情侣") : tk("朋友"),
    current: c.id === current,
  }));
}

/** The preferred row if present, else the current row, else the first; null with no rows. */
export function initialPick(rows, preferred = null) {
  return (rows.find((r) => r.id === preferred) ?? rows.find((r) => r.current) ?? rows[0])?.id ?? null;
}

/** Moves the selection by delta, clamped (no wrap). */
export function movePick(rows, id, delta) {
  if (!rows.length) return null;
  const i = rows.findIndex((r) => r.id === id);
  const next = Math.min(rows.length - 1, Math.max(0, (i < 0 ? 0 : i) + delta));
  return rows[next].id;
}

/** undefined = the set of pair ids changed (the picker closes); else the id to keep selected. */
export function reselect(previous, oldRows, newRows) {
  const a = new Set(oldRows.map((r) => r.id));
  const b = new Set(newRows.map((r) => r.id));
  if (a.size !== b.size || [...a].some((id) => !b.has(id))) return undefined;
  return previous;
}

/** A visitor from another pair is on the desk: a send to a different pair goes straight out (no local meeting).
 *  A null visitorPair with a visitor here means the current pair. */
export function sendsDirect({ target, current, visitorHere, visitorPair }) {
  return !!visitorHere && (visitorPair ?? current) !== target;
}
