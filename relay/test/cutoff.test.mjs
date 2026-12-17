// 停用旧版本 (relay/core/cutoff.js): the switch REJECT_OLD_CLIENTS is OFF by default and then nothing changes; when on, a
// positively identified ≤ 0.25 client gets 403 (REST, SSE, socket upgrade), and nobody else does. /notice.json is public.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/index.js";
import { isCutoffClient, cutoffOn, noticeBody, MIN_VERSION, CUTOFF_DATE, MAC_OLD_BUILD_MAX, OldMarker, oldSeatOf } from "../core/cutoff.js";
import { oldMarks } from "../worker/src/isolate.js";
import { createRelay, SqlStore } from "../core/relay.js";
import { sqliteAdapter } from "../node/server.mjs";

const RID = "a".repeat(32);
const UA = (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/${v} Chrome/140.0.7339.133 Electron/38.2.0 Safari/537.36`;
const MAC = (b) => `LuluPet/${b} CFNetwork/1568.100.1 Darwin/24.0.0`;
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function setup(envExtra = {}) {
  const seen = [];
  const env = {
    RELAY_MODE: "hosted", ...envExtra,
    PAIRS: { idFromName: (n) => n, get: () => ({ fetch: async (req) => { seen.push(`${req.method} ${new URL(req.url).pathname}`); (seen.hdrs ??= []).push(req.headers.get("x-relay-old")); return new Response("null", { status: 200, headers: { "content-type": "application/json" } }); } }) },
  };
  const call = (method, path, headers = {}) => worker.fetch(new Request(`https://relay.test${path}`, { method, headers }), env, { waitUntil() {} });
  return { env, seen, call };
}

test("cutoff: which labels are ≤ 0.25 (and only those)", () => {
  for (const l of ["windows 0.25.2", "windows 0.25.0", "linux 0.24.1", "windows 0.18.0", "mac 0.25.1", "mac b100", "mac b300", `mac b${MAC_OLD_BUILD_MAX}`]) assert.equal(isCutoffClient(l), true, l);
  for (const l of ["windows 0.26.0", "windows 0.26.1", "windows 0.33.1", "linux 1.0.0", "mac 0.26.0", "mac 0.29.1", `mac b${MAC_OLD_BUILD_MAX + 1}`, "mac b429", "mac b671",
    "mac b1", "mac b99", "mac dev", "web", "web mobile", "android app", "ios app", "web 0.29.1", "bot", "script curl", "unknown", "unknown empty", "", null, undefined]) assert.equal(isCutoffClient(l), false, String(l));
});

test("cutoff: the switch is off unless explicitly on", () => {
  for (const v of ["1", "on", "ON", "true", "True", " 1 "]) assert.equal(cutoffOn({ REJECT_OLD_CLIENTS: v }), true, v);
  for (const v of [undefined, "", "0", "off", "false", "yes", "2", "junk"]) assert.equal(cutoffOn({ REJECT_OLD_CLIENTS: v }), false, String(v));
  assert.equal(cutoffOn({}), false);
  assert.equal(cutoffOn(undefined), false);
});

test("cutoff OFF (the default): every client, old or new, is served exactly as before", async () => {
  const { call, seen } = setup();
  for (const ua of [UA("0.25.2"), UA("0.30.2"), MAC(300), MAC(600), CHROME, ""]) {
    const r = await call("GET", `/pairs/${RID}/presence.json`, { "user-agent": ua });
    assert.equal(r.status, 200, ua);
  }
  assert.equal(seen.length, 6);
  const off = setup({ REJECT_OLD_CLIENTS: "0" });
  assert.equal((await off.call("GET", `/pairs/${RID}/presence.json`, { "user-agent": UA("0.25.2") })).status, 200);
});

