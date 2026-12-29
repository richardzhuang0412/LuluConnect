// 「回复」 on TA's bubble with words and / or a sticker: what goes out (core/reply.js, the same cases as
// Sources/LuluCoreTests/QuickReplyTests.swift), the bubble's reply row (world/bubbles.js), offline 「重发」 through the
// channel, and that app.js keeps a reply on the pair it answers. A tiny DOM, no browser.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PAIR_GONE, replyParts, replyPreview } from "../js/core/reply.js";
import { createBubbles } from "../js/ui/world/bubbles.js";
import { VISITS } from "../js/ui/world/rules.js";
import { createChannel } from "../js/net/channel.js";
import { createMemoryStore } from "../js/net/store.js";
import { startFake, makeEventSource, faultyFetch, record, rest, testPairCode, waitFor, FAST } from "./net.helpers.mjs";

test("reply: the quote is one line, 24 characters; an emoji is never cut", () => {
  const long = "今天\n晚上想吃火锅还是烤肉还是随便来点什么都行都可以听你的";
  assert.equal(replyPreview({ kind: "text", text: long }), "今天 晚上想吃火锅还是烤肉还是随便来点什么都行都…");
  assert.equal(replyPreview({ kind: "sticker", stickerId: "hug" }, "抱抱"), "［抱抱］");
  assert.equal(replyPreview({ kind: "text", text: "👨‍👩‍👧".repeat(30) }), "👨‍👩‍👧".repeat(24) + "…");
  assert.equal(replyPreview({ kind: "poke" }), null);
});

test("reply: words alone, a sticker alone (with the quote), or both as two messages, words first", () => {
  const sticker = { id: "hug", label: "抱抱" };
  assert.deepEqual(replyParts({ text: "  好呀 " }, "-A", "晚上吃啥"), [{ kind: "text", text: "好呀", extra: { replyTo: "-A", replyPreview: "晚上吃啥" } }]);
  assert.deepEqual(replyParts({ sticker }, "-A", "晚上吃啥"), [{ kind: "sticker", stickerId: "hug", label: "抱抱", extra: { replyTo: "-A", replyPreview: "晚上吃啥" } }]);
  assert.deepEqual(replyParts({ text: "好呀", sticker }, "-A", null), [{ kind: "text", text: "好呀", extra: { replyTo: "-A" } }, { kind: "sticker", stickerId: "hug", label: "抱抱" }]);
  assert.deepEqual(replyParts({ text: " " }, "-A", null), []);
  assert.ok((replyParts({ text: "x" }, "-A", "长".repeat(80))[0].extra.replyPreview.length) <= 64);
});

test("reply: the Mac and the web say the same when the pair is gone", () => {
  const swift = readFileSync(fileURLToPath(new URL("../../Sources/LuluCore/QuickReply.swift", import.meta.url)), "utf8");
  assert.ok(swift.includes(`pairGone: String { L("${PAIR_GONE}") }`));
});

// ---- the bubble -------------------------------------------------------------------------------------------------
class El {
  constructor(tag) {
    this.nodeType = 1; this.tagName = tag; this.childNodes = []; this.parent = null; this.listeners = {}; this.style = { setProperty() {} }; this.dataset = {};
    this.attrs = {}; this.value = ""; this.offsetWidth = 200; this.offsetHeight = 120;
    const cls = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c),
      toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)) };
  }
  get isConnected() { return this.tagName === "body" || !!this.parent?.isConnected; }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  fire(t, ev = {}) { for (const fn of this.listeners[t] ?? []) fn({ preventDefault() {}, stopPropagation() {}, ...ev }); }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...n) { for (const c of n) { c.parent = this; this.childNodes.push(c); } }
  replaceChildren(...n) { for (const c of this.childNodes) c.parent = null; this.childNodes = []; this.append(...n); }
  focus() { this.ownerDocument.activeElement = this; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.replaceChildren({ nodeType: 3, textContent: v }); }
  all() { return this.childNodes.flatMap((c) => (c instanceof El ? [c, ...c.all()] : [])); }
  querySelector(sel) { return this.all().find((e) => e.classList.contains(sel.slice(1))) ?? null; }
}
function setup() {
  const doc = { createElement: (t) => { const e = new El(t); e.ownerDocument = doc; return e; }, createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }) };
  const layer = doc.createElement("body");
  const read = [];
  const world = { doc, layer, timers: { after: () => 0, cancel() {} }, suspended: false, width: 360, height: 230, insets: null };
  const bubbles = createBubbles(world, { anchorFor: () => null, onDismiss: (item) => read.push(item.text) });
  const el = () => layer.childNodes[0];
  const button = (label) => el().all().find((e) => e.tagName === "button" && e.textContent === label);
  const input = () => el().all().find((e) => e.tagName === "input");
  return { bubbles, el, button, input, read, doc };
}
const item = (text, pick = async () => null) => {
  const sent = [];
  return { header: "噜噜说：", text, sent, reply: { send: (r) => sent.push(r), pick } };
};

