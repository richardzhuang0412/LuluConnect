// v0.30.3 edge cache for ≤ 0.25 clients' tools reads (worker/src/edge-cache.js, docs/upgrade-compat.md §42): the Worker
// with a fake Durable Object namespace and a fake per-colo Cache API. A hit never reaches the object; rooms, paths,
// queries never mix; newer clients always reach the object (so they read their own writes); a REST write in the colo
// makes the next old-client read fresh; a write the Worker cannot see (a socket, another colo) is ≤ the window late.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/index.js";
import { EDGE_CACHE_S, EDGE_HOT_S, HOT_PER_MIN, HotTracker, edgeHotWindow, edgeWindow, isOldClient, toolsPath, touchesTools } from "../worker/src/edge-cache.js";
import { collector as workerCollector, hotReads } from "../worker/src/isolate.js";

const RID_A = "a".repeat(32);
const RID_B = "b".repeat(32);
const OLD = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/0.25.2 Chrome/140.0.7339.133 Electron/38.2.0 Safari/537.36";
const NEW = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/0.30.2 Chrome/140.0.7339.133 Electron/38.2.0 Safari/537.36";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "ETag, Retry-After" };

/** The Cache API of one colo: honours max-age against Date.now(). */
class FakeCache {
  constructor() { this.m = new Map(); this.puts = 0; }
  async match(key) {
    const e = this.m.get(String(key));
    if (!e || Date.now() >= e.expires) return undefined;
    return new Response(e.body.slice(0), { status: e.status, headers: { ...e.headers, "cf-cache-status": "HIT" } });
  }
  async put(key, res) {
    this.puts++;
    const age = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 0);
    this.m.set(String(key), { body: await res.arrayBuffer(), status: res.status, headers: Object.fromEntries(res.headers), expires: Date.now() + age * 1000 });
  }
}

/** A pair's Durable Object as a JSON tree in memory (paths only; enough to see what a read returns). */
function fakeRooms() {
  const data = new Map();   // "<rid> <path>" → value
  const seen = [];
  const env = {
    RELAY_MODE: "hosted",
    PAIRS: {
      idFromName: (n) => n,
      get: (rid) => ({
        fetch: async (req) => {
          const u = new URL(req.url);
          const path = u.pathname.replace(/^\/(pairs|groups)\/[^/]+\/?/, "").replace(/\.json$/, "");
          seen.push(`${rid} ${req.method} ${path}${u.search}`);
          if (path === "tools/lulu/broken") return new Response('{"error":"Permission denied"}', { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
          if (req.method === "GET") {
            const v = data.get(`${rid} ${path}`) ?? null;
            const extra = req.headers.get("x-firebase-etag") === "true" ? { ETag: `"e-${JSON.stringify(v).length}"` } : {};
            return new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS, ...extra } });
          }
          const body = req.method === "DELETE" ? null : JSON.parse(await req.text());
          if (path === "") { for (const k of [...data.keys()]) if (k.startsWith(`${rid} `)) data.delete(k); }
          else data.set(`${rid} ${path}`, body);
          return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
        },
      }),
    },
  };
  return { env, seen, data };
}

function setup(t, envExtra = {}) {
  let now = 1_765_000_000_000;
  t.mock.method(Date, "now", () => now);
  const cache = new FakeCache();
  hotReads.m.clear();
  globalThis.caches = { default: cache };
  t.after(() => { delete globalThis.caches; });
  const rooms = fakeRooms();
  const env = { ...rooms.env, ...envExtra };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const call = async (method, path, ua, { body, headers = {} } = {}) => {
    const res = await worker.fetch(new Request(`https://relay.test${path}`, { method, body, headers: { "user-agent": ua, ...headers } }), env, ctx);
    await Promise.all(waits.splice(0));
    return res;
  };
  return { cache, rooms, call, advance: (ms) => { now += ms; }, env };
}
const T = (rid, p = "tools/lulu/eyedrops") => `/pairs/${rid}/${p}.json`;

