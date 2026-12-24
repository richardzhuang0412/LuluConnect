// W5 world: the parts that are not DOM (manifest adapter, bubble queue, timers, sounds, rules adapter, size rules).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createCatalog } from "../js/ui/world/catalog.js";
import { BubbleQueue, wantsAck, createBubbles } from "../js/ui/world/bubbles.js";
import { createTimers } from "../js/ui/world/timers.js";
import { createSound, toneFor, TONES, ALWAYS_EVENTS } from "../js/ui/world/sound.js";
import { sceneLook } from "../js/ui/world/think.js";
import { rubberBand, normalizeScale, petHeightFor, cardTitle, timeOfDay } from "../js/ui/world/world.js";
import * as R from "../js/ui/world/rules.js";
import { Visits, policyFor } from "../js/ui/world/visitor.js";

const webRoot = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(join(webRoot, "assets/manifest.json"), "utf8"));
const cat = createCatalog(manifest, "/assets/");
const seq = (...xs) => { let i = 0; return (n) => xs[i++ % xs.length] % n; };

test("catalog: outfits, named clips, weather, couples, reactions, tool pools from manifest v2", () => {
  assert.equal(cat.outfitOf("lulu", "nope"), manifest.characters.lulu.order[0]);
  assert.equal(cat.outfitOf("lumei", "../x"), manifest.characters.lumei.order[0]);
  const o = cat.outfit("lulu", "classic");
  assert.ok(o.idle && o.idleHeight > 0);
  if (manifest.version >= 2) {
    assert.equal(o.fidgets.length, manifest.characters.lulu.outfits.classic.fidgets.length);
    for (const name of manifest.characters.lulu.outfits.classic.stay) assert.ok(o.has(name), name);
    assert.ok(!o.has("no_such_clip"));
    assert.equal(o.named("lulu_comein_01")?.sound, "lulu_comein");
    assert.ok(cat.weather("lulu", "rain").length > 0);
    assert.deepEqual(cat.weather("lulu", "snow").map((x) => x.name), cat.weather("lulu", "snow").length ? cat.weather("lulu", "snow").map((x) => x.name) : cat.weather("lulu", "cold").map((x) => x.name));
    assert.equal(cat.couple("hug").intimate, true);
    assert.equal(cat.couple("angry").luluOnLeft, false);
    assert.equal(cat.couple("../hug"), null);
    assert.deepEqual(cat.toolPool("focus", "lulu"), ["tool_F01"]);
    assert.deepEqual(cat.toolPool("eyedrops", "lumei"), []);
    const r = R.reactionFor(cat.reactions, "sticker", "missyou");
    assert.ok(r.couples.includes("hug"));
    assert.deepEqual(R.visitorClips(r, "lumei"), ["lumei_spin_01"]);
  }
});

