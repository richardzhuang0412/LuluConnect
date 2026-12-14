import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../js/ui/minimal/logic.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

test("minimal: prefs decode with defaults (off, chime on, thumbs / hideContent / discreet off)", () => {
  assert.deepEqual(M.decodePrefs(null), { on: false, chime: true, thumbs: false, hideContent: false, discreet: false, chosen: false });
  assert.deepEqual(M.decodePrefs([]), M.decodePrefs(null));
  const p = M.decodePrefs({ on: true, chime: false, thumbs: "yes", discreet: true });
  assert.equal(p.on, true);
  assert.equal(p.chime, false);
  assert.equal(p.thumbs, false, "non-boolean = default");
  assert.equal(p.discreet, true);
  assert.equal(p.chosen, true);
  assert.equal(M.decodePrefs({ chime: false }).chosen, false, "only `on` counts as a choice");
  assert.equal(M.decodePrefs({ on: false }).chosen, true);
});

test("minimal: phones never run it; desktops are asked once", () => {
  const on = M.decodePrefs({ on: true });
  assert.equal(M.useMinimal(on, { phone: false }), true);
  assert.equal(M.useMinimal(on, { phone: true }), false);
  assert.equal(M.useMinimal(M.decodePrefs(null), { phone: false }), false);
  const fresh = M.decodePrefs(null);
  assert.equal(M.shouldOffer(fresh, { phone: false, fine: true, popup: false }), true);
  assert.equal(M.shouldOffer(fresh, { phone: true, fine: false, popup: false }), false);
  assert.equal(M.shouldOffer(fresh, { phone: false, fine: false, popup: false }), false, "touch tablet: not asked");
  assert.equal(M.shouldOffer(fresh, { phone: false, fine: true, popup: true }), false, "never in the pet popup");
  assert.equal(M.shouldOffer(M.decodePrefs({ on: false }), { phone: false, fine: true, popup: false }), false, "chosen already");
});

test("minimal: title — names / eye-drop bit, or neutral 「提醒」", () => {
  assert.equal(M.titleText({}), "噜噜");
  assert.equal(M.titleText({ unread: 2, eye: "👁️ 1/4" }), "(2) 噜噜 · 👁️ 1/4");
  assert.equal(M.titleText({ unread: 0, eye: "👁️ 该滴了", discreet: true }), "提醒");
  assert.equal(M.titleText({ unread: 3, discreet: true }), "(3) 提醒");
  assert.equal(M.shownName("噜妹", false), "噜妹");
  assert.equal(M.shownName("噜妹", true), "TA");
});

test("minimal: partner notifications honour 不显示内容 and 低调标题", () => {
  assert.deepEqual(M.partnerNotice("message", { name: "噜妹", line: "下班一起吃饭", isText: true }), { title: "噜妹说：", body: "下班一起吃饭" });
  assert.deepEqual(M.partnerNotice("message", { name: "噜妹", line: "［表情］么么哒" }), { title: "噜妹", body: "［表情］么么哒" });
  assert.deepEqual(M.partnerNotice("message", { name: "噜妹", line: "secret", isText: true }, { hideContent: true }), { title: "新消息", body: "噜妹 发来一条消息" });
  assert.deepEqual(M.partnerNotice("message", { name: "噜妹", line: "secret", isText: true }, { hideContent: true, discreet: true }), { title: "新消息", body: "TA 发来一条消息" });
  assert.deepEqual(M.partnerNotice("partner-remind", { name: "噜妹", line: "噜妹叫你喝水啦 💧" }, { hideContent: true }), { title: "提醒", body: "噜妹 发来一个提醒" });
  assert.deepEqual(M.partnerNotice("partner-remind", { name: "噜妹", line: "TA叫你喝水啦 💧" }, { discreet: true }), { title: "TA说：", body: "TA叫你喝水啦 💧" });
  const long = M.partnerNotice("message", { name: "x", line: "字".repeat(120), isText: true });
  assert.equal(long.body.length, 80);
  assert.ok(long.body.endsWith("…"));
});

test("minimal: clock / sticker text", () => {
  assert.equal(M.clock(0), "00:00");
  assert.equal(M.clock(59.2), "01:00");
  assert.equal(M.clock(25 * 60), "25:00");
  assert.equal(M.clock(3725), "1:02:05");
  assert.equal(M.clock(null), "--:--");
  assert.equal(M.clock(-1), "--:--");
  assert.equal(M.stickerText("么么哒"), "［表情］么么哒");
  assert.equal(M.stickerText(""), "［表情］");
});

