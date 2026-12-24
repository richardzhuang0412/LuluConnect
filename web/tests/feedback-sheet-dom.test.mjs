// §51: the sheet itself (js/ui/feedback.js) over a tiny DOM: 「我的反馈」, one thread, the author's text as text nodes,
// only our address as a link, delete, and the bubble's notice. No network: fetch is stubbed.
import { test } from "node:test";
import assert from "node:assert/strict";

class Node {}
const scrolled = [];
class Text extends Node { constructor(t) { super(); this.data = String(t); } get textContent() { return this.data; } }
class El extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase(); this.childNodes = []; this.parent = null; this.attrs = {}; this.dataset = {}; this.listeners = {};
    this.hidden = false; this.value = ""; this.disabled = false;
    const cls = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)),
      contains: (c) => cls.has(c), toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)) };
  }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  removeEventListener() {}
  click() { for (const fn of this.listeners.click ?? []) fn({ target: this, preventDefault() {} }); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  append(...n) { for (const c of n) { const x = c instanceof Node ? c : new Text(c); if (x instanceof El) x.parent = this; this.childNodes.push(x); } }
  replaceChildren(...n) { this.childNodes = []; this.append(...n); }
  remove() { if (this.parent) this.parent.childNodes = this.parent.childNodes.filter((c) => c !== this); }
  focus() {}
  scrollIntoView() { scrolled.push(this); }
  get lastElementChild() { return this.childNodes.filter((c) => c instanceof El).at(-1) ?? null; }
  set textContent(v) { this.childNodes = [new Text(v)]; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  all(pred) { const out = []; for (const c of this.childNodes) if (c instanceof El) { if (pred(c)) out.push(c); out.push(...c.all(pred)); } return out; }
  querySelector(sel) { return this.all((e) => (sel.startsWith(".") ? e.classList.contains(sel.slice(1)) : e.tagName === sel.toUpperCase()))[0] ?? null; }
}
const body = new El("body");
globalThis.Node = Node;
globalThis.location = { search: "", hostname: "localhost", href: "http://localhost/", protocol: "http:" };
globalThis.document = { body, activeElement: body, createElement: (t) => new El(t), createTextNode: (t) => new Text(t), addEventListener() {}, removeEventListener() {} };
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
const requests = [];
const HTML = '<img src=x onerror=alert(1)> 看 https://app.richzlulupet.com/download 和 https://evil.example/x';
globalThis.fetch = async (url, init) => {
  requests.push({ url, body: JSON.parse(init.body) });
  return { status: 200, json: async () => ({ v: 1, threads: [{ messages: [{ from: "author", ts: 2000, text: HTML }] }] }) };
};

const { store } = await import("../js/ui/store.js");
const T = await import("../js/core/feedback-threads.js");
const { openFeedback, startFeedbackReplies } = await import("../js/ui/feedback.js");
const settle = () => new Promise((r) => setTimeout(r, 10));
const sheet = () => body.childNodes.at(-1);   // a closed sheet stays 160 ms for its fade
const one = (cls) => sheet().all((e) => e.classList.contains(cls))[0];

test("without a ticket: no list, no request, no notice", async () => {
  const shown = [];
  const replies = startFeedbackReplies({ show: async (b) => { shown.push(b); return null; }, quiet: () => false, open() {} });
  openFeedback({});
  await settle();
  replies.stop();
  assert.equal(requests.length, 0);
  assert.equal(shown.length, 0);
  assert.equal(one("fb-mine").hidden, true);
});

test("a reply: one notice, the list with a dot, the thread as plain text with only our link, delete", async () => {
  T.addThread(store, { secret: "s".repeat(43), category: "bug", text: "卡住了" });
  const shown = [], opened = [];
  const replies = startFeedbackReplies({ show: async (b) => { shown.push(b); b.onShown(); return 0; }, quiet: () => false, open: (s) => opened.push(s) });
  await settle();
  replies.check();
  replies.stop();
  assert.deepEqual(shown.map((b) => b.line), ["作者回复了你的反馈 💬"]);
  assert.deepEqual(opened, ["s".repeat(43)]);

  openFeedback({});
  await settle();
  assert.equal(one("fb-mine").hidden, false);
  assert.ok(one("fb-dot"), "unread");
  document.visibilityState = "hidden";
  one("fb-item").click();
  assert.equal(T.isUnread(T.loadThreads(store)[0]), true, "a hidden page reads nothing");
  document.visibilityState = "visible";
  one("fb-back").click();
  one("fb-item").click();
  assert.equal(one("fb-thread").hidden, false);
  assert.match(scrolled.at(-1).textContent, /evil\.example/, "opens at the newest message");
  assert.equal(one("fb-form").hidden, true);
  const author = sheet().all((e) => e.classList.contains("fb-msg") && e.classList.contains("author"))[0];
  const text = author.querySelector(".fb-msg-text");
  assert.equal(text.textContent, HTML, "markup is shown as typed");
  assert.equal(author.all((e) => e.tagName === "IMG").length, 0);
  assert.deepEqual(author.all((e) => e.tagName === "A").map((a) => a.attrs.href), ["https://app.richzlulupet.com/download"]);
  assert.equal(T.isUnread(T.loadThreads(store)[0]), false, "read once opened");

  const del = one("fb-delete");
  del.click();
  assert.equal(T.loadThreads(store).length, 1, "asks twice");
  del.click();
  assert.equal(T.loadThreads(store).length, 0);
  assert.ok(![...ls.values()].join().includes("sss"), "the secret is gone");
  assert.ok(requests.every((r) => r.url.endsWith("/_relay/feedback/thread") && !r.url.includes("sss")));
});

test("极简模式 (ui/minimal/run.js) checks for replies too", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../js/ui/minimal/run.js", import.meta.url), "utf8");
  assert.match(src, /^  startFeedbackReplies\(\{$/m);
});
