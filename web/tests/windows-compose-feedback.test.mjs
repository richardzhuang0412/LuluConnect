// Windows / Linux 桌宠 panel: the early "sent" toasts (windows/renderer/desktop-early.js attachComposeFeedback) and
// 发给谁？ (multi-pair phase 2). With 2+ pairs a send first asks which pair and may be cancelled, and TA's line is the
// current pair only: the early toasts stay quiet. One pair: exactly as before. The two functions are cut out of the
// file and run against a tiny fake document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as i18n from "../js/core/i18n.js";

const SRC = readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), "../../windows/renderer"), "desktop-early.js"), "utf8");
const from = SRC.indexOf("  function asksWho()");
const to = SRC.indexOf("  // 劫持 window.open");
assert.ok(from > 0 && to > from, "asksWho + attachComposeFeedback found");

function setup(pairs) {
  const toasts = [];
  const handlers = { click: [], keydown: [] };
  const doc = { body: { dataset: {} }, addEventListener: (t, fn) => handlers[t].push(fn) };
  const win = { __luluPairs: () => Array.from({ length: pairs }, (_, i) => ({ id: "p" + i })) };
  const attach = new Function("i18n", "window", "showPanelToast", "isPartnerCurrentlyOnline", "isPartnerNeverPaired",
    SRC.slice(from, to) + "\nreturn attachComposeFeedback;")(i18n, win, (_d, line) => toasts.push(line), () => true, () => false);
  attach(doc);
  const target = (sel, extra = {}) => ({ closest: (s) => (s === sel ? { disabled: false, textContent: "❤️ 爱心", querySelector: () => ({ textContent: "晚安" }) } : null), ...extra });
  return {
    toasts,
    click: (sel) => handlers.click.forEach((fn) => fn({ target: target(sel) })),
    enter: () => handlers.keydown.forEach((fn) => fn({ key: "Enter", shiftKey: false, isComposing: false, keyCode: 13,
      target: { classList: { contains: (c) => c === "compose-text" }, value: "在吗" } })),
  };
}

test("one pair: the early toasts are as before (sticker, 发送, Enter, ❤️)", () => {
  const s = setup(1);
  s.click(".compose .sticker");
  s.click(".compose button.send");
  s.enter();
  s.click(".compose button.mini-act");
  assert.deepEqual(s.toasts, ["正在送出表情「晚安」✓", "消息已交给宠物送去啦 ✓", "消息已交给宠物送去啦 ✓", "已发出「❤️ 爱心」✓"]);
});

test("2+ pairs: no early toast — 发给谁？ is not answered yet (and may be cancelled)", () => {
  const s = setup(2);
  s.click(".compose .sticker");
  s.click(".compose button.send");
  s.enter();
  s.click(".compose button.mini-act");
  assert.deepEqual(s.toasts, []);
});