test("minimal: read only while looking; notify unless looking or held", () => {
  const keys = new Set(["a", "b"]).keys();
  assert.deepEqual(M.readable(keys, { visible: true, focused: true }), ["a", "b"]);
  assert.deepEqual(M.readable(["a"], { visible: true, focused: false }), []);
  assert.deepEqual(M.readable(["a"], { visible: false, focused: true }), []);
  assert.equal(M.notifyPartner({ visible: true, focused: true, held: false }), false);
  assert.equal(M.notifyPartner({ visible: true, focused: false, held: false }), true, "window behind others");
  assert.equal(M.notifyPartner({ visible: false, focused: false, held: false }), true);
  assert.equal(M.notifyPartner({ visible: false, focused: false, held: true }), false, "勿扰 / 专注 hold TA's messages");
});

test("minimal: the 小工具 strip", () => {
  assert.deepEqual(M.toolBits({}), []);
  const bits = M.toolBits({
    water: { on: true, phase: "counting", left: 61 },
    stand: { on: true, phase: "showing" },
    eye: { on: true, done: 1, total: 4, showing: false },
    pomo: { phase: "focus", left: 24 * 60 + 5, paused: false },
  });
  assert.deepEqual(bits.map((b) => b.text), ["🍅 专注 24:05", "💧 2 分", "🧍 该动动了", "👁️ 1/4"]);
  assert.deepEqual(bits.map((b) => !!b.due), [false, false, true, false]);
  assert.deepEqual(M.toolBits({ water: { on: false, phase: "counting", left: 10 }, pomo: { phase: "idle" } }), []);
  assert.equal(M.toolBits({ water: { on: true, phase: "away" } })[0].text, "💧 暂停");
  assert.equal(M.toolBits({ pomo: { phase: "shortBreak", left: 300, paused: true } })[0].text, "🍅 休息 05:00 暂停");
  assert.equal(M.toolBits({ eye: { on: true, done: 2, total: 4, showing: true } })[0].text, "👁️ 该滴了");
});

test("minimal: a backlog never re-raises a reminder I already answered (here or on another device)", async () => {
  const { settleBacklog } = await import("../js/ui/minimal/backlog.js");
  const key = (m) => `${m.from}:${m.ts}`;
  const remindA = { from: "lumei", ts: 1, kind: "remind", remind: "water" };
  const remindB = { from: "lumei", ts: 2, kind: "remind", remind: "stand" };
  const text = { from: "lumei", ts: 3, kind: "text", text: "hi" };
  const myAck = { from: "lulu", ts: 4, kind: "text", ackOf: key(remindA) };
  const answered = new Set();
  const fresh = settleBacklog([remindA, remindB, text, myAck], "lulu", answered, key);
  assert.deepEqual(fresh, [remindB, text]);
  assert.ok(answered.has(key(remindA)));
  // answered earlier in this browser (stored set) → also skipped
  assert.deepEqual(settleBacklog([remindB], "lulu", new Set([key(remindB)]), key), []);
});

// ---- multi-pair (phase 1), checked on the source of run.js like multi-pair-app.test.mjs does for app.js ----
const run = readFileSync(fileURLToPath(new URL("../js/ui/minimal/run.js", import.meta.url)), "utf8");
/** The `{…}` block that starts at the first "{" at or after `from`. */
function blockAt(src, from) {
  const start = src.indexOf("{", from);
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("unbalanced");
}
const fnText = (name) => { const at = run.indexOf(`function ${name}(`); assert.ok(at >= 0, `function ${name}`); return blockAt(run, run.indexOf(")", at)); };
const onPairText = (type) => { const at = run.indexOf(`onPair("${type}",`); assert.ok(at >= 0, `onPair ${type}`); return blockAt(run, run.indexOf("=>", at)); };