test("cutoff ON: ≤ 0.25 gets 403 on REST, SSE and a socket upgrade, without reaching the Durable Object", async () => {
  const { call, seen } = setup({ REJECT_OLD_CLIENTS: "1" });
  for (const ua of [UA("0.25.2"), UA("0.24.0"), MAC(300)]) {
    for (const [method, path, h] of [["GET", `/pairs/${RID}/presence.json`, {}], ["PUT", `/pairs/${RID}/presence/lulu.json`, {}],
      ["GET", `/pairs/${RID}/messages.json`, { accept: "text/event-stream" }], ["GET", `/pairs/${RID}/ws`, { upgrade: "websocket" }],
      ["GET", `/groups/${RID}/presence.json`, {}], ["PATCH", `/pairs/${RID}/tools/lulu.json`, {}]]) {
      const r = await call(method, path, { "user-agent": ua, ...h });
      assert.equal(r.status, 403, `${ua} ${method} ${path}`);
      assert.match(r.headers.get("content-type"), /json/);
      assert.equal(r.headers.get("access-control-allow-origin"), "*");
    }
  }
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(seen.every((x) => /^POST \/(pairs|groups)\/a+\/oldclient\.json$/.test(x)), `only the internal room mark reaches the object: ${seen}`);
});

test("cutoff ON: new, web, unknown and unidentifiable clients are served; the client's own tag wins over the User-Agent", async () => {
  const { call, seen } = setup({ REJECT_OLD_CLIENTS: "1" });
  const ok = [UA("0.26.0"), UA("0.33.1"), MAC(429), MAC(671), MAC(1), MAC(50), CHROME, "", "curl/8.4.0", "Dalvik/2.1.0"];
  for (const ua of ok) assert.equal((await call("GET", `/pairs/${RID}/presence.json`, { "user-agent": ua })).status, 200, ua);
  // a tag says the client is new even when the UA looks old, and the other way round
  assert.equal((await call("GET", `/pairs/${RID}/presence.json`, { "user-agent": MAC(300), "x-lulupet-client": "mac/0.33.1" })).status, 200);
  assert.equal((await call("GET", `/pairs/${RID}/presence.json`, { "user-agent": UA("0.30.0"), "x-lulupet-client": "windows/0.25.0" })).status, 403);
  assert.equal(seen.length, ok.length + 1);
});

test("cutoff ON: health, notice, preflight, feedback and stats are never touched", async () => {
  const { call } = setup({ REJECT_OLD_CLIENTS: "1" });
  const old = { "user-agent": UA("0.25.2") };
  assert.equal((await call("GET", "/_relay/health", old)).status, 200);
  assert.equal((await call("GET", "/", old)).status, 200);
  assert.equal((await call("GET", "/notice.json", old)).status, 200);
  assert.equal((await call("OPTIONS", `/pairs/${RID}/presence.json`, old)).status, 204);
  // statistics / feedback are off here (no binding): their ordinary 404, not the cutoff's 403
  assert.equal((await call("POST", "/_relay/feedback", old)).status, 404);
  assert.equal((await call("GET", "/_relay/stats", old)).status, 404);
});

test("notice.json: public, cacheable, same with the switch on or off; the date can move without a code change", async () => {
  const off = setup(), on = setup({ REJECT_OLD_CLIENTS: "1" });
  const a = await off.call("GET", "/notice.json", { "user-agent": CHROME });
  assert.equal(a.status, 200);
  assert.equal(a.headers.get("access-control-allow-origin"), "*");
  assert.match(a.headers.get("cache-control"), /public, max-age=\d+/);
  assert.deepEqual(await a.json(), { minVersion: "0.26.0", cutoff: "2026-12-28", enforced: false });
  assert.deepEqual(await (await on.call("GET", "/notice.json")).json(), { minVersion: "0.26.0", cutoff: "2026-12-28", enforced: true });
  assert.equal(MIN_VERSION, "0.26.0");
  assert.equal(CUTOFF_DATE, "2026-12-28");
  assert.equal(noticeBody({ CUTOFF_DATE: "2027-01-05" }).cutoff, "2027-01-05");
  assert.equal(noticeBody({ CUTOFF_DATE: "junk" }).cutoff, "2026-12-28");
  assert.equal((await off.call("POST", "/notice.json")).status, 404);
  assert.equal(off.seen.length, 0);
});

