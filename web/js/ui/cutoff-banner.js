// 停用旧版本 (core/cutoff.js): the red strip under the title bar. `items` = [{key, text, button?: {title, run}}]: my own
// version below the day's minimum first, then each pair whose TA is (text + 📣 叫 TA 升级). Rebuilt only when the items change.

import { h, setChildren } from "./dom.js";
import { selfWarning, shouldPollOld, OLD_POLL_MS } from "../core/cutoff.js";
import { PING_BUTTON } from "./upgrade-nudge.js";
import { createCutoffNotice } from "../net/cutoff-notice.js";

/**
 * What the strip shows now. notice() → parsed notice | null · now() → ms · mine() → my version · update() → how to update
 * (web: reload the page; the desktop shells: their one-click update) · pairs() → [pair] · upgrade = createUpgradeNudge's
 * result · refresh() after a ping (the button goes).
 */
export function cutoffItems({ notice, now, mine, update, pairs, upgrade, refresh = () => {} }) {
  const n = notice();
  if (!n) return [];
  const out = [];
  const list = pairs();
  // my own version only matters where the relay is the one that refuses it: some pair on 噜噜中转
  const self = list.some((p) => p.config?.server === "hosted") ? selfWarning(mine(), n, now()) : null;
  if (self) out.push({ key: "self", text: self.line, phase: self.phase, button: { title: "更新", run: update } });
  for (const pair of list) {
    const w = upgrade.warning(pair, list.length > 1);
    if (!w) continue;
    out.push({ key: `pair-${pair.id}`, text: w.line, phase: w.phase,
      button: upgrade.pingable(pair) ? { title: PING_BUTTON, run: () => { upgrade.ping(pair); refresh(); } } : null });
  }
  return out;
}

export function createCutoffBanner(el) {
  let last = "";
  return {
    set(items) {
      const sig = JSON.stringify(items.map((i) => [i.key, i.text, i.button?.title ?? null]));
      if (sig === last) return;
      last = sig;
      setChildren(el, items.map((i) => h("div.cutoff-line", { dataset: { key: i.key, phase: i.phase } },
        h("span.cutoff-text", i.text),
        i.button ? h("button.cutoff-btn", { type: "button", onclick: () => i.button.run() }, i.button.title) : null)));
      el.hidden = items.length === 0;
    },
    /** For tests / the e2e: the lines as text. */
    lines: () => [...el.querySelectorAll(".cutoff-line")].map((n) => n.textContent),
  };
}

/**
 * Everything the page needs for 停用旧版本, built once per page: the notice watcher (ui: net/cutoff-notice.js), the red strip
 * and the dependency the 叫 TA 升级 module takes (`source`). Order: create → createUpgradeNudge({cutoff: c.source}) →
 * c.attach(upgrade) → c.start() once the pairs run.
 * `list()` → the pairs · `mine()` → my version · `update()` → the update action · `now` → ms (tests).
 */
export function createCutoff({ el, store, fetchFn, base, list, mine, update, now = Date.now, setTimer = setInterval, banner = createCutoffBanner(el) }) {
  let upgrade = null;
  const notice = createCutoffNotice({ fetchFn, base, store, wanted: () => list().some((p) => p.config?.server === "hosted"),
    onChange: () => { refresh(); pollOld(); } });
  /**
   * The relay's marker for each hosted pair (core/cutoff.js shouldPollOld: only while TA's version is unknown or below the
   * minimum, and not long after the day); every 30 min. A failed read keeps the last value.
   */
  async function pollOld() {
    const n = notice.notice();
    if (!n) return;
    for (const p of list()) {
      if (p.config?.server !== "hosted" || typeof p.channel?.oldClientSeenAt !== "function" || !shouldPollOld(n, p.st.partner?.app, now())) continue;
      const at = await p.channel.oldClientSeenAt();
      if (at === undefined || at === null) continue;   // failed / not answered: keep what we have
      if (JSON.stringify(at) !== JSON.stringify(p.st.oldSeen ?? null)) { p.st.oldSeen = at; if (upgrade) upgrade.check(p); }
    }
    refresh();
  }
  function refresh() {
    if (!upgrade) return;
    banner.set(cutoffItems({ notice: notice.notice, now, mine, update, pairs: list, upgrade, refresh }));
  }
  return {
    source: () => ({ notice: notice.notice(), now }),
    attach(up) { upgrade = up; },
    refresh,
    banner,
    notice,
    pollOld,
    start() { notice.start(); setTimer(refresh, 60_000); setTimer(pollOld, OLD_POLL_MS); pollOld(); refresh(); },
  };
}
