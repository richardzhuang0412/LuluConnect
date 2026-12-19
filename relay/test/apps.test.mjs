// 获批的第三方 App (core/apps.js, scripts/app-key.mjs, docs/upgrade-compat.md §50): an approved app key lets a foreign client in even when
// BLOCK_UNOFFICIAL_CLIENTS = "1"; revoked / unknown keys are no keys; the key never reaches a Durable Object or the statistics;
// the daily quota is synced through the statistics flush. The keys below are made up for the tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker, { RelayStats, sendStats } from "../worker/src/index.js";
import { collector as workerCollector, appQuota } from "../worker/src/isolate.js";
import { BLOCK_BODY, APPLY_URL } from "../core/official.js";
import { AppQuota, sha256Hex, normalizeApps, stripKeyParam, secondsToReset, APP_HEADER } from "../core/apps.js";
import { addApp, revokeApp, rotateApp, pushCommand, load, main, hashKey, makeKey } from "../scripts/app-key.mjs";
import { StatsStore, StatsCollector, sealBatch } from "../core/stats.js";
import { sqliteAdapter } from "../node/server.mjs";

const RID = "a".repeat(32);
const KEY = "lla_unit-test-key-one-not-real";
const KEY2 = "lla_unit-test-key-two-not-real";
const FOREIGN = "Lulu/33 CFNetwork/1568.100.1 Darwin/24.0.0";
const NOON = Date.parse("2026-12-10T04:00:00Z");

async function approvedList(extra = []) {
  return JSON.stringify([
    { id: "lulu-fork", name: "Lulu", keyHash: await sha256Hex(KEY), dailyLimit: 3, minBeatS: 55, revoked: false },
    { id: "old-one", name: "Old", keyHash: await sha256Hex(KEY2), dailyLimit: 100, revoked: true },
    ...extra,
  ]);
}

function fakeCtx() {
  const db = new DatabaseSync(":memory:");
  let alarm = null;
  return { storage: {
    sql: { exec: (q, ...a) => { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } },
    transactionSync: (fn) => { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
    getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; },
  } };
}

async function setup(extra = {}, { stats = false } = {}) {
  const seen = [];
  const waits = [];
  const statsObj = stats ? new RelayStats(fakeCtx()) : null;
  const env = {
    RELAY_MODE: "hosted", BLOCK_UNOFFICIAL_CLIENTS: "1", APPROVED_APPS: await approvedList(), ...extra,
    PAIRS: { idFromName: (n) => n, get: () => ({ fetch: async (req) => { seen.push({ url: req.url, key: req.headers.get(APP_HEADER) }); return new Response("null", { status: 200 }); } }) },
    ...(stats ? { STATS_TOKEN: "unit-test-stats-token", STATS_FLUSH_S: "60", STATS: { idFromName: (n) => n, get: () => ({ fetch: (u, init) => statsObj.fetch(new Request(u, init)) }) } } : {}),
  };
  const call = (path, headers = {}, method = "GET") => worker.fetch(new Request(`https://relay.test${path}`, { method, headers: { "user-agent": FOREIGN, ...headers } }), env, { waitUntil: (p) => waits.push(p) });
  appQuota.roll("reset"); workerCollector.take();
  return { env, seen, call, waits, statsObj };
}

test("approved key: foreign client is 403 without it, allowed with it (header or ?k=), key never reaches the object", async () => {
  const { call, seen } = await setup();
  const P = `/pairs/${RID}/presence.json`;
  const no = await call(P);
  assert.equal(no.status, 403);
  const body = await no.json();
  assert.deepEqual(body, BLOCK_BODY);
  assert.equal(body.apply, APPLY_URL);
  assert.match(body.message, /官方噜噜桌宠/); assert.match(body.message, /official LuluPet/);
  assert.equal(seen.length, 0);

  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
  assert.equal((await call(`${P}?orderBy=%22$key%22&k=${KEY}&limit=3`)).status, 200, "?k= (a socket / EventSource cannot set headers)");
  assert.equal(seen.length, 2);
  assert.equal(seen[0].key, null, "header stripped");
  assert.ok(!seen[1].url.includes(KEY) && !/[?&]k=/.test(seen[1].url), "?k= stripped");
  assert.ok(seen[1].url.includes("orderBy=%22$key%22&limit=3"), "other parameters stay as they were");

  // revoked, unknown, empty, absurdly long: as good as no key
  for (const k of [KEY2, "lla_something-else", "", "x".repeat(500)]) assert.equal((await call(P, { [APP_HEADER]: k })).status, 403, `key ${k.slice(0, 12)}`);
  assert.equal((await call(`${P}?k=${KEY2}`)).status, 403);
  assert.equal(seen.length, 2);
});

