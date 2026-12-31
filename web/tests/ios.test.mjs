// The iPhone / iPad app (ios/): it reuses web/ in a WKWebView and gives the page a window.luluDesktop bridge with
// platform "ios" (ios/renderer/ios-early.js). These pin what the web side does with that bridge, the widget snapshot
// (web/js/ui/native-snapshot.js), and the page details ios-early.js relies on.

import { test } from "node:test";
import "./zh.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { groupDeviceId, isDesktopDevice } from "../js/core/group-seat.js";
import { widgetSnapshot, weatherLine, myLookIn } from "../js/ui/native-snapshot.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const read = (p) => readFileSync(resolve(REPO, p), "utf8");
globalThis.location ??= new URL("http://127.0.0.1/");

const IOS = { isDesktop: true, platform: "ios", groupDevicePrefix: "ios-", version: "0.28.0" };

test("groups: the iOS app is ios-… in groups (a desktop-class device); pairs keep web-", () => {
  assert.equal(groupDeviceId("web-abc", IOS), "ios-abc");
  assert.equal(isDesktopDevice("ios-abc"), true);
  assert.equal(groupDeviceId("web-abc", null), "web-abc");
  // the bridge in ios-early.js says so
  assert.match(read("ios/renderer/ios-early.js"), /groupDevicePrefix: "ios-"/);
  assert.match(read("ios/renderer/ios-early.js"), /platform: "ios"/);
});

test("settings: version line names the iOS app; no Chrome tip", async () => {
  const { versionLine, keepAliveNote } = await import("../js/ui/settings-tab.js");
  assert.equal(versionLine("0.28.0", IOS), "iOS 版 v0.28.0");
  assert.equal(versionLine("0.28.0", { ...IOS, version: "" }), "iOS 版");
  assert.equal(keepAliveNote(IOS), null);
});

test("客厅: in the tab on iOS (the bridge has no openLounge)", () => {
  const src = read("web/js/ui/lounge/group-feature.js");
  const m = src.match(/export const loungeInOwnWindow = \(desktop\) => (.+);/);
  assert.ok(m, "loungeInOwnWindow is exported");
  const loungeInOwnWindow = new Function("desktop", "return " + m[1]);
  assert.equal(loungeInOwnWindow(IOS), false);
  assert.doesNotMatch(read("ios/renderer/ios-early.js"), /openLounge/);
});

test("notifications: a bridge with notify() is enough (WKWebView has no service worker)", () => {
  const src = read("web/js/ui/notify.js");
  assert.match(src, /export const supported = \(\) => "Notification" in window && \("serviceWorker" in navigator \|\| !!desktop\(\)\);/);
});

test("widget snapshot: shape, trimming, solo", () => {
  const now = 1_800_000_000_000;
  const s = widgetSnapshot({
    me: { character: "lumei", outfit: "lace" }, ta: { character: "lulu", outfit: "classic" }, taName: "噜噜",
    badge: { dot: "🟢", text: "在线" }, online: true, place: { name: "上海" }, weather: "☀️ 23°",
    last: { mine: false, line: "  今天\n也要  好好吃饭 " + "哦".repeat(80), at: now - 5000 }, now,
  });
  assert.equal(s.v, 1);
  assert.equal(s.at, now);
  assert.deepEqual(s.me, { character: "lumei", outfit: "lace" });
  assert.deepEqual(s.ta, { character: "lulu", outfit: "classic", name: "噜噜", online: true, dot: "🟢", status: "在线", place: "上海", weather: "☀️ 23°" });
  assert.equal(s.last.mine, false);
  assert.equal(s.last.line.length, 60);
  assert.ok(s.last.line.startsWith("今天 也要 好好吃饭 哦"));
  assert.ok(s.last.line.endsWith("…"));
  assert.equal(s.last.at, now - 5000);

  const solo = widgetSnapshot({ solo: true, me: { character: "nobody" }, now });
  assert.equal(solo.ta, null);
  assert.deepEqual(solo.me, { character: "lulu", outfit: null }, "unknown character → lulu");
  assert.equal(solo.last, null);
  assert.ok(JSON.parse(JSON.stringify(s)), "plain JSON");
});

