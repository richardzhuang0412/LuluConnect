// 停用旧版本: notice parsing, the day (Asia/Shanghai, injected `now`), my version / TA's version below the minimum, the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNotice, phaseOf, selfWarning, partnerWarning, oldSeenWarning, OLD_SEEN_WINDOW_MS, shouldPollOld, partnerSeatOf, OLD_POLL_UNTIL_MS, oldPartnerText, DOWNLOAD_ADDRESS, shouldFreshen } from "../js/core/cutoff.js";
import { DOWNLOAD_URL } from "../js/ui/help.js";

const RAW = { minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false };
const N = parseNotice(RAW);
const DAY = Date.parse("2026-12-29T00:00:00+08:00");

test("parseNotice: the relay's JSON (object or text); anything else is no notice", () => {
  assert.deepEqual({ ...N, min: undefined }, { min: undefined, cutoff: "2026-12-29", cutoffMs: DAY, enforced: false, month: 12, day: 29 });
  assert.deepEqual(N.min, [0, 26, 0]);
  assert.equal(parseNotice(JSON.stringify(RAW)).cutoffMs, DAY);
  assert.equal(parseNotice({ ...RAW, enforced: true }).enforced, true);
  assert.equal(parseNotice({ ...RAW, enforced: "yes" }).enforced, false, "only a real true");
  for (const bad of [null, undefined, "", "{", "[]", 5, {}, { minVersion: "0.26.0" }, { cutoff: "2026-12-29" }, { ...RAW, minVersion: "x" },
    { ...RAW, minVersion: "0.0.0" }, { ...RAW, cutoff: "2026-13-01" }, { ...RAW, cutoff: "12/29" }, { ...RAW, cutoff: "2026-02-31x" }]) {
    assert.equal(parseNotice(bad), null, JSON.stringify(bad));
  }
});

test("phaseOf: before the day it is soon, from midnight Shanghai on it is due; only the switch makes it over at once", () => {
  assert.equal(phaseOf(N, DAY - 1), "soon");
  assert.equal(phaseOf(N, DAY), "due");
  assert.equal(phaseOf(N, DAY + 86_400_000), "due");
  assert.equal(phaseOf({ ...N, enforced: true }, DAY - 10 * 86_400_000), "over");
});

test("selfWarning: only a known version below the minimum", () => {
  const before = DAY - 5 * 86_400_000;
  assert.deepEqual(selfWarning("0.25.2", N, before), { phase: "soon", line: "当前版本即将停用：12 月 29 日起将无法连接，请尽快更新" });
  assert.deepEqual(selfWarning("0.25.2", N, DAY), { phase: "due", line: "当前版本即将停用：随时会无法连接，请尽快更新" });
  assert.deepEqual(selfWarning("0.25.2", { ...N, enforced: true }, DAY), { phase: "over", line: "此版本已停用，请更新" });
  assert.equal(selfWarning("0.26.0", N, before), null, "at the minimum is fine");
  assert.equal(selfWarning("0.33.1", N, DAY), null);
  assert.equal(selfWarning("0.9.9", N, before)?.phase, "soon");
  for (const unknown of [null, undefined, "", "0.0.0", "0.0.0-dev", "mac b412", "junk"]) assert.equal(selfWarning(unknown, N, DAY), null, String(unknown));
  assert.equal(selfWarning("0.25.0", null, DAY), null, "no notice, no warning");
  // a later cutoff, another minimum: data only
  const later = parseNotice({ minVersion: "0.40.0", cutoff: "2027-03-05", enforced: false });
  assert.equal(selfWarning("0.33.1", later, DAY).line, "当前版本即将停用：3 月 5 日起将无法连接，请尽快更新");
  assert.equal(selfWarning("0.33.1", later, Date.parse("2027-03-05T00:00:00+08:00")).line, "当前版本即将停用：随时会无法连接，请尽快更新");
});

test("partnerWarning: TA's `app` below the minimum; no `app`, unparsable or dev → never a warning", () => {
  const before = DAY - 86_400_000;
  assert.deepEqual(partnerWarning("0.25.0", N, before), { phase: "soon", version: "0.25.0", line: "TA 的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧" });
  assert.deepEqual(partnerWarning("0.24", N, DAY), { phase: "due", version: "0.24.0", line: "TA 的噜噜版本太旧，随时会连不上，叫 TA 更新吧" });
  assert.equal(partnerWarning("0.24", { ...N, enforced: true }, DAY).line, "TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息");
  assert.equal(partnerWarning("0.25.0", N, before, "小美").line, "小美的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧");
  assert.equal(partnerWarning("0.26.0", N, before), null);
  assert.equal(partnerWarning("0.33.1", N, DAY), null);
  for (const unknown of [undefined, null, "", "0.0.0", "mac b412", "0.25.0.1", "abc", 25]) assert.equal(partnerWarning(unknown, N, DAY), null, String(unknown));
  assert.equal(partnerWarning("0.25.0", null, DAY), null);
});