test("edge cache: which clients, paths and writes; the window", () => {
  assert.equal(EDGE_CACHE_S, 60);
  assert.equal(edgeWindow({}), 60);
  assert.equal(edgeWindow({ EDGE_CACHE_S: "0" }), 0, "0 = off");
  assert.equal(edgeWindow({ EDGE_CACHE_S: "30" }), 30);
  assert.equal(edgeWindow({ EDGE_CACHE_S: "600" }), 120, "never more than two minutes");
  assert.equal(edgeWindow({ EDGE_CACHE_S: "junk" }), 0);
  for (const l of ["windows 0.25.2", "windows 0.25.0", "linux 0.24.1", "windows 0.18.0"]) assert.equal(isOldClient(l), true, l);
  for (const l of ["windows 0.26.0", "windows 0.30.2", "linux 1.0.0", "mac b1234", "web", "web 0.25.0", "android app", "unknown", "", null]) assert.equal(isOldClient(l), false, String(l));
  assert.equal(toolsPath("pairs", ["tools", "lulu"]), true);
  assert.equal(toolsPath("groups", ["tools", "lulu"]), false, "groups have no tools");
  assert.equal(toolsPath("pairs", ["presence"]), false);
  assert.equal(touchesTools("pairs", []), true, "a write of the whole pair");
  assert.equal(touchesTools("pairs", ["tools", "lumei", "eyedrops"]), true);
  assert.equal(touchesTools("pairs", ["messages", "k"]), false);
});

test("edge cache: an old client's repeated read is answered without the Durable Object, byte and header for byte", async (t) => {
  const { rooms, call, advance } = setup(t);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { n: "AAAA", c: "sealed-ciphertext" });
  const first = await call("GET", T(RID_A), OLD, { headers: { "X-Firebase-ETag": "true" } });
  const firstBody = await first.text();
  assert.equal(rooms.seen.length, 1);
  for (let i = 0; i < 7; i++) {
    advance(2_400);   // the 0.25.2 loop: one read every ~2.4 s
    const r = await call("GET", T(RID_A), OLD, { headers: { "X-Firebase-ETag": "true" } });
    assert.equal(r.status, 200);
    assert.equal(await r.text(), firstBody, "the object's answer, unchanged (ciphertext)");
    for (const h of ["content-type", "cache-control", "etag", "access-control-allow-origin", "access-control-expose-headers"]) {
      assert.equal(r.headers.get(h), first.headers.get(h), h);
    }
    assert.equal(r.headers.get("x-relay-edge-at"), null, "no internal header leaks");
    assert.equal(r.headers.get("cf-cache-status"), null);
  }
  assert.equal(rooms.seen.length, 1, "7 reads in 16.8 s: none reached the object");
  advance(EDGE_CACHE_S * 1000);
  hotReads.m.clear();   // the 2.4 s loop above made this device hot (120 s window, own test below); here: the normal window
  await call("GET", T(RID_A), OLD, { headers: { "X-Firebase-ETag": "true" } });
  assert.equal(rooms.seen.length, 2, "after the window: the object again");
  // without X-Firebase-ETag it is another entry (no ETag header in that answer)
  const plain = await call("GET", T(RID_A), OLD);
  assert.equal(plain.headers.get("etag"), null);
  assert.equal(rooms.seen.length, 3);
});

test("edge cache: rooms, paths and queries never share an entry; errors, SSE, groups and other sections are not cached", async (t) => {
  const { rooms, call } = setup(t);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "room A" });
  rooms.data.set(`${RID_B} tools/lulu/eyedrops`, { c: "room B" });
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "room A" });
  assert.deepEqual(await (await call("GET", T(RID_B), OLD)).json(), { c: "room B" }, "same path, other room: never A's entry");
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "room A" });
  assert.deepEqual(await (await call("GET", T(RID_B), OLD)).json(), { c: "room B" });
  assert.equal(rooms.seen.length, 2, "each room cached on its own");
  await call("GET", `${T(RID_A, "tools/lulu/eyedrops/days")}?shallow=true`, OLD);
  await call("GET", T(RID_A, "tools/lulu/eyedrops/days"), OLD);
  assert.equal(rooms.seen.length, 4, "another query is another entry");
  const n = rooms.seen.length;
  for (let i = 0; i < 2; i++) {
    assert.equal((await call("GET", T(RID_A, "tools/lulu/broken"), OLD)).status, 403);
    await call("GET", T(RID_A, "presence"), OLD);
    await call("GET", `/groups/${RID_A}/tools/lulu.json`, OLD);
  }
  assert.equal(rooms.seen.length, n + 6, "a 403, another section and a group always reach the object");
});

test("edge cache: newer clients never get a cached answer — a write then a read is fresh, REST or socket", async (t) => {
  const { rooms, call } = setup(t);
  const tagged = { "X-LuluPet-Client": "mac/0.30.2" };
  await call("GET", T(RID_A), OLD);   // an old client fills the cache
  for (const [ua, headers] of [[NEW, {}], [CHROME, {}], ["LuluPet/2000 CFNetwork/1568 Darwin/24", tagged]]) {
    const v = { c: `from ${ua.slice(0, 12)}` };
    assert.equal((await call("PUT", T(RID_A), ua, { body: JSON.stringify(v), headers })).status, 200);
    assert.deepEqual(await (await call("GET", T(RID_A), ua, { headers })).json(), v, "its own write, at once");
    // a write the Worker never sees (over the client's socket, straight to the object)
    const w = { c: "over the socket" + ua.length };
    rooms.data.set(`${RID_A} tools/lulu/eyedrops`, w);
    assert.deepEqual(await (await call("GET", T(RID_A), ua, { headers })).json(), w, "the socket write too: newer clients always reach the object");
  }
});