test("run.js: one runtime of pairs; tools sync and eye drops on rt.primary()", () => {
  assert.match(run, /createPairsRuntime\(\{/);
  assert.match(run, /createToolsSync\(\{ config: rt\.primary\(\)\.config/, "tools sync on the primary pair");
  assert.doesNotMatch(run, /createChannel\(\{ config,/, "no single hard-wired channel");
});

test("run.js: my seat / outfit follow the primary; every pair's presence and connection are heard", () => {
  const body = onPairText("mySeat");
  const guard = body.search(/if \(!pair\.primary\) return;/);
  assert.ok(guard > 0);
  for (const w of [/state\.mine = /, /state\.identity = /, /outfits\.setSeat\(/]) assert.ok(body.search(w) > guard, `${w} after the primary check`);
  assert.match(onPairText("partner"), /pair === cur\(\)/, "the header follows the current pair only");
  assert.match(onPairText("connection"), /pair\.primary/, "another tab holding the primary steps this one aside");
});

test("run.js: 和谁玩 only with 2+ pairs, choosing runs rt.setCurrent", () => {
  const menu = fnText("moreMenu");
  const at = menu.indexOf("和谁玩");
  assert.ok(at > 0);
  assert.match(menu.slice(Math.max(0, at - 80), at), /rt\.count\(\) >= 2/);
  assert.match(menu.slice(at), /rt\.setCurrent\(/);
});

test("run.js: a message from a pair not on screen → notices.add with 去看看, which shows its chat (no switch)", () => {
  const body = onPairText("message");
  assert.match(body, /pair === viewed/);
  const notice = fnText("otherPairNotice");
  assert.match(notice, /notices\.add\(/);
  assert.match(notice, /去看看/);
  assert.match(notice, /viewPair\(pair\.id\)/);
  assert.doesNotMatch(notice, /setCurrent/, "the current pair is unchanged");
  assert.match(notice, /\$\{[^}]*\}：\$\{/, "「name：line」");
  assert.match(run, /notify\.notify\(kind, \{[^}]*pair: pair\.id/, "the system notification keeps its pair id");
});

test("run.js: 记录 is the viewed pair's database; replies go back to the pair a message came from", () => {
  assert.match(run, /createHistoryTab\(\{[^]*?dbName: pair\.dbName/);
  const reply = fnText("reply");
  assert.match(reply, /pairOf\(msg\)/);
  assert.ok(reply.indexOf("if (!pair)") >= 0 && reply.indexOf("if (!pair)") < reply.indexOf("channel.send("), "a removed pair is dropped before anything is sent");
  assert.match(run, /pairForId\(rt, msg\?\.via\?\.pairId, cur\)/, "no recorded pair = the current one, a removed one = null");
  assert.match(fnText("handleAction"), /remindOwner\(\{ pairs: rt\.list\(\), get: rt\.get, recorded: data\.pair/);
  assert.match(run, /pairOfRemind/, "the 等会儿 follow-up answers the pair that sent the reminder");
});

test("minimal: a non-current reminder gets one card, not two", () => {
  assert.equal(M.wantsOtherPairCard({ current: false, remindCard: true }), false);
  assert.equal(M.wantsOtherPairCard({ current: false, remindCard: false }), true);
  assert.equal(M.wantsOtherPairCard({ current: true, remindCard: false }), false);
});

test("minimal: the text box names the viewed person with 2+ pairs", () => {
  assert.equal(M.miPlaceholder(1, "小B"), "说点什么… Enter 发送");
  assert.equal(M.miPlaceholder(2, "小B"), "对小B说… Enter 发送");
});

test("run.js: 极简 views any pair's chat; the current pair stays (multi-pair phase 3)", () => {
  assert.match(run, /let viewed = cur\(\)/, "viewed starts as the current pair (memory only)");
  assert.match(fnText("record"), /pair === viewed/, "record routes on the viewed pair");
  assert.match(fnText("readSeen"), /pairOf\(m\) === viewed/, "readSeen reads the viewed pair's unread");
  assert.match(fnText("sendExplicit"), /initial: viewed\.id/, "发给谁？ preselects the viewed pair");
  assert.match(onPairText("removed"), /viewedAfter\(/, "removing the viewed pair falls back");
  assert.match(run, /class: "mi-switcher"|\.mi-switcher|"mi-switcher"/, "the switcher sits in .mi-chat as .mi-switcher");
  assert.match(run, /onRemoving: \(pair\) => \{ if \(pair === viewed\)/);
});

test("run.js: one card per reminder from another pair, live and after a reconnect (backlog)", () => {
  for (const type of ["message", "backlog"]) {
    const body = onPairText(type);
    assert.match(body, /wantsOtherPairCard\(\{ current: pair === viewed, remindCard: /, `${type}: the 名字 card is gated on the pair on screen`);
    assert.ok(body.indexOf("wantsOtherPairCard(") < body.indexOf("otherPairNotice("), `${type}: gate before the card`);
  }
  assert.match(fnText("remindCard"), /return true/, "remindCard says whether its card is up");
});
