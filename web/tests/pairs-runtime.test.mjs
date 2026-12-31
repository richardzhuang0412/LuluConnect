// ui/pairs-runtime.js: one channel per pair, which pair is current, add / remove (+ promote the next pair to primary).
// Node with a fake channel (EventTarget that records calls + constructor options), a memory Storage, memory history
// backends and the smallest IndexedDB the push key store needs. Codes are synthetic.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const memStorage = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    clear: () => m.clear(),
    snapshot: () => Object.fromEntries(m),
  };
};
// deps.js / ui/store.js read these globals (relay URL, eye drops' local mirror).
const globalStorage = memStorage();
globalThis.localStorage = globalStorage;
globalThis.location ??= new URL("http://localhost/");
globalThis.document ??= { hidden: false, visibilityState: "visible", addEventListener() {}, removeEventListener() {} };

const P = await import("../js/core/pairs.js");
const { createPairsRuntime, promoteData } = await import("../js/ui/pairs-runtime.js");
const { createMemoryBackend, openHistory } = await import("../js/net/history-db.js");
const { readPairKeys, savePairKey } = await import("../js/net/push-keys.js");
const { createLocalStore } = await import("../js/net/store.js");

const codeOf = (n) => "R1" + "ABCDEFGHJKLMNPQRSTUVWXY".slice(0, 23) + "ABCDEFGHJKLMNPQRSTUVWXYZ"[n];
const stored = (n, seat = "lulu") => ({ server: "hosted", pairCode: codeOf(n), seat });
const idOf = (n) => P.pairIdFor(stored(n));