test("放个屁: a prank sticker — no couple clip, the sender's clip + the host's answer, its own return toast", async () => {
  const ST = await import("../js/core/stickers.js");
  const RX = await import("../js/core/reactions.js");
  const s = manifest.stickers.find((x) => x.id === "fart");
  assert.ok(s, "the web manifest has the sticker (rerun tools/build_web_assets.py)");
  assert.equal(s.label, "放个屁");
  assert.equal(s.group, "happy");
  assert.ok(!s.intimate && !ST.DEFAULT_FAVORITES.includes("fart"));
  for (const q of ["放个屁", "放屁", "屁", "fp", "fangpi", "pi"]) assert.ok(ST.searchStickers(q, manifest.stickers).includes("fart"), q);
  assert.equal(ST.searchStickers("放个屁", manifest.stickers)[0], "fart");

  const r = R.reactionFor(cat.reactions, "sticker", "fart");
  assert.ok(R.isPrank(r));
  assert.deepEqual(r.couples, ["none"]);
  assert.equal(R.returnToast(cat.reactions, "sticker", "fart"), "放完就跑 💨");
  assert.equal(R.returnToast(cat.reactions, "sticker", "hug"), null);
  assert.equal(R.returnToast(cat.reactions, "poke", null), null);
  assert.ok(!R.isPrank(R.reactionFor(cat.reactions, "sticker", "hug")) && !R.isPrank(null));
  const answers = ["lulu_shy_02", "lulu_angry_01"];   // the farted-at 噜噜: hides his face or folds his arms
  assert.deepEqual(R.prankClips(r, "lulu", "lumei"), { actor: ["lulu_fart_01"], target: ["lumei_stomp_3s"] });
  assert.deepEqual(R.prankClips(r, "lumei", "lulu"), { actor: ["lumei_stomp_3s"], target: answers });
  assert.deepEqual(R.prankClips(r, "lulu", "lulu"), { actor: ["lulu_fart_01"], target: answers });
  assert.deepEqual(R.prankClips(r, "lumei", "lumei"), { actor: ["lumei_stomp_3s"], target: ["lumei_stomp_3s"] });
  // picked by the message ts, the same as the Mac (Reaction.prankPick): even → shy, odd → angry
  assert.equal(R.prankPick(answers, 1765000000000), "lulu_shy_02");
  assert.equal(R.prankPick(answers, 1765000000001), "lulu_angry_01");
  assert.equal(R.prankPick(answers, -3), "lulu_angry_01");
  assert.equal(R.prankPick([], 4), null);
  assert.equal(R.prankPick(["x"], 99), "x");
  // 噜妹's stomp is cut to its first 3 s (the full 6.3 s stomp stays for 生气)
  const lace = cat.outfit("lumei", "lace");
  const dur = (n) => lace.named(n)?.clip?.delays?.reduce((a, b) => a + b, 0) ?? 0;
  assert.ok(dur("lumei_stomp_3s") > 2.9 && dur("lumei_stomp_3s") < 3.1, String(dur("lumei_stomp_3s")));
  assert.ok(dur("lumei_stomp_01") > 6, String(dur("lumei_stomp_01")));
  assert.ok(R.VISITS.prankReactionDelayMs > 0 && R.VISITS.prankTimeoutMs > 6500);
  // every 噜噜 outfit can play the prank clip (with its bound sound); the default looks have the answers
  for (const o of manifest.characters.lulu.order) assert.equal(cat.outfit("lulu", o).named("lulu_fart_01")?.sound, "fart", o);
  assert.ok(cat.outfit("lulu", "classic").has("lulu_shy_02") && cat.outfit("lulu", "classic").has("lulu_angry_01")
    && cat.outfit("lumei", manifest.characters.lumei.order[0]).has("lumei_stomp_3s"));
  // other outfits have neither answer: they answer with their own react (no outfit change)
  for (const o of manifest.characters.lulu.order.filter((x) => x !== "classic")) {
    assert.ok(!cat.outfit("lulu", o).has("lulu_shy_02") && !cat.outfit("lulu", o).has("lulu_angry_01"), o);
  }
  // the fart clip is named by this sticker only (never click / poke / another message): the v0.21.2 off-look rule
  const users = Object.entries(manifest.reactions).filter(([, e]) => JSON.stringify([e.visitor ?? null, e.host ?? null]).includes("lulu_fart_01")).map(([k]) => k);
  assert.deepEqual(users, ["fart"]);
  const stompUsers = Object.entries(manifest.reactions).filter(([, e]) => JSON.stringify([e.visitor ?? null, e.host ?? null]).includes("lumei_stomp_3s")).map(([k]) => k);
  assert.deepEqual(stompUsers, ["fart"]);
  assert.ok(![...R.clickClips(cat.reactions, "lulu"), ...R.clickClips(cat.reactions, "lumei")].some((n) => n === "lulu_fart_01" || n === "lumei_stomp_3s"));
  for (const c of ["lulu", "lumei"]) for (const o of manifest.characters[c].order) {
    const out = cat.outfit(c, o);
    const idle = [...out.fidgets, ...out.stays].map((x) => x.name);
    assert.ok(!idle.includes("lulu_fart_01") && !idle.includes("lumei_stomp_3s"), `${c}/${o}: never a fidget / stay pose`);
  }
  // parser: host only per character, empty toast ignored, old entries keep their exact shape (shared vectors)
  const p = RX.parseReactions({ a: { host: "x", toast: "" }, b: { toast: "t" }, c: { couple: "hug" }, d: { host: { lulu: ["x", "x", ""] } } });
  assert.deepEqual(p, { b: { couples: [], visitor: {}, sounds: [], toast: "t" }, c: { couples: ["hug"], visitor: {}, sounds: [] },
    d: { couples: [], visitor: {}, sounds: [], host: { lulu: ["x"] } } });
});

test("catalog: manifest v1 shape still works (no couples / weather / named)", () => {
  const v1 = { version: 1, clips: { a: { file: "a.webp", w: 10, h: 20, cols: 1, frames: 1, src: [10, 20] } },
    characters: { lulu: { order: ["classic"], outfits: { classic: { actions: { idle: "a" }, fidgets: ["a", "missing"] } } } } };
  const c = createCatalog(v1, "");
  const o = c.outfit("lumei");
  assert.equal(o.character, "lulu");
  assert.equal(o.fidgets.length, 1);
  assert.deepEqual(c.weather("lulu", "rain"), []);
  assert.equal(c.couple("hug"), null);
  assert.equal(c.toolPool("focus", "lulu"), null);
});

