// core/pairs.js: the pure multi-pair model (ids, parsing, add / remove / alias, legacy-name scoping).
import { test } from "node:test";
import assert from "node:assert/strict";
import { derive } from "../js/core/e2e.js";
import * as P from "../js/core/pairs.js";

const SECRET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const hosted = (secret = SECRET) => ({ server: "hosted", databaseURL: "https://relay.example", pairCode: "R1" + secret, seat: "lulu" });
const selfHosted = (url = "https://demo-a.firebaseio.com") => ({ databaseURL: url, pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ", seat: "lulu" });
const codeOf = (n) => "R1" + "ABCDEFGHJKLMNPQRSTUVWXY".slice(0, 23) + "ABCDEFGHJKLMNPQRSTUVWXYZ"[n];
const stored = (n) => ({ server: "hosted", pairCode: codeOf(n), seat: "lulu" });
const item = (id, n) => ({ id, config: stored(n), addedAt: 1 });
const empty = { v: 1, current: null, items: [] };
const withItems = (ids) => ids.reduce((p, id, n) => P.addPair(p, { id, config: stored(n) }, n), empty);

test("pairIdFor: hosted = routing id, self-hosted = stable f-hash, never contains the code", async () => {
  const h = await P.pairIdFor(hosted());
  assert.equal(h, (await derive(SECRET)).routingId);
  assert.ok(!h.includes(SECRET));
  const a = await P.pairIdFor(selfHosted());
  assert.equal(a, await P.pairIdFor(selfHosted()));
  assert.match(a, /^f[a-z2-7]{32}$/);
  assert.notEqual(a, await P.pairIdFor(selfHosted("https://demo-b.firebaseio.com")));
  assert.ok(!a.includes("ABCDEFGHJKLMNPQRSTUVWXYZ"));
  await assert.rejects(P.pairIdFor({ server: "solo", character: "lulu", seat: "lulu" }));
  await assert.rejects(P.pairIdFor(null));
});

test("parsePairs: rejects bad shape, drops invalid / solo / duplicate items, caps at 5, fixes current", () => {
  for (const bad of [null, "x", 3, {}, { v: 2, items: [] }, { v: 1 }, { v: 1, items: {} }]) assert.equal(P.parsePairs(bad), null);
  const raw = {
    v: 1, current: "nope",
    items: [item("a", 0), { id: "bad", config: { server: "hosted", pairCode: "zz", seat: "lulu" } },
      { id: "solo", config: { server: "solo", character: "lulu" } }, item("a", 1), item("b", 1), item("c", 2), item("d", 3),
      item("e", 4), item("f", 5), item("g", 6)],
  };
  const p = P.parsePairs(raw);
  assert.deepEqual(p.items.map((i) => i.id), ["a", "b", "c", "d", "e"]);
  assert.equal(p.current, "a");
  assert.equal(P.parsePairs({ ...raw, current: "c" }).current, "c");
  assert.deepEqual(P.parsePairs({ v: 1, current: "x", items: [] }), { v: 1, current: null, items: [] });
});

test("parsePairs: keeps mode only if couple|friend and alias only if trimmed, non-empty, <= 12", () => {
  const p = P.parsePairs({ v: 1, items: [
    { ...item("a", 0), mode: "friend", alias: " 小明 " }, { ...item("b", 1), mode: "x", alias: "   " },
    { ...item("c", 2), mode: "couple", alias: "123456789012345" },
  ] });
  assert.equal(p.items[0].mode, "friend");
  assert.equal(p.items[0].alias, "小明");
  assert.ok(!("mode" in p.items[1]) && !("alias" in p.items[1]));
  assert.equal(p.items[2].mode, "couple");
  assert.ok(!("alias" in p.items[2]));
});

test("addPair: sixth -> full, same id -> duplicate, first item becomes primary and current", () => {
  const one = P.addPair(empty, { id: "a", config: stored(0), mode: "friend", alias: "朋友" }, 7);
  assert.deepEqual(one, { v: 1, current: "a", items: [{ id: "a", config: stored(0), mode: "friend", alias: "朋友", addedAt: 7 }] });
  const two = P.addPair(one, { id: "b", config: stored(1) }, 8);
  assert.equal(two.current, "a");
  assert.deepEqual(two.items.map((i) => i.id), ["a", "b"]);
  assert.throws(() => P.addPair(two, { id: "b", config: stored(1) }, 9), /duplicate/);
  const five = withItems(["a", "b", "c", "d", "e"]);
  assert.throws(() => P.addPair(five, { id: "f", config: stored(5) }, 9), /full/);
  assert.equal(empty.items.length, 0, "input is not mutated");
});

test("removePair: promotes items[1], moves current, empties cleanly", () => {
  const p = P.setCurrent(withItems(["a", "b", "c"]), "a");
  const r1 = P.removePair(p, "a");
  assert.equal(r1.promoted, "b");
  assert.deepEqual(r1.pairs.items.map((i) => i.id), ["b", "c"]);
  assert.equal(r1.pairs.current, "b");
  const r2 = P.removePair(P.setCurrent(p, "c"), "b");
  assert.equal(r2.promoted, null);
  assert.equal(r2.pairs.current, "c");
  const r3 = P.removePair(P.setCurrent(p, "c"), "c");
  assert.equal(r3.pairs.current, "a");
  const last = P.removePair(withItems(["a"]), "a");
  assert.equal(last.promoted, null);
  assert.deepEqual(last.pairs, { v: 1, current: null, items: [] });
  assert.equal(P.removePair(p, "zzz").pairs.items.length, 3);
});

test("setCurrent / primaryOf / currentOf / isPrimary", () => {
  const p = withItems(["a", "b"]);
  assert.equal(P.setCurrent(p, "nope"), p);
  const q = P.setCurrent(p, "b");
  assert.equal(P.currentOf(q).id, "b");
  assert.equal(P.primaryOf(q).id, "a");
  assert.ok(P.isPrimary(q, "a") && !P.isPrimary(q, "b"));
  assert.equal(P.primaryOf(empty), null);
  assert.equal(P.currentOf(empty), null);
});

test("setAlias: trims, caps at 12, empty removes", () => {
  const p = withItems(["a", "b"]);
  assert.equal(P.setAlias(p, "b", "  小红  ").items[1].alias, "小红");
  assert.equal(P.setAlias(p, "b", "1234567890123456").items[1].alias, "123456789012");
  const named = P.setAlias(p, "b", "x");
  const cleared = P.setAlias(named, "b", "   ");
  assert.ok(!("alias" in cleared.items[1]));
  assert.ok(!("alias" in P.setAlias(named, "b", "").items[1]));
  assert.ok(!("alias" in P.setAlias(p, "a", "y").items[1]), "other items untouched");
});

test("names: scopedPrefix / historyDbName / lockNameFor keep legacy names for the primary", () => {
  assert.equal(P.scopedPrefix("x", true), "lulupet.");
  assert.equal(P.scopedPrefix("x", false), "lulupet.pair.x.");
  assert.equal(P.historyDbName("x", true), "lulupet");
  assert.equal(P.historyDbName("x", false), "lulupet-pair-x");
  assert.equal(P.lockNameFor("x", true), "lulupet-channel");
  assert.equal(P.lockNameFor("x", false), "lulupet-channel:x");
  assert.deepEqual([...P.PER_PAIR_KEYS], ["lastReadTs", "outbox", "sentKeys", "answeredReminds", "seatUnverified", "push", "upgradeNoticedFor", "upgradePingSent"]);
  assert.ok(!P.PER_PAIR_KEYS.includes("remindPairs"), "remindPairs is profile-level: it outlives removing the primary");
});

test("pairName: alias wins, else the partner character's name", () => {
  assert.equal(P.pairName({ id: "a" }, "lulu"), "噜噜");
  assert.equal(P.pairName({ id: "a" }, "lumei"), "噜妹");
  assert.equal(P.pairName({ id: "a", alias: "宝" }, "lulu"), "宝");
});

// ---- Task 2: storage, migration, reconcile (ui/pairs-store.js) ----
// ui/deps.js reads location.search at import and localStorage (dev relay override) per call
globalThis.location ??= new URL("http://localhost/");
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null }, configurable: true });
const S = await import("../js/ui/pairs-store.js");

