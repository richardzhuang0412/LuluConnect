// §51: the sender's side of the author's replies (js/core/feedback-threads.js), against the real Node relay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import * as F from "../js/core/feedback.js";
import * as T from "../js/core/feedback-threads.js";
import { startRelay } from "../../relay/node/server.mjs";
import { startFeedbackStub } from "./feedback-stub.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const memStore = () => {
  const m = new Map();
  return { get: (k, d = null) => (m.has(k) ? structuredClone(m.get(k)) : d), set: (k, v) => m.set(k, structuredClone(v)), remove: (k) => m.delete(k), map: m };
};
const counting = () => { const calls = []; const f = (url, init) => { calls.push({ url, body: init.body }); return fetch(url, init); }; f.calls = calls; return f; };
const TOKEN = "t-" + "q".repeat(30);
const DAY = 86_400_000;

/** A form that sends to `base`, like the sheet. */
function formFor(storage, base, fetchFn = fetch) {
  return F.createFeedbackForm({ storage, platform: "web", version: "0.34.0", begin: (d) => T.beginSend(storage, d),
    send: (p, meta) => F.sendFeedback(p, { base, fetchFn, meta }), end: (t, fate) => T.endSend(storage, t, fate) });
}

test("a ticket: 32 random bytes and their SHA-256, both base64url", async () => {
  const a = await T.makeTicket(), b = await T.makeTicket();
  assert.match(a.secret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(a.reply, createHash("sha256").update(a.secret).digest("base64url"));
  assert.notEqual(a.secret, b.secret);
  assert.equal(await T.makeTicket({}), null, "no crypto: sent without replies");
});

test("against the relay: send → reply → one notice → answer; the secret only travels in thread / follow-up bodies", async () => {
  const srv = await startRelay({ port: 0, log: () => {}, statsToken: TOKEN });
  const admin = (path, init = {}) => fetch(`${srv.url}/_relay/feedback${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" } });
  try {
    const storage = memStore(), fetchFn = counting();
    const form = formFor(storage, srv.url, fetchFn);
    form.setText("点了去找 TA 卡住了");
    assert.equal(await form.submit(), "sent");
    assert.equal(form.state().message, "收到啦！作者回复后会在这里告诉你");
    const [t] = T.loadThreads(storage);
    assert.deepEqual([t.category, t.text, t.messages], ["bug", "点了去找 TA 卡住了", []]);
    assert.ok(!fetchFn.calls[0].body.includes(t.secret), "the send carries only the hash");

    const { items } = await (await admin("")).json();
    assert.equal(items[0].canReply, true);
    assert.equal((await admin(`/${items[0].id}/reply`, { method: "POST", body: JSON.stringify({ v: 1, text: "修好了" }) })).status, 201);

    const shown = [], opened = [];
    let quiet = true, press;
    const notice = T.createReplyNotice({ storage, quiet: () => quiet, open: (s) => opened.push(s),
      show: (thread, onShown) => { shown.push(thread.secret); onShown(); return new Promise((r) => { press = r; }); } });
    assert.equal(await T.pollThreads({ storage, base: srv.url, fetchFn, force: true }), true);
    assert.equal(T.isUnread(T.loadThreads(storage)[0]), true);
    notice();
    assert.equal(shown.length, 0, "勿扰 / hidden: waits");
    quiet = false;
    notice(); notice();
    assert.deepEqual(shown, [t.secret], "once");
    press(0);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(opened, [t.secret]);
    // remembered across launches
    const again = T.createReplyNotice({ storage, open: () => {}, show: () => { throw new Error("noticed twice"); } });
    assert.equal(again(), null);
    T.markRead(storage, t.secret);
    assert.equal(T.isUnread(T.loadThreads(storage)[0]), false);

    assert.equal(await T.sendFollowup({ storage, secret: t.secret, text: "  谢谢！ ", base: srv.url, fetchFn }), "sent");
    assert.deepEqual(T.loadThreads(storage)[0].messages.map((m) => [m.from, m.text]), [["author", "修好了"], ["user", "谢谢！"]]);
    assert.equal(T.needsNotice(T.loadThreads(storage)[0]), false, "my own follow-up is no notice");
    assert.ok(fetchFn.calls.every((c) => !c.url.includes(t.secret)), "never in a URL");
    assert.equal(await T.sendFollowup({ storage, secret: (await T.makeTicket()).secret, text: "x", base: srv.url, fetchFn }), "gone");
    // a second reply → a second notice
    assert.equal((await admin(`/${items[0].id}/reply`, { method: "POST", body: JSON.stringify({ v: 1, text: "不客气" }) })).status, 201);
    await T.pollThreads({ storage, base: srv.url, fetchFn, force: true });
    assert.equal(T.needsNotice(T.loadThreads(storage)[0]), true);
  } finally { await srv.close(); }
});

test("polling: nothing without a ticket; at most every 6 h; stops 30 days after the last activity; failures keep tickets", async () => {
  const storage = memStore(), now = 1_800_000_000_000;
  let calls = 0, fail = false;
  const fetchFn = async () => { calls++; if (fail) throw new Error("offline"); return { status: 200, json: async () => ({ v: 1, threads: [{ messages: [] }] }) }; };
  const poll = (extra) => T.pollThreads({ storage, base: "https://relay.example", fetchFn, now, ...extra });
  await poll({ force: true });
  assert.equal(calls, 0, "never sent anything: no request, ever");
  assert.equal(storage.map.size, 0);
  T.addThread(storage, { secret: "s".repeat(43), category: "idea", text: "x", now });
  await poll({});
  assert.equal(calls, 1);
  await poll({ now: now + T.POLL_MS - 1 });
  assert.equal(calls, 1, "not within 6 h");
  await poll({ now: now + T.POLL_MS });
  assert.equal(calls, 2);
  await poll({ now: now + 1000, force: true });
  assert.equal(calls, 3, "at launch");
  fail = true;
  const before = T.loadThreads(storage);
  assert.equal(await poll({ now: now + 2 * T.POLL_MS }), false);
  assert.deepEqual(T.loadThreads(storage), before, "a failed check changes no ticket");
  for (const status of [404, 429, 500]) await T.pollThreads({ storage, base: "https://relay.example", now, force: true, fetchFn: async () => ({ status }) });
  assert.deepEqual(T.loadThreads(storage), before, "an old or unhappy relay neither");
  const n = calls;
  await poll({ now: now + 30 * DAY, force: true });
  assert.equal(calls, n, "30 days quiet: closed");
  assert.equal(T.loadThreads(storage).length, 1, "but still listed");
  T.deleteThread(storage, "s".repeat(43));
  assert.ok(!JSON.stringify([...storage.map]).includes("sss"), "deleting removes the secret");
});

test("an old relay (no reply:true) keeps the old thanks and no ticket", async () => {
  const stub = await startFeedbackStub();   // answers {"ok":true} like a relay before §51
  try {
    const storage = memStore(), form = formFor(storage, stub.url);
    form.setText("夸夸");
    assert.equal(await form.submit(), "sent");
    assert.equal(form.state().message, "谢谢！已经收到啦");
    assert.deepEqual(T.loadThreads(storage), []);
    assert.ok(stub.received[0].reply);
  } finally { await stub.close(); }
});

test("plain text: markup stays text; only https://app.richzlulupet.com/ becomes a link", () => {
  const links = (s) => T.linkParts(s).filter((p) => p.link).map((p) => p.link);
  const join = (s) => T.linkParts(s).map((p) => p.link ?? p.text).join("");
  const html = '<img src=x onerror=alert(1)> <a href="javascript:alert(1)">x</a>';
  assert.deepEqual(T.linkParts(html), [{ text: html }]);
  const s = "下载：https://app.richzlulupet.com/download。装好再试";
  assert.deepEqual(links(s), ["https://app.richzlulupet.com/download"]);
  assert.equal(join(s), s);
  assert.deepEqual(links("看 https://app.richzlulupet.com/help#relay-full."), ["https://app.richzlulupet.com/help#relay-full"]);
  for (const bad of ["http://app.richzlulupet.com/download", "https://app.richzlulupet.com.evil.example/", "https://evil.example/https://app.richzlulupet.com/",
    "https://app.richzlulupet.com@evil.test/", "https://richzlulupet.com/x", "javascript:alert(1)", "https://evil.example/?u=https://app.richzlulupet.com/x"]) {
    assert.deepEqual(links(bad), [], bad);
    assert.equal(join(bad), bad);
  }
  const ui = read("web/js/ui/feedback.js");
  assert.doesNotMatch(ui, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(ui, /rel: "noopener"/);
});

test("12 open threads: all are asked about, and a reply to the oldest arrives", async () => {
  const srv = await startRelay({ port: 0, log: () => {}, statsToken: TOKEN });
  try {
    const storage = memStore(), fetchFn = counting();
    const tickets = [];
    for (let i = 0; i < 12; i++) {
      const t = await T.makeTicket();
      tickets.push(t);
      T.addThread(storage, { secret: t.secret, category: "bug", text: `第 ${i} 条`, now: Date.now() - 1000 + i });
    }
    const body = { v: 1, category: "bug", text: "第 0 条", contact: null, app: { platform: "web", version: "0.34.0" }, reply: tickets[0].reply };
    await fetch(`${srv.url}/_relay/feedback`, { method: "POST", body: JSON.stringify(body) });
    const id = srv.stats.feedback.list(new URLSearchParams()).body.items[0].id;
    srv.stats.feedback.reply(id, JSON.stringify({ v: 1, text: "看到啦" }));
    assert.equal(await T.pollThreads({ storage, base: srv.url, fetchFn, force: true }), true);
    assert.deepEqual(fetchFn.calls.map((c) => JSON.parse(c.body).secrets.length), [10, 2]);
    assert.equal(T.isUnread(T.loadThreads(storage).find((t) => t.secret === tickets[0].secret)), true);
  } finally { await srv.close(); }
});

test("an answer older than my follow-up keeps it; once handed back there is no duplicate", () => {
  const storage = memStore(), secret = "k".repeat(43);
  T.addThread(storage, { secret, category: "bug", text: "x", now: 1000 });
  const reply = { from: "author", ts: 2000, text: "回复" };
  const list = storage.get(T.THREADS_KEY);
  list[0].messages = [reply, { from: "user", ts: 3000, text: "追问", pending: true }];
  storage.set(T.THREADS_KEY, list);
  const texts = () => T.loadThreads(storage)[0].messages.map((m) => m.text);
  T.mergeThreads(storage, [secret], [{ messages: [reply] }]);
  assert.deepEqual(texts(), ["回复", "追问"]);
  T.mergeThreads(storage, [secret], [{ messages: [reply, { from: "user", ts: 3001, text: "追问" }] }]);
  assert.deepEqual(texts(), ["回复", "追问"]);
  T.mergeThreads(storage, [secret], [{ messages: [reply] }]);
  assert.deepEqual(texts(), ["回复", "追问"]);
});

test("the ticket is saved before the request: a lost answer keeps it, a retry reuses it, a refusal drops it", async () => {
  const storage = memStore();
  let mode = "timeout";
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ reply: JSON.parse(init.body).reply, saved: T.loadThreads(storage).length });
    if (mode === "timeout") throw new Error("aborted");
    return { status: mode, json: async () => ({ ok: true, reply: true }) };
  };
  const form = formFor(storage, "https://relay.example", fetchFn);
  form.setText("卡住了");
  assert.equal(await form.submit(), "offline");
  assert.deepEqual([seen[0].saved, T.loadThreads(storage)[0].state], [1, "sending"]);
  mode = 429;   // the first try may have got through: a refused retry keeps the ticket
  await form.submit();
  assert.equal(T.loadThreads(storage).length, 1);
  mode = 201;
  assert.equal(await form.submit(), "sent");
  assert.equal(new Set(seen.map((s) => s.reply)).size, 1, "one ticket for one draft");
  assert.deepEqual(T.loadThreads(storage).map((t) => [t.text, t.state]), [["卡住了", undefined]]);
  mode = 400;
  form.again();
  form.setText("另一条");
  await form.submit();
  assert.equal(T.loadThreads(storage).length, 1, "a definite refusal leaves nothing behind");
  assert.notEqual(seen.at(-1).reply, seen[0].reply);
});

test("read only while on screen (web and Mac)", () => {
  assert.match(read("web/js/ui/feedback.js"), /if \(current && !closed && visible\(\)\) markRead/);
  assert.match(read("Sources/LuluPet/AppDelegate.swift"), /occlusionState\.contains\(\.visible\)/);
});

const sendable = (storage, answers) => {
  const seen = [];
  const form = formFor(storage, "https://relay.example", async (url, init) => {
    seen.push(JSON.parse(init.body).reply);
    const a = answers.shift();
    if (a === "timeout") throw new Error("aborted");
    return { status: a.status, json: async () => { if (a.body === undefined) throw new Error("unreadable"); return a.body; } };
  });
  return { form, seen };
};

test("an unconfirmed ticket is reused only for the same words; other feedback keeps it", async () => {
  const storage = memStore();
  const { form, seen } = sendable(storage, ["timeout", { status: 201, body: { ok: true, reply: true } }, { status: 201, body: { ok: true, reply: true } }]);
  form.setText("A");
  await form.submit();
  form.setText("B");
  await form.submit();
  assert.notEqual(seen[1], seen[0]);
  assert.deepEqual(T.loadThreads(storage).map((t) => [t.text, t.state]), [["B", undefined], ["A", "sending"]]);
  form.again();
  form.setText("A");
  await form.submit();
  assert.equal(seen[2], seen[0]);
  assert.deepEqual(T.loadThreads(storage).map((t) => [t.text, t.state]), [["A", undefined], ["B", undefined]]);
});

test("an unreadable 201 counts as sent and kept; an unreadable 200 keeps the draft", async () => {
  const storage = memStore();
  const { form } = sendable(storage, [{ status: 201 }, { status: 200 }]);
  form.setText("A");
  assert.equal(await form.submit(), "sent");
  assert.deepEqual([form.state().text, T.loadThreads(storage)[0].state], ["", undefined]);
  form.again();
  form.setText("B");
  assert.equal(await form.submit(), "error");
  assert.deepEqual([form.state().text, T.loadThreads(storage)[0].state], ["B", "sending"]);
});

test("a resend to a relay without reply support is no longer unconfirmed", async () => {
  const storage = memStore();
  const { form } = sendable(storage, ["timeout", { status: 201, body: { ok: true } }]);
  form.setText("A");
  await form.submit();
  assert.equal(await form.submit(), "sent");
  assert.deepEqual(T.loadThreads(storage).map((t) => t.state), [undefined]);
});

test("a second batch that fails still reports what the first one stored", async () => {
  const storage = memStore();
  for (let i = 0; i < 12; i++) T.addThread(storage, { secret: String(i).padStart(43, "a"), category: "bug", text: "x" });
  let n = 0;
  const fetchFn = async () => {
    if (n++) throw new Error("offline");
    return { status: 200, json: async () => ({ threads: [{ messages: [{ from: "author", ts: Date.now(), text: "嗨" }] }] }) };
  };
  assert.equal(await T.pollThreads({ storage, base: "https://relay.example", fetchFn, force: true }), true);
  assert.equal(n, 2);
  assert.equal(T.loadThreads(storage).filter(T.isUnread).length, 1);
});