test("bubble queue: one at a time, cards first, replace / remove by tag", () => {
  const q = new BubbleQueue();
  assert.equal(q.enqueue({ id: 1 }), true);
  q.enqueue({ id: 2 });
  q.enqueue({ id: 3, card: {} });
  q.enqueue({ id: 4, card: {} });
  assert.deepEqual(q.waiting.map((x) => x.id), [3, 4, 2]);
  assert.equal(q.acknowledge().id, 1);
  assert.equal(q.current.id, 3);
  q.enqueue({ id: 5, tag: "eye" });
  assert.equal(q.replace("eye", { id: 6, tag: "eye" }), "waiting");
  assert.equal(q.replace("nope", {}), null);
  assert.equal(q.remove("eye"), "waiting");
  assert.equal(q.count, 3);
  assert.equal(wantsAck({ text: "x" }), true);
  assert.equal(wantsAck({ text: "x", autoHide: 6000 }), false);
  assert.equal(wantsAck({ text: "x", buttons: [{ title: "a" }] }), false);
  assert.equal(wantsAck({ card: {} }), false);
});

test("bubble queue: my own reminders (urgent) go before TA's bubbles, which come back after", () => {
  const q = new BubbleQueue();
  q.enqueue({ id: "ta1" });
  q.enqueue({ id: "ta2" });
  assert.equal(q.preempt({ id: "eye", urgent: true }), true);
  assert.equal(q.current.id, "eye");
  assert.equal(q.preempt({ id: "water", urgent: true }), false);   // behind the reminder already up, before TA's
  assert.deepEqual(q.waiting.map((x) => x.id), ["water", "ta1", "ta2"]);
  q.acknowledge();
  assert.equal(q.current.id, "water");
  q.acknowledge();
  assert.equal(q.current.id, "ta1");
  const e = new BubbleQueue();
  assert.equal(e.preempt({ id: "eye", urgent: true }), true);
});

test("bubbles: a replacement of the bubble on screen reports onShown (its once-only key is saved); a waiting one later", () => {
  // suspended: nothing is drawn, so no DOM is needed; the queue and the callbacks behave as on screen
  const bubbles = createBubbles({ suspended: true, timers: { cancel() {}, after: () => 0 } }, {});
  const seen = [];
  const item = (tag, name) => ({ tag, onShown: () => seen.push(name) });
  bubbles.enqueue(item("a", "a1"));
  bubbles.enqueue(item("b", "b1"));
  assert.equal(bubbles.replace(item("a", "a2")), true);
  assert.equal(bubbles.replace(item("b", "b2")), true);
  assert.deepEqual(seen, ["a1", "a2"], "b2 still waits");
  bubbles.dismiss();
  assert.deepEqual(seen, ["a1", "a2", "b2"]);
});

function fakeWin() {
  let id = 0;
  const pending = new Map();
  return {
    setTimeout(fn, ms) { pending.set(++id, { fn, ms }); return id; },
    clearTimeout(i) { pending.delete(i); },
    pending,
    fire() { const all = [...pending.values()]; pending.clear(); all.forEach((t) => t.fn()); },
  };
}

test("timers move to another window with their remaining time", () => {
  const a = fakeWin(), b = fakeWin();
  const t = createTimers(a);
  const hits = [];
  t.after(1000, () => hits.push("x"));
  const y = t.after(2000, () => hits.push("y"));
  t.cancel(y);
  assert.equal(a.pending.size, 1);
  t.rehome(b);
  assert.equal(a.pending.size, 0);
  assert.equal(b.pending.size, 1);
  assert.ok([...b.pending.values()][0].ms <= 1000);
  b.fire();
  assert.deepEqual(hits, ["x"]);
  assert.equal(t.size, 0);
});

