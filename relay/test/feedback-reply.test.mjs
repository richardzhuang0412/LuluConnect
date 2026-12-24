// §51: the author's replies to 「意见反馈」 — the relay stores only the hash of the sender's secret; an unknown secret
// looks like "no reply yet"; admin routes 404 without the token; limits; old clients unchanged; the Worker path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../scripts/feedback.mjs";
import { sqliteAdapter, startRelay } from "../node/server.mjs";
import { StatsStore, prehash } from "../core/stats.js";
import { FeedbackStore, replyHash, FEEDBACK_LIMITS } from "../core/feedback.js";
import worker, { RelayStats } from "../worker/src/index.js";

const NOON = Date.parse("2026-12-10T04:00:00Z");
const TOKEN = "fb-token-" + "z".repeat(24);
const auth = { authorization: `Bearer ${TOKEN}` };
const secretOf = () => randomBytes(32).toString("base64url");
const hashOf = (s) => createHash("sha256").update(s).digest("base64url");
const good = (extra = {}) => ({ v: 1, category: "bug", text: "桌宠不动了", contact: null, app: { platform: "web", version: "0.34.0" }, lang: "zh", ...extra });

function store() {
  let now = NOON;
  const adapter = sqliteAdapter();
  const stats = new StatsStore(adapter, { now: () => now });
  const fb = new FeedbackStore(adapter, { now: () => now, keyOf: (d) => stats.keyOf(d) });
  return { adapter, fb, tick: (ms = 1) => { now += ms; }, get now() { return now; } };
}
const dump = (adapter) => JSON.stringify(["feedback", "feedback_reply", "feedback_msgs", "feedback_rate"].map((t) => adapter.all(`SELECT * FROM ${t}`)));
const send = (s, extra, sender = null) => s.fb.submit(JSON.stringify(good(extra)), { sender });
const check = async (s, secrets, sender = null) => s.fb.thread(JSON.stringify({ v: 1, secrets }), { sender });
const follow = (s, secret, text, sender = null) => s.fb.followup(JSON.stringify({ v: 1, secret, text }), { sender });
const say = (s, id, text) => s.fb.reply(id, JSON.stringify({ v: 1, text }));

test("the hash is stored, never the secret; reply and follow-up reach the thread; unknown = no reply yet", async () => {
  const s = store();
  const secret = secretOf(), ip = await prehash("ip", "198.51.100.7");
  assert.equal(await replyHash(secret), hashOf(secret));
  const r = await send(s, { reply: hashOf(secret) }, ip);
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { ok: true, reply: true });
  const id = s.fb.list(new URLSearchParams()).body.items[0].id;

  const quiet = await check(s, [secret], ip);
  const unknown = await check(s, [secretOf()], ip);
  assert.deepEqual(quiet, unknown, "no reply yet and unknown secret are the same answer");
  assert.deepEqual(quiet.body, { v: 1, threads: [{ messages: [] }] });

  s.tick();
  assert.equal(say(s, id, "  修好了\u0007，更新一下  ").status, 201);
  s.tick();
  assert.equal((await follow(s, secret, "还是不动", ip)).status, 201);
  const got = (await check(s, [secretOf(), secret])).body.threads;
  assert.deepEqual(got[0], { messages: [] }, "same order as asked");
  assert.deepEqual(got[1].messages.map((m) => [m.from, m.text]), [["author", "修好了，更新一下"], ["user", "还是不动"]]);
  assert.ok(!dump(s.adapter).includes(secret), "the secret is nowhere in the database");
  assert.ok(dump(s.adapter).includes(hashOf(secret)));
  assert.ok(!dump(s.adapter).includes("198.51.100") && !dump(s.adapter).includes(ip));

  const listed = s.fb.list(new URLSearchParams(`since=${NOON}`)).body;
  assert.equal(listed.items.length, 0, "the item itself is old");
  assert.deepEqual(listed.followups.map((f) => [f.id, f.text, f.itemText]), [[id, "还是不动", "桌宠不动了"]], "but its new follow-up shows");
  const item = s.fb.get(id).body.item;
  assert.equal(item.canReply, true);
  assert.deepEqual([item.replies.length, item.followups.length], [1, 1]);
  assert.ok(!JSON.stringify([listed, item]).includes(hashOf(secret)), "the hash is not handed out either");
});

