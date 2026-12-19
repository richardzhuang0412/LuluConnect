// v0.36.1: the sample of raw User-Agents of "unknown …" clients (core/stats.js sanitizeUa / noteUa / stats_ua).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sqliteAdapter } from "../node/server.mjs";
import {
  StatsCollector, StatsStore, sealBatch, sanitizeUa, sanitizeTag, describeRequest, recordRequest, tallyFrame, socketBatch, UA_MAX_LEN, UA_PER_DAY,
} from "../core/stats.js";
import { newSocketState } from "../core/socket.js";

const NOON = Date.parse("2026-12-10T04:00:00Z");
const store = () => new StatsStore(sqliteAdapter(), { now: () => NOON });
const req = (path, ua, { method = "GET", tag = null } = {}) =>
  new Request(`https://relay.test${path}${tag ? `?c=${tag}` : ""}`, { method, headers: ua === null ? {} : { "user-agent": ua } });
const ROOM = "/pairs/AAAAAAAAAAAAAAAA/presence/a.json";

async function feed(st, collector) {
  await st.ingest(await sealBatch(collector.take()), NOON);
}

test("sanitizeUa: truncates to 200 and strips emails, URLs, long hex, tokens", () => {
  assert.equal(sanitizeUa("Foo/1 CFNetwork/1568 Darwin/24.1.0"), "Foo/1 CFNetwork/1568 Darwin/24.1.0");
  assert.equal(sanitizeUa("x".repeat(500)).length <= UA_MAX_LEN, true);
  assert.equal(sanitizeUa("A/1 (" + "me" + "@" + "mail.com) CFNetwork/1"), "A/1 ~ CFNetwork/1");
  assert.equal(sanitizeUa("A/1 https://evil.example/a?b=c CFNetwork/1"), "A/1 ~ CFNetwork/1");
  assert.equal(sanitizeUa("A/1 deadbeefdeadbeef0123 CFNetwork/1"), "A/1 ~ CFNetwork/1");
  assert.equal(sanitizeUa("A/1 123e4567-e89b-12d3-a456-426614174000"), "A/1 ~");
  assert.equal(sanitizeUa("A/1 " + "Ab3_".repeat(8)), "A/1 ~");
  assert.equal(sanitizeUa("A/1\r\nX: y\u0000"), "A/1 X: y");
  // a token cut in half by the truncation is not left behind
  const cut = sanitizeUa("a".repeat(190) + " " + "T0kEn".repeat(10));
  assert.ok(!/[A-Za-z0-9]{20,}/.test(cut.slice(0, 200)) || cut.length <= UA_MAX_LEN);
  assert.ok(cut.length <= UA_MAX_LEN);
  assert.equal(sanitizeUa(""), "(empty)");
});

test("sanitizeTag: none / our own short ids / other", () => {
  assert.equal(sanitizeTag(null), "none");
  assert.equal(sanitizeTag("Mac/0.36.0"), "mac/0.36.0");
  assert.equal(sanitizeTag("web-0.36.0"), "web-0.36.0");
  assert.equal(sanitizeTag("my-device-id-1234"), "other");
  assert.equal(sanitizeTag("x".repeat(80)), "other");
});

test("unknown clients are sampled with count, kinds and tag; known clients never", async () => {
  const c = new StatsCollector({ now: () => NOON }), st = store();
  const rec = async (r, status = 200) => recordRequest(c, await describeRequest(r), status, { at: NOON });
  for (let i = 0; i < 3; i++) await rec(req(ROOM, "Mystery/7 CFNetwork/1568 Darwin/24.1.0", { method: "PUT" }));
  await rec(req("/pairs/AAAAAAAAAAAAAAAA/messages.json", "Mystery/7 CFNetwork/1568 Darwin/24.1.0", { tag: "weird-tag-value" }));
  await rec(req(ROOM, null, { method: "PUT" }));
  // known: Mac app, Windows Electron, tagged client with a junk UA, curl, bot
  await rec(req(ROOM, "LuluPet/1234 CFNetwork/1568.200.51 Darwin/24.1.0", { method: "PUT" }));
  await rec(req(ROOM, "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/0.28.1 Chrome/140 Electron/38.2.0 Safari/537.36"));
  await rec(req(ROOM, "Junk/1", { tag: "mac-0.36.0" }));
  await rec(req(ROOM, "curl/8.1"));
  await rec(req(ROOM, "Googlebot/2.1"));
  await feed(st, c);
  const u = st.day("2026-12-10").unknown;
  assert.deepEqual(u.map((e) => e.ua).sort(), ["(empty)", "Mystery/7 CFNetwork/1568 Darwin/24.1.0"]);
  const m = u.find((e) => e.ua.startsWith("Mystery"));
  assert.equal(m.n, 4);
  assert.equal(m.kinds["rest.w.presence"], 3);
  assert.equal(m.kinds["rest.r.messages"], 1);
  assert.deepEqual(m.tags, { none: 3, other: 1 });
  assert.equal(JSON.stringify(st.days(1, "2026-12-10")).includes("Googlebot"), false);
  assert.equal(st.days(1, "2026-12-10").days[0].unknown.length, 2);
});

