// 停用旧版本 on the 叫 TA 升级 module and the red strip: which pairs warn (hosted only, `app` below the minimum), the notice
// once per (TA version, phase), the ping, multi-pair names, my own version. `now` is injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpgradeNudge, todoDetail, CUTOFF_NOTICED_KEY, SENT_KEY } from "../js/ui/upgrade-nudge.js";
import { cutoffItems, createCutoff } from "../js/ui/cutoff-banner.js";
import { parseNotice } from "../js/core/cutoff.js";

const NOTICE = parseNotice({ minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false });
const ON = { ...NOTICE, enforced: true };   // the relay's switch
const DAY = Date.parse("2026-12-29T00:00:00+08:00");
function fakePair(id, { app = "0.25.0", online = true, hosted = true, data = {} } = {}) {
  return {
    id, config: hosted ? { server: "hosted", seat: "lulu" } : { databaseURL: "https://x" }, name: () => "小" + id,
    st: { partner: app == null ? { lastSeen: 1 } : { lastSeen: 1, app }, online },
    store: { get: (k, f = null) => (k in data ? data[k] : f), set: (k, v) => { data[k] = v; } }, data,
  };
}
function harness({ mine = "0.33.1", now = DAY - 86_400_000, notice = NOTICE, answer = null, copyFails = false } = {}) {
  const clock = { now };
  const shown = [], sent = [], copied = [], toasts = [];
  const nudge = createUpgradeNudge({
    mine: () => mine,
    show: (n) => { shown.push(n); n.onShown(); return Promise.resolve(answer); },
    send: (partial, pair) => sent.push({ partial, pair: pair.id }),
    cutoff: () => ({ notice, now: () => clock.now }),
    copy: async (words) => { if (copyFails) throw new Error("no clipboard"); copied.push(words); },
    toast: (t) => toasts.push(t),
  });
  return { nudge, shown, sent, clock, copied, toasts };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const SOON_TEXT = "你的噜噜太旧啦，12 月 29 日起连不上～\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在";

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
  assert.equal(h.shown[1].line, "TA 的噜噜版本太旧，随时会连不上，叫 TA 更新吧");
  h.nudge.check(a);
  await tick();
  assert.equal(h.shown.length, 2);
  // before the day, a TA who is offline gets no bubble (the strip still shows)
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

test("the notice's button pings a stopped TA with the date and the address, plus upgradeTo; once per my version", async () => {
  const h = harness({ answer: 0 });
  const a = fakePair("A");
  h.nudge.check(a);
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].partial.text, SOON_TEXT);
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
  assert.deepEqual(after.map((i) => i.text), ["当前版本即将停用：随时会无法连接，请尽快更新", "TA 的噜噜版本太旧，随时会连不上，叫 TA 更新吧"]);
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
  assert.equal(h.nudge.warning(a).line, "TA 的噜噜版本可能太旧，12 月 29 日起将无法连接，叫 TA 更新吧");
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

test("a partner who is not on a stopped version still gets the usual text", async () => {
  const h = harness({ answer: 0 });
  h.nudge.check(fakePair("A", { app: "0.30.0" }));
  h.nudge.ping(fakePair("H", { app: "0.24.0", hosted: false }));
  await tick();
  assert.deepEqual(h.sent.map((x) => x.partial.text), ["我升级到 v0.33.1 啦，你也更新一下吧～", "我升级到 v0.33.1 啦，你也更新一下吧～"]);
});

const flush = async () => { await tick(); await tick(); };
const strip = (h, pair, now = DAY - 1) => cutoffItems({ notice: () => NOTICE, now: () => now, mine: () => "0.33.1", update: () => {}, pairs: () => [pair], upgrade: h.nudge });

test("the day has passed but the switch is off: old apps still receive, so 📣 sends and copy is offered too", async () => {
  const h = harness({ now: DAY + 1000 });
  const a = fakePair("A");
  const [line] = strip(h, a);
  assert.equal(line.button.title, "📣 叫 TA 升级");
  assert.deepEqual(line.links.map((l) => l.title), ["复制提醒给 TA", "复制下载地址"]);
  await line.links[0].run(); await line.links[1].run();
  const due = "你的噜噜太旧啦，随时会连不上～\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在";
  assert.deepEqual(h.copied, [due, "app.richzlulupet.com/download"]);
  line.button.run();
  assert.deepEqual(h.sent.map((x) => x.partial.text), [due]);
});

test("switch on: nothing new to send; the notice (also with TA offline), the strip and 待设置 copy the sentence", async () => {
  const h = harness({ answer: 0, now: DAY, notice: ON });
  const a = fakePair("A", { online: false });
  h.nudge.check(a);
  await flush();
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].button, "复制提醒给 TA");
  const over = "你的噜噜太旧啦，现在连不上了～\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在";
  assert.deepEqual(h.copied, [over]);
  assert.equal(h.nudge.ping(a), false);
  assert.deepEqual(h.nudge.status(a), { version: "0.25.0", state: "copy", cutoff: "TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息" }, "also with TA offline");
  assert.deepEqual(h.sent, []);
  const [line] = strip(h, a, DAY);
  assert.equal(line.button.title, "复制提醒给 TA");
  assert.deepEqual(line.links.map((l) => l.title), ["复制下载地址"]);
});

