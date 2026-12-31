// Multi-pair (phase 1) wiring in app.js, checked on the source (like solo.test.mjs): automatic behaviour follows the
// current pair, the seat / tools follow the primary pair, every pair's incoming is heard and replies go back to the
// pair a message came from. The behaviour itself is covered by tools/e2e_multi_pair.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
globalThis.location ??= new URL("http://localhost/");   // ui/deps.js reads it on import
const { pairForId, pairForRemind, remindOwner } = await import("../js/ui/pairs-runtime.js");

const app = readFileSync(fileURLToPath(new URL("../js/app.js", import.meta.url)), "utf8");
const minimal = readFileSync(fileURLToPath(new URL("../js/ui/minimal/run.js", import.meta.url)), "utf8");

/** The `{…}` block that starts at the first "{" at or after `from` (strings and comments are not special-cased). */
function blockAt(src, from) {
  const start = src.indexOf("{", from);
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return { start, end: i + 1, text: src.slice(start, i + 1) };
  }
  throw new Error("unbalanced");
}
const fnBody = (name) => {
  const at = app.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `function ${name} exists`);
  return blockAt(app, app.indexOf(")", at));
};
const handlerBody = (type) => {
  const at = app.indexOf(`onPair("${type}",`);
  assert.ok(at >= 0, `a "${type}" handler over every pair`);
  return blockAt(app, app.indexOf("=>", at)).text;
};