const memStorage = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  const sets = [];
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { sets.push(k); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    snapshot: () => Object.fromEntries(m),
    sets,
  };
};
const idOf = (n) => P.pairIdFor({ server: "hosted", pairCode: codeOf(n), seat: "lulu" });
const legacy = () => ({
  "lulupet.config": JSON.stringify(stored(0)),
  "lulupet.lastReadTs": "123", "lulupet.outbox": '[{"a":1}]', "lulupet.sentKeys": '["k"]',
  "lulupet.answeredReminds": "{}", "lulupet.push": '{"on":true}',
});

test("migration: paired config → one primary, character = seat, every legacy key untouched", async () => {
  const seed = legacy();
  const st = memStorage(seed);
  const pairs = await S.bootPairs(st);
  assert.equal(pairs.items.length, 1);
  assert.equal(pairs.items[0].id, await idOf(0));
  assert.equal(pairs.items[0].addedAt, 0);
  assert.equal(pairs.current, pairs.items[0].id);
  const snap = st.snapshot();
  for (const [k, v] of Object.entries(seed)) assert.equal(snap[k], v);
  assert.deepEqual(Object.keys(snap).filter((k) => !(k in seed)).sort(), ["lulupet.character", "lulupet.pairs"]);
  assert.equal(S.profileCharacter(st), "lulu");
  assert.ok(!st.sets.includes("lulupet.config"));
});

