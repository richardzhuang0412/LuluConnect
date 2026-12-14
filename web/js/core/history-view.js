// History person switcher rules (multi-pair phase 3): which pair's 记录 the window shows. Pure; the viewed pair lives
// in memory only (no storage key). With one pair there is no switcher and nothing changes.

/** The switcher only shows when there is a choice to make. */
export const showsSwitcher = (count) => count >= 2;

/** The window opens on the requested pair if it still exists, else the current one, else the first; null with none. */
export function initialViewed({ requested, current, ids }) {
  if (requested != null && ids.includes(requested)) return requested;
  if (current != null && ids.includes(current)) return current;
  return ids[0] ?? null;
}

/** After the pair set or the current pair changed: keep the viewed pair while it exists, else fall back to the current. */
export function viewedAfter({ viewed, current, ids }) {
  return viewed != null && ids.includes(viewed) ? viewed : initialViewed({ current, ids });
}

/** A card whose messages all came through one pair opens that pair's history; mixed, unknown or empty → current. */
export function cardPair(msgs, current) {
  const ids = new Set(msgs.map((m) => m.via?.pairId ?? null));
  if (ids.size !== 1) return current;
  const [only] = ids;
  return only ?? current;
}

/** pairs: [{id, name, unread}] → [{id, name, unread, selected, current}] in list order ([] when < 2). */
export function switcherRows(pairs, { viewed, current }) {
  if (!showsSwitcher(pairs.length)) return [];
  return pairs.map((p) => ({ id: p.id, name: p.name, unread: p.unread, selected: p.id === viewed, current: p.id === current }));
}

/** 记录 is really in front of me: its tab is the one showing, the panel is up, and the window holding it is visible and
 * focused (the same test as 极简's chat, ui/minimal/logic.js readable). */
export const historyOnScreen = ({ tab, panelUp, visible, focused }) => tab === "history" && !!panelUp && !!visible && !!focused;

/**
 * Viewing a pair's 记录 reads that pair's messages, as reading them one by one does: unread [{key, pairId, ts}] → the
 * keys to mark read now, oldest first. Only the viewed pair's (never another pair's), and none while 记录 is not on screen.
 */
export function readOnView(unread, { viewed, onScreen }) {
  if (!onScreen || viewed == null) return [];
  return unread.filter((u) => u.pairId === viewed).sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0)).map((u) => u.key);
}