test("sounds: neutral tones only, reminders always allowed, gesture needed, throttle", async () => {
  assert.equal(toneFor("arrive"), "twoNote");
  assert.equal(toneFor(["hug_missyou", "hug"]), "pop");   // custom keys → pop
  assert.equal(toneFor("leave"), null);
  assert.equal(toneFor("bgm"), null);
  assert.equal(toneFor("eyedrops"), "chime");
  for (const t of ["chime", "pop", "tick", "twoNote", "down"]) assert.ok(TONES[t].length > 0);
  assert.ok(ALWAYS_EVENTS.has("remind") && ALWAYS_EVENTS.has("eyedrops") && !ALWAYS_EVENTS.has("bubble"));

  const node = () => ({ connect: (x) => x || node(), disconnect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    frequency: { setValueAtTime() {} }, start() {}, stop() {}, type: "" });
  class FakeCtx {
    constructor() { this.state = "suspended"; this.currentTime = 0; this.destination = node(); }
    resume() { this.state = "running"; return Promise.resolve(); }
    createGain() { return node(); }
    createOscillator() { return node(); }
  }
  const lines = [];
  const s = createSound({ manifest, log: (l) => lines.push(l), AudioContextCtor: FakeCtx });
  assert.equal(s.play("arrive"), null);                     // before any gesture: dropped
  const handlers = {};
  s.unlock({ addEventListener: (ev, fn) => { handlers[ev] = fn; } });
  handlers.pointerdown();
  await Promise.resolve();
  assert.equal(s.play("arrive"), "twoNote");
  assert.equal(s.play("arrive"), null);                     // throttled
  assert.equal(s.play("leave"), null);                      // silent on the web
  s.setPrefs({ on: false });
  assert.equal(s.play("bubble"), null);
  s.setPrefs({ on: true, volume: 0.8 });
  assert.equal(s.prefs.volume, 0.8);
  assert.equal(s.play("remind"), "chime");
  assert.ok(lines.some((l) => l.includes("[sound] arrive → twoNote")));
});

test("think scene: TA's pose picks the clip (doze z z, quiet, 勿扰 sign, weather, focus)", () => {
  const sc = (pose, extra) => sceneLook(cat, { character: "lumei", pose, ...extra }, () => 0);
  assert.equal(sc("idle").loop, true);
  assert.equal(sc("doze").badge.tiny, "z z");
  assert.equal(sc("quiet").still, true);
  assert.equal(sc("dnd", { dndSign: "💼 忙碌中" }).badge.sign, "💼 忙碌中");
  assert.equal(sc("focus").badge?.tiny, "🍅");             // 噜妹 has no focus clip
  const lulu = sceneLook(cat, { character: "lulu", pose: "focus" });
  if (manifest.version >= 2) assert.equal(lulu.loop, true);
  assert.equal(sc("weather:nope").loop, true);
});

