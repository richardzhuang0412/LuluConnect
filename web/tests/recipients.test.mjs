// Recipient picker rules (multi-pair phase 2), mirroring the Mac RecipientPicker checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { needsPicker, pickerTitle, recipientRows, initialPick, movePick, reselect, sendsDirect } from "../js/core/recipients.js";

const B = { id: "b", name: "噜妹", character: "lumei", outfit: "classic", online: true, couple: true };
const C = { id: "c", name: "小C", character: "lulu", outfit: "sailor", online: false, couple: false };
const text = { kind: "text" };
const rows = recipientRows([B, C], { current: "c", item: text });

test("recipients: picker only with 2+ pairs", () => {
  assert.equal(needsPicker(0), false);
  assert.equal(needsPicker(1), false);
  assert.equal(needsPicker(2), true);
});

test("recipients: titles", () => {
  assert.equal(pickerTitle({ kind: "visit" }), "去找谁串门？");
  assert.equal(pickerTitle({ kind: "text" }), "发给谁？");
  assert.equal(pickerTitle({ kind: "sticker" }), "发给谁？");
});

test("recipients: rows keep list order, tags, current", () => {
  assert.deepEqual(rows.map((r) => r.id), ["b", "c"]);
  assert.deepEqual(rows.map((r) => r.tag), ["情侣", "朋友"]);
  assert.deepEqual(rows.map((r) => r.current), [false, true]);
});

test("recipients: rows carry look and online", () => {
  assert.equal(rows[1].outfit, "sailor");
  assert.equal(rows[1].character, "lulu");
  assert.equal(rows[1].online, false);
});

test("recipients: an intimate sticker changes no row (a friend row stays selectable)", () => {
  assert.deepEqual(recipientRows([B, C], { current: "c", item: { kind: "sticker" } }), rows);
});

test("recipients: a never-seen pair still gets a row", () => {
  const N = { id: "n", name: "噜噜", character: "lulu", outfit: null, online: null, couple: false };
  const r = recipientRows([B, N], { current: "b", item: text });
  assert.deepEqual(r.map((x) => x.id), ["b", "n"]);
  assert.equal(movePick(r, "b", 1), "n");
});

test("recipients: initial pick is the current row, else the first", () => {
  assert.equal(initialPick(rows), "c");
  assert.equal(initialPick(recipientRows([B, C], { current: null, item: text })), "b");
  assert.equal(initialPick([]), null);
});

test("recipients: movePick clamps without wrapping", () => {
  assert.equal(movePick(rows, "b", 1), "c");
  assert.equal(movePick(rows, "c", 1), "c");
  assert.equal(movePick(rows, "c", -1), "b");
  assert.equal(movePick(rows, "b", -1), "b");
});

test("recipients: reselect keeps / drops", () => {
  assert.equal(reselect("c", rows, recipientRows([B, C], { current: "b", item: text })), "c");
  assert.equal(reselect("c", rows, recipientRows([B], { current: "b", item: text })), undefined);
});

test("recipients: sendsDirect when a visitor from another pair is here (null visitorPair = current)", () => {
  assert.equal(sendsDirect({ target: "b", current: "b", visitorHere: false, visitorPair: null }), false);
  assert.equal(sendsDirect({ target: "b", current: "b", visitorHere: true, visitorPair: null }), false);
  assert.equal(sendsDirect({ target: "c", current: "b", visitorHere: true, visitorPair: "c" }), false);
  assert.equal(sendsDirect({ target: "c", current: "b", visitorHere: true, visitorPair: "b" }), true);
  assert.equal(sendsDirect({ target: "c", current: "b", visitorHere: true, visitorPair: null }), true);
});

// ---- the picker controller (DOM-free). Its module imports ui/wardrobe.js -> ui/deps.js, which reads `location`. ----
globalThis.location ??= new URL("http://localhost/");
const { pickerController } = await import("../js/ui/recipient-picker.js");
const answers = () => { const got = []; return { got, finish: (id) => got.push(id) }; };

test("picker: keys", () => {
  const a = answers();
  const ctl = pickerController(rows, a.finish);
  assert.equal(ctl.selected(), "c");
  ctl.key("ArrowUp");
  assert.equal(ctl.selected(), "b");
  ctl.key("Enter");
  assert.deepEqual(a.got, ["b"]);
  assert.equal(ctl.finished(), true);
});

test("picker: the first answer wins", () => {
  const a = answers();
  const ctl = pickerController(rows, a.finish);
  ctl.key("Enter");
  ctl.key("Enter");
  ctl.click("b");
  assert.deepEqual(a.got, ["c"]);
});

test("picker: a click answers that row", () => {
  const a = answers();
  pickerController(rows, a.finish).click("b");
  assert.deepEqual(a.got, ["b"]);
});

test("picker: Escape answers null", () => {
  const a = answers();
  pickerController(rows, a.finish).key("Escape");
  assert.deepEqual(a.got, [null]);
});

test("picker: update", () => {
  const a = answers();
  const ctl = pickerController(rows, a.finish);
  ctl.key("ArrowUp");
  assert.equal(ctl.update(recipientRows([B, C], { current: "b", item: text })), true);
  assert.equal(ctl.selected(), "b");
  assert.deepEqual(a.got, []);
  assert.equal(ctl.update(recipientRows([B], { current: "b", item: text })), false);
  assert.deepEqual(a.got, [null]);
});

test("recipients: a preferred pair is preselected over the current one", () => {
  const rows = recipientRows([{ id: "b", name: "B", couple: true }, { id: "c", name: "C", couple: false }], { current: "c" });
  assert.equal(initialPick(rows, "b"), "b");
  assert.equal(initialPick(rows, "gone"), "c");
  assert.equal(initialPick(rows), "c");
});
