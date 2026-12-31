// 设置 → 配对 (js/ui/pairs-section.js): the pairs on this device, 设为当前 / 改备注 / 解除这个配对, and 添加配对… (the
// pairing form with a 情侣 / 朋友 choice, saved through rt.add). A tiny DOM, as ui.setup-seats.test.mjs; a fake runtime.
import { test } from "node:test";
import assert from "node:assert/strict";

// ---- a tiny DOM, just enough for js/ui/dom.js's h() and the setup form ----
class Node {}
class Text extends Node {
  constructor(t) { super(); this.data = String(t); }
  get textContent() { return this.data; }
}
const BOOL = new Set(["hidden", "disabled", "checked"]);
class El extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.attrs = {};
    this.dataset = {};
    this.listeners = {};
    this.value = "";
    this.hidden = false; this.disabled = false; this.checked = false;
    const cls = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)),
      contains: (c) => cls.has(c), toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)), _set: cls };
    this.ownerDocument = { defaultView: globalThis };
  }
  set className(v) { this.classList._set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList._set.add(c)); }
  get className() { return [...this.classList._set].join(" "); }
  setAttribute(k, v) {
    if (BOOL.has(k)) this[k] = true;
    else if (k === "value") this.value = v;
    else this.attrs[k] = v;
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  dispatch(t) { for (const fn of this.listeners[t] ?? []) fn({ currentTarget: this, target: this }); }
  click() { if (!this.disabled) this.dispatch("click"); }
  append(...n) { for (const c of n) this.childNodes.push(c instanceof Node ? c : new Text(c)); }
  replaceChildren(...n) { this.childNodes = []; this.append(...n); }
  insertAdjacentElement() {}
  select() {}
  focus() {}
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.childNodes = v ? [new Text(v)] : []; }
  matches(sel) {
    const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(sel);
    if (!m) return false;
    if (m[1] && m[1].toUpperCase() !== this.tagName) return false;
    for (const p of m[2].match(/[.#][\w-]+/g) || []) {
      if (p[0] === "." && !this.classList.contains(p.slice(1))) return false;
      if (p[0] === "#" && this.id !== p.slice(1)) return false;
    }
    return true;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.childNodes) if (c instanceof El) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  /** Visible text: hidden subtrees left out. */
  get shown() { return this.hidden ? "" : this.childNodes.map((c) => (c instanceof El ? c.shown : c.textContent)).join(""); }
}
globalThis.Node = Node;
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => new Text(t), querySelector: () => null, baseURI: "http://x/" };
globalThis.location = { search: "", href: "http://x/", hostname: "x", reload() {} };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };


const { pairsSection, addPairHooks } = await import("../js/ui/pairs-section.js");
const { MAX_PAIRS, pairIdFor } = await import("../js/core/pairs.js");

const tick = () => new Promise((r) => setTimeout(r, 0));
const code = (n) => "R1" + "ABCDEFGHJKLMNPQRSTUVWXY".slice(0, 23) + "ABCDEFGHJKLMNPQRSTUVWXYZ"[n];