test("TA without `app`, only the relay's marker (could be 0.26–0.32 by now): 📣 is never refused, copy too, offline as well", async () => {
  const h = harness({ now: DAY, notice: ON, answer: 0 });
  const a = fakePair("A", { app: null, online: false });
  a.st.oldSeen = { lulu: null, lumei: DAY - 60_000 };
  assert.equal(h.nudge.status(a).state, "ready");
  const [line] = strip(h, a, DAY);
  assert.equal(line.button.title, "📣 叫 TA 升级");
  assert.deepEqual(line.links.map((l) => l.title), ["复制提醒给 TA", "复制下载地址"]);
  h.nudge.check(a);
  await flush();
  assert.equal(h.shown[0].button, "📣 叫 TA 升级");
  assert.deepEqual(h.sent.map((x) => x.partial.text), ["你的噜噜要是还是旧版，记得更新哦～\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在"]);
  assert.deepEqual(h.toasts, ["发出去了，TA 要是还是旧版，更新后才能收到"]);
});

test("a bubble left open does what its button says, even after the switch or TA's update", async () => {
  const clock = { notice: NOTICE };
  const answers = [], shown = [], sent = [], copied = [], toasts = [];
  const nudge = createUpgradeNudge({
    mine: () => "0.33.1", show: (n) => { shown.push(n); n.onShown(); return new Promise((r) => answers.push(r)); },
    send: (partial) => sent.push(partial.text), cutoff: () => ({ notice: clock.notice, now: () => DAY - 1 }),
    copy: async (w) => { copied.push(w); }, toast: (t) => toasts.push(t),
  });
  const a = fakePair("A"), b = fakePair("B");
  nudge.check(a); nudge.check(b);
  clock.notice = ON; a.st.online = false;
  b.st.partner = { app: "0.33.1" };
  answers.forEach((r) => r(0));
  await flush();
  assert.equal(shown[0].button, "📣 叫 TA 升级");
  assert.equal(sent.length, 1, "A: 📣 still sends");
  assert.deepEqual(copied, []);
  assert.deepEqual(toasts, ["发出去了，TA 更新后才能收到", "TA 已经更新啦，不用发了"]);
});

test("the minute re-check brings back a notice held by 勿扰 and catches a TA already offline; re-reads the notice near the day", async () => {
  let quiet = true, fetches = 0;
  const shown = [];
  const up = createUpgradeNudge({ mine: () => "0.33.1", show: (n) => { shown.push(n); n.onShown(); return Promise.resolve(null); }, send: () => {},
    quiet: () => quiet, cutoff: () => ({ notice: ON, now: () => DAY }) });
  const a = fakePair("A", { online: false });
  const c = createCutoff({ el: null, store: { get: () => null, set() {}, remove() {} }, fetchFn: async () => { fetches++; return { status: 503 }; }, base: () => "http://127.0.0.1:9",
    list: () => [a], mine: () => "0.33.1", update() {}, now: () => DAY, setTimer: () => 0, banner: { set() {} } });
  c.attach(up);
  c.recheck();
  assert.equal(shown.length, 0);
  quiet = false;
  c.recheck();
  assert.equal(shown.length, 1);
  c.notice.notice = () => NOTICE;
  await c.freshen();
  assert.equal(fetches, 1, "an old partner and no switch seen yet: read again");
  c.notice.notice = () => ON;
  await c.freshen();
  c.notice.notice = () => NOTICE;
  a.st.partner = { app: "0.33.1" };
  await c.freshen();
  assert.equal(fetches, 1, "switch seen, or no old partner: no extra reads");
});

test("复制下载地址 is on the partner line before the day too, not on my own line; a refused clipboard shows the address", async () => {
  const h = harness({ mine: "0.25.2", copyFails: true });
  const items = cutoffItems({ notice: () => NOTICE, now: () => DAY - 1, mine: () => "0.25.2", update: () => {}, pairs: () => [fakePair("A", { online: false })], upgrade: h.nudge });
  assert.equal(items[0].links, undefined);
  assert.equal(items[1].button, null);
  await items[1].links[1].run();
  assert.equal(h.toasts.at(-1), "复制不了，请手动记下：app.richzlulupet.com/download");
});

test("a notice that arrives after TA's presence puts the cutoff notice beside the pet at once", async () => {
  const shown = [];
  const up = createUpgradeNudge({ mine: () => "0.33.1", show: (n) => { shown.push(n); n.onShown(); return Promise.resolve(null); }, send: () => {},
    cutoff: () => c.source() });
  const c = createCutoff({ el: null, store: { get: () => null, set() {}, remove() {} }, base: () => "http://x",
    fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false }) }),
    list: () => [fakePair("A")], mine: () => "0.33.1", update() {}, now: () => DAY - 1, setTimer: () => 0, banner: { set() {} } });
  c.attach(up);
  await c.notice.refresh();
  assert.equal(shown.length, 1);
  assert.match(shown[0].line, /版本太旧/);
});

test("待设置's row says TA will lose the connection, before the day and after it", () => {
  for (const [now, words] of [[DAY - 1, "起将无法连接"], [DAY + 1, "随时会连不上"]]) {
    const h = harness({ now });
    const detail = todoDetail(h.nudge.status(fakePair("A")));
    assert.ok(detail.includes(words), detail);
  }
});