test("migration: solo config → zero pairs, character from solo, config unchanged", async () => {
  const cfg = JSON.stringify({ server: "solo", character: "lumei" });
  const st = memStorage({ "lulupet.config": cfg });
  const pairs = await S.bootPairs(st);
  assert.deepEqual(pairs, { v: 1, current: null, items: [] });
  assert.equal(S.profileCharacter(st), "lumei");
  assert.equal(st.getItem("lulupet.config"), cfg);
});

test("migration: no config → zero pairs, no character; an existing character is kept", async () => {
  const st = memStorage();
  assert.deepEqual(await S.bootPairs(st), { v: 1, current: null, items: [] });
  assert.equal(S.profileCharacter(st), null);
  const st2 = memStorage({ "lulupet.config": JSON.stringify(stored(0)), "lulupet.character": '"lumei"' });
  await S.bootPairs(st2);
  assert.equal(S.profileCharacter(st2), "lumei");
});

test("migration: runs once — an existing lulupet.pairs is not rebuilt", async () => {
  const st = memStorage(legacy());
  await S.bootPairs(st);
  const before = st.snapshot();
  const n = st.sets.length;
  await S.bootPairs(st);
  assert.deepEqual(st.snapshot(), before);
  assert.equal(st.sets.length, n);
});

test("migratePairs: parsable rawPairs is returned unchanged", async () => {
  const raw = { v: 1, current: "x", items: [item("x", 0)] };
  const r = await P.migratePairs({ rawPairs: raw, rawConfig: stored(1), idFor: P.pairIdFor });
  assert.deepEqual(r.pairs, raw);
  assert.equal(r.changed, false);
});

test("reconcile: setup wrote a new code into lulupet.config → items[0] replaced; zero items → added as primary", async () => {
  const st = memStorage(legacy());
  await S.bootPairs(st);
  const two = P.addPair(S.loadPairs(st), { id: "second", config: stored(1) }, 5);
  const named = { ...two, items: [{ ...two.items[0], mode: "friend", alias: "A" }, two.items[1]] };
  st.setItem("lulupet.pairs", JSON.stringify(named));
  st.setItem("lulupet.config", JSON.stringify(stored(2)));
  const p = await S.bootPairs(st);
  assert.deepEqual(p.items.map((i) => i.id), [await idOf(2), "second"]);
  assert.equal(p.items[0].mode, undefined);
  assert.equal(p.items[0].alias, undefined);
  assert.equal(p.current, await idOf(2));
  // zero items + paired config (an older build wrote it)
  const st2 = memStorage({ "lulupet.pairs": JSON.stringify(empty), "lulupet.config": JSON.stringify(stored(3)) });
  const p2 = await S.bootPairs(st2);
  assert.deepEqual(p2.items.map((i) => i.id), [await idOf(3)]);
  assert.equal(p2.current, await idOf(3));
  // solo config with items present: list untouched
  const r = await P.reconcilePairs(p, { server: "solo", character: "lulu" }, P.pairIdFor);
  assert.deepEqual(r, { pairs: p, changed: false });
});

