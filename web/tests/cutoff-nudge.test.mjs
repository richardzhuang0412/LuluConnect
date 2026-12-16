// 停用旧版本 on the 叫 TA 升级 module and the red strip: which pairs warn (hosted only, `app` below the minimum), the notice
// once per (TA version, phase), the ping, multi-pair names, my own version. `now` is injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpgradeNudge, CUTOFF_NOTICED_KEY, SENT_KEY } from "../js/ui/upgrade-nudge.js";
import { cutoffItems, createCutoff } from "../js/ui/cutoff-banner.js";
import { parseNotice } from "../js/core/cutoff.js";

const NOTICE = parseNotice({ minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false });
const DAY = Date.parse("2026-12-29T00:00:00+08:00");
function fakePair(id, { app = "0.25.0", online = true, hosted = true, data = {} } = {}) {
  return {
    id, config: hosted ? { server: "hosted", seat: "lulu" } : { databaseURL: "https://x" }, name: () => "小" + id,
    st: { partner: app == null ? { lastSeen: 1 } : { lastSeen: 1, app }, online },
    store: { get: (k, f = null) => (k in data ? data[k] : f), set: (k, v) => { data[k] = v; } }, data,
  };
}
function harness({ mine = "0.33.1", now = DAY - 86_400_000, notice = NOTICE, answer = null } = {}) {
  const clock = { now };
  const shown = [], sent = [];
  const nudge = createUpgradeNudge({
    mine: () => mine,
    show: (n) => { shown.push(n); n.onShown(); return Promise.resolve(answer); },
    send: (partial, pair) => sent.push({ partial, pair: pair.id }),
    cutoff: () => ({ notice, now: () => clock.now }),
  });
  return { nudge, shown, sent, clock };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("warning: only a hosted pair whose TA reports a version below the minimum", () => {
  const { nudge } = harness();
  assert.deepEqual(nudge.warning(fakePair("A")), { phase: "soon", version: "0.25.0", line: "TA 的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧" });
  assert.equal(nudge.warning(fakePair("A"), true).line, "小A的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧", "several pairs: the name");
  assert.equal(nudge.warning(fakePair("A", { online: false }))?.phase, "soon", "also while TA is offline");
  assert.equal(nudge.warning(fakePair("A", { hosted: false })), null, "a Firebase of their own: the relay does not matter");
  for (const app of ["0.26.0", "0.33.1", null, "0.0.0", "mac b412", "junk"]) assert.equal(nudge.warning(fakePair("A", { app })), null, String(app));
  assert.equal(harness({ notice: null }).nudge.warning(fakePair("A")), null, "no notice from the relay: nothing");
  assert.equal(createUpgradeNudge({ mine: () => "0.33.1", show: () => null, send: () => {} }).warning(fakePair("A")), null, "no cutoff source at all");
});

test("check: the cutoff notice once per (TA version, phase), instead of the plain 「还在用」 one; again when the day passes", async () => {
  const h = harness();
  const a = fakePair("A");
  h.nudge.check(a); h.nudge.check(a);
  await tick();
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].line, "TA 的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧");
  assert.equal(a.data[CUTOFF_NOTICED_KEY], "0.25.0 soon");
  assert.equal(a.data.upgradeNoticedFor, undefined, "the plain notice's key is untouched");
  h.clock.now = DAY + 1000;
  h.nudge.check(a);
  await tick();
  assert.equal(h.shown.length, 2);
  assert.equal(h.shown[1].line, "TA 的噜噜版本太旧，已被停用，叫 TA 更新");
  h.nudge.check(a);
  await tick();
  assert.equal(h.shown.length, 2);
  // a TA who is offline gets no bubble (the strip still shows)
  const h2 = harness();
  h2.nudge.check(fakePair("B", { online: false }));
  await tick();
  assert.equal(h2.shown.length, 0);
});

test("check: a TA at or above the minimum still gets the plain 叫 TA 升级 notice; unknown never warns", async () => {
  const h = harness({ mine: "0.33.1" });
  h.nudge.check(fakePair("A", { app: "0.30.0" }));
  h.nudge.check(fakePair("B", { app: null }));
  await tick();
  assert.deepEqual(h.shown.map((n) => [n.pair.id, n.version]), [["A", "0.30.0"]]);
});

test("the notice's button pings with the usual text and upgradeTo; once per my version", async () => {
  const h = harness({ answer: 0 });
  const a = fakePair("A");
  h.nudge.check(a);
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].partial.extra.upgradeTo, "0.33.1");
  assert.equal(a.data[SENT_KEY], "0.33.1");
});

test("cutoffItems: my version first, then each pair; the 📣 button only while a ping is possible", () => {
  const h = harness({ mine: "0.25.2" });
  const a = fakePair("A"), b = fakePair("B", { app: "0.24.0", online: false }), c = fakePair("C", { app: "0.33.0" });
  const items = cutoffItems({ notice: () => NOTICE, now: () => DAY - 1, mine: () => "0.25.2", update: () => "upd", pairs: () => [a, b, c], upgrade: h.nudge });
  assert.deepEqual(items.map((i) => i.key), ["self", "pair-A", "pair-B"]);
  assert.equal(items[0].text, "当前版本即将停用：12 月 29 日起将无法连接，请尽快更新");
  assert.equal(items[0].button.title, "更新");
  assert.equal(items[1].text, "小A的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧");
  assert.equal(items[1].button.title, "📣 叫 TA 升级");
  assert.equal(items[2].button, null, "TA offline: no button (the notice and the strip still say it)");
  h.clock.now = DAY;   // after the day
  const after = cutoffItems({ notice: () => NOTICE, now: () => DAY, mine: () => "0.25.2", update: () => {}, pairs: () => [a], upgrade: h.nudge });
  assert.deepEqual(after.map((i) => i.text), ["此版本已停用，请更新", "TA 的噜噜版本太旧，已被停用，叫 TA 更新"]);
});