test("oldSeenWarning: the relay's marker within 3 days = a ≤ 0.25 client in the room; stale, missing or from the future = nothing", () => {
  const now = DAY - 86_400_000;
  assert.deepEqual(oldSeenWarning(now - 3600_000, N, now), { phase: "soon", version: null, line: "TA 的噜噜版本可能太旧，12 月 29 日起将无法连接，叫 TA 更新吧" });
  assert.equal(oldSeenWarning(DAY - 1000, N, DAY + 1000).line, "TA 的噜噜版本可能太旧，随时会连不上，叫 TA 更新吧");
  assert.equal(oldSeenWarning(DAY - 1000, { ...N, enforced: true }, DAY + 1000).line, "TA 可能还在用已停用的旧版噜噜，那样的话更新后才能收到消息");
  assert.equal(oldSeenWarning(now - OLD_SEEN_WINDOW_MS, N, now)?.phase, "soon", "exactly 3 days is still in");
  assert.equal(oldSeenWarning(now - OLD_SEEN_WINDOW_MS - 1, N, now), null);
  assert.equal(oldSeenWarning(now + 7_200_000, N, now), null, "a clock far in the future is junk");
  for (const bad of [null, undefined, NaN, "1"]) assert.equal(oldSeenWarning(bad, N, now), null, String(bad));
  assert.equal(oldSeenWarning(now, null, now), null);
  assert.equal(oldSeenWarning(now, N, now, "小美").line, "小美的噜噜版本可能太旧，12 月 29 日起将无法连接，叫 TA 更新吧");
});

test("shouldPollOld: only while TA's version is unknown or below the minimum, with a notice, not long after the day", () => {
  assert.equal(shouldPollOld(N, undefined, DAY - 1), true);
  assert.equal(shouldPollOld(N, "0.25.0", DAY - 1), true);
  assert.equal(shouldPollOld(N, "0.26.0", DAY - 1), false, "TA's version is known to be fine: nothing to ask");
  assert.equal(shouldPollOld(N, "0.33.1", DAY - 1), false);
  assert.equal(shouldPollOld(null, undefined, DAY), false);
  assert.equal(shouldPollOld(N, undefined, DAY + OLD_POLL_UNTIL_MS), true);
  assert.equal(shouldPollOld(N, undefined, DAY + OLD_POLL_UNTIL_MS + 1), false, "stops a week after the day");
  assert.equal(partnerSeatOf("lulu"), "lumei"); assert.equal(partnerSeatOf("lumei"), "lulu"); assert.equal(partnerSeatOf("x"), null);
});

test("the words for a stopped partner: the date from the notice, the address on its own line, short", () => {
  const n = parseNotice({ minVersion: "0.40.0", cutoff: "2027-03-05", enforced: false });
  assert.equal(oldPartnerText(n, "soon"), "你的噜噜太旧啦，3 月 5 日起连不上～\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在");
  assert.match(oldPartnerText(n, "due"), /^你的噜噜太旧啦，随时会连不上～\n/);
  assert.match(oldPartnerText(n, "over"), /^你的噜噜太旧啦，现在连不上了～\n/);
  assert.match(oldPartnerText(n, "over", false), /^你的噜噜要是还是旧版，记得更新哦～\n/);
  assert.ok(DOWNLOAD_URL.endsWith(DOWNLOAD_ADDRESS), "the same page as the 下载 button");
  assert.ok(oldPartnerText(n, "over").length <= 500);
});

test("the day alone stops nobody: due until the switch is on; re-read around the day until then", () => {
  const n = parseNotice({ minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false }), on = { ...n, enforced: true };
  const day = n.cutoffMs;
  assert.deepEqual([phaseOf(n, day - 1), phaseOf(n, day), phaseOf(n, day + 9e8), phaseOf(on, day - 9e8)], ["soon", "due", "due", "over"]);
  assert.deepEqual([shouldFreshen(n, day - 86_400_001), shouldFreshen(n, day - 86_400_000), shouldFreshen(on, day), shouldFreshen(null, day)], [false, true, false, false]);
});