class FakeChannel extends EventTarget {
  constructor(opts, log) {
    super();
    this.opts = opts;
    this.log = log;
    this.starts = 0;
    this.stops = 0;
    this.calls = [];
  }
  // like Channel: `active` once it owns its Web Lock (here at once, unless `elsewhere` is set), "connection" events
  async start() {
    this.starts++; this.calls.push("start");
    if (this.elsewhere) { this.active = false; this.fire("connection", { state: "elsewhere" }); return; }
    this.active = true; this.fire("connection", { state: "connecting" });
  }
  stop() { this.stops++; this.active = false; this.calls.push("stop"); this.log?.push(["stop", this.opts.lockName]); }
  async whileSilent(del) { this.calls.push("silent"); return del(); }
  send(m) { this.calls.push(["send", m]); return m; }
  markRead(m) { this.calls.push(["markRead", m]); }
  setLook(l) { this.calls.push(["setLook", l]); }
  fire(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

/** The smallest IndexedDB the push key store uses (+ deleteDatabase, which also drops a memory history db). */
function fakeIDB(histories) {
  const dbs = new Map();
  const later = (fn) => setTimeout(fn, 0);
  return {
    dbs,
    async databases() { return [...new Set([...histories.keys(), ...dbs.keys()])].map((name) => ({ name, version: 1 })); },
    deleteDatabase(name) {
      const req = {};
      later(() => { histories.delete(name); dbs.delete(name); req.onsuccess?.(); });
      return req;
    },
    open(name) {
      const req = {};
      later(() => {
        let stores = dbs.get(name);
        const fresh = !stores;
        if (fresh) { stores = new Map(); dbs.set(name, stores); }
        const db = {
          createObjectStore: (s) => { stores.set(s, new Map()); },
          close() {},
          transaction(s) {
            const tx = {};
            const map = stores.get(s);
            const op = (fn) => { const r = {}; later(() => { r.result = fn(); r.onsuccess?.(); later(() => tx.oncomplete?.()); }); return r; };
            tx.objectStore = () => ({ get: (k) => op(() => map.get(k)), put: (v, k) => op(() => { map.set(k, v); return k; }), delete: (k) => op(() => { map.delete(k); }), getAll: () => op(() => [...map.values()]), getAllKeys: () => op(() => [...map.keys()]) });
            return tx;
          },
        };
        req.result = db;
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

/** Memory history databases by name; every open / close / clear is logged as [op, name]. */
function memHistories(log = []) {
  const shared = new Map();
  const makeHistory = (name) => {
    if (!shared.has(name)) shared.set(name, { rows: new Map(), meta: null });
    const b = createMemoryBackend(shared.get(name));
    return {
      ...b,
      async open() { log.push(["open", name]); },
      close() { log.push(["close", name]); },
      async clear() { log.push(["clear", name]); await b.clear(); },
    };
  };
  return { shared, makeHistory, log };
}

const msg = (id, ts, from = "lumei") => ({ id, ts, from, kind: "text", text: "hi " + id, v: 1 });

async function setup({ n = 3, current, modes = [], seed = {}, character = "lumei" } = {}) {
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(await idOf(i));
  const pairs = { v: 1, current: current ?? ids[0] ?? null, items: ids.map((id, i) => ({ id, config: stored(i), addedAt: i, ...(modes[i] ? { mode: modes[i] } : {}) })) };
  const storage = memStorage({ "lulupet.pairs": JSON.stringify(pairs), ...(n ? { "lulupet.config": JSON.stringify(stored(0)) } : {}), ...seed });
  const log = [];
  const h = memHistories(log);
  const idb = fakeIDB(h.shared);
  const channels = [];
  const disabled = [];
  const relayDeleted = [];
  const rt = createPairsRuntime({
    pairs, deviceId: "web-test", defaultOutfits: { lulu: "a", lumei: "b" }, character, storage, idb,
    createChannel: (opts) => { const c = new FakeChannel(opts, log); channels.push(c); return c; },
    createStore: createLocalStore,
    makeHistory: h.makeHistory,
    disablePush: async (pair) => { disabled.push(pair.id); },
    deleteRelay: async (config) => { relayDeleted.push(config.seat); },
    holdLock: async (name) => { log.push(["hold", name]); },
  });
  return { rt, ids, storage, idb, h, log, channels, disabled, relayDeleted };
}

test("one channel per pair, legacy store / lock / db names for the primary only", async () => {
  const { rt, ids, storage, channels } = await setup({ n: 3 });
  assert.equal(rt.count(), 3);
  assert.equal(channels.length, 3);
  const [a, b, c] = rt.list();
  assert.deepEqual(rt.list().map((p) => p.id), ids);
  assert.deepEqual(rt.list().map((p) => p.primary), [true, false, false]);
  assert.deepEqual(channels.map((ch) => ch.opts.lockName), ["lulupet-channel", "lulupet-channel:" + ids[1], "lulupet-channel:" + ids[2]]);
  assert.deepEqual(rt.list().map((p) => p.dbName), ["lulupet", "lulupet-pair-" + ids[1], "lulupet-pair-" + ids[2]]);
  // the channel's store and pair.store write under the pair's prefix
  channels[0].opts.store.set("lastReadTs", 1);
  channels[1].opts.store.set("lastReadTs", 2);
  c.store.set("outbox", [3]);
  assert.equal(storage.getItem("lulupet.lastReadTs"), "1");
  assert.equal(storage.getItem(`lulupet.pair.${ids[1]}.lastReadTs`), "2");
  assert.equal(storage.getItem(`lulupet.pair.${ids[2]}.outbox`), "[3]");
  assert.equal(b.store.get("lastReadTs"), 2);
  assert.equal(b.store.get("missing", "fb"), "fb");
  // normalized config (hosted: the relay URL) goes to the channel
  assert.equal(channels[1].opts.config.server, "hosted");
  assert.ok(channels[1].opts.config.databaseURL);
  assert.equal(channels[1].opts.deviceId, "web-test");
  assert.deepEqual(channels[1].opts.defaultOutfits, { lulu: "a", lumei: "b" });
  assert.equal(rt.primary(), a);
  assert.equal(rt.current(), a);
  assert.equal(rt.get(ids[2]), c);
  assert.equal(rt.get("nope"), null);
  assert.deepEqual(a.st, { partner: null, partnerKnown: false, online: false, wasOnline: null, connected: false, link: null, unread: new Set(), pendingReminds: new Map() });
  assert.notEqual(a.st, b.st);

  await rt.startAll();
  assert.deepEqual(channels.map((ch) => ch.starts), [1, 1, 1]);
  rt.stopAll();
  assert.deepEqual(channels.map((ch) => ch.stops), [1, 1, 1]);
});

test("name(): alias, else the partner's character, else the other seat; totalUnread sums every pair", async () => {
  const { rt } = await setup({ n: 2 });
  const [a, b] = rt.list();
  assert.equal(a.name(), "噜妹");   // seat lulu → partner lumei
  a.st.partner = { character: "lulu" };
  assert.equal(a.name(), "噜噜");
  b.item.alias = "小明";
  assert.equal(b.name(), "小明");
  a.st.unread.add("k1"); a.st.unread.add("k2"); b.st.unread.add("k3");
  assert.equal(rt.totalUnread(), 3);
});

test("rt.on delivers (detail, pair) for every pair, including one added later; errors are caught", async () => {
  const { rt, channels } = await setup({ n: 2 });
  const got = [];
  rt.on("message", (d, pair) => got.push([d.msg?.id, pair.id]));
  rt.on("message", () => { throw new Error("boom"); });
  const err = mock.method(console, "error", () => {});
  try {
    const [a, b] = rt.list();
    channels[0].fire("message", { msg: { id: "m1" } });
    channels[1].fire("message", { msg: { id: "m2" } });
    const added = [];
    rt.on("added", (d, pair) => added.push([d.pair, pair]));
    const c = await rt.add({ config: stored(2), mode: "friend" });
    assert.deepEqual(added, [[c, c]]);
    channels[2].fire("message", { msg: { id: "m3" } });
    channels[2].fire("message");   // no detail → {}
    assert.deepEqual(got, [["m1", a.id], ["m2", b.id], ["m3", c.id], [undefined, c.id]]);
    assert.equal(err.mock.callCount(), 4);
  } finally {
    err.mock.restore();
  }
});

test("setCurrent persists, fires onCurrentChange, never restarts a channel", async () => {
  const { rt, ids, storage, channels } = await setup({ n: 3 });
  await rt.startAll();
  const seen = [];
  rt.onCurrentChange((pair, previous) => seen.push([pair.id, previous?.id]));
  await rt.setCurrent(ids[2]);
  assert.equal(rt.current().id, ids[2]);
  assert.equal(JSON.parse(storage.getItem("lulupet.pairs")).current, ids[2]);
  assert.deepEqual(JSON.parse(storage.getItem("lulupet.config")), stored(0), "config still mirrors the primary");
  await rt.setCurrent(ids[2]);   // same: nothing
  await rt.setCurrent("nope");   // unknown: nothing
  await rt.setCurrent(ids[1]);
  assert.deepEqual(seen, [[ids[2], ids[0]], [ids[1], ids[2]]]);
  assert.deepEqual(channels.map((c) => [c.starts, c.stops]), [[1, 0], [1, 0], [1, 0]]);
});

test("add: identityDefaults = {character: profile, mode}; duplicate; sixth → \"full\"", async () => {
  const { rt, ids, storage, channels } = await setup({ n: 2, character: "lumei" });
  await rt.startAll();
  const c = await rt.add({ config: { ...stored(2), databaseURL: "https://relay.example" }, mode: "friend", alias: "朋友" });
  const ch = channels[2];
  assert.deepEqual(ch.opts.identityDefaults, { character: "lumei", mode: "friend", extra: true });
  assert.equal(ch.opts.lockName, "lulupet-channel:" + c.id);
  assert.equal(ch.starts, 1, "started");
  assert.equal(c.primary, false);
  assert.equal(c.item.alias, "朋友");
  assert.equal(c.id, await idOf(2));
  const saved = JSON.parse(storage.getItem("lulupet.pairs"));
  assert.deepEqual(saved.items.map((i) => i.id), [...ids, c.id]);
  assert.deepEqual(saved.items[2].config, stored(2), "stored form");
  assert.equal(saved.current, ids[0], "adding does not switch");
  assert.deepEqual(channels[0].opts.identityDefaults, { character: "lumei" }, "no mode → the channel's default (couple)");
  await assert.rejects(rt.add({ config: stored(2) }), /duplicate/);
  await rt.add({ config: stored(3), mode: "couple" });
  await rt.add({ config: stored(4) });
  assert.equal(rt.count(), 5);
  await assert.rejects(rt.add({ config: stored(5) }), /full/);
  assert.equal(rt.count(), 5);
  assert.equal(channels.length, 5);
  await assert.rejects(rt.add({ config: { server: "solo", character: "lulu" } }));
});

test("add on a profile with zero pairs: it becomes the primary (legacy names) and current", async () => {
  const { rt, storage, channels } = await setup({ n: 0, seed: { "lulupet.config": JSON.stringify({ server: "solo", character: "lulu" }) }, character: "lulu" });
  assert.equal(rt.current(), null);
  assert.equal(rt.primary(), null);
  const seen = [];
  rt.onCurrentChange((p, prev) => seen.push([p.id, prev]));
  const a = await rt.add({ config: stored(0) });
  assert.equal(a.primary, true);
  assert.equal(channels[0].opts.lockName, "lulupet-channel");
  assert.equal(a.dbName, "lulupet");
  assert.deepEqual(JSON.parse(storage.getItem("lulupet.config")), stored(0));
  assert.deepEqual(seen, [[a.id, null]]);
});

test("rt.history opens the pair's own database lazily, once", async () => {
  const { rt, h } = await setup({ n: 2 });
  const [, b] = rt.list();
  assert.equal(h.shared.size, 0, "nothing opened up front");
  const hist = await rt.history(b);
  assert.equal(await rt.history(b), hist);
  await hist.put([msg("x1", 1000)]);
  assert.deepEqual([...h.shared.keys()], [b.dbName]);
  assert.equal(h.shared.get(b.dbName).meta.pairCode, codeOf(1));
});

test("remove non-primary: its scoped keys and push record gone, its db kept (archived), primary untouched, {reload: false}", async () => {
  const ids = [await idOf(0), await idOf(1), await idOf(2)];
  const seed = {
    "lulupet.lastReadTs": "10", "lulupet.outbox": "[1]",
    [`lulupet.pair.${ids[1]}.lastReadTs`]: "20", [`lulupet.pair.${ids[1]}.outbox`]: "[2]", [`lulupet.pair.${ids[1]}.blindSeat`]: "1",
    [`lulupet.pair.${ids[2]}.lastReadTs`]: "30",
  };
  const { rt, storage, idb, h, channels, disabled, relayDeleted } = await setup({ n: 3, current: ids[1], seed });
  await savePairKey(stored(0), idb);
  await savePairKey(stored(1), idb, "pair:" + ids[1]);
  const b = rt.get(ids[1]);
  await (await rt.history(b)).put([msg("b1", 1000)]);
  await (await rt.history(rt.get(ids[0]))).put([msg("a1", 900)]);
  const seen = [];
  rt.onCurrentChange((p, prev) => seen.push([p.id, prev.id]));

  const r = await rt.remove(ids[1], { relay: true });
  assert.deepEqual(r, { reload: false });
  assert.deepEqual(relayDeleted, ["lulu"], "relay data deleted first");
  assert.ok(channels[1].calls.includes("silent"), "no heartbeat goes out behind the delete");
  assert.equal(channels[1].stops, 1);
  assert.deepEqual(disabled, [ids[1]]);
  assert.equal(rt.get(ids[1]), null);
  assert.equal(rt.count(), 2);
  const snap = storage.snapshot();
  assert.deepEqual(Object.keys(snap).filter((k) => k.includes(ids[1])), [], "every lulupet.pair.<id>.* key gone");
  assert.equal(snap[`lulupet.pair.${ids[2]}.lastReadTs`], "30");
  assert.equal(snap["lulupet.lastReadTs"], "10");
  assert.equal(snap["lulupet.outbox"], "[1]");
  assert.equal(h.shared.get("lulupet-pair-" + ids[1]).rows.size, 1, "history db kept on this device");
  assert.equal(h.shared.get("lulupet-pair-" + ids[1]).meta.pairCode, codeOf(1));
  assert.equal(h.shared.get("lulupet").rows.size, 1, "primary history untouched");
  assert.deepEqual((await readPairKeys(idb)).map((x) => x.id), ["pair"]);
  const saved = JSON.parse(snap["lulupet.pairs"]);
  assert.deepEqual(saved.items.map((i) => i.id), [ids[0], ids[2]]);
  assert.equal(saved.current, ids[0]);
  assert.deepEqual(JSON.parse(snap["lulupet.config"]), stored(0));
  assert.deepEqual(seen, [[ids[0], ids[1]]], "the removed pair was current → the primary is");
  assert.equal(channels[0].stops + channels[2].stops, 0);
  assert.deepEqual(await rt.remove("nope"), { reload: false });
});

test("remove: a failing relay delete changes nothing locally", async () => {
  const ids = [await idOf(0), await idOf(1)];
  const pairs = { v: 1, current: ids[0], items: ids.map((id, i) => ({ id, config: stored(i), addedAt: i })) };
  const storage = memStorage({ "lulupet.pairs": JSON.stringify(pairs), "lulupet.config": JSON.stringify(stored(0)), [`lulupet.pair.${ids[1]}.outbox`]: "[2]" });
  const before = storage.snapshot();
  const channels = [];
  const rt = createPairsRuntime({
    pairs, deviceId: "d", storage, character: "lulu",
    createChannel: (o) => { const c = new FakeChannel(o); channels.push(c); return c; }, createStore: createLocalStore,
    makeHistory: memHistories().makeHistory,
    deleteRelay: async () => { throw Object.assign(new Error("HTTP 500"), { status: 500 }); },
  });
  await assert.rejects(rt.remove(ids[1], { relay: true }), /500/);
  assert.deepEqual(storage.snapshot(), before);
  assert.equal(rt.count(), 2);
  assert.equal(channels[1].stops, 0);
});

test("remove primary promotes and moves data", async () => {
  const ids = [await idOf(0), await idOf(1), await idOf(2)];
  const seed = {
    "lulupet.lastReadTs": "10", "lulupet.outbox": "[1]", "lulupet.sentKeys": '["a"]', "lulupet.eyedrops": '{"keep":true}',
    "lulupet.remindPairs": `{"k1":"${ids[2]}"}`,
    [`lulupet.pair.${ids[1]}.lastReadTs`]: "20", [`lulupet.pair.${ids[1]}.outbox`]: '[{"b":2}]', [`lulupet.pair.${ids[1]}.blindSeat`]: "1",
    [`lulupet.pair.${ids[2]}.lastReadTs`]: "30",
  };
  const { rt, storage, idb, h, log, channels, disabled } = await setup({ n: 3, seed });
  await savePairKey(stored(0), idb);
  await savePairKey(stored(1), idb, "pair:" + ids[1]);
  const [a, b] = rt.list();
  // the old primary's history is open (the 记录 tab), so is the extra's
  await (await rt.history(a)).put([msg("a1", 900), msg("a2", 950)]);
  await (await rt.history(b)).put([msg("b1", 1000), msg("b2", 1100), msg("b3", 1200)]);
  log.length = 0;

  const r = await rt.remove(ids[0]);
  assert.deepEqual(r, { reload: true });
  assert.deepEqual(disabled, [ids[0]], "push disabled for the removed pair only");
  assert.equal(channels[0].stops, 1);
  assert.equal(channels[1].stops, 1, "the promoted pair's channel stops before its data moves");
  assert.equal(channels[2].stops, 0);

  const snap = storage.snapshot();
  assert.equal(snap["lulupet.lastReadTs"], "20", "the extra's value under the legacy name");
  assert.equal(snap["lulupet.outbox"], '[{"b":2}]');
  assert.equal(snap["lulupet.blindSeat"], "1");
  assert.ok(!("lulupet.sentKeys" in snap), "the old primary's per-pair keys are gone");
  assert.equal(snap["lulupet.eyedrops"], '{"keep":true}', "profile keys stay");
  assert.equal(snap["lulupet.remindPairs"], `{"k1":"${ids[2]}"}`, "remindPairs is profile-level: a snooze from C still names C");
  assert.deepEqual(Object.keys(snap).filter((k) => k.includes(ids[1])), [], "no scoped copy left");
  assert.equal(snap[`lulupet.pair.${ids[2]}.lastReadTs`], "30");
  assert.deepEqual(JSON.parse(snap["lulupet.config"]), stored(1), "config mirrors the promoted pair");
  const saved = JSON.parse(snap["lulupet.pairs"]);
  assert.deepEqual(saved.items.map((i) => i.id), [ids[1], ids[2]]);
  assert.equal(saved.current, ids[1]);

  // DB lulupet holds the promoted pair's rows and record; it opens without being wiped
  assert.ok(!h.shared.has("lulupet-pair-" + ids[1]), "the scoped db is dropped");
  // the old primary's history is archived under its own id, not lost
  const archived = await openHistory({ pairCode: codeOf(0), seat: "lulu" }, { backend: h.makeHistory("lulupet-pair-" + ids[0]) });
  assert.deepEqual((await archived.page()).map((m) => m.id), ["a1", "a2"], "old primary's history archived");
  const moved = await openHistory({ pairCode: codeOf(1), seat: "lulu" }, { backend: h.makeHistory("lulupet") });
  assert.deepEqual((await moved.page()).map((m) => m.id), ["b1", "b2", "b3"]);

  // ordering: the old primary's channel stopped and its history handle closed before DB lulupet was cleared and refilled
  const firstClear = log.findIndex(([op, n]) => op === "clear" && n === "lulupet");
  const closeOld = log.findIndex(([op, n]) => op === "close" && n === "lulupet");
  const stopOld = log.findIndex(([op, n]) => op === "stop" && n === "lulupet-channel");
  assert.ok(firstClear > 0, "moveHistory cleared the target");
  const archivedAt = log.findIndex(([op, n]) => op === "clear" && n === "lulupet-pair-" + ids[0]);
  assert.ok(archivedAt >= 0 && archivedAt < firstClear, "the archive is written before DB lulupet is cleared");
  assert.ok(closeOld >= 0 && closeOld < firstClear, "old primary's history closed first");
  assert.ok(stopOld >= 0 && stopOld < firstClear, "old primary's channel stopped first");

  // push key: the promoted pair's record is now "pair"
  const keys = await readPairKeys(idb);
  assert.deepEqual(keys.map((k) => k.id), ["pair"]);
  const { derive, parseHostedCode } = await import("../js/core/e2e.js");
  assert.equal(keys[0].routingId, (await derive(parseHostedCode(codeOf(1)))).routingId);
});

test("promoteData: no history / push record for the promoted pair → the old primary's are not kept", async () => {
  const ids = [await idOf(0), await idOf(1)];
  const storage = memStorage({ "lulupet.outbox": "[1]", [`lulupet.pair.${ids[1]}.outbox`]: "[2]" });
  const h = memHistories();
  const idb = fakeIDB(h.shared);
  await savePairKey(stored(0), idb);
  // old primary rows in DB lulupet; nothing for the promoted pair
  const old = await openHistory({ pairCode: codeOf(0), seat: "lulu" }, { backend: h.makeHistory("lulupet") });
  await old.put([msg("a1", 900)]);
  const pairs = { v: 1, current: ids[1], items: [{ id: ids[1], config: stored(1), addedAt: 1 }] };
  await promoteData({ storage, idb, id: ids[1], pairs, makeHistory: h.makeHistory });
  assert.equal(storage.getItem("lulupet.outbox"), "[2]");
  assert.deepEqual(JSON.parse(storage.getItem("lulupet.config")), stored(1));
  const opened = await openHistory({ pairCode: codeOf(1), seat: "lulu" }, { backend: h.makeHistory("lulupet") });
  assert.deepEqual(await opened.page(), [], "the old primary's record never shows under the new primary");
  assert.deepEqual(await readPairKeys(idb), [], "the old primary's push record is not left under \"pair\"");
});

test("remove last pair → only lulupet.config goes (history, legacy keys, push record kept, as today's un-pair), {reload: true}", async () => {
  const seed = { "lulupet.lastReadTs": "10", "lulupet.outbox": "[1]", "lulupet.character": '"lulu"' };
  const { rt, ids, storage, idb, h, channels, relayDeleted } = await setup({ n: 1, seed });
  await savePairKey(stored(0), idb);
  await (await rt.history(rt.primary())).put([msg("a1", 900)]);
  const r = await rt.remove(ids[0], { relay: true });
  assert.deepEqual(r, { reload: true });
  assert.deepEqual(relayDeleted, ["lulu"], "hosted: relay data deleted");
  assert.equal(channels[0].stops, 1);
  const snap = storage.snapshot();
  assert.ok(!("lulupet.config" in snap));
  for (const [k, v] of Object.entries(seed)) assert.equal(snap[k], v, k + " kept");
  assert.deepEqual(JSON.parse(snap["lulupet.pairs"]), { v: 1, current: null, items: [] });
  assert.equal(h.shared.get("lulupet").rows.size, 1, "local chat history kept");
  assert.deepEqual((await readPairKeys(idb)).map((k) => k.id), ["pair"]);
  assert.equal(rt.count(), 0);
  await assert.rejects(rt.add({ config: stored(1) }), /reload/, "spent after {reload: true}");
});

test("relay: only a hosted pair's relay data is deleted; a self-hosted Firebase pair's database never", async () => {
  const fb = { databaseURL: "https://demo-a.firebaseio.com", pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ", seat: "lulu" };
  const { rt, relayDeleted } = await setup({ n: 1 });
  const extra = await rt.add({ config: fb });
  assert.deepEqual(await rt.remove(extra.id, { relay: true }), { reload: false });
  assert.deepEqual(relayDeleted, [], "no DELETE on the user's own Firebase");
  assert.equal(rt.get(extra.id), null);
});

test("mutations are serialized: concurrent removes / remove + add never lose or resurrect a pair", async () => {
  {
    const { rt, ids, storage, disabled } = await setup({ n: 3 });
    const results = await Promise.all([rt.remove(ids[1]), rt.remove(ids[2]), rt.remove(ids[2])]);
    assert.deepEqual(results, [{ reload: false }, { reload: false }, { reload: false }]);
    assert.deepEqual(disabled, [ids[1], ids[2]], "a second remove of the same pair waits, then finds nothing to do");
    assert.deepEqual(rt.list().map((p) => p.id), [ids[0]]);
    assert.deepEqual(JSON.parse(storage.getItem("lulupet.pairs")).items.map((i) => i.id), [ids[0]]);
  }
  {
    const { rt, ids, storage } = await setup({ n: 2 });
    const [, added] = await Promise.all([rt.remove(ids[1]), rt.add({ config: stored(3) })]);
    assert.deepEqual(rt.list().map((p) => p.id), [ids[0], added.id]);
    assert.ok(rt.list().every(Boolean));
    assert.deepEqual(JSON.parse(storage.getItem("lulupet.pairs")).items.map((i) => i.id), [ids[0], added.id]);
  }
  {
    const { rt, ids } = await setup({ n: 3 });
    const seen = [];
    rt.onCurrentChange((p, prev) => seen.push([p.id, prev.id]));
    await Promise.all([rt.setCurrent(ids[1]), rt.remove(ids[1])]);
    assert.equal(rt.current().id, ids[0]);
    assert.deepEqual(seen, [[ids[1], ids[0]], [ids[0], ids[1]]]);
  }
});

test("promotion: tools state is re-published into the new primary room", async () => {
  const E = await import("../js/core/eyedrops.js");
  const { createEyedrops } = await import("../js/ui/eyedrops.js");
  const { createCustomReminders } = await import("../js/ui/custom-reminders.js");
  const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    // local state written while the old primary's room was the tools room
    globalStorage.clear();
    const settings = { enabled: true, times: ["08:00", "12:00"], notify: false, at: 1_700_000_000_000, device: "web-test" };
    globalStorage.setItem("lulupet.eyedrops", JSON.stringify({ settings, days: {} }));
    const crStore = memStorage();
    const cr = { get: (k, d = null) => { const v = crStore.getItem(k); return v == null ? d : JSON.parse(v); }, set: (k, v) => crStore.setItem(k, JSON.stringify(v)), remove: (k) => crStore.removeItem(k) };
    const sched = { setTimeout: () => 0, clearTimeout: () => {} };
    const first = createCustomReminders({ sync: null, deviceId: "web-test", scheduler: sched, store: cr, tz: "Asia/Shanghai", show() {}, hide() {}, intervals: false });
    const saved = first.save({ title: "休息一下", schedule: { kind: "interval", minutes: 30 }, enabled: true });
    assert.ok(saved.ok);

    // after promotion the tools room is the new primary's: empty
    const puts = [];
    const edSync = { getSettings: async () => null, putSettings: async (s) => { puts.push(["settings", s]); }, getDay: async () => null, putDone: async () => {}, deleteDone: async () => {} };
    createEyedrops({ sync: edSync, deviceId: "web-test", scheduler: sched, show() {}, hide() {}, onChange() {} });
    const crSync = { getAll: async () => null, putItem: async (id, leaf) => { puts.push(["item", id, leaf.title]); }, deleteItem: async () => {}, getOcc: async () => null, putOcc: async () => {} };
    const ctl = createCustomReminders({ sync: crSync, deviceId: "web-test", scheduler: sched, store: cr, tz: "Asia/Shanghai", show() {}, hide() {}, intervals: false });
    await ctl.refresh();
    await flush();
    assert.deepEqual(puts.find((p) => p[0] === "settings")?.[1], E.settingsJSON(settings));
    assert.deepEqual(puts.filter((p) => p[0] === "item").map((p) => p.slice(1)), [[saved.id, "休息一下"]]);
  } finally {
    mock.timers.reset();
  }
});

test("setAlias: saved, clipped to 12, refreshes pair.item (name() follows), 'renamed' fires; empty clears", async () => {
  const { rt, ids, storage } = await setup({ n: 2 });
  const b = rt.get(ids[1]);
  const seen = [];
  rt.on("renamed", (d, pair) => seen.push([d.pair.id, pair.id]));
  await rt.setAlias(ids[1], "  小明  ");
  assert.equal(b.name(), "小明");
  assert.equal(b.item.alias, "小明");
  assert.equal(JSON.parse(storage.getItem("lulupet.pairs")).items[1].alias, "小明");
  assert.deepEqual(seen, [[ids[1], ids[1]]]);
  await rt.setAlias(ids[1], "一二三四五六七八九十一二三四");
  assert.equal(b.name(), "一二三四五六七八九十一二");
  await rt.setAlias(ids[1], "");
  assert.equal(b.name(), "噜妹");
  assert.equal("alias" in JSON.parse(storage.getItem("lulupet.pairs")).items[1], false);
  await rt.setAlias("nope", "x");   // unknown: nothing
  assert.equal(seen.length, 3);
});

test("freeze: the page is about to reload — nothing rewrites lulupet.pairs / lulupet.config any more", async () => {
  const { rt, ids, storage } = await setup({ n: 2 });
  const before = storage.snapshot();
  rt.freeze();
  await rt.setCurrent(ids[1]);
  await rt.setAlias(ids[1], "x");
  await assert.rejects(rt.add({ config: stored(3) }), /reload/);
  await assert.rejects(rt.remove(ids[1]), /reload/);
  assert.deepEqual(storage.snapshot(), before);
});

test("remove fires \"removed\" (detail.pair) once the pair's channel is stopped: extra, promoted primary, last pair", async () => {
  const { rt, ids, channels } = await setup({ n: 3 });
  const seen = [];
  rt.on("removed", (d, pair) => seen.push([d.pair.id, pair.id, pair.channel.stops]));
  assert.deepEqual(await rt.remove(ids[2]), { reload: false });
  assert.deepEqual(seen, [[ids[2], ids[2], 1]], "an extra: fired, its channel already stopped");
  assert.equal(channels[2].stops, 1);
  assert.deepEqual(await rt.remove(ids[0]), { reload: true });
  assert.deepEqual(seen.map((x) => x[0]), [ids[2], ids[0]], "the primary (promotion): fired too");
  const one = await setup({ n: 1 });
  const got = [];
  one.rt.on("removed", (d) => got.push(d.pair.id));
  await one.rt.remove(one.ids[0]);
  assert.deepEqual(got, [one.ids[0]], "the last pair: fired too");
});

test("during \"removed\" rt.list() holds only live pairs (never undefined): extra, promoted primary, last pair", async () => {
  const { viewedAfter } = await import("../js/core/history-view.js");
  const errors = mock.method(console, "error", () => {});
  try {
    const { rt, ids } = await setup({ n: 3 });
    const lists = [];
    // what the app's / 极简's "removed" handlers do with the list (viewedAfter over every listed pair's id)
    const handler = () => {
      lists.push(rt.list().map((p) => p?.id ?? "UNDEFINED"));
      viewedAfter({ viewed: null, current: rt.current()?.id, ids: rt.list().map((p) => p.id) });
    };
    rt.on("removed", handler);
    await rt.remove(ids[2]);
    assert.deepEqual(lists.at(-1), [ids[0], ids[1]], "an extra: the others");
    await rt.remove(ids[0]);
    assert.deepEqual(lists.at(-1), [ids[1]], "the primary (promotion): the promoted one");
    const one = await setup({ n: 1 });
    one.rt.on("removed", () => {
      lists.push(one.rt.list().map((p) => p?.id ?? "UNDEFINED"));
      viewedAfter({ viewed: one.ids[0], current: one.rt.current()?.id, ids: one.rt.list().map((p) => p.id) });
    });
    assert.deepEqual(await one.rt.remove(one.ids[0]), { reload: true });
    assert.deepEqual(lists.at(-1), [], "the last pair: an empty list");
    assert.equal(one.rt.count(), 0);
    assert.equal(errors.mock.callCount(), 0, "no handler threw (no console line)");
  } finally { errors.mock.restore(); }
});

test("the other pairs' channels run only while this tab owns the primary's channel (no lock held or waited for elsewhere)", async () => {
  const { rt, channels } = await setup({ n: 3 });
  channels[0].elsewhere = true;   // another tab has the primary: 「在别的标签页打开」
  await rt.startAll();
  assert.deepEqual(channels.map((c) => c.starts), [1, 0, 0], "only the primary waits for its lock");
  const d = await rt.add({ config: stored(3) });
  assert.equal(channels[3].starts, 0, "a pair added meanwhile waits too");
  // that tab closed: this one gets the primary's lock → the others start
  channels[0].active = true;
  channels[0].fire("connection", { state: "connecting" });
  assert.deepEqual(channels.map((c) => c.starts), [1, 1, 1, 1]);
  channels[0].fire("connection", { state: "connected" });
  assert.deepEqual(channels.map((c) => c.starts), [1, 1, 1, 1], "started once");
  // the primary is restarted and another tab has it now → the others let go of their locks
  channels[0].active = false;
  channels[0].fire("connection", { state: "elsewhere" });
  assert.deepEqual(channels.slice(1).map((c) => c.stops), [1, 1, 1]);
  assert.equal(channels[0].stops, 0);
  await rt.remove(d.id);
  assert.equal(channels[3].stops, 2, "removing a stopped pair just stops it again (no error)");
});

test("removing the primary (promotion) takes its lock before its channel stops; other removals never do", async () => {
  const { rt, ids, log } = await setup({ n: 3 });
  await rt.startAll();
  await rt.remove(ids[2]);
  assert.ok(!log.some(([op]) => op === "hold"), "an extra: no lock taken");
  await rt.remove(ids[0]);
  const hold = log.findIndex(([op, n]) => op === "hold" && n === "lulupet-channel");
  const stop = log.findIndex(([op, n]) => op === "stop" && n === "lulupet-channel");
  assert.ok(hold >= 0 && hold < stop, "held before the old primary's channel lets go of it");
  const one = await setup({ n: 1 });
  await one.rt.remove(one.ids[0]);
  assert.ok(!one.log.some(([op]) => op === "hold"), "the last pair: as before");
});

test("watchOtherTabs: another tab changed the pair list → stop everything, write nothing more, onStale once", async () => {
  const { rt, ids, storage, channels } = await setup({ n: 3 });
  await rt.startAll();
  const target = new EventTarget();
  let stale = 0;
  rt.watchOtherTabs(() => stale++, target);
  const fire = (key, area = storage) => target.dispatchEvent(Object.assign(new Event("storage"), { key, storageArea: area }));
  const pairs = JSON.parse(storage.getItem("lulupet.pairs"));
  // the other tab switched the current pair: not a change for this tab
  storage.setItem("lulupet.pairs", JSON.stringify({ ...pairs, current: ids[2] }));
  fire("lulupet.pairs");
  fire("lulupet.outbox");
  fire("lulupet.pairs", memStorage());   // sessionStorage etc.
  assert.equal(stale, 0);
  assert.deepEqual(channels.map((c) => c.stops), [0, 0, 0]);
  // the other tab removed pair 2
  storage.setItem("lulupet.pairs", JSON.stringify({ ...pairs, items: pairs.items.slice(0, 2) }));
  fire("lulupet.pairs");
  assert.equal(stale, 1);
  assert.deepEqual(channels.map((c) => c.stops), [1, 1, 1], "every channel stops (locks released)");
  const before = storage.getItem("lulupet.pairs");
  await rt.setCurrent(ids[1]);
  await rt.setAlias(ids[1], "x");
  await assert.rejects(rt.add({ config: stored(4) }), /reload/);
  assert.equal(storage.getItem("lulupet.pairs"), before, "the stale list is never written back");
  fire("lulupet.pairs");
  assert.equal(stale, 1, "once");
});

test("watchOtherTabs: promotion / 清除本机设置 / a rename elsewhere are changes; a one-pair profile is as before", async () => {
  for (const change of [
    (p) => ({ ...p, items: [p.items[1], p.items[2]], current: p.items[1].id }),   // promoted
    (p) => ({ ...p, items: p.items.map((i, k) => (k === 1 ? { ...i, alias: "小明" } : i)) }),   // 改备注
    null,                                                                       // cleared
  ]) {
    const { rt, storage } = await setup({ n: 3 });
    const target = new EventTarget();
    let stale = 0;
    rt.watchOtherTabs(() => stale++, target);
    const p = JSON.parse(storage.getItem("lulupet.pairs"));
    if (change) storage.setItem("lulupet.pairs", JSON.stringify(change(p))); else storage.clear();
    target.dispatchEvent(Object.assign(new Event("storage"), { key: change ? "lulupet.pairs" : null, storageArea: storage }));
    assert.equal(stale, 1);
  }
  // the other tab only changed lulupet.config of a 2-pair profile (改连接设置 before its reload) → a change
  {
    const { rt, storage } = await setup({ n: 2 });
    const target = new EventTarget();
    let stale = 0;
    rt.watchOtherTabs(() => stale++, target);
    storage.setItem("lulupet.config", JSON.stringify(stored(0, "lumei")));
    target.dispatchEvent(Object.assign(new Event("storage"), { key: "lulupet.config", storageArea: storage }));
    assert.equal(stale, 1);
  }
  // one pair before and after (e.g. 改连接设置 in the other tab): nothing, as today
  const { rt, storage, channels } = await setup({ n: 1 });
  const target = new EventTarget();
  let stale = 0;
  rt.watchOtherTabs(() => stale++, target);
  storage.setItem("lulupet.config", JSON.stringify(stored(1)));
  target.dispatchEvent(Object.assign(new Event("storage"), { key: "lulupet.config", storageArea: storage }));
  assert.equal(stale, 0);
  assert.equal(channels[0].stops, 0);
});

test("forgetOtherPairs (清除本机设置): every other pair's database and \"pair:<id>\" key go; the primary's are the caller's", async () => {
  const { forgetOtherPairs } = await import("../js/ui/pairs-runtime.js");
  const { rt, ids, idb, h } = await setup({ n: 3 });
  await savePairKey(stored(0), idb);
  await savePairKey(stored(1), idb, "pair:" + ids[1]);
  await savePairKey(stored(2), idb, "pair:" + ids[2]);
  for (const p of rt.list()) await (await rt.history(p)).put([msg("m-" + p.id, 1000)]);
  for (const p of rt.list()) (await rt.history(p)).close();
  const pairs = { v: 1, current: ids[0], items: ids.map((id, i) => ({ id, config: stored(i), addedAt: i })) };
  await forgetOtherPairs({ pairs, idb });
  assert.ok(!h.shared.has("lulupet-pair-" + ids[1]) && !h.shared.has("lulupet-pair-" + ids[2]), "the other pairs' histories are gone");
  assert.ok(h.shared.has("lulupet"), "the primary's database: the caller's deleteHistory()");
  assert.deepEqual((await readPairKeys(idb)).map((k) => k.id), ["pair"]);
  // one pair: the primary's untouched (as before multi-pair); an archived pair's history goes too
  const one = await setup({ n: 1 });
  await savePairKey(stored(0), one.idb);
  await (await one.rt.history(one.rt.primary())).put([msg("a1", 900)]);
  const gone = await openHistory({ pairCode: codeOf(4), seat: "lulu" }, { backend: one.h.makeHistory("lulupet-pair-" + await idOf(4)) });
  await gone.put([msg("z1", 800)]);
  await forgetOtherPairs({ pairs: { v: 1, current: one.ids[0], items: [{ id: one.ids[0], config: stored(0), addedAt: 0 }] }, idb: one.idb });
  assert.deepEqual((await readPairKeys(one.idb)).map((k) => k.id), ["pair"]);
  assert.deepEqual([...one.h.shared.keys()], ["lulupet"], "archived lulupet-pair-* deleted; lulupet is the caller's");
  await forgetOtherPairs({ pairs: { v: 1, current: null, items: [] }, idb: null });   // no IndexedDB: nothing, no throw
});

test("archived history: an extra removed and added again finds its history; never opened while removed", async () => {
  const { rt, ids, h, channels } = await setup({ n: 2 });
  const b = rt.get(ids[1]);
  await (await rt.history(b)).put([msg("b1", 1000), msg("b2", 1100)]);
  await rt.remove(ids[1]);
  const opensBefore = h.log.filter(([op, n]) => op === "open" && n === "lulupet-pair-" + ids[1]).length;
  // while removed: no channel, no lock name, nothing opens the archive
  assert.equal(rt.list().some((p) => p.dbName === "lulupet-pair-" + ids[1]), false);
  await rt.history(rt.primary());
  assert.equal(h.log.filter(([op, n]) => op === "open" && n === "lulupet-pair-" + ids[1]).length, opensBefore, "archive not opened");
  assert.equal(channels.filter((c) => c.opts.lockName === "lulupet-channel:" + ids[1] && c.active).length, 0);
  // added again (same code, same seat): same id → same database, its rows kept
  const again = await rt.add({ config: stored(1) });
  assert.equal(again.id, ids[1]);
  assert.deepEqual((await (await rt.history(again)).page()).map((m) => m.id), ["b1", "b2"]);
});

test("archived history: another seat for the same code does not reuse it", async () => {
  const { rt, ids, h } = await setup({ n: 2 });
  await (await rt.history(rt.get(ids[1]))).put([msg("b1", 1000)]);
  await rt.remove(ids[1]);
  const again = await rt.add({ config: stored(1, "lumei") });
  assert.equal(again.id, ids[1], "the hosted id follows the code only");
  assert.deepEqual(await (await rt.history(again)).page(), [], "a seat mismatch starts empty, as before");
  assert.equal(h.shared.get("lulupet-pair-" + ids[1]).meta.seat, "lumei");
});

test("archived history: a removed primary added again as the primary gets its history back from the archive", async () => {
  const { rt, ids, h } = await setup({ n: 2 });
  await (await rt.history(rt.primary())).put([msg("a1", 900), msg("a2", 950)]);
  await (await rt.history(rt.get(ids[1]))).put([msg("b1", 1000)]);
  assert.deepEqual(await rt.remove(ids[0]), { reload: true });
  // later the promoted pair is the only one and is removed (lulupet keeps its rows), then A is set up again: the
  // reloaded page's primary is A in DB lulupet, with its archive in lulupet-pair-<A>
  const pairs = { v: 1, current: ids[0], items: [{ id: ids[0], config: stored(0), addedAt: 5 }] };
  const storage = memStorage({ "lulupet.pairs": JSON.stringify(pairs), "lulupet.config": JSON.stringify(stored(0)) });
  const rt2 = createPairsRuntime({ pairs, deviceId: "d", storage, character: "lumei", idb: fakeIDB(h.shared),
    createChannel: (o) => new FakeChannel(o), createStore: createLocalStore, makeHistory: h.makeHistory });
  const a = rt2.primary();
  assert.equal(a.archiveDb, "lulupet-pair-" + ids[0]);
  assert.deepEqual((await (await rt2.history(a)).page()).map((m) => m.id), ["a1", "a2"], "A's history is back");
  assert.equal(h.shared.get("lulupet").meta.pairCode, codeOf(0));
  assert.equal(h.shared.get("lulupet-pair-" + ids[0]).rows.size, 2, "the archive is copied, never moved");
  // the archive is only read when DB lulupet is not A's: a fresh A record in lulupet is never overwritten
  await (await rt2.history(a)).put([msg("a3", 990)]);
  (await rt2.history(a)).close();
  const reopened = await openHistory({ pairCode: codeOf(0), seat: "lulu" }, { backend: h.makeHistory("lulupet"), archive: h.makeHistory("lulupet-pair-" + ids[0]) });
  assert.deepEqual((await reopened.page()).map((m) => m.id), ["a1", "a2", "a3"]);
});