/** A fake runtime over `n` pairs (pair 0 primary + current; odd pairs self-hosted Firebase). */
function fakeRt(n, { removeFails = false, reload = false } = {}) {
  const calls = [];
  const mk = (i) => {
    const config = i % 2 ? { databaseURL: "https://demo-" + i + ".firebaseio.com", pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ", seat: "lulu" }
      : { server: "hosted", pairCode: code(i), seat: "lulu", databaseURL: "http://127.0.0.1:9" };
    const pair = { id: "id" + i, primary: i === 0, channel: "ch" + i, config, item: { id: "id" + i, config, mode: i === 2 ? "friend" : undefined },
      st: { partner: null }, name: () => pair.item.alias || "噜妹" };
    return pair;
  };
  let pairs = Array.from({ length: n }, (_, i) => mk(i));
  let cur = pairs[0]?.id ?? null;
  const rt = {
    calls,
    list: () => pairs,
    count: () => pairs.length,
    current: () => pairs.find((p) => p.id === cur) ?? null,
    primary: () => pairs[0] ?? null,
    get: (id) => pairs.find((p) => p.id === id) ?? null,
    setCurrent: async (id) => { calls.push(["setCurrent", id]); cur = id; },
    setAlias: async (id, a) => { calls.push(["setAlias", id, a]); rt.get(id).item = { ...rt.get(id).item, alias: a }; },
    remove: async (id, o) => {
      calls.push(["remove", id, o]);
      if (removeFails) throw Object.assign(new Error("relay"), { status: 503 });
      pairs = pairs.filter((p) => p.id !== id);
      return { reload };
    },
    add: async (o) => { calls.push(["add", o]); return { store: { set() {}, remove() {} } }; },
  };
  return rt;
}

function section(rt, more = {}) {
  const sheets = [];
  const events = [];
  const node = pairsSection({ rt, openSheet: (o) => { sheets.push(o); return { el: o.body }; }, closeSheet: () => events.push("close"),
    rerender: () => events.push("rerender"), reload: () => events.push("reload"), ...more });
  const btns = (root = node) => root.querySelectorAll("button");
  const btn = (text, root = node) => btns(root).filter((b) => b.textContent === text);
  return { node, sheets, events, btns, btn };
}

test("0 pairs → null; 1 pair → only 添加配对…; 3 pairs → 3 rows with 设为当前 / 改备注 / 解除这个配对; 5 pairs → 添加配对 disabled", () => {
  assert.equal(pairsSection({ rt: fakeRt(0), openSheet() {}, rerender() {} }), null);

  const one = section(fakeRt(1));
  assert.match(one.node.shown, /配对 · 只和噜妹/);
  assert.deepEqual(one.btns().map((b) => b.textContent), ["添加配对…"]);
  assert.equal(one.btn("添加配对…")[0].disabled, false);

  const three = section(fakeRt(3));
  const rows = three.node.querySelectorAll(".pair-row");
  assert.equal(rows.length, 3);
  for (const r of rows) {
    assert.deepEqual(r.querySelectorAll("button").map((b) => b.textContent).filter((t) => t !== "设为当前"), ["改备注", "解除这个配对"]);
  }
  assert.equal(three.btn("设为当前").length, 2, "not on the current one");
  assert.match(rows[0].shown, /当前/);
  assert.match(rows[0].shown, /噜噜中转/);
  assert.match(rows[1].shown, /demo-1\.firebaseio\.com/);
  assert.match(rows[1].shown, /情侣/);
  assert.match(rows[2].shown, /朋友/);
  assert.match(rows[0].querySelector(".set-right").shown, / · 当前$/);
  assert.doesNotMatch(rows[1].querySelector(".set-right").shown, /当前/);
  assert.ok(!three.node.shown.includes("ABCDEFGHJKLMNPQRSTUVWXYZ"), "no pair code on screen");
  assert.equal(three.btn("添加配对…")[0].disabled, false);

  const five = section(fakeRt(MAX_PAIRS));
  assert.equal(five.btn("添加配对…")[0].disabled, true);
  assert.match(five.node.shown, /最多 5 个配对/);
  assert.doesNotMatch(three.node.shown, /最多 5 个配对/);
});

test("设为当前 → rt.setCurrent, then re-render; a rejection is caught", async () => {
  const rt = fakeRt(3);
  const s = section(rt);
  s.btn("设为当前")[1].click();
  await tick();
  assert.deepEqual(rt.calls, [["setCurrent", "id2"]]);
  assert.deepEqual(s.events, ["rerender"]);
  rt.setCurrent = async () => { throw new Error("x"); };
  const err = console.error; let logged = 0; console.error = () => { logged++; };
  try { section(rt).btn("设为当前")[0].click(); await tick(); } finally { console.error = err; }
  assert.equal(logged, 1);
});

test("改备注: a prompt (at most 12 characters) → rt.setAlias; cancel → nothing", async () => {
  const rt = fakeRt(2);
  const s = section(rt);
  const asked = [];
  globalThis.prompt = (text, value) => { asked.push([text, value]); return "小明"; };
  s.btn("改备注")[1].click();
  await tick();
  assert.match(asked[0][0], /12/);
  assert.deepEqual(rt.calls, [["setAlias", "id1", "小明"]]);
  assert.deepEqual(s.events, ["rerender"]);
  globalThis.prompt = () => null;
  s.btn("改备注")[1].click();
  await tick();
  assert.equal(rt.calls.length, 1, "cancelled");
});

test("解除这个配对: confirm sheet (relay checkbox on hosted only) → rt.remove; {reload} reloads; a failure is caught and said", async () => {
  // extra Firebase pair: no relay checkbox
  let rt = fakeRt(3);
  const removing = [];
  let s = section(rt, { onRemoving: (p) => removing.push(["removing", p.id]), onRemoveFailed: (p) => removing.push(["failed", p.id]) });
  s.btn("解除这个配对")[1].click();
  let body = s.sheets[0].body;
  assert.match(body.shown, /解除和噜妹的配对？这台设备不再收发这一对的消息，聊天记录仍留在这台设备上。/);
  assert.equal(body.querySelectorAll("input").length, 0, "self-hosted: no relay checkbox");
  s.btn("解除", body)[0].click();
  await tick();
  assert.deepEqual(rt.calls, [["remove", "id1", { relay: false }]]);
  assert.deepEqual(removing, [["removing", "id1"]]);
  assert.deepEqual(s.events, ["close", "rerender"]);

  // hosted pair, relay ticked, reload answered
  rt = fakeRt(3, { reload: true });
  s = section(rt);
  s.btn("解除这个配对")[0].click();
  body = s.sheets[0].body;
  const box = body.querySelector("input");
  assert.match(body.shown, /同时删掉中转上的数据/);
  assert.equal(box.checked, false);
  box.checked = true;
  s.btn("解除", body)[0].click();
  await tick();
  assert.deepEqual(rt.calls, [["remove", "id0", { relay: true }]]);
  assert.deepEqual(s.events, ["close", "reload"]);

  // relay delete fails: caught, the user is told, the sheet stays, nothing else happens
  rt = fakeRt(3, { removeFails: true });
  const failed = [];
  s = section(rt, { onRemoveFailed: (p) => failed.push(p.id) });
  s.btn("解除这个配对")[2].click();
  body = s.sheets[0].body;
  body.querySelector("input").checked = true;
  s.btn("解除", body)[0].click();
  await tick();
  assert.match(body.shown, /没解除/);
  assert.match(body.shown, /这台设备上什么都没动/);
  assert.deepEqual(failed, ["id2"]);
  assert.deepEqual(s.events, []);
  assert.equal(s.btn("解除", body)[0].disabled, false, "can try again");

  // 取消
  rt = fakeRt(2);
  s = section(rt);
  s.btn("解除这个配对")[0].click();
  s.btn("取消", s.sheets[0].body)[0].click();
  assert.deepEqual(rt.calls, []);
  assert.deepEqual(s.events, ["close"]);
});

test("添加配对… opens the pairing form with 情侣 / 朋友; saved through rt.add, the seat flag into the new pair's store", async () => {
  const rt = fakeRt(1);
  const s = section(rt);
  s.btn("添加配对…")[0].click();
  assert.equal(s.sheets.length, 1);
  assert.equal(s.sheets[0].icon, "➕");
  assert.equal(s.sheets[0].title, "添加配对");
  const form = s.sheets[0].body;
  assert.match(form.shown, /添加配对/);
  assert.equal(form.querySelector(".seat-box").hidden, true);
});

test("addPairHooks: exists = this code is already a pair here; persist = rt.add({config, mode}) + the seat flag in its store", async () => {
  const rt = fakeRt(1);
  const known = { server: "hosted", pairCode: code(0), seat: "lumei", databaseURL: "http://127.0.0.1:9" };
  rt.list()[0].id = await pairIdFor({ server: "hosted", pairCode: code(0), seat: "lulu" });
  const { exists, persist } = addPairHooks(rt);
  assert.equal(await exists(known), true, "same code, either seat");
  assert.equal(await exists({ ...known, pairCode: code(1) }), false);
  const kv = new Map();
  rt.add = async (o) => { rt.calls.push(["add", o]); return { store: { set: (k, v) => kv.set(k, v), remove: (k) => kv.delete(k) } }; };
  await persist({ ...known, pairCode: code(1) }, { seatUnverified: { seat: "lumei", character: null }, mode: "friend" });
  assert.deepEqual(rt.calls, [["add", { config: { ...known, pairCode: code(1) }, mode: "friend" }]]);
  assert.deepEqual(kv.get("seatUnverified"), { seat: "lumei", character: null });
  await persist(known, { seatUnverified: null, mode: "couple" });
  assert.equal(kv.has("seatUnverified"), false);
});

// ---- 连接 →「删除我们在中转上的数据」 (2+ pairs: through the runtime; 1 pair: today's leaveRelay) ----
const { deleteOurRelayData } = await import("../js/ui/pairs-section.js");

function relayCase(n, { removeFails = false, ok = true, confirmed = true } = {}) {
  const rt = fakeRt(n, { removeFails, reload: true });
  const ev = [];
  const run = () => deleteOurRelayData({ rt, config: rt.list()[0].config,
    deleteRelayData: async (_, channel) => { assert.equal(channel, "ch0"); ev.push("deleteRelayData"); return ok; },
    leaveRelay: () => ev.push("leaveRelay"),
    confirm: (text) => { ev.push(["confirm", text]); return confirmed; },
    reload: () => ev.push("reload"), say: (text) => ev.push(["say", text]),
    onRemoving: (p) => ev.push(["removing", p.id]), onRemoveFailed: (p) => ev.push(["failed", p.id]) });
  return { rt, ev, run };
}

test("删除中转数据, 1 pair: today's path (deleteRelayData → leaveRelay), the runtime untouched", async () => {
  const a = relayCase(1);
  await a.run();
  assert.deepEqual(a.ev, ["deleteRelayData", "leaveRelay"]);
  assert.deepEqual(a.rt.calls, []);
  const b = relayCase(1, { ok: false });   // cancelled / failed inside deleteRelayData
  await b.run();
  assert.deepEqual(b.ev, ["deleteRelayData"]);
});

test("删除中转数据, 2+ pairs: confirm → rt.remove(primary, {relay: true}) once → reload (next pair promoted)", async () => {
  const a = relayCase(3);
  await a.run();
  assert.deepEqual(a.rt.calls, [["remove", "id0", { relay: true }]]);
  assert.equal(a.ev[0][0], "confirm");
  assert.match(a.ev[0][1], /删掉噜噜中转上你们这对的所有消息和状态/);
  assert.match(a.ev[0][1], /聊天记录仍留在这台设备上/);
  assert.ok(!a.ev.includes("deleteRelayData") && !a.ev.includes("leaveRelay"), "not the single-pair path");
  assert.deepEqual(a.ev.slice(1), [["removing", "id0"], ["say", "中转上的数据删掉了，和噜妹的配对也解除了"], "reload"]);
  const c = relayCase(2, { confirmed: false });
  await c.run();
  assert.deepEqual(c.rt.calls, [], "cancelled: nothing");
});

test("删除中转数据, 2+ pairs, relay delete fails: nothing changes locally, a short toast", async () => {
  const a = relayCase(2, { removeFails: true });
  await a.run();
  assert.equal(a.rt.count(), 2);
  assert.deepEqual(a.ev.slice(1), [["removing", "id0"], ["failed", "id0"], ["say", "没删成（HTTP 503），这台设备上什么都没动，稍后再试"]]);
});