test("app.js: mySeat handler acts only on the primary", () => {
  const body = handlerBody("mySeat");
  const guard = body.search(/if \(!pair\.primary\) \{[^{}]*return; \}/);
  assert.ok(guard > 0, "returns early for any pair but the primary");
  for (const write of [/state\.mine = /, /state\.yielding = /, /state\.identity = /, /outfits\.setSeat\(/, /applyLook\(\)/, /setProfileCharacter\(/]) {
    const at = body.search(write);
    assert.ok(at > guard, `${write} only after the primary check`);
  }
  assert.match(body, /blindSeatOf\(pair\)\.mySeat\(presence\);/, "the blind-seat check still hears every pair");
  assert.match(body, /!isWebDevice\(presence\.device\)/, "the profile character follows a seat a Mac wrote");
});

test("switching the current pair (🍊, the tray, a notification) re-draws 设置, whose 配对 rows mark it 「当前」", () => {
  for (const [name, src, call] of [["app.js", app, /\bsettings\.render\(\);/], ["minimal/run.js", minimal, /\brefresh\(\);/]]) {
    const at = src.indexOf("rt.onCurrentChange(");
    assert.ok(at > 0, name);
    assert.match(blockAt(src, src.indexOf("=>", at)).text, call, name);
  }
  assert.match(blockAt(minimal, minimal.indexOf("function refresh()")).text, /settings\.render\(\);/, "the 极简 page's refresh() includes 设置");
});

test("app.js: tools sync uses rt.primary()", () => {
  assert.match(app, /sync: can\.toolsSync \? createToolsSync\(\{ config: rt\.primary\(\)\.config,/);
  assert.match(app, /sync: can\.toolsSync \? createCustomRemindersSync\(\{ config: rt\.primary\(\)\.config \}\)/);
  assert.doesNotMatch(app, /createToolsSync\(\{ config(,| \})/, "never the page's single config");
});

test("app.js: 和谁玩 only when rt.count() >= 2", () => {
  const n = [...app.matchAll(/"和谁玩"/g)].length;
  assert.equal(n, 1);
  assert.match(app, /rt\.count\(\) >= 2 \? \{ label: i18n\.t\("和谁玩"\), submenu: rt\.list\(\)\.map\(/);
  assert.match(app, /onClick: \(\) => rt\.setCurrent\(p\.id\)/);
  assert.match(app, /\{ label: i18n\.t\("添加配对…"\), disabled: rt\.count\(\) >= 5, onClick: \(\) => showPanel\("settings"\) \}/);
  // right after TA's note
  assert.ok(app.indexOf('can.partnerLine ? { note: `${taName()}') < app.indexOf('"和谁玩"'));
  assert.ok(app.indexOf('"和谁玩"') < app.indexOf("dndOn ? { note: dnd.statusLine() }"));
});

test("app.js: reply routes by via.pairId, not current", () => {
  assert.match(app, /const pairOf = \(msg\) => pairForId\(rt, msg\?\.via\?\.pairId, cur\);/);
  assert.doesNotMatch(app, /rt\.get\([^)]*\) \?\? cur\(\)/, "a removed pair never falls back to the current one");
  const reply = fnBody("reply").text;
  assert.match(reply, /const pair = pairOf\(msg\);/);
  assert.match(reply, /if \(!pair\) \{[^}]*return;\s*\}/, "a removed pair's reply is dropped");
  assert.ok(reply.indexOf("if (!pair)") < reply.indexOf("channel.send("), "…before anything is sent");
  assert.match(reply, /pair\.channel\.send\(build\.reply\(kind, answer, pair\.config\.seat, key, late\)\)/);
  assert.match(reply, /pair\.store\.set\("answeredReminds"/, "answered keys go to that pair's store");
  assert.match(reply, /notePairOfRemind\(key, pair\)/, "a snoozed reminder remembers its pair");
  assert.doesNotMatch(reply, /cur\(\)|chan\(\)/, "never the current pair");
  const markRead = fnBody("markRead").text;
  assert.match(markRead, /const pair = pairOf\(msg\);/);
  assert.ok(markRead.indexOf("if (!pair) return;") < markRead.indexOf("pair.channel.markRead"), "no read receipt for a removed pair");
  assert.match(markRead, /pair\.channel\.markRead\(msg\)/);
  assert.match(markRead, /pair\.st\.unread\.delete\(/);
  assert.doesNotMatch(markRead, /cur\(\)|chan\(\)/);
});

test("app.js: no bare channel.send( outside dispatchSend / reply", () => {
  const sends = [...app.matchAll(/channel\.send\(/g)].map((m) => m.index);
  assert.equal(sends.length, 2);
  const d = fnBody("dispatchSend"), r = fnBody("reply");
  const inside = (b, i) => i > b.start && i < b.end;
  assert.ok(sends.some((i) => inside(d, i)), "dispatchSend sends");
  assert.ok(sends.some((i) => inside(r, i)), "reply sends");
  assert.ok(sends.every((i) => inside(d, i) || inside(r, i)));
  assert.match(d.text, /pair\.channel\.send\(msg, \{ trip: msg\.trip \}\)/, "to the pair chosen when the send began");
});

test("app.js: incoming from every pair carries its pair, lands in that pair's record and unread", () => {
  for (const type of ["backlog", "message", "own"]) {
    const body = handlerBody(type);
    assert.match(body, /\.via = viaFor\(pair\)|withVia\(pair, /, `${type}: msg.via`);
    assert.match(body, /record\(pair, /, `${type}: that pair's record`);
  }
  // (phase 3: the open 记录 is the viewed pair's — the current one unless the switcher picked another)
  assert.match(fnBody("record").text, /pair === viewed \? history\.add\(msgs, opts\) : rt\.history\(pair\)\.then\(\(h\) => h\.put\(msgs\)\)/);
  assert.match(handlerBody("message"), /pair\.st\.unread\.add\(key\)/);
  assert.match(handlerBody("message"), /world\.incoming\(msg, \{ live: true \}\)/, "full effect for every pair");
  const partner = handlerBody("partner");
  assert.match(partner, /if \(pair === cur\(\)\) \{/);
  assert.ok(partner.indexOf("world.cheer()") > partner.indexOf("if (pair === cur())"), "cheer only for the current pair");
  assert.match(partner, /noteHostedPartner\(pair\.config, presence\)/);
  assert.match(app, /const n = rt\.totalUnread\(\);/);
});

test("app.js: switching pairs rebuilds 记录, resets the weather trigger, never cheers", () => {
  const at = app.indexOf("rt.onCurrentChange(");
  assert.ok(at > 0);
  const body = blockAt(app, app.indexOf("=>", at)).text;
  assert.match(body, /viewPair\(pair\.id\);/, "记录 follows the new current pair");
  assert.match(fnBody("viewPair").text, /viewed = next;\s*reopenHistory\(\);/);
  // the old 记录 tab lets go of its database before the new one opens
  const reopen = blockAt(app, app.indexOf("function reopenHistory(")).text;
  assert.match(reopen, /history\.close\(\);\s*history = makeHistory\(viewed\);/);
  // only the list is swapped: the switcher stays in the page (a pill picked with the keyboard keeps the focus)
  for (const [name, src] of [["app.js", app], ["minimal/run.js", minimal]]) {
    const r = blockAt(src, src.indexOf("function reopenHistory(")).text;
    assert.match(r, /const was = history\.el;[\s\S]*was\.replaceWith\(history\.el\);/, name);
    assert.doesNotMatch(r, /replaceChildren\(switcher\.el/, name);
  }
  assert.match(body, /renderConn\(\);/, "the pill shows the new current pair");
  assert.match(body, /partnerLookWas = \{ look: null, had: false \};/);
  assert.match(body, /world\.closeThink\(\);/);
  assert.match(body, /toast\(i18n\.t\("现在和\{name\}玩", \{ name: pair\.name\(\) \}\)\)/);
  assert.doesNotMatch(body, /cheer/);
  assert.match(app, /dbName: pair\.dbName/);
});

test("app.js: 记录 person switcher (phase 3) — viewed pair in memory, falls back to the current, pills follow unread", () => {
  assert.match(app, /let viewed = cur\(\);/, "starts on the current pair; memory only");
  assert.doesNotMatch(app, /store\.set\("viewed|"historyViewed"/, "no storage key");
  const view = fnBody("viewPair").text;
  assert.match(view, /rt\.get\(initialViewed\(\{ requested: id, current: cur\(\)\?\.id, ids: rt\.list\(\)\.map\(\(p\) => p\.id\) \}\)\)/, "a gone pair → the current one");
  assert.doesNotMatch(view, /setCurrent/, "viewing never changes the current pair");
  const removed = blockAt(app, app.indexOf("=>", app.indexOf('rt.on("removed"'))).text;
  assert.match(removed, /viewPair\(viewedAfter\(\{ viewed: viewed\?\.id, current: cur\(\)\?\.id, ids: rt\.list\(\)\.map\(\(p\) => p\.id\) \}\)\)/);
  assert.match(fnBody("renderSwitcher").text, /switcherRows\(rt\.list\(\)\.map\(\(p\) => \(\{ id: p\.id, name: p\.name\(\), unread: p\.st\.unread\.size \}\)\), \{ viewed: viewed\?\.id, current: cur\(\)\?\.id \}\)/);
  assert.match(app, /const pairsChanged = \(\) => \{ menuRefresh\?\.\(\); renderSwitcher\(\); \};/);
  for (const type of ["message", "backlog"]) assert.match(handlerBody(type), /pairsChanged\(\);/, `${type}: the pills' unread`);
  assert.match(fnBody("markRead").text, /pairsChanged\(\);/);
  assert.match(app, /rt\.on\("added", \(_, pair\) => \{ deviceActivity\(pair\); renderTitle\(\); pairsChanged\(\);/);
  assert.match(app, /rt\.on\("renamed", \(\) => \{ pairsChanged\(\);/);
  // 「看看」 on a card opens the history of the card's pair
  assert.match(app, /onCompose: \(t, o = \{\}\) => \{\s*if \(t !== "history"\)[^\n]*\n\s*viewPair\(o\.pair\);\s*showPanel\("history"\);/);
  // unsent: the compose list stays the current pair's; 记录 removes the old line only for the viewed pair
  const unsent = handlerBody("unsent");
  assert.match(unsent, /if \(pair === viewed\) history\.remove\(\[id\]\);/);
  // …and from that pair's database otherwise (a 传话 重发 for the current pair while 记录 views another: no duplicate)
  assert.match(unsent, /else rt\.history\(pair\)\.then\(\(h\) => h\.remove\(\[id\]\)\)\.catch\(console\.error\);/);
  assert.match(app, /function resendUnsent\(id, pair = cur\(\)\) \{\s*const sent = pair\.channel\.resend\?\.\(id\);\s*if \(sent\) record\(pair, \[sent\], \{ toBottom: true \}\);/);
  assert.match(fnBody("renderUnsent").text, /compose\.setUnsent\(\(chan\(\)\.unsent/);
});

test("app.js: tray hooks and the DEV runtime handle", () => {
  assert.match(app, /window\.__luluPairs = \(\) => rt\.list\(\)\.map\(\(p\) => \(\{ id: p\.id, name: p\.name\(\), online: !!p\.st\.online, unread: p\.st\.unread\.size, current: p === cur\(\) \}\)\);/);
  assert.match(app, /window\.__luluSetPair = \(id\) => rt\.setCurrent\(id\);/);
  assert.match(app, /showPanel, pairs: rt \};/);
});

test("pairForId: no id → the current pair; a known id → that pair; a removed id → null", () => {
  const a = { id: "a" }, b = { id: "b" };
  const rt = { get: (id) => ({ a, b })[id] ?? null };
  const cur = () => a;
  assert.equal(pairForId(rt, "b", cur), b, "present id → that pair, not the current one");
  assert.equal(pairForId(rt, undefined, cur), a, "missing id (single pair / older data) → current");
  assert.equal(pairForId(rt, null, cur), a, "solo stand-in (id null) → current");
  assert.equal(pairForId(rt, "gone", cur), null, "unknown id → null, never the current pair");
});

test("pairForRemind: recorded → that pair or null once removed; none recorded → current only with at most one pair", () => {
  const a = { id: "a" }, b = { id: "b" };
  const rt = (n) => ({ get: (id) => ({ a, b })[id] ?? null, count: () => n });
  const cur = () => a;
  assert.equal(pairForRemind(rt(2), "b", cur), b);
  assert.equal(pairForRemind(rt(2), "gone", cur), null, "removed → null, never the current pair");
  assert.equal(pairForRemind(rt(2), undefined, cur), null, "2+ pairs, none recorded (e.g. a snooze from before) → nobody guessed");
  assert.equal(pairForRemind(rt(1), undefined, cur), a, "one pair, none recorded → that pair, as before");
  assert.equal(pairForRemind(rt(0), undefined, cur), a, "一个人用 (stand-in pair) → as before");
  assert.equal(pairForRemind(rt(1), "gone", cur), null);
});

test("app.js / minimal: remindPairs lives in the profile store (outlives removing the primary), read with pairForRemind", () => {
  for (const [name, src] of [["app.js", app], ["minimal/run.js", minimal]]) {
    assert.match(src, /const was = store\.get\("remindPairs", \{\}\);/, name);
    assert.match(src, /store\.set\("remindPairs", /, name);
    assert.match(src, /const map = store\.get\("remindPairs", \{\}\);\s*return pairForRemind\(rt, /, name);
    assert.doesNotMatch(src, /primary\(\)\.store\.(get|set)\("remindPairs"/, name);
  }
});

test("app.js: both resolvers use pairForId; a removed pair's follow-up sends nothing", () => {
  const at = app.indexOf("const pairOfRemind = ");
  assert.ok(at > 0);
  assert.match(blockAt(app, at).text, /return pairForRemind\(rt, map && typeof map === "object" \? map\[key\] : undefined, cur\);/);
  const own = fnBody("showOwnReminder").text;
  assert.match(own, /const to = ack \? pairOfRemind\(ack\) : null;\s*if \(to\) reply\(/, "the ack only to a pair that still exists");
  assert.match(own, /const line = from \?/, "the name only when the pair is still there");
});

test("app.js: 设置 → 配对 wired (solo: none); removing the pair 记录 shows closes its tab first; menu switch catches", () => {
  assert.match(app, /pairsSection: \(rerender\) => \(soloPair \? null : pairsSection\(\{ rt, openSheet, closeSheet, rerender, modeOf, \.\.\.historyHooks \}\)\)/);
  assert.match(app, /onRemoving: \(pair\) => \{ if \(pair === viewed\) history\.close\(\); \}/);
  assert.match(app, /onRemoveFailed: \(pair\) => \{ if \(pair === viewed\) reopenHistory\(\); \}/);
  assert.match(app, /onClick: \(\) => rt\.setCurrent\(p\.id\)\.catch\(console\.error\)/);
  assert.match(app, /const c = cur\(\)\.st\.conn \?\? \{ state: "connecting" \};/);
});

test("app.js: 删除我们在中转上的数据 — 1 pair: leaveRelay (runtime frozen first); 2+ pairs: through the runtime", () => {
  assert.match(app, /const leaveRelay = \(\) => \{ rt\.freeze\(\); primary\(\)\.channel\.stop\(\); store\.remove\("config"\);/);
  assert.match(app, /deleteRelay: \(\) => deleteOurRelayData\(\{ rt: soloPair \? null : rt, config, deleteRelayData, leaveRelay, \.\.\.historyHooks \}\)/);
});

test("app.js: notification data.pair routes the reply", () => {
  const ni = fnBody("notifyIncoming").text;
  assert.match(ni, /const name = msg\.via\?\.name \|\| taName\(\);/, "the sender pair's name");
  assert.doesNotMatch(ni, /const name = taName\(\);/);
  assert.match(ni, /const pair = msg\.via\?\.pairId \?\? null;/, "the notification records its pair");
  assert.equal([...ni.matchAll(/notify\.notify\(/g)].length, [...ni.matchAll(/, pair \}\)/g)].length, "every notification carries it");
  const ha = fnBody("handleAction").text;
  assert.match(ha, /remindOwner\(\{ pairs: allPairs\(\), get: rt\.get, recorded: data\.pair, key: data\.key \}\)/, "the recorded pair answers");
  assert.match(ha, /if \(who\.unsure\) \{.*return; \}/, "unsure → no reply");
  assert.ok(ha.indexOf("who.unsure") < ha.indexOf("reply(msg, action)"));
  assert.match(app, /disablePush: \(pair\) => stopPairPush\(pair,/, "removing a pair stops its push");
});

test("remindOwner: which pair a reminder notification's button answers", () => {
  const pair = (id, keys = []) => ({ id, st: { pendingReminds: new Map(keys.map((k) => [k, { id: k }])) } });
  const A = pair("a"), B = pair("b", ["r2"]);
  const get = (id) => [A, B].find((p) => p.id === id) ?? null;
  // one pair, no recorded pair id → replies there, as today (cold start: nothing pending yet)
  assert.deepEqual(remindOwner({ pairs: [A], get, recorded: null, key: "r1" }), { pair: A });
  // 2+ pairs, no recorded id, cold start (nothing pending) → nobody is guessed, no reply
  assert.deepEqual(remindOwner({ pairs: [pair("a"), pair("b")], get, recorded: undefined, key: "r1" }), { unsure: true });
  // 2+ pairs, no recorded id, a reminder one pair holds → that pair
  assert.deepEqual(remindOwner({ pairs: [A, B], get, recorded: null, key: "r2" }), { pair: B });
  // recorded → that pair, even when another holds the key; recorded but removed → gone (dropped)
  assert.deepEqual(remindOwner({ pairs: [A, B], get, recorded: "a", key: "r2" }), { pair: A });
  assert.deepEqual(remindOwner({ pairs: [A, B], get, recorded: "zzz", key: "r2" }), { gone: true });
  assert.deepEqual(remindOwner({ pairs: [A], get, recorded: "zzz", key: "r1" }), { gone: true });
});

test("app.js / minimal: a removed pair's device-activity writer is stopped and its seat check dropped", () => {
  for (const [name, src, on] of [["app.js", app, 'rt.on("removed", (_, pair) => {'], ["minimal/run.js", minimal, 'onPair("removed", (_, pair) => {']]) {
    assert.match(src, /deviceWriters\.set\(pair\.id, import\(/, `${name}: the writer handle is kept per pair`);
    const at = src.indexOf(on);
    assert.ok(at > 0, `${name}: a "removed" handler`);
    const body = blockAt(src, src.indexOf("=>", at)).text;
    assert.match(body, /deviceWriters\.get\(pair\.id\)\?\.then\(\(w\) => w\?\.stop\(\)\);/, name);
    assert.match(body, /deviceWriters\.delete\(pair\.id\);/, name);
    assert.match(body, /blindSeats\.delete\(pair\);/, name);
    // the last pair (一个人用 解除): its side state goes, then nothing reads the (empty) list (no console line)
    const guard = body.indexOf("if (!rt.count()) return;");
    assert.ok(guard > body.indexOf("refreshPickers();") && guard > body.indexOf("blindSeats.delete(pair);"), `${name}: cleanup before the last-pair return`);
    assert.ok(guard < body.indexOf("rt.list()"), `${name}: the last pair returns before the list is read`);
  }
});

test("app.js / minimal: channels start through rt.startAll (others follow the primary's lock); a stale tab reloads", () => {
  for (const [name, src] of [["app.js", app], ["minimal/run.js", minimal]]) {
    assert.match(src, /rt\.startAll\(\{ onError: /, name);
    assert.match(src, /rt\.watchOtherTabs\(\(\) => location\.reload\(\)\);/, name);
    assert.doesNotMatch(src, /for \(const pair of (allPairs|rt\.list)\(\)\) \{\s*Promise\.resolve\(pair\.channel\.start\(\)\)/, `${name}: no channel started outside the runtime`);
  }
  assert.match(app, /if \(soloPair\) Promise\.resolve\(soloPair\.channel\.start\(\)\)\.catch\(/, "一个人用 as before");
});

test("notification click (desktop): 传话 opens for the message's pair (switched first); a removed pair → not opened", () => {
  const openOf = (src) => {
    const at = src.indexOf('if (action === "open") {');
    assert.ok(at > 0);
    return blockAt(src, at).text;
  };
  for (const [name, src, opens] of [["app.js", app, /const open = \(\) => showPanel\("compose", \{ compact: true \}\);/], ["minimal/run.js", minimal, /compose\.focus\(\)/]]) {
    const body = openOf(src);
    assert.match(body, /const to = pairForId\(rt, data\.pair, cur\);\s*if \(!to\) return;/, `${name}: the recorded pair, or nothing once removed`);
    assert.match(body, /rt\.setCurrent\(to\.id\)\.then\(\(\) => \{ if \(cur\(\) === to\) /, `${name}: switched before 传话 opens`);
    assert.match(body, opens, name);
    assert.ok(body.indexOf("if (!to) return;") < body.search(opens), `${name}: nothing opens for a removed pair`);
  }
});

test("app.js: the full page names the current pair (备注) with 2+ pairs; one pair: today's text", () => {
  assert.match(app, /const taName = \(\) => \(rt\.count\(\) > 1 \? cur\(\)\.name\(\) : nameOf\(partnerLook\(\)\.character\)\);/);
});

test("清除本机设置: channels stop and the other pairs' push goes first; then every pair's history and push key; then reload", () => {
  const setupSrc = readFileSync(fileURLToPath(new URL("../js/ui/setup.js", import.meta.url)), "utf8");
  const at = setupSrc.indexOf('const clearBtn = h("button.btn.danger"');
  assert.ok(at > 0);
  const body = blockAt(setupSrc, setupSrc.indexOf("=>", at)).text;
  const order = ["window.confirm(", "const pairs = loadPairs();", "onClear", "store.clearAll();", "forgetOtherPairs({ pairs })", "location.reload()"].map((s) => body.indexOf(s));
  assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "in this order");
  assert.match(body, /Promise\.allSettled\(\[deleteHistory\(\), forgetOtherPairs\(\{ pairs \}\)\]\)\.finally\(\(\) => location\.reload\(\)\)/);
  assert.match(body, /new Promise\(\(r\) => setTimeout\(r, 8000\)\)/, "a slow push server never blocks clearing");
  for (const [name, src] of [["app.js", app], ["minimal/run.js", minimal]]) {
    assert.match(src, /onSave: \(\) => location\.reload\(\), onClear: clearHere \}\)/, `${name}: 改连接设置 passes onClear`);
    const c = blockAt(src, src.indexOf("=>", src.indexOf("const clearHere = async () =>"))).text;
    assert.match(c, /rt\.freeze\(\);\s*rt\.stopAll\(\);/, name);
    assert.match(c, /rt\.list\(\)\.filter\(\(p\) => !p\.primary\)\.map\(\(p\) => stopPairPush\(p, \{ keepSubscription: true \}\)\)/, name);
  }
});

// ---- phase 2: 发给谁？ — every explicit send goes through sendExplicit; replies / automatic sends never ask ----
const compose = readFileSync(fileURLToPath(new URL("../js/ui/compose.js", import.meta.url)), "utf8");
const composeFn = (name) => {
  const at = compose.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `compose: function ${name} exists`);
  return blockAt(compose, compose.indexOf(")", at)).text;
};

test("app.js: sendExplicit sends at once with one pair", () => {
  const body = fnBody("sendExplicit").text;
  const at = body.indexOf("if (!needsPicker(rt.count())) { send(partial); return true; }");
  assert.ok(at >= 0, "one pair: today's send, synchronously");
  assert.ok(body.indexOf("pickRecipient(") > at, "…before any sheet");
  assert.ok(body.indexOf("if (!can.channel) return false;") < at, "一个人用: nothing to send");
  assert.match(app, /async function sendExplicit\(partial\)/);
});

test("app.js: sendExplicit opens the panel in pet mode before the sheet", () => {
  const body = fnBody("sendExplicit").text;
  const at = body.indexOf("const unhost = petMode?.hostSheet();");
  assert.ok(at >= 0, "the panel window hosts the sheet (petmode.js hostSheet: an open panel is left as it is)");
  assert.doesNotMatch(body, /showPanel\(/, "never forces the small 传话 window over an open panel");
  assert.match(body, /finally \{ if \(refresh\) pickers\.delete\(refresh\); unhost\?\.\(\); \}/, "the small window shrinks back after the answer (also if opening the sheet throws)");
  assert.ok(body.indexOf("try {") < body.indexOf("pickRecipient("), "the sheet is opened inside the try");
  assert.ok(at < body.indexOf("pickRecipient("));
  assert.match(body, /pickRecipient\(\{ title: pickerTitle\(item\), rows: /);
  assert.match(body, /const pair = rt\.get\(id\);\s*if \(!pair\) return false;/, "a pair removed meanwhile: nothing is sent");
  assert.match(body, /send\(partial, pair\);\s*return true;/);
});

test("app.js: compose and act go through sendExplicit", () => {
  assert.match(app, /createCompose\(\{ send: sendExplicit,/);
  const act = fnBody("act").text;
  assert.doesNotMatch(act, /return send\(/);
  assert.match(act, /if \(kind === "heart"\) return sendExplicit\(\{ kind: "poke" \}\);/);
  assert.match(act, /return sendExplicit\(\{ kind: "remind", remind: kind \}\);/);
  // 去找TA: the cooldown first; the cooldown starts only once a pair was chosen
  const cool = act.indexOf("Date.now() - state.lastVisit < VISIT_COOLDOWN_MS");
  const ask = act.indexOf('await sendExplicit({ kind: "visit" })');
  assert.ok(cool >= 0 && ask > cool);
  assert.match(act, /if \(await sendExplicit\(\{ kind: "visit" \}\)\) state\.lastVisit = Date\.now\(\);/);
  assert.match(act, /if \(kind === "peek"\) return peek\(\);/, "偷看 unchanged");
  assert.match(app, /disabled: rt\.count\(\) >= 2 \? !rt\.list\(\)\.some\(\(p\) => p\.st\.online\) : !state\.online/, "🍊 去找TA: any pair online");
});

test("app.js: replies never open the picker", () => {
  for (const body of [fnBody("reply").text, fnBody("handleAction").text]) {
    assert.doesNotMatch(body, /sendExplicit|pickRecipient/);
  }
});

test("app.js: send takes the pair", () => {
  assert.match(app, /function send\(partial, pair = cur\(\)\)/);
  const d = fnBody("dispatchSend").text;
  assert.match(d, /sendsDirect\(\{ target: pair\.id, current: cur\(\)\.id, visitorHere: world\.visitorHere\(\), visitorPair: world\.visitorPairId\(\) \}\)/);
  assert.ok(d.indexOf("sendsDirect(") < d.indexOf("world.goDeliver("), "decided before the world plans a trip");
  assert.match(d, /toast\(i18n\.t\("发出去啦 ✓"\), 2000\)/);
});

test("app.js: the open sheet follows presence, added / removed pairs and the current pair", () => {
  assert.match(handlerBody("partner"), /refreshPickers\(\);/);
  for (const ev of ['rt.on("added"', 'rt.on("removed"', "rt.onCurrentChange("]) {
    const at = app.indexOf(ev);
    assert.ok(at > 0, ev);
    assert.match(blockAt(app, app.indexOf("=>", at)).text, /refreshPickers\(\);/, ev);
  }
});

test("app.js: a send from the 置顶小窗 asks there", () => {
  assert.match(fnBody("sendExplicit").text, /pickRecipient\(\{ title: pickerTitle\(item\), rows: rows\(\), doc: sheetHost\(pip\.doc\(\), document\) \}\)/);
});

test("app.js: no outfit pictures in app.js", () => {
  assert.doesNotMatch(app, /outfitThumb\(/);
  assert.doesNotMatch(app, /outfitThumbs/);
});

test("tray: 去找 TA reaches act(\"visit\")", () => {
  const early = readFileSync(fileURLToPath(new URL("../../windows/renderer/desktop-early.js", import.meta.url)), "utf8");
  assert.ok(early.includes('window.__luluAct?.("visit")'));
  assert.match(app, /window\.__luluAct = act;/);
});

test("compose: a cancelled send keeps the draft (the box empties only once it went out)", () => {
  const text = composeFn("sendText");
  const answer = text.indexOf(".then((sent) => {");
  assert.ok(answer >= 0);
  assert.match(text, /Promise\.resolve\(send\(/, "a plain undefined return counts as sent");
  assert.match(text, /if \(sent === false \|\| text\.value\.trim\(\) !== t\) return;/);
  const clears = [...text.matchAll(/text\.value = "";/g)].map((m) => m.index);
  assert.equal(clears.length, 1);
  assert.ok(clears[0] > answer, "never cleared before the answer");
  const sticker = composeFn("sendSticker");
  const then = sticker.indexOf(".then((sent) =>");
  assert.ok(then >= 0);
  assert.ok(sticker.indexOf('store.set("stickerSendCounts"') > then, "counted only once it went out");
  assert.ok(sticker.indexOf('store.set("stickerRecent"') > then);
  assert.match(sticker, /if \(sent === false\) return;/);
});

test("minimal compose: a sticker send leaves the keys to 发给谁？ (the text box is focused before the send, never after)", () => {
  const sticker = miniComposeFn("sendSticker");
  const sendAt = sticker.indexOf("send({ kind: \"sticker\"");
  assert.ok(sendAt >= 0);
  const focuses = [...sticker.matchAll(/text\.focus\(/g)].map((m) => m.index);
  assert.equal(focuses.length, 1);
  assert.ok(focuses[0] < sendAt, "focus first: the sheet then takes the keys and gives them back on close");
  assert.ok(sticker.indexOf("togglePicker(false)") < sendAt);
});

test("world: the visitor's pair", () => {
  const world = readFileSync(fileURLToPath(new URL("../js/ui/world/world.js", import.meta.url)), "utf8");
  assert.match(world, /visitorPairId: \(\) => visits\.visitorPair \?\? null,/);
  assert.match(world, /visitorHere: \(\) => visits\.state !== "absent",/);
});

// ---- phase 2: 极简 asks who too ----
const minFn = (name) => {
  const at = minimal.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `minimal: function ${name} exists`);
  return blockAt(minimal, minimal.indexOf(")", at)).text;
};
const miniCompose = readFileSync(fileURLToPath(new URL("../js/ui/minimal/compose.js", import.meta.url)), "utf8");
const miniComposeFn = (name) => {
  const at = miniCompose.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `minimal compose: function ${name} exists`);
  return blockAt(miniCompose, miniCompose.indexOf(")", at)).text;
};

test("minimal: sendExplicit sends at once with one pair", () => {
  const body = minFn("sendExplicit");
  const at = body.indexOf("if (!needsPicker(rt.count())) { send(partial); return true; }");
  assert.ok(at >= 0, "one pair: today's send, synchronously");
  assert.ok(body.indexOf("pickRecipient(") > at, "…before any sheet");
  assert.match(minimal, /async function sendExplicit\(partial\)/);
  assert.match(body, /const pair = rt\.get\(id\);\s*if \(!pair\) return false;/, "a pair removed meanwhile: nothing is sent");
  assert.match(body, /send\(partial, pair\);\s*return true;/);
  assert.match(minimal, /function send\(partial, pair = cur\(\)\)/);
  assert.match(minimal, /createMiniCompose\(\{ send: sendExplicit, act \}\)/);
  const act = minFn("act");
  assert.match(act, /if \(kind === "heart"\) return sendExplicit\(\{ kind: "poke" \}\);/);
  assert.match(act, /return sendExplicit\(\{ kind: "remind", remind: kind \}\);/);
});

test("minimal: the sheet has no pictures", () => {
  assert.match(minimal, /pickRecipient\(\{[^}]*pictures: false/);
  assert.doesNotMatch(minimal, /outfitThumb/);
});

test("minimal: send notes read the target pair", () => {
  const body = minFn("send");
  assert.match(body, /partnerDnd\(pair\.st\)/);
  assert.match(body, /everSeen\(pair\.st\)/);
  assert.doesNotMatch(body, /state\.online/);
  assert.doesNotMatch(body, /history\.add/, "recorded under the target pair, not the open 记录");
  assert.match(body, /record\(pair, \[sent\]/);
});

test("minimal compose: a cancelled send restores the draft", () => {
  const text = miniComposeFn("sendText");
  const answer = text.indexOf(".then((sent) => {");
  assert.ok(answer >= 0);
  assert.match(text, /Promise\.resolve\(send\(/);
  assert.match(text, /if \(sent === false \|\| text\.value\.trim\(\) !== t\) return;/);
  const clears = [...text.matchAll(/text\.value = "";/g)].map((m) => m.index);
  assert.equal(clears.length, 1);
  assert.ok(clears[0] > answer, "never cleared before the answer");
  const sticker = miniComposeFn("sendSticker");
  const then = sticker.indexOf(".then((sent) =>");
  assert.ok(then >= 0);
  assert.ok(sticker.indexOf('store.set("stickerSendCounts"') > then, "counted only once it went out");
  assert.ok(sticker.indexOf('store.set("stickerRecent"') > then);
  assert.match(sticker, /if \(sent === false\) return;/);
});
