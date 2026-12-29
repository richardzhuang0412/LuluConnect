// 叫 TA 升级 on the web (Mac v0.15.5 / AppDelegate.evaluateUpgradeNudge + pingPartnerToUpgrade), per pair: when a
// pair's partner is online and their Mac reports an older version than mine, one notice per TA version
// (「<名字>还在用 vX，叫 TA 升级一下吧～」 · 📣 叫 TA 升级 / 知道啦), remembered per pair (`upgradeNoticedFor`) once it is
// actually on screen; the ping goes out at most once per my version per pair (`upgradePingSent`). Rules:
// core/upgrade.js. The UI hands in how to show a notice (the pet's bubble / the 极简 card) and how to send on a pair.

import { shouldNotice, canPing, alreadySent, partnerOlder, pingPartial, noticeLine, parseAppVersion, compareVersions } from "../core/upgrade.js";
import { partnerTooOld } from "../core/hosted.js";
import { partnerWarning, oldSeenWarning, partnerSeatOf, oldPartnerText, DOWNLOAD_ADDRESS } from "../core/cutoff.js";
import { copyText } from "./dom.js";
import { t, tk } from "../core/i18n.js";
import { fill } from "../core/i18n.js";

export const NOTICED_KEY = "upgradeNoticedFor";
export const SENT_KEY = "upgradePingSent";
export const CUTOFF_NOTICED_KEY = "cutoffNoticedFor";   // "<TA version> <soon|over>": the cutoff notice is shown again when the day passes
export const PING_BUTTON = tk("📣 叫 TA 升级");
export const SENT_TOAST = tk("已经叫 TA 升级啦");
export const COPY_TEXT_BUTTON = tk("复制提醒给 TA");   // the same words, to send another way (WeChat etc.)
export const UPDATED_TOAST = tk("TA 已经更新啦，不用发了");
export const STALE_TOAST = tk("现在不用发了");
export const LATER_TOAST = tk("发出去了，TA 更新后才能收到");
export const MAYBE_LATER_TOAST = tk("发出去了，TA 要是还是旧版，更新后才能收到");   // only the relay's marker says TA is old
export const COPY_LINK_BUTTON = tk("复制下载地址");
export const COPIED_TEXT_TOAST = tk("复制好了，用微信等发给 TA 吧");
export const COPIED_LINK_TOAST = tk("下载地址复制好了");
const COPY_FAILED = tk("复制不了，请手动记下：{address}");
export const COPY_FAILED_TOAST = fill(COPY_FAILED, { address: DOWNLOAD_ADDRESS });

/** 待设置's row under 「TA 的版本比你旧」 (`up` = status()): once the stop applies to TA it says TA will lose the connection. */
export function todoDetail(up) {
  if (up.state === "copy" && up.cutoff && up.version != null) return t("TA 还在用 v{version}，已被停用，TA 更新后才能收到消息。复制提醒，用微信等发给 TA", { version: up.version });
  return up.cutoff ?? t("TA 还在用 v{version}。让 TA 也升级，就能一起用上新功能", { version: up.version });
}

/**
 * mine() → my version string or null · show({pair, version, line, onShown}) → Promise<button index | null> (button 0 =
 * 📣 叫 TA 升级; call onShown when it is really on screen) · send(partial, pair) · quiet() → true while the notice should
 * wait (pet hidden, 勿扰, focus) · toast(text) · name(pair) → TA's name as shown here ·
 * cutoff() → {notice, now} (core/cutoff.js: the relay's announced minimum version; null / no notice = none) ·
 * copy(text) → the clipboard.
 */