test("bubble: 回复 → type → Enter sends the words and the bubble is read", () => {
  const { bubbles, button, input, read, doc } = setup();
  const it = item("晚上吃啥");
  bubbles.enqueue(it);
  assert.ok(button("回复") && button(VISITS.ackTitle));
  button("回复").fire("click");
  assert.equal(doc.activeElement, input());
  assert.ok(button("表情") && button("发送") && !button(VISITS.ackTitle));
  input().value = "火锅";
  input().fire("input");
  const typing = input();
  bubbles.enqueue(item("快点"));   // another message while typing: the box is not rebuilt
  assert.equal(input(), typing);
  input().fire("keydown", { key: "Enter", isComposing: true });
  assert.equal(it.sent.length, 0, "Enter while the IME composes sends nothing");
  input().fire("keydown", { key: "Enter" });
  assert.deepEqual(it.sent, [{ text: "火锅", sticker: null }]);
  assert.deepEqual(read, ["晚上吃啥"]);
});

test("bubble: 表情 sends the sticker with whatever was typed; a closed picker keeps the draft; Esc cancels", async () => {
  const { bubbles, button, input, el, read } = setup();
  let choice = null;
  const it = item("想你了", async () => choice);
  bubbles.enqueue(it);
  el().onclick = el().onclick ?? null;
  button("回复").fire("click");
  input().value = "我也是";
  input().fire("input");
  assert.equal(el().onclick, null, "a click on the bubble does not throw the reply away");
  button("表情").fire("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(it.sent.length, 0);
  assert.equal(input().value, "我也是");
  choice = { id: "hug", label: "抱抱" };
  button("表情").fire("click");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(it.sent, [{ text: "我也是", sticker: choice }]);
  assert.deepEqual(read, ["想你了"]);

  const next = item("在吗");
  bubbles.enqueue(next);
  button("回复").fire("click");
  input().fire("keydown", { key: "Escape" });
  assert.ok(button(VISITS.ackTitle) && !button("发送"));
  assert.equal(next.sent.length, 0);
});

test("bubble: my own bubbles (no reply) have no 回复", () => {
  const { bubbles, button } = setup();
  bubbles.enqueue({ header: "噜噜", text: "喝水啦" });
  assert.equal(button("回复"), undefined);
});

test("bubble: a send that throws keeps the typed words; a finished reply closes the sticker list", () => {
  const { bubbles, button, input } = setup();
  let fail = true, closed = 0;
  const sent = [];
  bubbles.enqueue({ text: "在吗", reply: { send: (r) => { if (fail) throw new Error("no"); sent.push(r); }, pick: async () => null, unpick: () => closed++ } });
  button("回复").fire("click");
  input().value = "在";
  input().fire("input");
  const was = console.error;
  console.error = () => {};
  try { button("发送").fire("click"); } finally { console.error = was; }
  assert.equal(input().value, "在");
  fail = false;
  button("发送").fire("click");
  assert.deepEqual(sent, [{ text: "在", sticker: null }]);
  assert.equal(closed, 1);
  bubbles.enqueue({ text: "喂", reply: { send() {}, pick: async () => null, unpick: () => closed++ } });
  button("回复").fire("click");
  input().fire("keydown", { key: "Escape" });
  assert.equal(closed, 2, "Esc in the bubble closes it too");
});

test("bubble: the text box is not in a live region, and gets the keys back after my own reminder", () => {
  const { bubbles, el, button, input, doc } = setup();
  bubbles.enqueue(item("吃了吗"));
  assert.equal(el().attrs.role, "status");
  button("回复").fire("click");
  assert.deepEqual([el().attrs.role, el().attrs["aria-live"]], ["group", "off"]);
  input().value = "吃了";
  input().fire("input");
  bubbles.enqueue({ header: "💧", text: "喝水", urgent: true, buttons: [{ title: "好" }] });
  assert.equal(el().attrs.role, "status");
  doc.activeElement = null;
  button("好").fire("click");
  assert.equal(input().value, "吃了");
  assert.equal(doc.activeElement, input());
});

test("bubble: without a keyboard (Android floating pet) 回复 asks in a sheet and sends what comes back", async () => {
  const { bubbles, button, input, read } = setup();
  let answer = null;
  const it = item("想你");
  Object.assign(it.reply, { inSheet: () => true, sheet: async () => answer });
  bubbles.enqueue(it);
  button("回复").fire("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(input(), undefined, "no box in the bubble");
  assert.ok(button("回复"), "closed without answering: the bubble stays");
  answer = { text: "我也是", sticker: { id: "hug", label: "抱抱" } };
  button("回复").fire("click");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(it.sent, [answer]);
  assert.deepEqual(read, ["想你"]);
});

test("bubble: words typed in the sheet are there again after it is closed without sending", async () => {
  const { bubbles, button } = setup();
  const drafts = [];
  const it = item("在吗");
  Object.assign(it.reply, { inSheet: () => true, sheet: async (draft, onDraft) => { drafts.push(draft); onDraft(draft + "打了一半"); return null; } });
  bubbles.enqueue(it);
  for (let i = 0; i < 2; i++) { button("回复").fire("click"); await new Promise((r) => setImmediate(r)); }
  assert.deepEqual(drafts, ["", "打了一半"]);
  assert.equal(it.sent.length, 0);
});

test("reply: the quote also works where Intl.Segmenter is missing", async () => {
  const was = Intl.Segmenter;
  Intl.Segmenter = undefined;
  try {
    const { replyPreview: preview } = await import("../js/core/reply.js?nosegmenter");
    assert.equal(preview({ kind: "text", text: "好".repeat(30) }), "好".repeat(24) + "…");
  } finally { Intl.Segmenter = was; }
});

// ---- offline, through the channel --------------------------------------------------------------------------------
let fake;
before(async () => { fake = await startFake(); });
after(async () => { await fake.stop(); });

test("reply offline: words and sticker both 「没发出去」; 重发 keeps the quote and the order", async () => {
  const code = testPairCode();
  let down = true;
  const fetch = faultyFetch((url, init) => { if (down && init.method === "PUT" && url.includes("/messages/")) throw new TypeError("offline"); });
  const ch = createChannel({ config: { databaseURL: fake.url, pairCode: code, seat: "lulu" }, store: createMemoryStore(), deviceId: "web-test-reply",
    fetch, EventSource: makeEventSource(), timing: { ...FAST, retryMs: 10, sendRetryMs: 10 }, lock: false, lifecycle: false, isHidden: () => false });
  const log = record(ch);
  try {
    await ch.start();
    const parts = replyParts({ text: "好呀", sticker: { id: "hug", label: "抱抱" } }, "-A", "晚上吃啥");
    const sent = parts.map((p) => ch.send(p.kind === "text" ? { kind: "text", text: p.text, v: 1, extra: p.extra }
      : { kind: "sticker", stickerId: p.stickerId, v: 1 }));
    await waitFor(() => ch.unsent.length === 2, { what: "both failed", timeout: 30000 });
    assert.deepEqual(ch.unsent.map((m) => m.kind), ["text", "sticker"]);
    down = false;
    const again = sent.map((m) => ch.resend(m.id));
    await waitFor(() => log.of("sent").length === 2, { what: "resent", timeout: 30000 });
    assert.ok(again[0].ts < again[1].ts);
    const stored = Object.values(await rest(fake.url, code).get("messages")).sort((a, b) => a.ts - b.ts);
    assert.deepEqual(stored.map((m) => [m.kind, m.replyTo ?? null, m.replyPreview ?? null]), [["text", "-A", "晚上吃啥"], ["sticker", null, null]]);
  } finally { ch.stop(); }
});

// ---- routing ----------------------------------------------------------------------------------------------------
test("app.js: a bubble reply goes to the pair its message came from, never 发给谁？ and never a pair switch", () => {
  const app = readFileSync(fileURLToPath(new URL("../js/app.js", import.meta.url)), "utf8");
  const body = app.slice(app.indexOf("function quickReply("), app.indexOf("async function askAbout("));
  assert.match(body, /const pair = pairOf\(msg\);\s*if \(!pair\) \{ toast\(i18n\.t\(PAIR_GONE\)\); return; \}/, "a removed pair gets nothing, and I am told");
  assert.match(app, /replyInSheet: \(\) => window\.luluDesktop\?\.platform === "android" && !!petMode,/);
  assert.match(body, /send\(part, pair\)/);
  assert.doesNotMatch(body, /sendExplicit|pickRecipient|setCurrent|cur\(\)/);
});
