// 叫 TA 升级 (Mac v0.15.5, docs/upgrade-compat.md §14 / §45): TA's app version from presence `app` (only a Mac writes it;
// web / Windows / Linux / Android never do, so they are never "older"), compared with mine. Port of LuluCore
// AppVersion / UpgradeNudge.evaluate / UpgradePing. Pure: no DOM, no store.
//
// The ping is the Mac's wire form exactly: an ordinary TEXT message (every version shows it as a text bubble) plus the
// additive field `upgradeTo` = my version (older clients keep it in `extra` and ignore it). No new message kind.
import { getLang, t } from "./i18n.js";

/** Wire key of the ping (additive, §14). */
export const PING_FIELD = "upgradeTo";

/**
 * "0.11.2" → [0, 11, 2]; "0.12" → [0, 12, 0]; a leading "v" is tolerated (Mac AppVersion). Anything else → null:
 * empty, letters ("mac b412", "0.0.0-dev"), more than three parts, non-strings. "0.0.0" (an unversioned dev build) →
 * null too, so a dev build is never "newer" or "older" than anyone.
 */
export function parseAppVersion(s) {
  if (typeof s !== "string") return null;
  const parts = s.trim().replace(/^[vV]/, "").split(".");
  if (parts.length < 1 || parts.length > 3 || !parts.every((p) => /^[0-9]+$/.test(p))) return null;
  const n = parts.map(Number);
  if (!n.every(Number.isSafeInteger)) return null;
  while (n.length < 3) n.push(0);
  return n[0] === 0 && n[1] === 0 && n[2] === 0 ? null : n;
}

export const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const text = (v) => v.join(".");

/** TA's version ("0.25.0") when both are known and TA's is older than mine; otherwise null (unknown never nudges). */
export function partnerOlder(mine, partner) {
  const m = parseAppVersion(mine), p = parseAppVersion(partner);
  return m && p && compareVersions(p, m) < 0 ? text(p) : null;
}

/** Already pinged from my current version (`sent` = the version I last pinged from; an upgrade of mine re-arms it). */
export function alreadySent(mine, sent) {
  const m = parseAppVersion(mine), s = parseAppVersion(sent);
  return !!(m && s && compareVersions(s, m) >= 0);
}

/** 「📣 叫 TA 升级」 is offered while TA's version is known and older than mine and I have not pinged for my version yet. */
export function canPing(mine, partner, sent) {
  return partnerOlder(mine, partner) != null && !alreadySent(mine, sent);
}

/**
 * The once-per-TA-version notice: TA online and older, a ping still possible, and not already shown for this TA
 * version (`noticed` = the TA version it was last shown for; a garbage value reads as never).
 */
export function shouldNotice({ mine, partner, online, noticed, sent }) {
  if (!online || !canPing(mine, partner, sent)) return false;
  const n = parseAppVersion(noticed), p = parseAppVersion(partner);
  return !(n && compareVersions(n, p) >= 0);
}

/** The ping text (UpgradePing.text): the Mac's words, letter for letter; platform-neutral since v0.33 (TA may be on any client). */
export const pingText = (version) => `我升级到 v${version} 啦，你也更新一下吧～`;   // i18n-ignore: wire text, old clients show it as sent

/** A received ping in the reader's language (its `upgradeTo` says which version); any other text as sent. */
export function pingShown(msg) {
  const v = msg?.extra?.upgradeTo ?? msg?.upgradeTo;
  return getLang() !== "zh" && typeof v === "string" && msg.text === pingText(v) ? t("我升级到 v{version} 啦，你也更新一下吧～", { version: v }) : msg?.text ?? "";
}

/** The notice beside the pet / the 极简 card. */
export const noticeLine = (name, version) => t("{name}还在用 v{version}，叫 TA 升级一下吧～", { name, version });

/**
 * {text, extra: {upgradeTo}} for my version, or null when my version is unknown (nothing is sent then). `words` replaces
 * the usual sentence for a partner on a version being stopped (core/cutoff.js oldPartnerText); the wire form is the same.
 */
export function pingPartial(mine, words = null) {
  const m = parseAppVersion(mine);
  if (!m) return null;
  const v = text(m);
  return { kind: "text", text: words ?? pingText(v), extra: { [PING_FIELD]: v } };
}
