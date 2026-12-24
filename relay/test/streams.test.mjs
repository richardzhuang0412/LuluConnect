// The room's stream cap and dead connections: a device that slept, changed network or was killed leaves its socket or
// SSE stream behind with no close. At the cap the relay drops what is taken for dead before refusing (relay.makeRoom).
import { test } from "node:test";
import assert from "node:assert/strict";
import { local, RID, sse } from "./helpers.mjs";
import { newSocketState, onFrame, admitSocket, PING } from "../core/socket.js";
import { statusClass } from "../core/stats.js";
import { PairRelay } from "../worker/src/index.js";

const ENV = { n: "AAAAAAAAAAAAAAAA", c: "Q".repeat(64) };
const P = (path) => `/pairs/${RID}/${path}.json`;
const MIN = 60_000;

/** A device connecting as the Mac does: one socket, the messages and presence subscriptions. Never closed by itself. */
async function device(relay) {
  const ok = admitSocket(relay, { root: "pairs", id: RID });
  if (!ok.rid) return { refused: ok };
  const h = { state: newSocketState({ root: "pairs", id: RID, now: relay.now() }), out: [], closed: null,
    send: (t) => h.out.push(JSON.parse(t)), close: (code, reason) => { h.closed = { code, reason }; }, save() {} };
  relay.addSocket(RID, h);
  let id = 0;
  h.frame = (f) => onFrame(relay, RID, h, JSON.stringify({ id: ++id, ...f }));
  await h.frame({ op: "sub", path: "messages" });
  await h.frame({ op: "sub", path: "presence" });
  return h;
}

test("10 abandoned sockets fill a pair's 20 streams; once silent for 3 minutes one is dropped for the next device", async () => {
  const { relay, clock } = local();
  const dead = [];
  for (let i = 0; i < 10; i++) dead.push(await device(relay));
  assert.equal(relay.streamCount(RID), 20);
  clock.t += 2 * MIN;
  const early = await device(relay);
  assert.deepEqual([early.refused?.status, early.refused?.error, early.refused?.scope], [429, "Too many streams", "streams"],
    "not yet silent long enough: they may be alive");
  clock.t += 2 * MIN;
  const next = await device(relay);
  assert.equal(next.refused, undefined);
  assert.equal(relay.streamCount(RID), 20, "one made way");
  assert.equal(relay.socketCount(RID), 10);
  assert.equal(dead.filter((h) => h.closed).length, 1, "only one");
  assert.deepEqual(dead[0].closed, { code: 1001, reason: "stale" });
});

test("sockets that keep talking (or pinging) are never dropped; a dropped one's held presence is stored", async () => {
  const { relay, clock } = local();
  const writes = await device(relay), pings = await device(relay), gone = await device(relay);
  await gone.frame({ op: "put", path: "presence/lulu", body: { lastSeen: clock.t, ...ENV } });
  await gone.frame({ op: "put", path: "presence/lulu", body: { lastSeen: clock.t + 1, ...ENV } });   // held in the socket only
  const held = clock.t + 1;
  assert.notEqual(relay.store.node(RID, "presence/lulu").lastSeen, held);
  for (let i = 0; i < 7; i++) await device(relay);
  clock.t += 5 * MIN;
  await writes.frame({ op: "get", path: "read/lulu" });
  await onFrame(relay, RID, pings, PING);   // the real path (the Node relay; the object's auto-response is below)
  clock.t += MIN;
  assert.equal((await device(relay)).refused, undefined);
  assert.equal(writes.closed, null);
  assert.equal(pings.closed, null);
  assert.equal(gone.closed.code, 1001);
  assert.equal(relay.store.node(RID, "presence/lulu").lastSeen, held);
});

const beat = (h, name, id) => h.frame({ op: "put", path: `presence/${name}`, body: { lastSeen: 1, device: id, ...ENV } });

test("a full room with a healthy silent listener: dead sockets go first, one per newcomer", async () => {
  const { relay, clock } = local();
  const listener = await device(relay);   // never writes, the longest silent: a web tab yielding to the Mac
  clock.t += MIN;
  const dead = [];
  for (let i = 0; i < 9; i++) {
    const h = await device(relay);
    await beat(h, "lulu", `mac-${i}`);
    dead.push(h);
  }
  clock.t += 10 * MIN;
  for (let n = 1; n <= 3; n++) {
    const next = await device(relay);
    assert.equal(next.refused, undefined);
    assert.equal(dead.filter((h) => h.closed).length, n);
    assert.equal(listener.closed, null);
  }
});