test("approved key: works in report mode too, bypasses nothing else (old clients, bad room ids)", async () => {
  const { call, seen } = await setup({ BLOCK_UNOFFICIAL_CLIENTS: "report", REJECT_OLD_CLIENTS: "1" });
  const P = `/pairs/${RID}/presence.json`;
  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
  // it says it is an old official client (tag windows-0.25.0): the ≤ 0.25 cutoff still applies
  const old = await call(`${P}?c=windows-0.25.0`, { [APP_HEADER]: KEY });
  assert.equal(old.status, 403);
  assert.match((await old.json()).error, /no longer supported/);
  assert.equal((await call("/pairs/not-an-id/presence.json", { [APP_HEADER]: KEY })).status, 404, "room id rules unchanged");
  assert.equal(seen.length, 1);
});

test("approved key: counted as `app <id>`, the key is nowhere in the statistics, and the daily quota 429s", async (t) => {
  t.mock.method(Date, "now", () => NOON);
  const { env, call, waits, statsObj, seen } = await setup({}, { stats: true });
  const P = `/pairs/${RID}/presence.json`;
  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
  await Promise.all(waits);   // the first app request of the day flushed at once and learned the totals
  assert.equal(appQuota.synced, true);
  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
  const over = await call(P, { [APP_HEADER]: KEY });
  assert.equal(over.status, 429, "dailyLimit 3");
  const j = await over.json();
  assert.equal(j.app, "lulu-fork"); assert.match(j.message, /Daily/);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  assert.equal(seen.length, 3, "an over-quota request never reaches a Durable Object");
  // a request without a key is unaffected by the app's quota
  assert.equal((await call(P)).status, 403);

  // flush and look at what the statistics hold
  await sendStats(env, workerCollector.take());
  const q = statsObj.store.db.all("SELECT x FROM stats_hours");
  const all = JSON.stringify(q);
  assert.ok(all.includes("app lulu-fork"));
  assert.ok(all.includes("overquota"));
  assert.ok(!all.includes(KEY) && !all.includes("unit-test-key"), "the key is not in the statistics");
  assert.ok(!all.includes("Lulu/33"), "an approved app is not an 'unknown client': no User-Agent sample");
  assert.deepEqual(statsObj.store.appTotals("2026-12-10"), { "lulu-fork": 3 }, "served requests only (the 429 and the 403 are not counted)");
  assert.deepEqual(statsObj.store.unknownOf("2026-12-10").map((u) => u.ua).filter((u) => u.startsWith("Lulu/33")).length, 1, "the keyless one is");
});

test("quota is per day: a new day starts at zero", async (t) => {
  let now = NOON;
  t.mock.method(Date, "now", () => now);
  const { call } = await setup();
  const P = `/pairs/${RID}/presence.json`;
  for (let i = 0; i < 3; i++) assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 429);
  now += 24 * 3_600_000;
  assert.equal((await call(P, { [APP_HEADER]: KEY })).status, 200);
});

test("StatsStore.appTotals: app labels only, no frames, no refused requests; ingest answers with them", async () => {
  const st = new StatsStore(sqliteAdapter(), { now: () => NOON });
  const c = new StatsCollector({ now: () => NOON });
  const add = (client, kind, status, n = 1) => { for (let i = 0; i < n; i++) c.add({ section: "pairs", client, kind, status }); };
  add("app a", "rest.w.presence", "2xx", 4); add("app a", "ws.open", "2xx", 2); add("app a", "ws.w.presence", "2xx", 50);
  add("app a", "rest.w.presence", "overquota", 3); add("app b", "rest.r.root", "4xx"); add("web", "rest.r.root", "2xx", 9);
  const r = await st.ingest(await sealBatch(c.take()), NOON);
  assert.deepEqual(r.apps, { day: "2026-12-10", apps: { a: 6, b: 1 } });
  const c2 = new StatsCollector({ now: () => NOON });
  c2.add({ section: "pairs", client: "web", kind: "rest.r.root", status: "2xx" });
  assert.equal((await st.ingest(await sealBatch(c2.take()), NOON)).apps, null, "no app label in the batch: nothing extra (204 as before)");
});