test("rules (W1 via world/rules.js): PetLocation, couples, collisions, peek, idle", () => {
  const L = new R.PetLocation();
  assert.equal(L.planSend("text", 0, { visitorHere: false, reachable: true }).action, "deliver");
  L.sent(100);
  L.reachedAway(1000);
  assert.equal(L.place, "away");
  assert.equal(L.incoming({ trip: "deliver" }), "collision");
  assert.equal(L.incoming({ trip: "local" }), "queueForCard");
  assert.equal(L.planSend("poke", 2000, { visitorHere: false, reachable: true }).action, "extendAway");
  const B = new R.PetLocation();
  assert.deepEqual(B.planSend("poke", 0, { visitorHere: false, reachable: false }), { action: "bounce", send: false });
  const C = new R.PetLocation();
  assert.equal(C.planSend("visit", 0, { visitorHere: true, reachable: true }).action, "localMeeting");
  assert.equal(C.planSend("visit", 5000, { visitorHere: true, reachable: true }).action, "coolingDown");

  const couples = { hug: { intimate: true }, happy: { intimate: false } };
  const couple = { allowsCoupleClips: true, allowsIntimate: true };
  const friend = { allowsCoupleClips: true, allowsIntimate: false };
  assert.equal(R.meetingCouple({ pool: ["hug"], preferred: "hug", couples, policy: couple, last: null, roll: seq(0) }), "hug");
  assert.equal(R.meetingCouple({ pool: ["hug"], preferred: "hug", couples, policy: friend, last: null, roll: seq(0) }), null);
  assert.equal(R.meetingCouple({ pool: ["hug", "happy"], preferred: "hug", couples, policy: friend, last: null, roll: seq(0) }), "happy");
  assert.equal(R.meetingCouple({ pool: ["none"], preferred: "hug", couples, policy: couple, last: null, roll: seq(0) }), null);
  assert.equal(R.meetingCouple({ pool: [], preferred: "hug", couples, policy: { allowsCoupleClips: false }, last: null, roll: seq(0) }), null);
  // v0.26 「朋友动作优先」: friend mode (intimate allowed, not automatically) plays the hug only for a 抱抱 the user sent
  const friend26 = { allowsCoupleClips: true, allowsIntimate: true, autoIntimate: false };
  assert.equal(R.meetingCouple({ pool: ["hug", "happy"], preferred: "hug", couples, policy: friend26, last: null, roll: seq(0) }), "happy");
  assert.equal(R.meetingCouple({ pool: ["hug"], preferred: "hug", couples, policy: friend26, last: null, roll: seq(0) }), null);
  assert.equal(R.meetingCouple({ pool: ["hug"], preferred: "hug", couples, policy: friend26, last: null, roll: seq(0), explicit: true }), "hug");
  assert.equal(R.meetingCouple({ pool: ["hug"], preferred: "hug", couples, policy: { ...friend26, allowsCoupleClips: false }, last: null, roll: seq(0), explicit: true }), null,
    "two of the same character: never a couple clip, each pet its own happy + hearts");
  assert.equal(R.meetingCouple({ pool: ["hug"], preferred: "hug", couples, policy: friend, last: null, roll: seq(0), explicit: true }), null,
    "a caller that forbids intimate content (allowsIntimate false) stays strict");
  assert.equal(R.coupleMirrored(true, "lulu", "lumei", true), false);
  assert.equal(R.coupleMirrored(true, "lulu", "lumei", false), true);
  assert.equal(R.coupleMirrored(true, "lulu", "lulu", true), null);

  assert.equal(R.collisionPlan({ ts: 10 }, { ts: 5 }, "lulu").winner, "partner");
  assert.equal(R.collisionPlan({ ts: 10 }, { ts: 10 }, "lumei").winner, "partner");   // tie: 噜噜 (the partner) first
  assert.equal(R.collisionPlan({ ts: 10 }, { ts: 10 }, "lulu").winner, "me");
  assert.deepEqual(R.collisionPlan({ ts: 1 }, { ts: 5 }, "lulu").steps.map((s) => s.step), ["stayAwayFor", "comeHomeWithVisitor"]);

  const ctx = { hidden: false, visitActive: false, bubbleShowing: false };
  assert.equal(R.peekVerdict(ctx, true).verdict, "show");
  assert.equal(R.peekVerdict({ ...ctx, bubbleShowing: true }, true).verdict, "wait");
  assert.equal(R.peekVerdict({ ...ctx, visitActive: true }, true).text, "TA 正在你这儿呢");
  assert.equal(R.peekVerdict(ctx, false).text, "还看不到 TA，等 TA 上线吧");
  assert.equal(R.peekWaitExpired(1000, 30999), false);
  assert.equal(R.peekWaitExpired(1000, 31000), true);
  assert.ok(R.PEEK_WAIT_TOAST && R.PEEK_GAVE_UP_TOAST);
  assert.equal(R.thinkShouldShow("hover", { dnd: true }, null, 0), false);
  assert.equal(R.thinkShouldShow("hover", {}, 0, 59_000), false);
  assert.equal(R.thinkShouldShow("weather:rain", {}, 0, 1000), true);
  assert.equal(R.restPose({ dozing: false, quiet: false, dnd: true }), "quiet");
  assert.equal(R.derivePose({ dnd: false, focus: false, dozing: false, quiet: false, weather: "rain", hasWeatherClips: true }), "weather:rain");
  assert.equal(R.derivePose({ dnd: false, focus: false, dozing: false, quiet: false, weather: "rain", hasWeatherClips: false }), "idle");
  assert.deepEqual(R.pickFidget(3, 0, 1, null, seq(1)), { kind: "plain", index: 2 });
  assert.equal(R.pickFidget(0, 2, null, null, seq(0)).kind, "weather");
});

test("size rules and card titles", () => {
  assert.equal(normalizeScale(1.299999), 1.3);
  assert.equal(normalizeScale(9), 1.6);
  assert.ok(rubberBand(2) > 1.6 && rubberBand(2) < 1.64);
  assert.equal(rubberBand(1.2), 1.2);
  assert.equal(petHeightFor(230), 230 * 0.56);
  assert.equal(petHeightFor(300), 150);
  assert.equal(petHeightFor(100, 0.6), 72 * 0.6);
  // a tall stage (wide layout): a third of the height, at most half the width, 150–190 px
  assert.equal(petHeightFor(500, 1, 400), 170);
  assert.equal(petHeightFor(566, 1, 360), 180);
  assert.equal(petHeightFor(1000, 1, 300), 150);
  assert.equal(petHeightFor(1000), 190);
  assert.equal(timeOfDay(6), "dawn");
  assert.equal(timeOfDay(12), "day");
  assert.equal(timeOfDay(19.4), "dusk");
  assert.equal(timeOfDay(19.5), "night");
  assert.equal(timeOfDay(2), "night");
  assert.equal(cardTitle("dnd", 3), "你勿扰的时候，TA 来找过你 3 次～");
  assert.equal(cardTitle("trip"), "在TA那边的时候，TA说：");
});

