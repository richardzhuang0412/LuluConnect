// 停用旧版本 (docs/upgrade-compat.md §47): from the day announced by the hosted relay's GET /notice.json, 噜噜中转 stops
// serving clients below `minVersion` (today: ≤ 0.25 → 0.26.0). This file is the pure part (no DOM, no network, no clock:
// `now` is always passed in): reading the notice, deciding whether MY version or TA's is below it, and the words.
// Port: LuluCore ClientCutoff.swift (same rules, same copy; tests on both sides).
//
// The notice is data, so a later cutoff needs no client release: {minVersion:"0.26.0", cutoff:"2026-12-29", enforced:false}.
// `enforced` = the relay's switch is on (it refuses old clients right now); the day is Asia/Shanghai, start of the day.
// Only 噜噜中转 does this: pairs on the owner's own Firebase / 自建数据库 never see a warning.

import { parseAppVersion, compareVersions } from "./upgrade.js";

export const NOTICE_PATH = "/notice.json";
/** How often the notice is read again while the app runs. */
export const NOTICE_REFRESH_MS = 6 * 3600_000;

/** {minVersion, cutoff, enforced} (the relay's JSON, or its text) → {min: [x, y, z], cutoff, cutoffMs, enforced, month, day} | null. */
export function parseNotice(raw) {
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { return null; } }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const min = parseAppVersion(o.minVersion);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(o.cutoff ?? ""));
  if (!min || !m) return null;
  const cutoffMs = Date.parse(`${o.cutoff}T00:00:00+08:00`);
  const month = Number(m[2]), day = Number(m[3]);
  if (!Number.isFinite(cutoffMs) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { min, cutoff: o.cutoff, cutoffMs, enforced: o.enforced === true, month, day };
}

/**
 * "over" = the relay's switch is on (it refuses old clients now). The day alone stops nobody: with the switch still off
 * it is "due" from the day on (could happen any moment), "soon" before it.
 */
export const phaseOf = (notice, now) => (notice.enforced ? "over" : now >= notice.cutoffMs ? "due" : "soon");

/** From a day before the announced day until the switch is seen on, a client with an old partner re-reads the notice. */
export const shouldFreshen = (notice, now) => !!notice && !notice.enforced && now >= notice.cutoffMs - 86_400_000;
const dayText = (n) => `${n.month} 月 ${n.day} 日`;

/** The China-reachable download page, written without a scheme so it stays one short line in an old app's bubble. */
export const DOWNLOAD_ADDRESS = "app.richzlulupet.com/download";

/**
 * The words for a partner on a stopped version: the chat message of 「叫 TA 升级」, or the sentence to copy and send
 * another way. A ≤ 0.25 app shows it as plain text, its web bubble at most 5 lines: keep it short, the address on a
 * line of its own, high up. `sure` = TA's version is known to be old (false: only the relay's marker says so).
 */
export function oldPartnerText(notice, phase, sure = true) {
  const first = phase === "soon" ? `你的噜噜太旧啦，${dayText(notice)}起连不上～` : phase === "due" ? "你的噜噜太旧啦，随时会连不上～"
    : sure ? "你的噜噜太旧啦，现在连不上了～" : "你的噜噜要是还是旧版，记得更新哦～";
  return `${first}\n${DOWNLOAD_ADDRESS}\n浏览器打开更新，配对记录都在`;
}

/**
 * The red line about a partner (`w` = "TA " or the pair's name). A message to a stopped partner is kept and arrives once
 * they update, so it never says that nothing reaches them.
 */
function partnerLine(w, notice, phase, sure) {
  const old = sure ? "版本太旧" : "版本可能太旧";   // only the relay's marker: TA may have updated to a version that reports none
  if (phase === "soon") return `${w}的噜噜${old}，${dayText(notice)}起将无法连接，叫 TA 更新吧`;
  if (phase === "due") return `${w}的噜噜${old}，随时会连不上，叫 TA 更新吧`;
  return sure ? `${w}的噜噜版本太旧，已被停用，TA 更新后才能收到消息` : `${w}可能还在用已停用的旧版噜噜，那样的话更新后才能收到消息`;
}

/** My own version is below the announced minimum → {phase, line}; else null (unknown / dev builds never warn). */
export function selfWarning(mine, notice, now) {
  const v = parseAppVersion(mine);
  if (!v || !notice || compareVersions(v, notice.min) >= 0) return null;
  const phase = phaseOf(notice, now);
  const when = phase === "due" ? "随时会无法连接" : `${dayText(notice)}起将无法连接`;
  return { phase, line: phase === "over" ? "此版本已停用，请更新" : `当前版本即将停用：${when}，请尽快更新` };
}

/**
 * TA's version (presence `app`) is below the announced minimum → {phase, version, line}; else null. Only a version that
 * parses counts: no `app` (a web / Windows / Linux / Android client before v0.33 never wrote one), "mac b412", junk,
 * "0.0.0" → null, never a guess. `who` = "TA" (one pair) or the pair's name.
 */
export function partnerWarning(app, notice, now, who = "TA") {
  const v = parseAppVersion(app);
  if (!v || !notice || compareVersions(v, notice.min) >= 0) return null;
  const phase = phaseOf(notice, now), w = who === "TA" ? "TA " : who;   // 「TA 的」 (a space after the Latin letters)
  return { phase, version: v.join("."), line: partnerLine(w, notice, phase, true) };
}

/** A ≤ 0.25 client seen on TA's seat within this long counts as "TA's version is too old" (the relay's marker, relay/core/cutoff.js). */
export const OLD_SEEN_WINDOW_MS = 3 * 86_400_000;
/** The notice is still worth polling the marker until this long after the day (marker window + a margin). */
export const OLD_POLL_UNTIL_MS = 7 * 86_400_000;
export const OLD_POLL_MS = 30 * 60_000;

/**
 * The relay's marker for TA's seat (`oldClientSeenAt[partnerSeat]`, ms): a ≤ 0.25 client WROTE on that seat within the last
 * 3 days. The relay only marks a seat from a write to it (a ≤ 0.25 client writes only its own seat), so a second old device
 * of mine marks MY seat, never TA's. It covers what `app` cannot (web / Windows / Linux / Android ≤ 0.25 never wrote one).
 * Never used when TA's `app` is known: the caller (upgrade-nudge warning) lets a parsable `app` decide alone.
 * → {phase, version: null, line} (the same words as partnerWarning) or null.
 */
export function oldSeenWarning(seenAt, notice, now, who = "TA") {
  if (!notice || !Number.isFinite(seenAt) || now - seenAt > OLD_SEEN_WINDOW_MS || seenAt - now > 3_600_000) return null;
  const phase = phaseOf(notice, now), w = who === "TA" ? "TA " : who;
  return { phase, version: null, line: partnerLine(w, notice, phase, false) };
}

/** The other seat of a pair. */
export const partnerSeatOf = (seat) => (seat === "lulu" ? "lumei" : seat === "lumei" ? "lulu" : null);

/**
 * Whether the marker is worth reading now: a notice exists, it is not long past the day, and TA's version is not already known
 * to be fine (a parsable `app` at or above the minimum decides alone, so there is nothing to ask the relay).
 */
export function shouldPollOld(notice, partnerApp, now) {
  if (!notice || now > notice.cutoffMs + OLD_POLL_UNTIL_MS) return false;
  const v = parseAppVersion(partnerApp);
  return !v || compareVersions(v, notice.min) < 0;
}