test("widget snapshot: weather line from a cached snapshot", () => {
  assert.equal(weatherLine(null), null);
  assert.equal(weatherLine({ temperature: NaN }), null);
  const w = weatherLine({ temperature: 22.6, condition: "clear", isDay: true });
  assert.match(w, /^\S+ 23°$/);
});

test("app.js feeds the widget only through the bridge, and keeps what ios-early.js reads", () => {
  const app = read("web/js/app.js");
  assert.match(app, /typeof desktopBridge\?\.widgetSnapshot !== "function"/);
  assert.match(app, /window\.__luluAct = act;/, "ios-early.js sends the widget's buttons with it");
  assert.match(app, /if \(kind === "heart"\) return sendExplicit\(\{ kind: "poke" \}\);/);
  assert.match(app, /if \(kind === "water" \|\| kind === "stand"\) return sendExplicit/);
  const html = read("web/index.html");
  for (const id of ['id="ta-line"', 'id="conn"', 'id="desk"', 'id="pin-btn"']) assert.ok(html.includes(id), id + " (ios-early.js / ios.css)");
  assert.match(app, /view\.conn\.dataset\.tone = /);
});

test("设置 skips 离线素材 in the iOS app (assets ship in the app bundle) and the build stamps VERSION", () => {
  assert.match(read("web/js/ui/settings-tab.js"), /luluDesktop\?\.platform === "ios"\) return null;/);
  assert.match(read("scripts/ios_build.sh"), /MARKETING_VERSION="\$\(cat VERSION\)"/);
  assert.match(read("ios/renderer/ios.css"), /font-size: 16px !important/, "inputs >= 16px, or iOS zooms the page on focus");
});