test("world/ never imports js/net and never touches the opener's globals for DOM", () => {
  const dir = join(webRoot, "js/ui/world");
  const files = readdirSync(dir).filter((n) => n.endsWith(".js")).map((n) => join(dir, n));
  assert.ok(files.length >= 10 && statSync(dir).isDirectory());
  for (const f of files) {
    const src = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /from\s+["'][^"']*\/net\//, f);
    assert.doesNotMatch(src, /\bdocument\.(createElement|querySelector|getElementById|body|head)\b/, f);
  }
});

test("policyFor: no via = base; friend via = no auto intimacy, its own outfit / character", () => {
  const base = { allowsIntimate: true, autoIntimate: true, allowsCoupleClips: true, partnerCharacter: "lumei", partnerOutfit: "x" };
  assert.equal(policyFor(base, { kind: "text" }, "lulu"), base);
  assert.equal(policyFor(base, null, "lulu"), base);
  const via = { pairId: "p2", name: "小林", character: "lulu", outfit: "classic", allowsIntimate: true, autoIntimate: false };
  assert.deepEqual(policyFor(base, { via }, "lumei"), {
    allowsIntimate: true, autoIntimate: false, allowsCoupleClips: true, partnerCharacter: "lulu", partnerOutfit: "classic" });
  assert.equal(policyFor(base, { via }, "lulu").allowsCoupleClips, false, "same character as mine: no couple clips");
  assert.equal(policyFor({ ...base, allowsCoupleClips: false }, { via }, "lumei").allowsCoupleClips, false);
});

test("bubble header uses via.name; without via it is the character's name", () => {
  const v = new Visits({ catalog: cat, myCharacter: "lulu", policy: () => ({}), log() {} });
  const m = { kind: "text", text: "hi", from: "lumei", character: "lumei", ts: 1 };
  assert.equal(v.bubbleItem({ ...m, via: { name: "小林" } }).header, "小林说：");
  assert.match(v.bubbleItem(m).header, /说：$/);
  assert.notEqual(v.bubbleItem(m).header, "小林说：");
});

// ---- multi-pair phase 3: a second pair's visitor waits for the first -------------------------------------------------
function fakeVisitsWorld() {
  const enqueued = [];
  const timers = { q: [], after(ms, f) { this.q.push(f); return this.q.length; }, cancel() {}, run() { const q = this.q.splice(0); q.forEach((f) => f()); } };
  const me = { setHidden() {}, stop() {}, setX() {}, x: 0 };
  return { enqueued, timers, w: { bubbles: { enqueue: (b) => enqueued.push(b), find: () => null, layout() {} }, timers, me, emit() {}, log() {}, clampX: (x) => x, homeX: () => 0 } };
}
const viaEvent = (pair, header, extra = {}) => ({ kind: "text", bubble: { header }, msg: { via: { pairId: pair } }, live: true, ...extra });

test("visits: reset hands back waiting bubbles", () => {
  const { w } = fakeVisitsWorld();
  const v = new Visits(w);
  v.state = "staying"; v.visitorPair = "b";
  v.partner({ kind: "text", bubble: { header: "小C说：" }, msg: { via: { pairId: "c" } }, live: true });
  assert.deepEqual(v.waiting.pairs, ["c"]);
  const back = v.reset();
  assert.ok(back.some((b) => b.header === "小C说："), JSON.stringify(back));
  assert.ok(v.waiting.isEmpty);
});

test("visits: the waiting pair walks in after the visitor leaves, in order; stale / overflow / removed go elsewhere", () => {
  const { w, timers, enqueued } = fakeVisitsWorld();
  const v = new Visits(w);
  v.state = "staying"; v.visitorPair = "b";
  const outcomes = [], direct = [];
  v.prepareVisitor = () => null;                             // no sprites: an unqueued message shows on my pet
  v.onNoVisitor = (e) => direct.push(e.bubble.header);
  const c1 = viaEvent("c", "小C说：", { done: (o) => outcomes.push(["c1", o]) });
  const c2 = viaEvent("c", "小C又说：");
  v.partner(c1); v.partner(c2);
  v.partner(viaEvent("b", "小B说："));                       // the visitor's own pair: not queued
  v.partner({ ...viaEvent("d", "小D说："), local: true });   // a local meeting: not queued
  assert.deepEqual(v.waiting.pairs, ["c"]);
  v.partner(viaEvent("d", "小D说：", { done: (o) => outcomes.push(["d", o]) }));
  v.partner(viaEvent("e", "小E说："));
  v.partner(viaEvent("f", "小F说：", { done: (o) => outcomes.push(["f", o]) }));   // 4th pair: overflow → at home
  assert.deepEqual(v.waiting.pairs, ["c", "d", "e"]);
  assert.deepEqual(direct, ["小B说：", "小D说："]);
  assert.deepEqual(enqueued, [{ header: "小F说：", atHome: true }]);
  assert.deepEqual(outcomes, [["f", "shown"]]);
  v.dropWaiting("d");                                         // pair d removed
  assert.deepEqual(v.waiting.pairs, ["c", "e"]);
  assert.deepEqual(outcomes.at(-1), ["d", "dropped"]);
  // the visitor leaves: admission is scheduled (after 0) and replays c's items through partner() in order
  const replayed = [];
  v.partner = (e) => { replayed.push(e.bubble.header); v._state = "entering"; };   // the first one walks in
  v.state = "absent";
  assert.deepEqual(replayed, [], "not synchronously");
  timers.run();
  assert.deepEqual(replayed, ["小C说：", "小C又说："]);
  assert.deepEqual(v.waiting.pairs, ["e"]);
  // e went stale while waiting: its bubble goes home instead of walking in late
  v.waiting.maxWaitMs = -1;
  v.state = "staying"; v.state = "absent";
  timers.run();
  assert.deepEqual(replayed, ["小C说：", "小C又说："]);
  assert.deepEqual(enqueued.at(-1), { header: "小E说：", atHome: true });
  assert.ok(v.waiting.isEmpty);
});

test("visits: a waiting message answered / read elsewhere is withdrawn (never walks in, never answered twice)", () => {
  const { w, timers, enqueued } = fakeVisitsWorld();
  const v = new Visits(w);
  v.state = "staying"; v.visitorPair = "b";
  const outcomes = [];
  const remind = viaEvent("c", "小C提醒你喝水", { kind: "remind", done: (o) => outcomes.push(["c-remind", o]) });
  remind.bubble.tag = "m-remind"; remind.bubble.buttons = [{ title: "马上" }, { title: "等会儿" }];
  const text = viaEvent("c", "小C说：", { done: (o) => outcomes.push(["c-text", o]) });
  text.bubble.tag = "m-text";
  v.partner(remind); v.partner(text);
  assert.deepEqual(v.waiting.pairs, ["c"]);
  v.forgetWaiting("m-remind");                               // answered from the system notification / another device
  assert.deepEqual(outcomes, [["c-remind", "dropped"]]);
  assert.deepEqual(v.waiting.pairs, ["c"], "c's text still waits");
  v.forgetWaiting("nobody");
  const replayed = [];
  v.partner = (e) => { replayed.push(e.bubble.tag); v._state = "entering"; };
  v.state = "absent";
  timers.run();
  assert.deepEqual(replayed, ["m-text"], "the answered reminder never walks in");
  // stale: the withdrawn one never goes to my pet either
  const v2 = new Visits(w);
  v2.state = "staying"; v2.visitorPair = "b";
  const r2 = viaEvent("c", "小C提醒你起来走走", { kind: "remind" }); r2.bubble.tag = "m2";
  v2.partner(r2);
  v2.forgetWaiting("m2");
  assert.ok(v2.waiting.isEmpty, "its only message withdrawn: the pair no longer waits");
  v2.waiting.maxWaitMs = -1;
  v2.state = "absent";
  timers.run();
  assert.ok(!enqueued.some((b) => b.tag === "m2"));
});

test("world.js: closeBubble also withdraws a waiting message with that tag", () => {
  const src = readFileSync(join(webRoot, "js/ui/world/world.js"), "utf8");
  assert.match(src, /closeBubble: \(tag\) => \{ visits\.forgetWaiting\(tag\); return bubbles\.close\(tag\); \}/);
});

/** Timers on a fake clock: advance(ms) runs what falls due, in due order (timers armed meanwhile included). */
function clockedVisitsWorld() {
  const base = fakeVisitsWorld();
  let now = 0, seq = 0;
  const live = new Map();
  const timers = {
    after(ms, f) { live.set(++seq, { due: now + Math.max(0, ms), f }); return seq; },
    cancel(id) { live.delete(id); },
    get size() { return live.size; },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...live].filter(([, t]) => t.due <= end).sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
        if (!next) break;
        live.delete(next[0]); now = next[1].due; next[1].f();
      }
      now = end;
    },
  };
  const w = { ...base.w, timers, mood: { hidden: false } };
  const make = () => { const v = new Visits(w); Object.defineProperty(v, "now", { get: () => now }); return v; };
  return { ...base, w, timers, make, get now() { return now; } };
}