test("an old client (no reply field) is stored as before and cannot be replied to; bad fields are refused", async () => {
  const s = store();
  const r = await send(s, {});
  assert.deepEqual(r.body, { ok: true });
  const [it] = s.fb.list(new URLSearchParams()).body.items;
  assert.equal(it.canReply, false);
  assert.equal(say(s, it.id, "hi").status, 409);
  assert.equal(say(s, "0123456789abcdef", "hi").status, 404);
  assert.equal(say(s, "../x", "hi").status, 400);
  assert.equal(say(s, it.id, " ").status, 400);
  assert.equal((await send(s, { reply: "short" })).status, 400);
  assert.equal((await send(s, { reply: 5 })).status, 400);
  for (const secrets of [[], ["x"], "x", Array(11).fill(secretOf())]) assert.equal((await check(s, secrets)).status, 400);
  assert.equal((await check(s, Array(10).fill(secretOf()))).status, 200);
  assert.equal((await follow(s, secretOf(), "在吗")).status, 410);
  assert.equal((await follow(s, secretOf(), "字".repeat(2001))).status, 400);
  assert.equal((await follow(s, "nope", "在吗")).status, 400);
  assert.equal((await s.fb.thread("x".repeat(FEEDBACK_LIMITS.maxBody + 1))).status, 413);
});

test("limits: follow-ups share the sender's hourly bucket and the daily cap; checks have their own; threads are capped", async () => {
  const s = store();
  const secret = secretOf(), ip = await prehash("ip", "198.51.100.9");
  await send(s, { reply: hashOf(secret) }, ip);
  for (let i = 0; i < 4; i++) assert.equal((await follow(s, secret, `${i}`, ip)).status, 201);
  const sixth = await follow(s, secret, "again", ip);
  assert.equal(sixth.status, 429);
  assert.ok(Number(sixth.headers["Retry-After"]) > 0);
  assert.equal((await send(s, {}, ip)).status, 429, "one bucket");
  for (let i = 0; i < FEEDBACK_LIMITS.checksPerSenderPerHour; i++) assert.equal((await check(s, [secret], ip)).status, 200);
  assert.equal((await check(s, [secret], ip)).status, 429);
  assert.equal((await check(s, [secret], await prehash("ip", "198.51.100.10"))).status, 200);

  const id = s.fb.list(new URLSearchParams()).body.items[0].id;
  for (let i = 4; i < FEEDBACK_LIMITS.maxUserPerThread; i++) assert.equal((await follow(s, secret, "x")).status, 201);
  assert.deepEqual((await follow(s, secret, "x")).body, { error: "thread full" });
  for (let i = 0; i < FEEDBACK_LIMITS.maxAuthorPerThread; i++) assert.equal(say(s, id, "r").status, 201);
  assert.equal(say(s, id, "r").status, 429);

  // daily cap counts follow-ups too
  const have = 1 + FEEDBACK_LIMITS.maxUserPerThread;
  for (let i = have; i < FEEDBACK_LIMITS.perDay; i++) assert.equal((await send(s, {})).status, 201);
  assert.equal((await send(s, {})).status, 429);
  const other = secretOf();
  assert.equal((await follow(s, other, "x")).status, 429);
});

test("delete and the 180-day purge take the hash and the messages with the item", async () => {
  const s = store();
  const a = secretOf(), b = secretOf();
  await send(s, { reply: hashOf(a) });
  await send(s, { reply: hashOf(b) });
  const items = s.fb.list(new URLSearchParams()).body.items;
  for (const it of items) say(s, it.id, "收到");
  s.fb.remove(items[0].id);
  assert.equal(s.adapter.all("SELECT * FROM feedback_reply").length, 1);
  assert.equal(s.adapter.all("SELECT * FROM feedback_msgs").length, 1);
  s.fb.purge(NOON + (FEEDBACK_LIMITS.keepDays + 1) * 86_400_000);
  for (const t of ["feedback", "feedback_reply", "feedback_msgs"]) assert.equal(s.adapter.all(`SELECT * FROM ${t}`).length, 0, t);
});