test("ios.css keeps the wide layout's panel clear of the Dynamic Island in landscape", () => {
  assert.match(read("ios/renderer/ios.css"), /\.main > \.panel \{ padding-right: env\(safe-area-inset-right/);
});

test("widget snapshot: the last line is kept per pair, so switching pairs never mixes names and lines", async () => {
  const app = read("web/js/app.js");
  const at = app.indexOf("function feedWidget(");
  const open = app.indexOf("{", app.indexOf(")", at));
  let depth = 0, end = open;
  for (; end < app.length; end++) { if (app[end] === "{") depth++; else if (app[end] === "}" && --depth === 0) break; }
  const src = app.slice(at, end + 1);   // feedWidget with its default `pair = cur()` and the debounce timer
  const sent = [];
  const A = { config: { seat: "lulu" }, st: {} }, B = { config: { seat: "lulu" }, st: {} };
  let current = A;
  const make = new Function("desktopBridge", "cur", "decodeReply", "stickerById", "describe", "clearTimeout", "setTimeout", "state", "partnerBadge", "widgetSnapshot",
    "solo", "myLookFor", "partnerLook", "taName", "weatherLine", "snapshotFor", "feedTimer", `${src}; return feedWidget;`);
  const feed = make({ widgetSnapshot: (s) => sent.push(s) }, () => current, () => null, () => null, (m) => ({ line: m.text }), () => {}, (fn) => fn(),
    { partnerKnown: true, partner: {}, online: true }, () => ({ dot: "", text: "" }), (a) => ({ ta: { name: a.taName }, last: a.last }),
    false, () => ({ character: "lulu", outfit: null }), () => ({ character: "lulumei" }), () => (current === A ? "噜妹" : "噜噜"), () => null, () => null, 0);
  feed({ from: "lumei", text: "来自 A 的话", ts: 1 }, A);
  assert.equal(sent.at(-1).last.line, "来自 A 的话");
  current = B;   // switch to B, which has heard nothing yet
  feed();
  assert.equal(sent.at(-1).ta.name, "噜噜");
  assert.equal(sent.at(-1).last, null, "B's widget does not show A's message");
  feed({ from: "lumei", text: "来自 B 的话", ts: 2 }, B);
  feed({ from: "lumei", text: "A 又说了一句", ts: 3 }, A);   // another pair's message while B is current
  assert.equal(sent.at(-1).last.line, "来自 B 的话");
  current = A; feed();
  assert.equal(sent.at(-1).last.line, "A 又说了一句");
});

test("widget snapshot: \"me\" is who I am in the pair the widget is about (the current one)", () => {
  const own = { character: "lulu", outfit: "classic" };   // the pet in the app: the primary pair's seat
  const mine = (character, outfit, yielding = false) => ({ yielding, identity: { character, outfit } });
  assert.equal(myLookIn({ own, primary: true, mine: mine("lumei", "lace") }), own, "the primary pair: as in the app");
  assert.equal(myLookIn({ own, primary: false, mine: undefined }), own, "that seat not read yet");
  assert.equal(myLookIn({ own, primary: false, mine: mine("nobody", null) }), own);
  // TA sees 噜妹 on my seat there: so does my widget; what I wear goes out to every pair (app.js publishLook)
  assert.deepEqual(myLookIn({ own, primary: false, mine: mine("lumei", "lace") }), { character: "lumei", outfit: "classic" });
  // my Mac holds that seat: TA sees the Mac's outfit
  assert.deepEqual(myLookIn({ own, primary: false, mine: mine("lumei", "lace", true) }), { character: "lumei", outfit: "lace" });
  assert.deepEqual(myLookIn({ own, primary: false, mine: mine("lulu", "tiger") }), own, "same character everywhere: nothing changes");
});

test("app.js: \"me\" on the widget follows the current pair's seat, and is redrawn when that seat is read", () => {
  const app = read("web/js/app.js");
  assert.match(app, /const myLookFor = \(pair\) => myLookIn\(\{ own: \{ character: myCharacter\(\), outfit: outfits\.current\(\) \}, primary: pair\.primary, mine: pair\.st\.mine \}\);/);
  assert.match(app, /widgetSnapshot\(\{ solo, me: myLookFor\(cur\(\)\), ta: partnerLook\(\)/);
  const seat = app.slice(app.indexOf('onPair("mySeat"'), app.indexOf('onPair("partner"'));
  const guard = seat.indexOf("if (!pair.primary)");
  const kept = seat.indexOf("pair.st.mine = {");
  assert.ok(kept > 0 && kept < guard, "kept for every pair");
  assert.match(seat, /if \(!pair\.primary\) \{ if \(pair === cur\(\)\) feedWidget\(\); return; \}/);
});

test("blank pet after the first-run pairing (keyboard up at reload): WebHost re-commits the layers when the keyboard leaves", () => {
  // Without this the pet, the 🍊 button and the ground stay unpainted (DOM and canvas fine) until the next launch /
  // reload; found and fixed on the simulator (ios/README.md「空白的宠物」). The nudge has to be two run-loop turns: a
  // y=1 and a y=0 offset set back to back are coalesced and do nothing (measured).
  const host = read("ios/LuluPet/WebHost.swift");
  assert.match(host, /keyboardDidHideNotification/);
  assert.match(host, /func refreshCompositing\(\)/);
  assert.match(host, /setContentOffset\(CGPoint\(x: 0, y: 1\), animated: false\)\s*\n\s*DispatchQueue\.main\.async \{ scroll\.setContentOffset\(\.zero, animated: false\) \}/);
  assert.match(host, /func webView\(_ webView: WKWebView, didFinish navigation/);
  // the page side of the trigger: setup reloads right after 开始, with the form's input possibly still focused
  assert.match(read("web/js/app.js"), /onSave: \(\) => location\.reload\(\)/);
});