test("old-client marker: only a ≤ 0.25 client's WRITE to its own seat marks that seat (switch OFF); reads, streams, groups, new clients and spoofed headers mark nothing", async () => {
  const { call, seen } = setup();
  const old = { "user-agent": UA("0.25.2") };
  await call("PUT", `/pairs/${RID}/presence/lulu.json`, old);                       // the heartbeat
  await call("PATCH", `/pairs/${RID}/tools/lumei/eyedrops.json`, { "user-agent": MAC(300) });   // an old Mac on the other seat
  await call("GET", `/pairs/${RID}/presence/lumei.json`, old);                       // it READS the partner's seat: says nothing about its own
  await call("GET", `/pairs/${RID}/messages.json`, { "user-agent": MAC(300), accept: "text/event-stream", upgrade: "websocket" });
  await call("PUT", `/pairs/${RID}/messages/k1.json`, old);                          // a message: no seat in the path
  await call("PUT", `/groups/${RID}/presence/s1.json`, old);                         // groups mark nothing
  await call("PUT", `/pairs/${RID}/presence/lulu.json`, { "user-agent": UA("0.33.1") });
  await call("PUT", `/pairs/${RID}/presence/lulu.json`, { "user-agent": UA("0.33.1"), "x-relay-old": "lulu", "x-relay-mark": "1" });
  await call("PUT", `/pairs/${RID}/presence/lulu.json`, { "user-agent": CHROME });
  assert.deepEqual(seen.hdrs, ["lulu", "lumei", null, null, null, null, null, null, null]);
});

test("old-client marker, switch ON: the 403 renews the seat's mark from the Worker, at most once an hour per room and seat; a made-up id costs nothing", async (t) => {
  oldMarks.clear();
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const { call, seen } = setup({ REJECT_OLD_CLIENTS: "1" });
  for (let i = 0; i < 5; i++) assert.equal((await call("PUT", `/pairs/${RID}/presence/lulu.json`, { "user-agent": UA("0.25.2") })).status, 403);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([...seen], [`POST /pairs/${RID}/oldclient.json`], "one internal mark, not five requests");
  assert.equal(seen.hdrs[0], "lulu");
  await call("PUT", `/pairs/${RID}/presence/lumei.json`, { "user-agent": UA("0.25.2") });   // the other seat: its own mark
  await call("GET", `/pairs/${RID}/presence/lulu.json`, { "user-agent": UA("0.25.2") });    // a read: nothing
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(seen.length, 2);
  now += 3_600_001;
  await call("PUT", `/pairs/${RID}/presence/lulu.json`, { "user-agent": UA("0.25.2") });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(seen.length, 3, "an hour later it is renewed");
  await call("PUT", `/pairs/${RID}/presence/lulu.json`, { "user-agent": UA("0.33.1") });
  assert.equal(seen.length, 4, "a new client is served as usual");
  const before = seen.length;
  for (const bad of ["zz1", "A".repeat(32), "short"]) {
    assert.equal((await call("PUT", `/pairs/${bad}/presence/lulu.json`, { "user-agent": UA("0.25.2") })).status, 404, bad);
  }
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(seen.length, before, "an invalid id never reaches (or creates) a Durable Object");
  oldMarks.clear();
});