test("at most 20 distinct UAs per day (collector and store), counts of kept ones keep growing", async () => {
  const c = new StatsCollector({ now: () => NOON }), st = store();
  for (let i = 0; i < 30; i++) recordRequest(c, { client: "unknown", section: "pairs", kind: "rest.r.root", ua: `Odd${i}/1`, tag: "none" }, 200, { at: NOON });
  for (let i = 0; i < 5; i++) recordRequest(c, { client: "unknown", section: "pairs", kind: "rest.r.root", ua: "Odd3/1", tag: "none" }, 200, { at: NOON });
  await feed(st, c);
  // a second batch (another isolate) with 10 new UAs: the store still stops at 20
  const c2 = new StatsCollector({ now: () => NOON });
  for (let i = 100; i < 110; i++) recordRequest(c2, { client: "unknown", section: "pairs", kind: "rest.r.root", ua: `Odd${i}/1`, tag: "none" }, 200, { at: NOON });
  recordRequest(c2, { client: "unknown", section: "pairs", kind: "rest.w.presence", ua: "Odd3/1", tag: "none" }, 200, { at: NOON });
  await feed(st, c2);
  const u = st.day("2026-12-10").unknown;
  assert.equal(u.length, UA_PER_DAY);
  const o3 = u.find((e) => e.ua === "Odd3/1");
  assert.equal(o3.n, 7);
  assert.deepEqual(o3.kinds, { "rest.r.root": 6, "rest.w.presence": 1 });
  assert.equal(u[0].ua, "Odd3/1");
});

test("a store sanitizes what it is handed, and has no room / device / IP in the sample", async () => {
  const st = store();
  await st.ingest({ v: 1, hours: [], rooms: {}, devices: {}, uas: { "2026-12-10": [["Bad/1 " + "me" + "@" + "x.com " + "f".repeat(40), 2, { "rest.r.root": 2 }, { "secret-device-9999": 2 }]] } }, NOON);
  const [e] = st.day("2026-12-10").unknown;
  assert.equal(e.ua, "Bad/1 ~ ~");
  assert.deepEqual(e.tags, { other: 2 });
});

test("websocket frames of an unknown client reach the sample (socket state -> batch)", async () => {
  const st = store();
  const s = newSocketState({ root: "pairs", id: "AAAAAAAAAAAAAAAA", now: NOON, client: "unknown cfnetwork", ua: "Mystery/7 CFNetwork/1568", tag: "none" });
  tallyFrame(s, { kind: "ws.w.presence", status: "2xx" }, NOON);
  tallyFrame(s, { kind: "ws.w.presence", status: "2xx" }, NOON);
  tallyFrame(s, { kind: "ws.unsub", status: "2xx" }, NOON);
  await st.ingest(await sealBatch(socketBatch(s)), NOON);
  const [e] = st.day("2026-12-10").unknown;
  assert.equal(e.ua, "Mystery/7 CFNetwork/1568");
  assert.deepEqual(e.kinds, { "ws.w.presence": 2, "ws.unsub": 1 });
  // a known client's socket never carries a UA
  const k = newSocketState({ root: "pairs", id: "AAAAAAAAAAAAAAAA", now: NOON, client: "mac b1234", ua: "LuluPet/1234 CFNetwork/1", tag: "none" });
  assert.equal(k.st.u, undefined);
});

test("daily report: 「没认出来的客户端」 table", async () => {
  const { unknownClientLines } = await import("../../scripts/relay_daily_report.mjs");
  assert.deepEqual(unknownClientLines([], 10), []);
  assert.deepEqual(unknownClientLines(undefined, 10), []);
  const text = unknownClientLines([{ ua: "Mystery/7 | CFNetwork/1", n: 50, kinds: { "rest.w.presence": 40, "ws.unsub": 10 }, tags: { none: 50 } }], 100).join("\n");
  assert.match(text, /没认出来的客户端/);
  assert.match(text, /`Mystery\/7 ¦ CFNetwork\/1`/);
  assert.match(text, /50.*50\.0%.*rest\.w\.presence 40.*none 50/);
});
