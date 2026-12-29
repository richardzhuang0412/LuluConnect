// 停用旧版本 (core/cutoff.js): the red strip under the title bar. `items` = [{key, text, button?: {title, run}, links?}]: my
// own version below the minimum first, then each pair whose TA is: 📣 叫 TA 升级 with 复制提醒给 TA and 复制下载地址 as small
// links, or, once the relay refuses TA, the button 复制提醒给 TA. Rebuilt only when the items change.

import { h, setChildren } from "./dom.js";
import { selfWarning, shouldPollOld, shouldFreshen, OLD_POLL_MS } from "../core/cutoff.js";
import { PING_BUTTON, COPY_TEXT_BUTTON, COPY_LINK_BUTTON } from "./upgrade-nudge.js";
import { createCutoffNotice } from "../net/cutoff-notice.js";
import { t } from "../core/i18n.js";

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
  if (self) out.push({ key: "self", text: self.line, phase: self.phase, button: { title: t("更新@@button"), run: update } });
  for (const pair of list) {
    const w = upgrade.warning(pair, list.length > 1);
    if (!w) continue;
    const copy = { title: t(COPY_TEXT_BUTTON), run: () => upgrade.press(pair, "copy") };
    const address = { title: t(COPY_LINK_BUTTON), run: () => upgrade.copyLink() };
    const stopped = upgrade.unreachable(pair);
    out.push({ key: `pair-${pair.id}`, text: w.line, phase: w.phase,
      button: stopped ? copy : upgrade.pingable(pair) ? { title: t(PING_BUTTON), run: () => { upgrade.press(pair, "ping"); refresh(); } } : null,
      links: stopped ? [address] : [copy, address] });
  }
  return out;
}

export function createCutoffBanner(el) {
  let last = "";
  return {
    set(items) {
      const sig = JSON.stringify(items.map((i) => [i.key, i.text, i.button?.title ?? null, (i.links ?? []).map((l) => l.title)]));
      if (sig === last) return;
      last = sig;
      setChildren(el, items.map((i) => h("div.cutoff-line", { dataset: { key: i.key, phase: i.phase } },
        h("span.cutoff-text", i.text),
        i.button ? h("button.cutoff-btn", { type: "button", onclick: () => i.button.run() }, i.button.title) : null,
        ...(i.links ?? []).map((l) => h("button.cutoff-link", { type: "button", onclick: () => l.run() }, l.title)))));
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
export function createCutoff({ el, store, fetchFn, base, list, mine, update, now = Date.now, setTimer = setInterval, banner = createCutoffBanner(el),
  changed = () => {} }) {
  let upgrade = null;
  const notice = createCutoffNotice({ fetchFn, base, store, wanted: () => list().some((p) => p.config?.server === "hosted"),
    // a notice that arrives after TA's presence: check the pairs at once, not at the next presence read or minute
    onChange: () => { recheck(); pollOld(); } });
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
    changed();
  }
  /** Every minute: the red strip, and the notice beside the pet again (one held back by 勿扰 / hidden, a TA who is offline). */
  function recheck() {
    if (upgrade) for (const p of list()) if (upgrade.warning(p)) upgrade.check(p);
    refresh();
  }
  /** Around the day, and only while some TA is old: read the notice again, so the switch is seen within the half hour. */
  async function freshen() {
    if (upgrade && shouldFreshen(notice.notice(), now()) && list().some((p) => upgrade.warning(p))) await notice.refresh();
  }
  return {
    source: () => ({ notice: notice.notice(), now }),
    attach(up) { upgrade = up; },
    refresh,
    banner,
    notice,
    pollOld,
    recheck,
    freshen,
    start() { notice.start(); setTimer(recheck, 60_000); setTimer(() => freshen().then(pollOld), OLD_POLL_MS); pollOld(); refresh(); },
  };
}