/** The same walk over HTTP, for both servers. `call(method, path, body, headers)` → Response. */
async function walk(call) {
  for (const path of ["/thread", "/followup"]) {   // a browser asks first
    const pre = await call("OPTIONS", path, null, { origin: "https://app.richzlulupet.com", "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
    assert.equal(pre.status, 204, `preflight ${path}`);
    assert.ok(pre.headers.get("access-control-allow-origin"));
    assert.match(pre.headers.get("access-control-allow-headers"), /Content-Type/i);
  }
  const secret = secretOf();
  const sent = await call("POST", "", good({ reply: hashOf(secret) }));
  assert.deepEqual(await sent.json(), { ok: true, reply: true });
  const { items } = await (await call("GET", "", null, auth)).json();
  const id = items[0].id;
  for (const [method, path, body] of [["GET", ""], ["GET", `/${id}`], ["POST", `/${id}/reply`, { v: 1, text: "x" }], ["DELETE", `/${id}`], ["GET", "/thread"]]) {
    for (const h of [{}, { authorization: "Bearer nope" }]) {
      const r = await call(method, path, body, h);
      assert.equal(r.status, 404, `${method} ${path}`);
      assert.deepEqual(await r.json(), { error: "Not found" });
    }
  }
  assert.equal((await call("POST", `/${id}/reply`, { v: 1, text: "已经修好啦" }, auth)).status, 201);
  const thread = await call("POST", "/thread", { v: 1, secrets: [secret] });
  assert.equal(thread.status, 200);
  assert.equal(thread.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual((await thread.json()).threads[0].messages.map((m) => m.text), ["已经修好啦"]);
  const f = await call("POST", "/followup", { v: 1, secret, text: "谢谢" });
  assert.equal(f.status, 201);
  assert.equal(f.headers.get("access-control-allow-origin"), "*");
  const shown = await (await call("GET", `/${id}`, null, auth)).json();
  assert.deepEqual(shown.item.followups.map((m) => m.text), ["谢谢"]);
}
const request = (base) => (method, path, body, headers = {}) => new Request(`${base}/_relay/feedback${path}`, {
  method, headers: { "content-type": "application/json", ...headers }, ...(body && method === "POST" ? { body: JSON.stringify(body) } : {}),
});

test("Node server: the whole thread over HTTP; nothing secret in the log", async () => {
  const logs = [];
  const srv = await startRelay({ port: 0, log: (l) => logs.push(l), statsToken: TOKEN });
  try {
    await walk((...a) => fetch(request(srv.url)(...a)));
    assert.doesNotMatch(logs.join("\n"), /[A-Za-z0-9_-]{43}/);
  } finally { await srv.close(); }
});

test("Worker → RelayStats: the whole thread", async (t) => {
  t.mock.method(Date, "now", () => NOON);
  const db = new DatabaseSync(":memory:");
  let alarm = null;
  const ctx = {
    storage: {
      sql: { exec: (q, ...args) => { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) ? st.all(...args) : (st.run(...args), []); return { toArray: () => rows }; } },
      transactionSync: (fn) => { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
      getAlarm: async () => alarm, setAlarm: async (x) => { alarm = x; },
    },
  };
  const obj = new RelayStats(ctx);
  const env = { RELAY_MODE: "hosted", BLOCK_UNOFFICIAL_CLIENTS: "1", STATS_TOKEN: TOKEN, PAIRS: {}, STATS: { idFromName: (n) => n, get: () => ({ fetch: (url, init) => obj.fetch(new Request(url, init)) }) } };
  await walk((...a) => worker.fetch(request("https://relay.test")(...a), env, { waitUntil() {} }));
  assert.ok(alarm);
});

test("scripts/feedback.mjs: list / show / reply; nothing sent without --yes; the token is never printed", async () => {
  const srv = await startRelay({ port: 0, log: () => {}, statsToken: TOKEN });
  const dir = mkdtempSync(join(tmpdir(), "lulu-fb-"));
  try {
    const tokenFile = join(dir, "token"), textFile = join(dir, "reply.txt");
    writeFileSync(tokenFile, TOKEN + "\n", { mode: 0o600 });
    writeFileSync(textFile, "修好了，更新一下\n");
    const secret = secretOf();
    const send = await fetch(`${srv.url}/_relay/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(good({ text: "坏了\u009b31m\u202e", reply: hashOf(secret) })) });
    assert.equal(send.status, 201);
    const cli = async (...a) => {
      const lines = [];
      const code = await run([...a, "--url", srv.url, "--token-file", tokenFile], { out: (s) => lines.push(s) });
      return { code, out: lines.join("\n") };
    };
    const list = await cli("list", "--since", "2020-01-01");
    const id = list.out.match(/^[0-9a-f]{16}/)[0];
    assert.match(list.out, /可回复/);
    assert.ok(!/[\u009b\u202e]/.test(list.out), "control characters never reach the terminal");
    const dry = await cli("reply", id, "--file", textFile);
    assert.equal(dry.code, 1);
    assert.match(dry.out, /-----\n修好了，更新一下\n-----/);
    assert.equal(srv.stats.feedback.get(id).body.item.replies.length, 0, "no --yes, nothing sent");
    const sent = await cli("reply", id, "--file", textFile, "--yes");
    assert.equal(sent.code, 0);
    assert.deepEqual(srv.stats.feedback.get(id).body.item.replies.map((m) => m.text), ["修好了，更新一下"]);
    const shown = await cli("show", id);
    assert.match(shown.out, /作者 · .*\n  > 修好了/);
    for (const r of [list, dry, sent, shown]) assert.ok(!r.out.includes(TOKEN));
    await assert.rejects(run(["list", "--url", "http://example.com", "--token-file", tokenFile], { out() {} }), /https/);
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a repeated send is stored once, takes a new contact, counts toward the hourly limit; other words are refused", async () => {
  const s = store();
  const secret = secretOf(), ip = await prehash("ip", "198.51.100.30");
  const items = () => s.fb.list(new URLSearchParams()).body.items;
  assert.deepEqual((await send(s, { reply: hashOf(secret) }, ip)).body, { ok: true, reply: true });
  assert.equal(items()[0].contact, null);
  assert.deepEqual((await send(s, { reply: hashOf(secret), contact: "wx: a" }, ip)).body, { ok: true, reply: true });
  assert.deepEqual([items().length, items()[0].contact], [1, "wx: a"]);
  await send(s, { reply: hashOf(secret) }, ip);
  assert.equal(items()[0].contact, "wx: a", "a retry without one keeps it");
  assert.equal((await send(s, { reply: hashOf(secret), text: "改过的" }, ip)).status, 400);
  assert.equal((await send(s, { reply: hashOf(secret) }, ip)).status, 201);
  assert.equal((await send(s, { reply: hashOf(secret) }, ip)).status, 429, "the sixth this hour");
  assert.equal(items().length, 1);
});

test("the daily count of follow-ups has an index, and a sender over the hourly limit never reaches it", async () => {
  const s = store();
  const plan = s.adapter.all("EXPLAIN QUERY PLAN SELECT COUNT(*) AS n FROM feedback_msgs WHERE who = 'user' AND ts >= ?", 0);
  assert.match(JSON.stringify(plan), /feedback_msgs_by_who_ts/);
  const ip = await prehash("ip", "198.51.100.31");
  for (let i = 0; i < 5; i++) await send(s, {}, ip);
  let counted = false;
  const dayFull = s.fb.dayFull.bind(s.fb);
  s.fb.dayFull = (now) => { counted = true; return dayFull(now); };
  assert.equal((await send(s, {}, ip)).status, 429);
  assert.equal(counted, false);
});