export function createUpgradeNudge({ mine, show, send, quiet = () => false, toast = () => {}, name = (pair) => pair.name(),
  cutoff = () => null, copy = copyText }) {
  const waiting = new Map();   // pair id → the TA version whose notice is waiting / showing in this page (never queued twice)

  /**
   * 停用旧版本: 噜噜中转 pairs only, and only when TA's presence `app` is a version below the relay's announced minimum
   * (no `app` = unknown = no warning) → {phase, version, line} (core/cutoff.js), else null. `multi` = more than one pair:
   * the line names the pair.
   */
  function warning(pair, multi = false) {
    const c = cutoff();
    if (!c?.notice || pair.config?.server !== "hosted") return null;
    const who = multi ? name(pair) : "TA";
    // TA's reported version decides alone when it parses (≥ the minimum: no warning, whatever the marker says: TA updated).
    // Only an unknown version falls back to the relay's marker for TA's seat (a Windows / Linux ≤ 0.25 never reports one).
    const app = pair.st.partner?.app;
    if (parseAppVersion(app)) return partnerWarning(app, c.notice, c.now(), who);
    return oldSeenWarning(pair.st.oldSeen?.[partnerSeatOf(pair.config?.seat)], c.notice, c.now(), who);
  }

  /** The relay refuses TA now (switch on, TA's version known to be old): 📣 is replaced by copying the sentence. */
  const unreachable = (pair) => { const w = warning(pair); return w?.phase === "over" && w.version != null; };

  const copyWith = (words, done) => Promise.resolve().then(() => copy(words)).then(
    () => { toast(t(done)); return true; }, () => { toast(t(COPY_FAILED, { address: DOWNLOAD_ADDRESS }), 10_000); return false; });
  /** Copies the sentence for a stopped partner (to send by WeChat etc.). */
  function copySentence(pair) {
    const c = cutoff(), w = warning(pair);
    return w ? copyWith(oldPartnerText(c.notice, w.phase, w.version != null), COPIED_TEXT_TOAST) : Promise.resolve(false);
  }
  const copyLink = () => copyWith(DOWNLOAD_ADDRESS, COPIED_LINK_TOAST);
  /**
   * A button of a stopped-version notice / line / row was pressed, maybe long after it was drawn: it does what it says
   * (`kind` "ping" = 📣, "copy"), unless TA is no longer warned about, which is said in one line.
   */
  function press(pair, kind) {
    if (!warning(pair)) {
      const c = cutoff(), v = parseAppVersion(pair.st.partner?.app);
      toast(v && c?.notice && compareVersions(v, c.notice.min) >= 0 ? t(UPDATED_TOAST) : t(STALE_TOAST));
      return false;
    }
    return kind === "copy" ? copySentence(pair) : ping(pair, { shown: true });
  }

  /**
   * 📣 offered for the red line: a ping from my version not sent yet, and TA online. TA's version may be unknown (only the
   * relay's marker: TA may have updated to 0.26–0.32, which report none), then it is never refused.
   */
  function pingable(pair) {
    const me = mine();
    const w = warning(pair);
    if (!(pair.st.online || (w && w.version == null)) || unreachable(pair) || !parseAppVersion(me) || alreadySent(me, pair.store.get(SENT_KEY))) return false;
    return !!w || canPing(me, pair.st.partner?.app, pair.store.get(SENT_KEY));
  }

  /** Re-run on every presence read of `pair`'s partner (a deferred notice is retried then). */
  function check(pair) {
    const presence = pair.st.partner;
    // 噜噜中转 and TA too old for it: the relay's own line says so (setup.js noteHostedPartner), not this one
    if (pair.config?.server === "hosted" && partnerTooOld(presence)) return;
    // 停用旧版本: TA is below the day's minimum → this notice instead of the plain 「还在用 vX」 one (shown while TA is online,
    // again when the day passes, then also with TA offline: a stopped TA never comes online); the red line in the panel
    // (warning()) stays either way
    const w = warning(pair);
    if (w) {
      const key = `${w.version ?? "old"} ${w.phase}`;
      const offlineOk = w.phase === "over";   // a refused TA never comes online
      if ((!pair.st.online && !offlineOk) || pair.store.get(CUTOFF_NOTICED_KEY) === key || waiting.get(pair.id) === key || quiet()) return;
      waiting.set(pair.id, key);
      const me = mine();
      const kind = !unreachable(pair) && parseAppVersion(me) && !alreadySent(me, pair.store.get(SENT_KEY)) ? "ping" : "copy";
      Promise.resolve(show({ pair, version: w.version, line: w.line, button: t(kind === "copy" ? COPY_TEXT_BUTTON : PING_BUTTON),
        onShown: () => pair.store.set(CUTOFF_NOTICED_KEY, key) }))
        .then((i) => { if (i === 0) press(pair, kind); }, () => {})
        // closed without ever being shown (hidden, 勿扰): the next re-check may queue it again
        .finally(() => { if (waiting.get(pair.id) === key) waiting.delete(pair.id); });
      return;
    }
    const me = mine(), partner = presence?.app;
    if (!shouldNotice({ mine: me, partner, online: !!pair.st.online, noticed: pair.store.get(NOTICED_KEY), sent: pair.store.get(SENT_KEY) })) return;
    const v = partnerOlder(me, partner);
    if (waiting.get(pair.id) === v || quiet()) return;
    waiting.set(pair.id, v);
    Promise.resolve(show({ pair, version: v, line: noticeLine(name(pair), v), onShown: () => pair.store.set(NOTICED_KEY, v) }))
      .then((i) => { if (i === 0) ping(pair); }, () => {});
  }

  /**
   * 📣 叫 TA 升级 on `pair`: a text + `upgradeTo`, once per my version. → true when it went out. `shown` = a stopped-version
   * 📣 that is on screen: it sends even if TA went offline or was stopped meanwhile (the message waits for their update).
   */
  function ping(pair, { shown = false } = {}) {
    const me = mine(), c = cutoff(), w = warning(pair);
    if (shown) {
      if (alreadySent(me, pair.store.get(SENT_KEY))) { toast(t(SENT_TOAST)); return true; }
    } else if (unreachable(pair) || (!canPing(me, pair.st.partner?.app, pair.store.get(SENT_KEY)) && !pingable(pair))) return false;
    const partial = pingPartial(me, w ? oldPartnerText(c.notice, w.phase, w.version != null) : null);
    if (!partial) return false;
    pair.store.set(SENT_KEY, parseAppVersion(me).join("."));
    send(partial, pair);
    toast(t(w?.phase !== "over" ? SENT_TOAST : w.version != null ? LATER_TOAST : MAYBE_LATER_TOAST));
    return true;
  }

  /**
   * For 待设置: {version, state: "ready" | "sent" | "copy", cutoff?: line} while `pair`'s partner is online and known older
   * than me, or is stopped (then also offline: that is why they are). `cutoff` = the red line, when this is about a stopped
   * version. "copy" = 📣 can't help.
   */
  function status(pair) {
    const me = mine(), w = warning(pair), sent = alreadySent(me, pair.store.get(SENT_KEY));
    if (w?.phase === "over") return { version: w.version, state: w.version != null || sent ? "copy" : "ready", cutoff: w.line };
    const v = pair.st.online ? partnerOlder(me, pair.st.partner?.app) : null;
    if (!v) return null;
    return { version: v, state: sent ? "sent" : "ready", ...(w ? { cutoff: w.line } : {}) };
  }

  return { check, ping, press, status, warning, pingable, unreachable, copySentence, copyLink };
}