test("edge cache: a REST write in this colo makes the next old-client read fresh; a write it cannot see is ≤ the window late", async (t) => {
  const { rooms, call, advance } = setup(t);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v1" });
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "v1" });
  // the old client writes its own check-in (≤ 0.25: REST only), then reads back
  assert.equal((await call("PUT", T(RID_A, "tools/lulu/eyedrops/days/2026-12-13/0930"), OLD, { body: '{"c":"x"}' })).status, 200);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v2" });
  advance(1);
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "v2" }, "read-your-own-write");
  // a newer client writes over REST (falls back from its socket) through this colo: marks the room as well
  advance(1);
  await call("GET", T(RID_A), OLD);   // cached again (v2)
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v3" });
  await call("PATCH", T(RID_A, "tools/lumei"), NEW, { body: '{"x":1}' });
  advance(1);
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "v3" });
  // deleting the whole pair marks it too
  advance(1);
  await call("GET", T(RID_A), OLD);
  await call("DELETE", `/pairs/${RID_A}.json`, NEW);
  advance(1);
  assert.equal(await (await call("GET", T(RID_A), OLD)).json(), null);
  // a write the Worker cannot see (the partner's socket, another colo): the old client is at most the window late
  advance(EDGE_CACHE_S * 1000);   // the null just read is cached too: let it expire
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v4" });
  await call("GET", T(RID_A), OLD);
  const filled = Date.now();
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v5 over a socket" });
  advance(EDGE_CACHE_S * 1000 - 1);
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "v4" }, "still the cached answer just inside the window");
  advance(1);
  assert.equal(Date.now() - filled, EDGE_CACHE_S * 1000);
  assert.deepEqual(await (await call("GET", T(RID_A), OLD)).json(), { c: "v5 over a socket" }, "fresh once the window is over");
});

test("edge cache: a read that started before a write is never stored as fresh", async (t) => {
  const { rooms, env, advance } = setup(t);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "old" });
  // the object answers the read slowly; a write lands (and marks the room) before the read's answer is stored
  const inner = env.PAIRS.get;
  let release;
  env.PAIRS.get = (rid) => {
    const stub = inner(rid);
    return { fetch: async (req) => { const r = await stub.fetch(req); if (req.method === "GET" && !release) await new Promise((ok) => { release = ok; }); return r; } };
  };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const go = (method, ua, body) => worker.fetch(new Request(`https://relay.test${T(RID_A)}`, { method, body, headers: { "user-agent": ua } }), env, ctx);
  const slow = go("GET", OLD);
  await new Promise((r) => setTimeout(r, 5));
  advance(5);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "new" });
  await go("PUT", NEW, '{"c":"new"}');
  release();
  assert.deepEqual(await (await slow).json(), { c: "old" });
  await Promise.all(waits);
  advance(5);
  env.PAIRS.get = inner;
  assert.deepEqual(await (await go("GET", OLD)).json(), { c: "new" }, "the entry from before the write is a miss");
});

test("edge cache: off with EDGE_CACHE_S=0 or without a Cache API; the statistics count hits as 2xxedge", async (t) => {
  const off = setup(t, { EDGE_CACHE_S: "0" });
  await off.call("GET", T(RID_A), OLD);
  await off.call("GET", T(RID_A), OLD);
  assert.equal(off.rooms.seen.length, 2);
  assert.equal(off.cache.puts, 0, "nothing stored, no marks");
  delete globalThis.caches;
  const { rooms, call } = setup(t, { STATS_TOKEN: "tok", STATS_FLUSH_S: "3600", STATS: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response(null, { status: 204 }) }) } });
  workerCollector.take();
  for (let i = 0; i < 3; i++) await call("GET", T(RID_A), OLD);
  await call("GET", T(RID_A), NEW);
  assert.equal(rooms.seen.length, 2);
  const b = workerCollector.take();
  const x = Object.assign({}, ...b.hours.map((h) => h.x));
  assert.equal(x["pairs|windows 0.25.2|rest.r.tools|2xx"], 1);
  assert.equal(x["pairs|windows 0.25.2|rest.r.tools|2xxedge"], 2, "served from the edge cache: still counted");
  assert.equal(x["pairs|windows 0.30.2|rest.r.tools|2xx"], 1);
  const src = Object.values(b.sources)[0];
  assert.deepEqual(src.find(([id]) => id.endsWith("windows 0.25.2")).slice(1), ["windows 0.25.2", 3, { "rest.r.tools": 3 }], "and in the source's volume");
});

