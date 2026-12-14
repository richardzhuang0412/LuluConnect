// 叫 TA 升级 on the web: core/upgrade.js (port of LuluCore AppVersion / UpgradeNudge / UpgradePing) and the per-pair
// nudge in ui/upgrade-nudge.js (once per TA version per pair, ping once per my version per pair).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as U from "../js/core/upgrade.js";
import { partnerTooOld } from "../js/core/hosted.js";
import { createUpgradeNudge, NOTICED_KEY, SENT_KEY } from "../js/ui/upgrade-nudge.js";
import { encodePayload, decodeChild, textMsg } from "../js/core/message.js";

test("parseAppVersion: Mac AppVersion, plus 0.0.0 as unknown", () => {
  assert.deepEqual(U.parseAppVersion("0.11.2"), [0, 11, 2]);
  assert.deepEqual(U.parseAppVersion("0.12"), [0, 12, 0]);
  assert.deepEqual(U.parseAppVersion("v0.25.1"), [0, 25, 1]);
  assert.deepEqual(U.parseAppVersion(" 1 "), [1, 0, 0]);
  for (const bad of [null, undefined, 25, "", "junk", "mac b412", "mac 0.25.0", "windows-0.29.1", "0.0.0-dev", "0.32.0-beta",
    "1.2.3.4", "1..2", "-1.0.0", "0.0.0", "0", "v", "web"]) {
    assert.equal(U.parseAppVersion(bad), null, String(bad));
  }
});

test("partnerOlder (UpgradeNudge.evaluate's partnerOlder): unknown on either side never nudges", () => {
  assert.equal(U.partnerOlder("0.32.0", "0.25.0"), "0.25.0");
  assert.equal(U.partnerOlder("0.32.0", "v0.25"), "0.25.0");
  assert.equal(U.partnerOlder("0.32.0", "0.32.0"), null, "same");
  assert.equal(U.partnerOlder("0.32.0", "0.33.0"), null, "TA newer");
  assert.equal(U.partnerOlder("0.32.0", "0.32.10"), null, "compared as numbers, not strings");
  assert.equal(U.partnerOlder("0.32.10", "0.32.9"), "0.32.9");
  assert.equal(U.partnerOlder("0.32.0", undefined), null, "web / Windows / Linux / Android write no app");
  assert.equal(U.partnerOlder("0.32.0", "mac b412"), null);
  assert.equal(U.partnerOlder("0.32.0", "0.0.0"), null, "TA's dev build");
  assert.equal(U.partnerOlder("0.0.0-dev", "0.25.0"), null, "my dev build (web/version.json in the repo)");
  assert.equal(U.partnerOlder("0.0.0", "0.25.0"), null);
  assert.equal(U.partnerOlder(null, "0.25.0"), null, "version.json not loaded yet");
});

test("canPing / alreadySent (UpgradePing): once per my version; my upgrade re-arms it", () => {
  assert.equal(U.canPing("0.32.0", "0.25.0", null), true);
  assert.equal(U.canPing("0.32.0", "0.25.0", "0.32.0"), false);
  assert.equal(U.canPing("0.32.0", "0.25.0", "0.31.0"), true, "pinged from an older version of mine");
  assert.equal(U.canPing("0.32.0", "0.25.0", "garbage"), true);
  assert.equal(U.canPing("0.32.0", "0.32.0", null), false);
  assert.equal(U.canPing("0.32.0", null, null), false);
  assert.equal(U.alreadySent("0.32.0", "0.32.0"), true);
  assert.equal(U.alreadySent(null, "0.32.0"), false);
});

test("shouldNotice: online, older, pingable, once per TA version", () => {
  const base = { mine: "0.32.0", partner: "0.25.0", online: true, noticed: null, sent: null };
  assert.equal(U.shouldNotice(base), true);
  assert.equal(U.shouldNotice({ ...base, online: false }), false, "only while TA is online (Mac: partnerOnline)");
  assert.equal(U.shouldNotice({ ...base, noticed: "0.25.0" }), false, "already shown for this TA version");
  assert.equal(U.shouldNotice({ ...base, noticed: "0.25" }), false);
  assert.equal(U.shouldNotice({ ...base, partner: "0.27.0", noticed: "0.25.0" }), true, "TA moved to another old version");
  assert.equal(U.shouldNotice({ ...base, noticed: "junk" }), true);
  assert.equal(U.shouldNotice({ ...base, sent: "0.32.0" }), false, "already pinged from this version: no notice either");
  assert.equal(U.shouldNotice({ ...base, partner: "0.32.0" }), false);
  assert.equal(U.shouldNotice({ ...base, mine: "0.0.0-dev" }), false);
});

test("the ping is the Mac's wire form: a text with the Mac's words + upgradeTo, round-trips through the codec", () => {
  const p = U.pingPartial("0.32.0");
  assert.equal(p.kind, "text");
  assert.equal(p.text, "我升级到 v0.32.0 啦，你也更新一下吧～");
  assert.deepEqual(p.extra, { upgradeTo: "0.32.0" });
  assert.equal(U.pingPartial("0.0.0-dev"), null);
  assert.equal(U.pingPartial(null), null);
  const msg = textMsg(p.text, { from: "lulu" }, 1_700_000_000_000);
  msg.extra = { ...p.extra };
  const wire = encodePayload(msg);
  assert.equal(wire.kind, "text");
  assert.equal(wire.upgradeTo, "0.32.0");
  const back = decodeChild("k1", wire, 1_700_000_000_000);
  assert.equal(back.text, p.text);
  assert.deepEqual(back.extra, { upgradeTo: "0.32.0" }, "older web clients keep it in extra, like the Mac");
});