test("visits: a waiting pair goes home at its 120 s limit even while the visitor keeps chatting (stay restarted)", () => {
  const W = clockedVisitsWorld();
  const v = W.make();
  v.state = "staying"; v.visitorPair = "b";
  const outcomes = [];
  v.meetAgain = () => {};                                     // b's live messages restart b's stay; b never leaves
  v.prepareVisitor = () => ({});                              // b's own messages reach the staying visitor
  const c1 = viaEvent("c", "小C说：", { done: (o) => outcomes.push(["c1", o]) });
  c1.bubble.onButton = () => "reply-to-c";
  v.partner(c1);
  W.timers.advance(60_000);
  v.partner(viaEvent("c", "小C又说：", { done: (o) => outcomes.push(["c2", o]) }));   // joins c: c's deadline stays at 120 s
  v.partner(viaEvent("b", "小B说："));
  W.timers.advance(59_000);
  assert.deepEqual(W.enqueued, [], "not before the limit");
  v.partner(viaEvent("b", "小B又说："));
  W.timers.advance(2_000);                                     // 121 s: past the limit, b's visitor still here
  assert.equal(v.state, "staying");
  assert.deepEqual(W.enqueued.map((b) => [b.header, b.atHome]), [["小C说：", true], ["小C又说：", true]], "c's messages show on my pet under c's name");
  assert.equal(W.enqueued[0].onButton(), "reply-to-c", "the answer still goes to c");
  assert.deepEqual(outcomes, [["c1", "shown"], ["c2", "shown"]]);
  assert.ok(v.waiting.isEmpty);
  assert.equal(W.timers.size, 0, "nothing left armed once the queue is empty");
});