test("normalizeApps / stripKeyParam / secondsToReset", () => {
  assert.deepEqual(normalizeApps("not json"), []);
  assert.deepEqual(normalizeApps('{"a":1}'), []);
  const ok = "a".repeat(64);
  const l = normalizeApps([{ id: "Fork-1", keyHash: ok.toUpperCase() }, { id: "bad id", keyHash: ok }, { id: "x", keyHash: "short" }, null,
    { id: "y", keyHash: ok, dailyLimit: -5, minBeatS: "zz", revoked: "yes" }]);
  assert.equal(l.length, 2);
  assert.deepEqual(l[0], { id: "fork-1", name: "fork-1", keyHash: ok, dailyLimit: 20000, minBeatS: 55, revoked: false });
  assert.equal(l[1].revoked, false, "only a literal true revokes... and junk limits fall back to defaults");
  assert.equal(stripKeyParam("?k=abc"), "");
  assert.equal(stripKeyParam("?a=1&k=abc&b=2"), "?a=1&b=2");
  assert.equal(stripKeyParam("?c=web-1.0.0&key=1&k"), "?c=web-1.0.0&key=1");
  assert.equal(stripKeyParam(""), "");
  assert.equal(secondsToReset(Date.parse("2026-12-10T15:59:00Z")), 60, "Shanghai midnight = 16:00Z");
});

