// 「回复」 in a sheet (js/ui/sticker-pick.js replySheet, the Android floating pet): typed words are handed out on every
// input and put back next time; a sticker never sends more than 500 characters cut short. A tiny DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

class Node {}
class Text extends Node { constructor(t) { super(); this.data = String(t); } get textContent() { return this.data; } }
class El extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase(); this.childNodes = []; this.parent = null; this.attrs = {}; this.dataset = {}; this.style = {}; this.listeners = {}; this.value = "";
    const cls = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c),
      toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)) };
  }
  set className(v) { this.classList.add(...String(v).split(/\s+/).filter(Boolean)); }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  removeEventListener() {}
  fire(t) { for (const fn of this.listeners[t] ?? []) fn({ target: this, preventDefault() {}, stopPropagation() {} }); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  append(...n) { for (const c of n) { const x = c instanceof Node ? c : new Text(c); if (x instanceof El) x.parent = this; this.childNodes.push(x); } }
  replaceChildren(...n) { this.childNodes = []; this.append(...n); }
  remove() {}
  focus() {}
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.childNodes = [new Text(v)]; }
  all() { return this.childNodes.flatMap((c) => (c instanceof El ? [c, ...c.all()] : [])); }
  matches(sel) { return sel.startsWith(".") ? this.classList.contains(sel.slice(1)) : sel.startsWith("#") ? this.id === sel.slice(1) : this.tagName === sel.toUpperCase(); }
  querySelector(sel) { return this.all().find((e) => e.matches(sel)) ?? null; }
}
const doc = { createElement: (t) => new El(t), createTextNode: (t) => new Text(t), addEventListener() {}, removeEventListener() {}, hidden: false };
doc.body = new El("body");
doc.querySelector = (sel) => doc.body.querySelector(sel);
globalThis.Node = Node;
globalThis.document = doc;
globalThis.location = new URL("http://localhost/");
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
const manifest = JSON.parse(readFileSync(new URL("../assets/manifest.json", import.meta.url), "utf8"));
globalThis.fetch = async () => ({ ok: true, json: async () => manifest });

await (await import("../js/ui/assets.js")).loadManifest();
const { replySheet } = await import("../js/ui/sticker-pick.js");

function open(options) {
  const sheet = replySheet({ title: "回复噜噜", partner: "噜噜", ...options });
  const root = doc.body.childNodes.at(-1);
  return { sheet, box: root.querySelector("textarea"), sticker: root.all().find((e) => e.tagName === "BUTTON" && e.classList.contains("sticker")) };
}
const settled = async (p) => { let v = "open"; p.then((x) => { v = x; }); await new Promise((r) => setImmediate(r)); return v; };

test("reply sheet: typed words are handed out as typed, and prefill the next sheet", async () => {
  let draft = "";
  const a = open({ draft, onDraft: (v) => { draft = v; } });
  a.box.value = "打了一半";
  a.box.fire("input");
  assert.equal(draft, "打了一半");
  a.sheet.close();
  assert.equal(await settled(a.sheet.done), null);
  const b = open({ draft, onDraft: (v) => { draft = v; } });
  assert.equal(b.box.value, "打了一半");
  b.sticker.fire("click");
  const r = await settled(b.sheet.done);
  assert.equal(r.text, "打了一半");
  assert.ok(r.sticker.id);
});

test("reply sheet: over 500 characters a sticker sends nothing, like 发送", async () => {
  const host = doc.createElement("div");
  host.id = "toasts";
  doc.body.append(host);
  const { sheet, box, sticker } = open({ draft: "长".repeat(501) });
  sticker.fire("click");
  assert.equal(await settled(sheet.done), "open");
  assert.match(host.textContent, /最多 500 个字/);
  assert.equal(box.value.length, 501, "the words stay");
  box.value = "短";
  box.fire("input");
  sticker.fire("click");
  assert.equal((await settled(sheet.done)).text, "短");
});