test("cutoffItems: a new me with an online old TA gets the 📣 button, which pings and disappears", () => {
  const h = harness({ mine: "0.33.1" });
  const a = fakePair("A");
  const args = { notice: () => NOTICE, now: () => DAY - 1, mine: () => "0.33.1", update: () => {}, pairs: () => [a], upgrade: h.nudge };
  const [line] = cutoffItems(args);
  assert.equal(line.button.title, "📣 叫 TA 升级");
  line.button.run();
  assert.equal(h.sent.length, 1);
  assert.equal(cutoffItems(args)[0].button, null, "already pinged from this version");
  assert.deepEqual(cutoffItems({ ...args, notice: () => null }), []);
  assert.deepEqual(cutoffItems({ ...args, pairs: () => [fakePair("Z", { app: "0.33.1" })] }), []);
});

test("relay marker: only TA's seat counts and only while TA's `app` is unknown; my own old device (my seat) never reads as TA", async () => {
  const h = harness({ answer: 0 });
  const a = fakePair("A", { app: null });   // I am the lulu seat: TA's seat is lumei
  assert.equal(h.nudge.warning(a), null, "no app, no marker: unknown");
  a.st.oldSeen = { lulu: h.clock.now - 3600_000, lumei: null };
  assert.equal(h.nudge.warning(a), null, "an old client on MY seat (my other, un-updated device) is not TA");
  a.st.oldSeen = { lulu: null, lumei: h.clock.now - 3600_000 };
  assert.equal(h.nudge.warning(a).line, "TA 的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧");
  assert.equal(h.nudge.warning(fakePair("B", { app: null, hosted: false })), null);
  h.nudge.check(a);
  await tick();
  assert.equal(h.shown.length, 1);
  assert.equal(a.data[CUTOFF_NOTICED_KEY], "old soon");
  assert.equal(h.sent.length, 1, "the notice's 📣 pings although TA's version is unknown");
  assert.equal(h.nudge.pingable(a), false, "once per my version");
  a.st.oldSeen = { lulu: null, lumei: h.clock.now - 4 * 86_400_000 };
  assert.equal(h.nudge.warning(a), null, "a marker older than 3 days no longer warns");
});

test("relay marker never overrides a known version: TA updated (app ≥ minimum) → no warning although the marker is fresh; app below → by app", () => {
  const h = harness();
  const fresh = { lulu: null, lumei: h.clock.now - 60_000 };
  for (const app of ["0.26.0", "0.33.1"]) { const b = fakePair("B", { app }); b.st.oldSeen = fresh; assert.equal(h.nudge.warning(b), null, app); }
  const c = fakePair("C", { app: "0.25.0" }); c.st.oldSeen = fresh;
  assert.equal(h.nudge.warning(c).version, "0.25.0");
  const d = fakePair("D", { app: "0.0.0" }); d.st.oldSeen = fresh;   // a dev build is unknown, not new: the marker may speak
  assert.equal(h.nudge.warning(d).version, null);
});

test("cutoffItems: my own version warns only with a hosted pair", () => {
  const h = harness({ mine: "0.25.2" });
  const args = (pairs) => ({ notice: () => NOTICE, now: () => DAY - 1, mine: () => "0.25.2", update: () => {}, pairs: () => pairs, upgrade: h.nudge });
  assert.equal(cutoffItems(args([fakePair("F", { hosted: false })])).length, 0);
  assert.equal(cutoffItems(args([])).length, 0);
  assert.equal(cutoffItems(args([fakePair("F", { hosted: false }), fakePair("H", { app: null })]))[0].key, "self");
});

test("marker polling: asks only for hosted pairs whose TA's version is unknown / low, keeps the last value when a read fails", async () => {
  const h = harness();
  let answers = [{ lulu: null, lumei: 5 }], calls = 0;
  const mk = (id, opts) => Object.assign(fakePair(id, opts), { channel: { oldClientSeenAt: async () => { calls++; return answers[0]; } } });
  const unknown = mk("U", { app: null }), fine = mk("F", { app: "0.33.1" }), own = mk("O", { app: null, hosted: false });
  const c = createCutoff({ el: null, store: { get: () => null, set() {}, remove() {} }, fetchFn: async () => ({ status: 404 }), base: () => "http://x",
    list: () => [unknown, fine, own], mine: () => "0.33.1", update() {}, now: () => DAY - 1, setTimer: () => 0, banner: { set() {} } });
  c.attach(h.nudge);
  c.notice.notice = () => NOTICE;
  await c.pollOld();
  assert.equal(calls, 1, "only the pair with an unknown version is asked");
  assert.deepEqual(unknown.st.oldSeen, { lulu: null, lumei: 5 });
  answers = [undefined];
  await c.pollOld();
  assert.deepEqual(unknown.st.oldSeen, { lulu: null, lumei: 5 }, "a failed read keeps the last value");
  assert.equal(fine.st.oldSeen, undefined);
});