test("hosted partnerTooOld: Mac parity, an unparseable app never warns", () => {
  assert.equal(partnerTooOld({ app: "0.22.1" }), true);
  assert.equal(partnerTooOld({ app: "0.23.0" }), false);
  assert.equal(partnerTooOld({ app: "mac b412" }), false);
  assert.equal(partnerTooOld({ app: "junk" }), false);
  assert.equal(partnerTooOld({ app: "0.0.0" }), false);
  assert.equal(partnerTooOld({ app: "" }), false);
});

// ---- ui/upgrade-nudge.js with fake pairs ------------------------------------------------------------------------
function fakePair(id, { app = "0.25.0", online = true, hosted = false, data = {} } = {}) {
  return {
    id, config: hosted ? { server: "hosted" } : { databaseURL: "https://x" }, name: () => "噜妹" + id,
    st: { partner: app == null ? { lastSeen: 1 } : { lastSeen: 1, app }, online },
    store: { get: (k, f = null) => (k in data ? data[k] : f), set: (k, v) => { data[k] = v; } },
    data,
  };
}
function harness({ mine = "0.32.0", answer = null, quiet = false } = {}) {
  const shown = [], sent = [], toasts = [];
  const nudge = createUpgradeNudge({
    mine: () => mine,
    show: (n) => { shown.push(n); n.onShown(); return Promise.resolve(answer); },
    send: (partial, pair) => sent.push({ partial, pair: pair.id }),
    quiet: () => quiet,
    toast: (t) => toasts.push(t),
  });
  return { nudge, shown, sent, toasts };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("nudge: once per TA version per pair; each pair separately; persisted per pair", async () => {
  const h = harness();
  const a = fakePair("A"), b = fakePair("B", { app: "0.24.1" });
  h.nudge.check(a); h.nudge.check(a); h.nudge.check(b); h.nudge.check(b);
  await tick();
  assert.deepEqual(h.shown.map((n) => [n.pair.id, n.version]), [["A", "0.25.0"], ["B", "0.24.1"]]);
  assert.equal(h.shown[0].line, "噜妹A还在用 v0.25.0，叫 TA 升级一下吧～");
  assert.equal(a.data[NOTICED_KEY], "0.25.0");
  assert.equal(b.data[NOTICED_KEY], "0.24.1");
  // "after a reload": a new nudge over the same stored keys shows nothing
  const h2 = harness();
  h2.nudge.check(fakePair("A", { data: a.data }));
  h2.nudge.check(fakePair("B", { app: "0.24.1", data: b.data }));
  assert.equal(h2.shown.length, 0);
  // TA upgrades to another old version: once more
  h2.nudge.check(fakePair("A", { app: "0.27.0", data: a.data }));
  assert.equal(h2.shown.length, 1);
  assert.equal(h.sent.length, 0, "知道啦 / closed: nothing is sent");
});

test("nudge: nothing when unknown, same, newer, offline, hosted-too-old (the relay line says it), or quiet", async () => {
  const h = harness();
  for (const p of [fakePair("1", { app: null }), fakePair("2", { app: "0.32.0" }), fakePair("3", { app: "0.40.0" }),
    fakePair("4", { online: false }), fakePair("5", { app: "0.22.0", hosted: true }), fakePair("6", { app: "mac b412" })]) h.nudge.check(p);
  assert.equal(h.shown.length, 0);
  const dev = harness({ mine: "0.0.0-dev" });
  dev.nudge.check(fakePair("7"));
  assert.equal(dev.shown.length, 0);
  const q = harness({ quiet: true });
  const p = fakePair("8");
  q.nudge.check(p);
  assert.equal(q.shown.length, 0);
  assert.equal(p.data[NOTICED_KEY], undefined, "a deferred notice is not marked as shown");
});

test("nudge: 📣 叫 TA 升级 sends the ping once per my version on that pair", async () => {
  const h = harness({ answer: 0 });
  const a = fakePair("A"), b = fakePair("B");
  h.nudge.check(a);
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].pair, "A");
  assert.deepEqual(h.sent[0].partial, U.pingPartial("0.32.0"));
  assert.equal(a.data[SENT_KEY], "0.32.0");
  assert.deepEqual(h.toasts, ["已经叫 TA 升级啦"]);
  assert.equal(h.nudge.ping(a), false, "not twice from the same version");
  assert.deepEqual(h.nudge.status(a), { version: "0.25.0", state: "sent" });
  assert.deepEqual(h.nudge.status(b), { version: "0.25.0", state: "ready" }, "the other pair is separate");
  assert.equal(h.nudge.status(fakePair("C", { online: false })), null);
  assert.equal(h.nudge.ping(b), true);
  assert.equal(h.sent.length, 2);
});