test("a device's older socket goes before anything only silent", async () => {
  const { relay, clock } = local({ limits: { maxStreams: 6 } });
  const quiet = await device(relay);
  await beat(quiet, "lumei", "phone");
  clock.t += MIN;
  const old = await device(relay);
  await beat(old, "lulu", "mac");
  clock.t += MIN;
  const newer = await device(relay);
  await beat(newer, "lulu", "mac");
  clock.t += 5 * MIN;
  assert.equal((await device(relay)).refused, undefined);
  assert.deepEqual([quiet.closed, old.closed?.code, newer.closed], [null, 1001, null]);
});

test("room-bucket refusals on a socket are counted as the room's (429room)", async () => {
  const { relay } = local({ limits: { requestsPerMin: 1, requestBurst: 4 } });
  relay.statsSink = () => {};
  const h = await device(relay);   // the upgrade and two subscriptions take 3
  h.state.st = { c: "test", cc: null, h: {}, d: [] };
  await h.frame({ op: "get", path: "read/lulu" });
  await h.frame({ op: "get", path: "read/lulu" });
  await h.frame({ op: "sub", path: "read" });
  assert.deepEqual(h.out.slice(-2).map((f) => f.status), [429, 429]);
  assert.equal(JSON.stringify(h.state.st).match(/429room/g)?.length, 2);
  assert.equal(admitSocket(relay, { root: "pairs", id: RID }).scope, "room");
});

test("subscriptions are refused only when nothing is dead; the statistics say which cap it was", async () => {
  const { relay, clock } = local({ limits: { maxStreams: 2 } });
  await device(relay);
  const ok = admitSocket(local().relay, { root: "pairs", id: RID });
  assert.ok(ok.rid);
  clock.t += 4 * MIN;
  const b = await device(relay);
  assert.equal(b.refused, undefined);
  await b.frame({ op: "sub", path: "messages" });
  assert.equal(b.out.at(-1).status, 429);
  assert.equal(statusClass(429, "streams"), "429streams");
  assert.equal(statusClass(429, "subs"), "429subs");
  assert.equal(statusClass(429), "429");
});

test("SSE: at the cap the oldest streams past 3 minutes end, only as many as needed", async () => {
  const { call, relay, clock } = local({ limits: { maxStreams: 3 } });
  const open = () => call("GET", P("presence"), undefined, { accept: "text/event-stream" });
  const a = sse(await open());
  clock.t += MIN;
  const b = sse(await open());
  clock.t += 4 * MIN;
  const c = sse(await open());
  const d = await open();
  assert.equal(d.status, 200);
  assert.equal(relay.streamCount(RID), 3, "one made way, not every old one");
  assert.equal((await a.next()).event, "put");
  await assert.rejects(a.next(), /stream ended/, "the oldest ended");
  assert.equal((await open()).status, 200, "then the next oldest");
  const full = await open();
  assert.equal(full.status, 429);
  assert.equal(full.headers.get("x-relay-throttle"), "streams");
  for (const s of [b, c]) await s.close().catch(() => {});
  await d.body.cancel();
});

test("Durable Object: hibernating sockets and SSE bridges are dropped the same way (auto-response pings count)", () => {
  const { relay, clock } = local({ limits: { maxStreams: 4 } });
  const sock = (attachment, pinged = null) => {
    const ws = { readyState: 1, closed: null, pinged, deserializeAttachment: () => attachment, serializeAttachment() {}, send() {},
      close(code, reason) { this.closed = reason; this.readyState = 2; } };
    return ws;
  };
  const client = (at) => ({ ws: 1, root: "pairs", id: RID, at, subs: [{ id: 1, segs: ["messages"], q: null }], vol: {} });
  const old = clock.t - 10 * MIN;
  const dead = sock(client(old)), pinging = sock(client(old), clock.t - MIN);
  const bridgeOld = sock({ segs: ["presence"], q: null }), bridgeNew = sock({ segs: ["presence"], q: null, at: clock.t });
  const obj = Object.create(PairRelay.prototype);
  const all = [dead, pinging, bridgeNew, bridgeOld];
  obj.ctx = { getWebSockets: () => all, getWebSocketAutoResponseTimestamp: (ws) => (ws.pinged === null ? null : new Date(ws.pinged)) };
  relay.externalSinks = () => obj.socketSinks();
  relay.sockets = () => obj.clientSockets();
  assert.equal(relay.streamCount(RID), 4);
  assert.ok(relay.makeRoom(RID, () => relay.streamCount(RID) >= 4));
  assert.deepEqual(all.map((ws) => ws.closed), ["stale", null, null, null], "the dead socket was enough");
  assert.ok(relay.makeRoom(RID, () => relay.streamCount(RID) >= 3));
  assert.equal(bridgeOld.closed, "stale", "a bridge from before `at` counts as the oldest");
  assert.equal(bridgeNew.closed, null);
});