test("visits: the stale timer follows the oldest entry; drop / withdraw / drain / reset clear it; one pair arms none", () => {
  const W = clockedVisitsWorld();
  const v = W.make();
  v.state = "staying"; v.visitorPair = "b";
  v.meetAgain = () => {};
  v.partner(viaEvent("c", "小C说："));
  W.timers.advance(30_000);
  v.partner(viaEvent("d", "小D说："));                          // d's limit is at 150 s
  assert.equal(W.timers.size, 1, "one timer for the queue");
  v.dropWaiting("c");                                          // c removed: the timer moves to d's deadline
  W.timers.advance(95_000);                                    // 125 s: c's old deadline passed, d still fresh
  assert.deepEqual(W.enqueued, []);
  W.timers.advance(26_000);                                    // 151 s
  assert.deepEqual(W.enqueued.map((b) => b.header), ["小D说："]);
  // withdrawn: the only entry goes, so does its timer
  const r = viaEvent("e", "小E提醒你喝水"); r.bubble.tag = "t-e";
  v.partner(r);
  assert.equal(W.timers.size, 1);
  v.forgetWaiting("t-e");
  assert.equal(W.timers.size, 0);
  // drained by admission (the visitor leaves): no timer left behind
  v.partner(viaEvent("f", "小F说："));
  v.partner = (e) => { v._state = "entering"; };
  v.state = "absent";
  W.timers.advance(0);
  assert.ok(v.waiting.isEmpty);
  assert.equal(W.timers.size, 0);
  // reset clears it too
  const v2 = W.make();
  v2.state = "staying"; v2.visitorPair = "b";
  v2.partner(viaEvent("c", "小C说："));
  v2.reset();
  assert.equal(W.timers.size, 0);
  // one pair (via-less / same pair visitor): never queued, never armed
  const v3 = W.make();
  v3.state = "staying"; v3.visitorPair = "b";
  v3.meetAgain = () => {};
  v3.prepareVisitor = () => ({});
  v3.partner(viaEvent("b", "小B说："));
  v3.state = "staying"; v3.visitorPair = null;
  v3.prepareVisitor = () => null; v3.onNoVisitor = () => {};
  v3.partner(viaEvent("c", "小C说："));
  assert.equal(W.timers.size, 0);
});

test("visits: no queue without a pair-owned visitor (one pair, card visitor, nobody on screen)", () => {
  const { w, timers } = fakeVisitsWorld();
  const v = new Visits(w);
  v.state = "staying"; v.visitorPair = null;                 // a card (via-less) visitor
  const seen = [];
  const orig = v.partner.bind(v);
  v.prepareVisitor = () => null;                             // no sprites: the message shows on my pet
  v.onNoVisitor = (e) => seen.push(e.bubble.header);
  orig(viaEvent("c", "小C说："));
  assert.deepEqual(seen, ["小C说："]);
  assert.ok(v.waiting.isEmpty);
  v.state = "absent";
  assert.equal(timers.q.length, 0, "an empty queue schedules nothing");
});