test("OldMarker: memory at once, storage at most once an hour, read lazily; per seat; a restarted object reads the persisted values", async () => {
  let t = 1000, writes = [], loads = 0;
  const m = new OldMarker({ now: () => t, save: (v) => writes.push(v), load: async () => { loads++; return { lulu: 500, lumei: null }; } });
  assert.equal(loads, 0, "nothing is read until needed");
  assert.deepEqual(await m.seen(), { lulu: 500, lumei: null });
  assert.equal(loads, 1);
  t = 4_000_000; await m.mark("lumei"); assert.deepEqual(writes, [{ lulu: 500, lumei: 4_000_000 }], "the other seat's stored value is kept");
  t += 60_000; await m.mark("lumei"); t += 60_000; await m.mark("lulu");
  assert.equal(writes.length, 1, "no further write within the hour");
  assert.deepEqual(await m.seen(), { lulu: t, lumei: t - 60_000 }, "memory is exact");
  await m.mark("nobody"); assert.equal(loads, 1);
  t += 3_600_000; await m.mark("lulu"); assert.equal(writes.length, 2);
  assert.deepEqual(await new OldMarker().seen(), { lulu: null, lumei: null });
  const broken = new OldMarker({ now: () => 5, save: () => { throw new Error("quota"); }, load: async () => { throw new Error("x"); } });
  await broken.mark("lulu"); assert.equal((await broken.seen()).lulu, 5);
  assert.deepEqual([oldSeatOf("pairs", "PUT", ["presence", "lulu"]), oldSeatOf("pairs", "PATCH", ["tools", "lumei", "x"]), oldSeatOf("pairs", "GET", ["presence", "lulu"]),
    oldSeatOf("groups", "PUT", ["presence", "lulu"]), oldSeatOf("pairs", "PUT", ["messages", "lulu"]), oldSeatOf("pairs", "PUT", ["presence", "bob"]), oldSeatOf("pairs", "PUT", [])],
    ["lulu", "lumei", null, null, null, null, null]);
});

test("room read: GET <pair>/oldclient.json answers {oldClientSeenAt: {lulu, lumei}}; without the hook, or in a group, it is an ordinary unknown path", async () => {
  let seen = { lulu: null, lumei: null };
  const mk = (extra) => createRelay({ store: new SqlStore(sqliteAdapter()), mode: "hosted", ...extra });
  const relay = mk({ oldClientSeenAt: async () => seen });
  const get = async (r, p = `/pairs/${RID}/oldclient.json`) => r.fetch(new Request(`http://r${p}`));
  let res = await get(relay);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { oldClientSeenAt: { lulu: null, lumei: null } });
  seen = { lulu: 1234, lumei: null };
  assert.deepEqual(await (await get(relay)).json(), { oldClientSeenAt: { lulu: 1234, lumei: null } });
  assert.notEqual((await get(mk({}))).status, 200);
  assert.notEqual((await get(relay, `/groups/${RID}/oldclient.json`)).status, 200);
  assert.notEqual((await relay.fetch(new Request(`http://r/pairs/${RID}/oldclient.json`, { method: "PUT", body: "1" }))).status, 200, "never writable");
});

test("old-client marker with the edge cache: a cached tools read skips the object, but the same client's heartbeat write still marks its seat", async (t) => {
  const m = new Map();
  globalThis.caches = { default: {
    match: async (k) => { const e = m.get(String(k)); return e ? new Response(e.body.slice(0), { status: e.status, headers: e.headers }) : undefined; },
    put: async (k, r) => { m.set(String(k), { body: await r.arrayBuffer(), status: r.status, headers: Object.fromEntries(r.headers) }); },
  } };
  t.after(() => { delete globalThis.caches; });
  const { call, seen } = setup();
  const old = { "user-agent": UA("0.25.2") };
  await call("GET", `/pairs/${RID}/tools/lulu/eyedrops.json`, old);   // miss → object (a read: no mark)
  await new Promise((r) => setTimeout(r, 5));
  const n = seen.length;
  await call("GET", `/pairs/${RID}/tools/lulu/eyedrops.json`, old);   // hit → no object request
  assert.equal(seen.length, n, "served from the edge cache");
  await call("PUT", `/pairs/${RID}/presence/lumei.json`, old);   // the heartbeat every ≤ 0.25 client writes
  assert.equal(seen.hdrs.at(-1), "lumei", "a write always reaches the object, marked with its seat");
});
