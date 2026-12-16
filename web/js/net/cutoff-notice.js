// 停用旧版本 (core/cutoff.js): reads the hosted relay's public GET /notice.json — at start, then every 6 h — and keeps the
// last good answer (storage key `cutoffNotice`, so a start without network still knows). Only while a pair / group uses
// 噜噜中转 (`wanted()`): pairs on a Firebase of their own never ask. A 404 (a relay without the notice) clears it; a
// network error or junk keeps what we have. No pair data goes out: a bare GET, no cookies, no ids.

import { parseNotice, NOTICE_PATH, NOTICE_REFRESH_MS } from "../core/cutoff.js";

export const NOTICE_KEY = "cutoffNotice";
const TIMEOUT_MS = 8000;

/**
 * fetchFn(url, init) · base() → the relay's origin · wanted() → true while some pair uses the hosted relay ·
 * store {get, set, remove} · onChange(notice | null) after a change · setTimer / clearTimer: tests.
 */
export function createCutoffNotice({ fetchFn, base, wanted = () => true, store, onChange = () => {}, refreshMs = NOTICE_REFRESH_MS,
  setTimer = setInterval, clearTimer = clearInterval }) {
  let notice = parseNotice(store?.get(NOTICE_KEY));
  let timer = null;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const set = (next, raw) => {
    const changed = !same(next, notice);
    notice = next;
    if (raw === undefined) store?.remove?.(NOTICE_KEY); else store?.set(NOTICE_KEY, raw);
    if (changed) onChange(notice);
  };

  async function refresh() {
    if (!wanted()) return notice;
    let url;
    try { url = new URL(NOTICE_PATH, base() + "/").href; } catch { return notice; }
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    try {
      const r = await fetchFn(url, { method: "GET", credentials: "omit", cache: "no-cache", signal: ctl?.signal });
      if (r.status === 404) set(null);
      else if (r.ok) {
        const raw = await r.json();
        const next = parseNotice(raw);
        if (next) set(next, { minVersion: raw.minVersion, cutoff: raw.cutoff, enforced: raw.enforced === true });
      }
    } catch { /* offline / blocked / junk: keep what we have */ } finally { if (t) clearTimeout(t); }
    return notice;
  }

  return {
    notice: () => notice,
    refresh,
    start() { if (timer === null) { refresh(); timer = setTimer(refresh, refreshMs); } },
    stop() { if (timer !== null) { clearTimer(timer); timer = null; } },
  };
}