test("app-key tool: new / revoke / list / push in a temp dir; hashes only, mode 600, key shown once", () => {
  const dir = mkdtempSync(join(tmpdir(), "app-key-"));
  try {
    const file = join(dir, "keys", "approved-apps.json");
    const lines = [];
    const out = (...a) => lines.push(a.join("\n"));
    assert.equal(main(["new", "lulu-fork", "Lulu", "Fork", "--limit", "500", "--file", file], out), 0);
    const printed = lines.join("\n");
    const key = /(lla_[A-Za-z0-9_-]{32})/.exec(printed)?.[1];
    assert.ok(key, "the key is printed once");
    const disk = readFileSync(file, "utf8");
    assert.ok(!disk.includes(key), "the file never holds the raw key");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const [e] = JSON.parse(disk);
    assert.deepEqual(e, { id: "lulu-fork", name: "Lulu Fork", keyHash: hashKey(key), dailyLimit: 500, minBeatS: 55, revoked: false });
    assert.equal(e.keyHash, createHashHex(key));
    assert.throws(() => addApp(file, "lulu-fork", "again"), /already exists/);
    assert.throws(() => addApp(file, "Bad Id!", "x"), /id:/);
    assert.throws(() => addApp(file, "ok-id", "x", { limit: 0 }), /--limit/);
    assert.notEqual(makeKey(), makeKey());
    lines.length = 0;
    main(["list", "--file", file], out);
    assert.match(lines.join("\n"), /active\s+lulu-fork\s+500\/day/);
    revokeApp(file, "lulu-fork");
    assert.equal(load(file)[0].revoked, true);
    assert.throws(() => revokeApp(file, "nope"), /no app/);
    lines.length = 0;
    main(["push", "--file", file], out);
    assert.match(lines.join("\n"), /wrangler secret put APPROVED_APPS < .*approved-apps\.json/);
    assert.equal(main(["wat"], out), 1);
    // the file is exactly what the Worker reads
    writeFileSync(file, JSON.stringify(load(file)));
    assert.equal(normalizeApps(readFileSync(file, "utf8"))[0].revoked, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

import { createHash } from "node:crypto";
const createHashHex = (s) => createHash("sha256").update(s).digest("hex");

test("report mode: a valid key over quota gets 429; a revoked / unknown key is still served and counted as wouldblock; mode 0 ignores keys", async (t) => {
  t.mock.method(Date, "now", () => NOON);
  const P = `/pairs/${RID}/presence.json`;
  const r = await setup({ BLOCK_UNOFFICIAL_CLIENTS: "report" });
  for (let i = 0; i < 3; i++) assert.equal((await r.call(P, { [APP_HEADER]: KEY })).status, 200);
  assert.equal((await r.call(P, { [APP_HEADER]: KEY })).status, 429, "dailyLimit 3, also in report mode");
  assert.equal((await r.call(P, { [APP_HEADER]: KEY2 })).status, 200, "revoked: served like any unofficial client (report mode never refuses)");
  assert.equal((await r.call(P)).status, 200);
  const off = await setup({ BLOCK_UNOFFICIAL_CLIENTS: "0" });
  for (let i = 0; i < 6; i++) assert.equal((await off.call(P, { [APP_HEADER]: KEY })).status, 200, "off: keys are ignored, nothing is capped");
});

test("the key is stripped however its name is spelled (?%6B=, ?%6b=, ?k=) and never reaches the object", async () => {
  assert.equal(stripKeyParam("?%6B=SECRET&a=1"), "?a=1");
  assert.equal(stripKeyParam("?a=1&%6b=SECRET"), "?a=1");
  assert.equal(stripKeyParam("?k=1&k=2&kk=3&K=4"), "?kk=3&K=4");
  assert.equal(stripKeyParam("?a=%zz&%6B"), "?a=%zz");
  const { call, seen } = await setup();
  assert.equal((await call(`/pairs/${RID}/presence.json?%6B=${KEY}&limit=2`)).status, 200);
  assert.equal(seen.length, 1);
  assert.ok(!seen[0].url.includes(KEY) && !/%6B/i.test(seen[0].url), seen[0].url);
  assert.ok(seen[0].url.endsWith("?limit=2"));
});

test("edge cache entries never carry ?k=", async (t) => {
  const keys = [];
  const store = new Map();
  const fake = { match: async (k) => { keys.push(String(k?.url ?? k)); return store.get(String(k?.url ?? k)) ?? null; }, put: async (k, v) => { keys.push(String(k?.url ?? k)); store.set(String(k?.url ?? k), v); } };
  const prev = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { value: { default: fake }, configurable: true });
  t.after(() => { if (prev) Object.defineProperty(globalThis, "caches", prev); else delete globalThis.caches; });
  const { call, waits } = await setup({ BLOCK_UNOFFICIAL_CLIENTS: "report" });
  const T = `/pairs/${RID}/tools/lulu/eyedrops.json`;
  assert.equal((await call(`${T}?c=windows-0.25.2&k=${KEY}`)).status, 200);
  await Promise.all(waits);
  assert.equal((await call(`${T}?c=windows-0.25.2&%6B=${KEY}`, { [APP_HEADER]: KEY })).status, 200);
  await Promise.all(waits);
  assert.ok(keys.length >= 2, "the cache was used");
  assert.ok(keys.every((k) => !k.includes(KEY) && !/[?&](k|%6B)=/i.test(k)), keys.join("\n"));
});

test("AppQuota: a flush that is in flight keeps counting (10 flushed + 50 more = 60); a failed flush is not forgotten", () => {
  const q = new AppQuota();
  const D = "2026-12-10";
  for (let i = 0; i < 10; i++) q.note("a", D);
  const snap = q.snapshot(D);
  for (let i = 0; i < 50; i++) q.note("a", D);
  assert.equal(q.used("a", D), 60, "in flight + new");
  q.settle(snap, { a: 10 });
  assert.equal(q.used("a", D), 60, "server's 10 + the 50 counted meanwhile");
  assert.equal(q.over({ id: "a", dailyLimit: 60 }, D), true);
  const s2 = q.snapshot(D);
  q.settle(s2, null);
  assert.equal(q.used("a", D), 60, "a failed flush leaves the count where it was");
  assert.equal(q.needsSync(D, 1000), false, "synced already");
  const fresh = new AppQuota();
  assert.equal(fresh.needsSync(D, 100_000), true);
  assert.equal(fresh.needsSync(D, 130_000), false, "retries no faster than a normal flush (60 s)");
  assert.equal(fresh.needsSync(D, 161_000), true);
});

test("an approved app's labels are exempt from the 2,000-keys-per-hour collapse (collector and store)", async () => {
  const c = new StatsCollector({ now: () => NOON });
  for (let i = 0; i < 2100; i++) c.add({ section: "pairs", client: "web", kind: `k${i}`, status: "2xx" });
  c.add({ section: "pairs", client: "app lulu-fork", kind: "rest.w.presence", status: "2xx" });
  const raw = c.take();
  const x = raw.hours[0].x;
  assert.equal(x["pairs|app lulu-fork|rest.w.presence|2xx"], 1);
  assert.ok(x["-|other|other|-"] > 0, "others do collapse");
  const st = new StatsStore(sqliteAdapter(), { now: () => NOON });
  const batch = { v: 1, hours: [{ day: "2026-12-10", hour: 12, x: Object.fromEntries([...Array(2100)].map((_, i) => [`pairs|web|k${i}|2xx`, 1])), cc: {} }], rooms: {}, devices: {} };
  await st.ingest(batch, NOON);
  const r = await st.ingest({ v: 1, hours: [{ day: "2026-12-10", hour: 12, x: { "pairs|app lulu-fork|rest.w.presence|2xx": 5 }, cc: {} }], rooms: {}, devices: {} }, NOON);
  assert.deepEqual(r.apps.apps, { "lulu-fork": 5 });
});

test("app-key rotate / quoted push command / reuse message", () => {
  const dir = mkdtempSync(join(tmpdir(), "app-key-"));
  try {
    const file = join(dir, "it's here", "approved apps.json");
    const { key } = addApp(file, "x-app", "X");
    assert.throws(() => addApp(file, "x-app", "again"), /rotate x-app/);
    revokeApp(file, "x-app");
    const r = rotateApp(file, "x-app");
    assert.notEqual(r.key, key);
    assert.equal(load(file)[0].keyHash, hashKey(r.key));
    assert.equal(load(file)[0].revoked, false, "rotating also un-revokes");
    assert.throws(() => rotateApp(file, "nope"), /no app/);
    const cmd = pushCommand(file);
    assert.ok(cmd.includes(`'${dir}/it'\\''s here/approved apps.json'`), cmd);
    assert.ok(!cmd.includes("wrangler deploy"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