test("edge cache v0.35.2: a hot device (> HOT_PER_MIN reads a minute) is answered from entries up to 120 s old; others get 60 s; never a 429", async (t) => {
  assert.equal(EDGE_HOT_S, 120);
  assert.equal(edgeHotWindow({}), 120);
  assert.equal(edgeHotWindow({ EDGE_HOT_S: "30" }), 60, "never below the normal window");
  assert.equal(edgeHotWindow({ EDGE_CACHE_S: "0" }), 0, "off is off");
  const { rooms, call, advance } = setup(t);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v1" });
  const ip = { "cf-connecting-ip": "203.0.113.7" };
  // a healthy old client: one read a minute -> the object about once a window (60 s), not every 20 s
  await call("GET", T(RID_A), OLD, { headers: ip });
  advance(59_000);
  assert.equal((await call("GET", T(RID_A), OLD, { headers: ip })).status, 200);
  assert.equal(rooms.seen.length, 1, "59 s later: still the cached answer");
  advance(1_000);
  await call("GET", T(RID_A), OLD, { headers: ip });
  assert.equal(rooms.seen.length, 2, "60 s: the object again");
  // the runaway loop: every 2.4 s for 10 minutes
  const before = rooms.seen.length;
  let last;
  for (let i = 0; i < 250; i++) { advance(2_400); last = await call("GET", T(RID_A), OLD, { headers: ip }); assert.equal(last.status, 200, "never 429"); }
  const reached = rooms.seen.length - before;
  assert.ok(reached <= 6, `600 s of a 2.4 s loop reached the object ${reached} times (<= 1 per 120 s once hot)`);
  // another device in the same room (other IP) is not hot: 60 s window
  await call("GET", T(RID_A), OLD, { headers: { "cf-connecting-ip": "203.0.113.8" } });
  // a write by the hot device's own colo still shows at once
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v2" });
  await call("PUT", T(RID_A, "tools/lulu/eyedrops/days/2026-12-13/0930"), OLD, { body: '{"c":"x"}', headers: ip });
  advance(1);
  assert.deepEqual(await (await call("GET", T(RID_A), OLD, { headers: ip })).json(), { c: "v2" }, "read-your-own-write, even when hot");
});

test("edge cache v0.35.2: clients >= 0.26, web and unknown are never cached or limited, however fast they read", async (t) => {
  const { rooms, call, advance } = setup(t);
  rooms.data.set(`${RID_A} tools/lulu/eyedrops`, { c: "v1" });
  for (const ua of [NEW, CHROME, "curl/8.0", ""]) {
    rooms.seen.length = 0;
    for (let i = 0; i < 40; i++) { advance(500); assert.equal((await call("GET", T(RID_A), ua)).status, 200); }
    assert.equal(rooms.seen.length, 40, `every read of "${ua.slice(0, 20)}" reached the object`);
  }
  // a message-carrying write of an old client is never answered from the cache
  rooms.seen.length = 0;
  for (let i = 0; i < 3; i++) await call("PUT", T(RID_A, "messages/k" + i), OLD, { body: '{"c":"m"}' });
  assert.equal(rooms.seen.length, 3);
});

test("HotTracker: per minute, previous minute counts once, bounded memory", () => {
  const h = new HotTracker(3, 2);
  const t0 = 60_000 * 1000;
  assert.deepEqual([1, 2, 3].map((i) => h.note("a", t0 + i)), [false, false, false]);
  assert.equal(h.note("a", t0 + 4), true, "4th in a minute");
  assert.equal(h.note("a", t0 + 61_000), true, "the next minute is still hot through the previous count");
  assert.equal(h.note("a", t0 + 130_000), false, "two minutes later: cool again");
  h.note("b", t0); h.note("c", t0);
  assert.ok(h.m.size <= 2, "oldest key evicted");
  assert.equal(HOT_PER_MIN, 6);
});

test("preflight: OPTIONS is answered by the Worker itself with a 24 h Max-Age (no Durable Object), for every client", async (t) => {
  const { rooms, call } = setup(t);
  for (const ua of [OLD, NEW, ""]) {
    const r = await call("OPTIONS", T(RID_A, "tools/lulu/eyedrops/days/2026-12-13/0930"), ua, { headers: { "access-control-request-method": "PUT", "origin": "file://" } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get("access-control-max-age"), "86400");
    for (const h of ["content-type", "accept", "if-match", "x-firebase-etag"]) assert.ok(r.headers.get("access-control-allow-headers").toLowerCase().includes(h), h);
  }
  assert.equal(rooms.seen.length, 0);
});
