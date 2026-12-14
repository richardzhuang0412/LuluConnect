// 叫 TA 升级 on the web (Mac v0.15.5 / AppDelegate.evaluateUpgradeNudge + pingPartnerToUpgrade), per pair: when a
// pair's partner is online and their Mac reports an older version than mine, one notice per TA version
// (「<名字>还在用 vX，叫 TA 升级一下吧～」 · 📣 叫 TA 升级 / 知道啦), remembered per pair (`upgradeNoticedFor`) once it is
// actually on screen; the ping goes out at most once per my version per pair (`upgradePingSent`). Rules:
// core/upgrade.js. The UI hands in how to show a notice (the pet's bubble / the 极简 card) and how to send on a pair.

import { shouldNotice, canPing, alreadySent, partnerOlder, pingPartial, noticeLine, parseAppVersion } from "../core/upgrade.js";
import { partnerTooOld } from "../core/hosted.js";

export const NOTICED_KEY = "upgradeNoticedFor";
export const SENT_KEY = "upgradePingSent";
export const PING_BUTTON = "📣 叫 TA 升级";
export const SENT_TOAST = "已经叫 TA 升级啦";

/**
 * mine() → my version string or null · show({pair, version, line, onShown}) → Promise<button index | null> (button 0 =
 * 📣 叫 TA 升级; call onShown when it is really on screen) · send(partial, pair) · quiet() → true while the notice should
 * wait (pet hidden, 勿扰, focus) · toast(text) · name(pair) → TA's name as shown here.
 */
export function createUpgradeNudge({ mine, show, send, quiet = () => false, toast = () => {}, name = (pair) => pair.name() }) {
  const waiting = new Map();   // pair id → the TA version whose notice is waiting / showing in this page (never queued twice)

  /** Re-run on every presence read of `pair`'s partner (a deferred notice is retried then). */
  function check(pair) {
    const presence = pair.st.partner;
    // 噜噜中转 and TA too old for it: the relay's own line says so (setup.js noteHostedPartner), not this one
    if (pair.config?.server === "hosted" && partnerTooOld(presence)) return;
    const me = mine(), partner = presence?.app;
    if (!shouldNotice({ mine: me, partner, online: !!pair.st.online, noticed: pair.store.get(NOTICED_KEY), sent: pair.store.get(SENT_KEY) })) return;
    const v = partnerOlder(me, partner);
    if (waiting.get(pair.id) === v || quiet()) return;
    waiting.set(pair.id, v);
    Promise.resolve(show({ pair, version: v, line: noticeLine(name(pair), v), onShown: () => pair.store.set(NOTICED_KEY, v) }))
      .then((i) => { if (i === 0) ping(pair); }, () => {});
  }

  /** 📣 叫 TA 升级 on `pair`: a text + `upgradeTo`, once per my version. → true when it went out. */
  function ping(pair) {
    const me = mine();
    if (!canPing(me, pair.st.partner?.app, pair.store.get(SENT_KEY))) return false;
    const partial = pingPartial(me);
    if (!partial) return false;
    pair.store.set(SENT_KEY, parseAppVersion(me).join("."));
    send(partial, pair);
    toast(SENT_TOAST);
    return true;
  }

  /** For 待设置: {version, state: "ready" | "sent"} while `pair`'s partner is online and known older than me, else null. */
  function status(pair) {
    const me = mine(), v = pair.st.online ? partnerOlder(me, pair.st.partner?.app) : null;
    if (!v) return null;
    return { version: v, state: alreadySent(me, pair.store.get(SENT_KEY)) ? "sent" : "ready" };
  }

  return { check, ping, status };
}