test("savePairs mirrors items[0] into lulupet.config only on change", async () => {
  const st = memStorage({ "lulupet.config": JSON.stringify(stored(0)) });
  const base = withItems(["a"]);
  S.savePairs(base, st);
  assert.deepEqual(JSON.parse(st.getItem("lulupet.config")), stored(0));
  assert.ok(!st.sets.includes("lulupet.config"));
  const two = P.addPair(base, { id: "b", config: stored(1) }, 1);
  S.savePairs(two, st);
  assert.ok(!st.sets.includes("lulupet.config"));
  const promoted = { ...two, items: [two.items[1]] };
  S.savePairs(promoted, st);
  assert.deepEqual(JSON.parse(st.getItem("lulupet.config")), stored(1));
  assert.equal(st.sets.filter((k) => k === "lulupet.config").length, 1);
  S.savePairs(empty, st);   // zero items: config left alone
  assert.deepEqual(JSON.parse(st.getItem("lulupet.config")), stored(1));
  assert.deepEqual(S.loadPairs(st), empty);
});

test("scopedStore: primary reads legacy keys, extra reads lulupet.pair.<id>.*", () => {
  const st = memStorage({ "lulupet.outbox": "[1]", "lulupet.pair.xyz.outbox": "[2]" });
  assert.deepEqual(S.scopedStore("xyz", true, st).get("outbox"), [1]);
  const extra = S.scopedStore("xyz", false, st);
  assert.deepEqual(extra.get("outbox"), [2]);
  assert.equal(extra.get("nope", "fb"), "fb");
  extra.set("lastReadTs", 9);
  assert.equal(st.getItem("lulupet.pair.xyz.lastReadTs"), "9");
  extra.remove("lastReadTs");
  assert.equal(st.getItem("lulupet.pair.xyz.lastReadTs"), null);
});

test("pairConfig: normalized config; profileCharacter ignores junk", () => {
  assert.equal(S.pairConfig(item("a", 0)).seat, "lulu");
  const st = memStorage({ "lulupet.character": '"x"' });
  assert.equal(S.profileCharacter(st), null);
  S.setProfileCharacter("lumei", st);
  assert.equal(S.profileCharacter(st), "lumei");
});

test("bootPairs never throws: a failing idFor leaves storage untouched and writes no lulupet.pairs", async () => {
  const seed = legacy();
  const st = memStorage(seed);
  const pairs = await S.bootPairs(st, async () => { throw new Error("no crypto"); });
  assert.deepEqual(pairs, empty);
  assert.deepEqual(st.snapshot(), seed);
  assert.equal(st.sets.length, 0);
});

test("reconcile: same id, different stored form (seat) → items[0].config refreshed, mode / alias kept", async () => {
  const id = await idOf(0);
  const base = { v: 1, current: id, items: [{ id, config: stored(0), mode: "friend", alias: "A", addedAt: 3 }] };
  const r = await P.reconcilePairs(base, { ...stored(0), seat: "lumei" }, P.pairIdFor);
  assert.equal(r.changed, true);
  assert.equal(r.pairs.items[0].config.seat, "lumei");
  assert.equal(r.pairs.items[0].mode, "friend");
  assert.equal(r.pairs.items[0].alias, "A");
  assert.equal((await P.reconcilePairs(base, stored(0), P.pairIdFor)).changed, false);
});

test("reconcile: new primary id equal to a later item → that duplicate is dropped, current follows", async () => {
  const id1 = await idOf(1);
  const base = { v: 1, current: "old", items: [item("old", 0), item(id1, 1), item("z", 2)] };
  const r = await P.reconcilePairs(base, stored(1), P.pairIdFor);
  assert.deepEqual(r.pairs.items.map((i) => i.id), [id1, "z"]);
  assert.equal(r.pairs.current, id1);
  assert.equal(r.pairs.items[0].addedAt, 1);
});
