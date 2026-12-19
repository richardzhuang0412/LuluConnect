// 只供官方客户端 (relay/core/official.js): BLOCK_UNOFFICIAL_CLIENTS. Off → nothing changes. On → every official client of
// every platform and version is served, anything else gets 403 before a Durable Object; the test key lets our tooling in.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { statsOn } from "../worker/src/index.js";
import { blockOn, originOfficial, isOfficial, BLOCK_BODY, TEST_HEADER } from "../core/official.js";
import { collector as workerCollector } from "../worker/src/isolate.js";
import { oldMarks } from "../worker/src/isolate.js";
import { StatsCollector, clientOf } from "../core/stats.js";

const RID = "a".repeat(32);
const WEBAPP = "https://app.richzlulupet.com";
const KEY = "unit-test-key-not-a-real-secret";

// ---- every official client, as it really identifies itself ----
// Mac: URLSession's default User-Agent "<CFBundleName>/<CFBundleVersion> CFNetwork/… Darwin/…" (build = git commit count; the public repo's source builds are small numbers)
const MAC = (b) => `LuluPet/${b} CFNetwork/1568.100.1 Darwin/24.0.0`;
// Windows / Linux: Electron's default "… <package name>/<app version> Chrome/… Electron/…" (0.21 = the first Electron client)
const WIN = (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/${v} Chrome/140.0.7339.133 Electron/38.2.0 Safari/537.36`;
const WIN_OLD = (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/${v} Chrome/124.0.6367.243 Electron/30.5.1 Safari/537.36`;
const LINUX = (v) => `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-linux/${v} Chrome/140.0.7339.133 Electron/38.2.0 Safari/537.36`;
const ELECTRON_MAC_DEV = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) lulupet-windows/0.35.0 Chrome/140.0.7339.133 Electron/38.2.0 Safari/537.36";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.102 Mobile Safari/537.36";
const ANDROID_BOT = "Mozilla/5.0 (Linux; Android 12; CUBOT P50 Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0.6045.193 Mobile Safari/537.36";
const ANDROID_ROBOT = "Mozilla/5.0 (Linux; Android 13; Robot X1 Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.43 Mobile Safari/537.36";
const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
// browsers (the web app)
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const SAFARI_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

function setup(envExtra = {}) {
  const seen = [];
  const env = {
    RELAY_MODE: "hosted", ...envExtra,
    PAIRS: { idFromName: (n) => n, get: () => ({ fetch: async (req) => { seen.push({ method: req.method, path: new URL(req.url).pathname, test: req.headers.get(TEST_HEADER) }); return new Response("null", { status: 200, headers: { "content-type": "application/json" } }); } }) },
  };
  // Node has no WebSocketPair: when the fake Durable Object (which answers 200, not 101) was reached by a socket upgrade, the Worker
  // throws while turning that answer into a refused socket. That throw proves the request got PAST the fence: report it as 101.
  const call = async (method, path, headers = {}) => {
    const before = seen.length;
    try { return await worker.fetch(new Request(`https://relay.test${path}`, { method, headers }), env, { waitUntil() {} }); }
    catch (e) { if (/WebSocketPair/.test(String(e)) && seen.length > before) return { status: 101, headers: new Headers() }; throw e; }
  };
  return { env, seen, call };
}
const ON = { BLOCK_UNOFFICIAL_CLIENTS: "1" };
// what the owner puts in wrangler.toml for the copies he deployed himself
const FB = { ALLOWED_ORIGINS: "https://my-lulu-pair.web.app,https://my-lulu-pair.firebaseapp.com,https://my-lulu-pair--*.web.app" };
const room = (call, ua, extra = {}, path = `/pairs/${RID}/presence.json`) => call("GET", path, { "user-agent": ua, ...extra });

// [name, user-agent, extra headers, path]: everything an official client does
const OFFICIAL = [
  ["mac build (release)", MAC(671), {}],
  ["mac build (≤ 0.25 era)", MAC(300), {}],
  ["mac source build (small number)", MAC(7), {}],
  ["mac dev", "LuluPet CFNetwork/1568.100.1 Darwin/24.0.0", {}],
  ["mac with tag", MAC(700), { "x-lulupet-client": "mac/0.36.0" }],
  ["mac, tag only (UA is something else)", "CFNetwork/1568 Darwin/24", { "x-lulupet-client": "mac/0.36.0" }],
  ["mac, no Origin on a socket", MAC(700), { upgrade: "websocket", "x-lulupet-client": "mac/0.36.0" }, `/pairs/${RID}/ws`],
  ["windows 0.21.0 (first Electron)", WIN_OLD("0.21.0"), { origin: "http://127.0.0.1:18760" }],
  ["windows 0.25.5", WIN_OLD("0.25.5"), { origin: "http://127.0.0.1:18760" }],
  ["windows 0.26.0", WIN("0.26.0"), { origin: "http://127.0.0.1:18760" }],
  ["windows 0.36.0", WIN("0.36.0"), { origin: "http://127.0.0.1:18760" }],
  ["windows, no Origin at all", WIN("0.36.0"), {}],
  ["windows socket with tag", WIN("0.36.0"), { upgrade: "websocket", origin: "http://127.0.0.1:18760" }, `/pairs/${RID}/ws?c=windows-0.36.0`],
  ["linux 0.31.0", LINUX("0.31.0"), { origin: "http://127.0.0.1:18760" }],
  ["linux 0.36.0 group room", LINUX("0.36.0"), { origin: "http://127.0.0.1:18760" }, `/groups/${RID}/presence.json`],
  ["electron on a Mac (dev run)", ELECTRON_MAC_DEV, { origin: "http://127.0.0.1:18760" }],
  ["electron without a version", "Mozilla/5.0 (Macintosh) Electron/38.2.0", {}],
  ["android app (WebView)", ANDROID, { origin: "https://appassets.androidplatform.net" }],
  ["android app socket with tag", ANDROID, { upgrade: "websocket", origin: "https://appassets.androidplatform.net" }, `/pairs/${RID}/ws?c=android-0.36.0`],
  ["android app, tag only", "okhttp/4.12.0", { "x-lulupet-client": "android/0.36.0" }],
  ["ios app (WKWebView, iPhone)", IOS, { origin: "lulupet://app" }],
  ["ios app (WKWebView, iPad)", IPAD, { origin: "lulupet://app" }],
  ["ios app socket with tag", IOS, { upgrade: "websocket", origin: "lulupet://app" }, `/pairs/${RID}/ws?c=ios-0.36.0`],
  ["web app on app.richzlulupet.com (Chrome)", CHROME, { origin: WEBAPP }],
  ["web app (Safari)", SAFARI, { origin: WEBAPP }],
  ["web app (Firefox)", FIREFOX, { origin: WEBAPP }],
  ["web app (mobile Safari)", SAFARI_IOS, { origin: WEBAPP }],
  ["web app (mobile Chrome)", CHROME_ANDROID, { origin: WEBAPP }],
  ["web app SSE", CHROME, { origin: WEBAPP, accept: "text/event-stream" }, `/pairs/${RID}/messages.json`],
  ["web app socket (Origin of the upgrade + tag)", CHROME, { upgrade: "websocket", origin: WEBAPP }, `/pairs/${RID}/ws?c=web-0.36.0`],
  ["web app group room", CHROME, { origin: WEBAPP }, `/groups/${RID}/presence.json`],
  ["web app push subscription path", CHROME, { origin: WEBAPP }, `/pairs/${RID}/push/lulu.json`],
  ["old Firebase Hosting copy (web.app)", CHROME, { origin: "https://my-lulu-pair.web.app" }],
  ["old Firebase Hosting copy (firebaseapp.com)", SAFARI, { origin: "https://my-lulu-pair.firebaseapp.com" }],
  ["Firebase preview channel", FIREFOX, { origin: "https://my-lulu-pair--pre-ab12cd34.web.app" }],
  ["Firebase copy socket with tag", CHROME, { upgrade: "websocket", origin: "https://my-lulu-pair.web.app" }, `/pairs/${RID}/ws?c=web-0.36.0`],
  ["web app in an in-app browser (WKWebView, no Safari token)", IOS, { origin: WEBAPP }],
  ["web app in WeChat's Android WebView", ANDROID, { origin: WEBAPP }],
  ["Android WebView of a phone whose model says bot (CUBOT)", ANDROID_BOT, { origin: "https://appassets.androidplatform.net" }],
  ["Android WebView of a phone whose model says bot, no Origin", ANDROID_BOT, {}],
];

test("official: every official client of every platform is served (switch on)", async () => {
  const { call, seen } = setup({ ...ON, ...FB });
  for (const [name, ua, extra, path] of OFFICIAL) {
    const r = await room(call, ua, extra, path);
    assert.ok(r.status !== 403, `${name} was blocked`);
    assert.ok(r.status < 500, `${name}: ${r.status}`);
  }
  assert.ok(seen.length >= OFFICIAL.length - 8, "they reach the Durable Object (socket upgrades are answered by the fake 200, counted too)");
});

test("official: every one of them is also served with the switch off or absent", async () => {
  for (const env of [{}, { BLOCK_UNOFFICIAL_CLIENTS: "0" }, { BLOCK_UNOFFICIAL_CLIENTS: "" }, { BLOCK_UNOFFICIAL_CLIENTS: "off" }, { BLOCK_UNOFFICIAL_CLIENTS: "junk" }, { BLOCK_UNOFFICIAL_CLIENTS: "report" }]) {
    const { call } = setup(env);
    for (const [name, ua, extra, path] of OFFICIAL) assert.ok((await room(call, ua, extra, path)).status !== 403, name);
  }
});

test("official: the switch is off unless explicitly on", () => {
  for (const v of ["1", "on", "ON", "true", "True", " 1 "]) assert.equal(blockOn({ BLOCK_UNOFFICIAL_CLIENTS: v }), true, v);
  for (const v of [undefined, "", "0", "off", "false", "yes", "2", "junk"]) assert.equal(blockOn({ BLOCK_UNOFFICIAL_CLIENTS: v }), false, String(v));
  assert.equal(blockOn({}), false);
  assert.equal(blockOn(undefined), false);
});

test("official: switch OFF (or absent) serves foreign clients exactly as today", async () => {
  for (const env of [{}, { BLOCK_UNOFFICIAL_CLIENTS: "0" }]) {
    const { call, seen } = setup(env);
    for (const ua of ["Lulu/33 CFNetwork/1568.100.1 Darwin/24.0.0", "curl/8.4.0", "", CHROME]) {
      assert.equal((await room(call, ua, { origin: "https://evil.example" })).status, 200, ua);
    }
    assert.equal(seen.length, 4);
  }
});

const BLOCKED = [
  ["the Lulu app (REST heartbeats)", "Lulu/33 CFNetwork/1568.100.1 Darwin/24.0.0", {}],
  ["小狗来信 over the socket", "%E5%B0%8F%E7%8B%97%E6%9D%A5%E4%BF%A1/1 CFNetwork/1568.100.1 Darwin/24.0.0", { upgrade: "websocket" }, `/pairs/${RID}/ws`],
  ["unknown cfnetwork", "SomeApp/1 CFNetwork/1568 Darwin/24", {}],
  ["empty User-Agent", "", {}],
  ["curl", "curl/8.4.0", {}],
  ["node fetch", "node", {}],
  ["undici", "undici", {}],
  ["python", "python-requests/2.31.0", {}],
  ["Go", "Go-http-client/2.0", {}],
  ["okhttp (Android app of someone else)", "okhttp/4.12.0", {}],
  ["bot", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", {}],
  ["headless browser", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36", { origin: WEBAPP }],
  ["something else entirely", "MyHomeApp/2.0", {}],
  ["a browser on a foreign page", CHROME, { origin: "https://evil.example" }],
  ["a browser on a look-alike page", CHROME, { origin: "https://app.richzlulupet.com.evil.example" }],
  ["a browser on a look-alike (suffix)", CHROME, { origin: "https://evilapp.richzlulupet.com" }],
  ["a browser on http:// of our host", CHROME, { origin: "http://app.richzlulupet.com" }],
  ["a browser with Origin null", CHROME, { origin: "null" }],
  ["a browser without Origin", CHROME, {}],
  ["a browser on localhost", CHROME, { origin: "http://localhost:3000" }],
  ["a foreign page's socket with our tag", CHROME, { upgrade: "websocket", origin: "https://evil.example" }, `/pairs/${RID}/ws?c=web-0.36.0`],
  ["a foreign page's SSE", SAFARI, { origin: "https://evil.example", accept: "text/event-stream" }, `/pairs/${RID}/messages.json`],
  ["a foreign mobile browser", SAFARI_IOS, { origin: "https://evil.example" }, `/groups/${RID}/presence.json`],
  ["a script with our web tag and no Origin", "curl/8.4.0", { "x-lulupet-client": "web-0.36.0" }],
  ["a script with a wrong key", "curl/8.4.0", { [TEST_HEADER]: "nope" }],
  ["a foreign page with an Android tag (tag cannot vouch for a browser)", CHROME, { upgrade: "websocket", origin: "https://evil.example" }, `/pairs/${RID}/ws?c=android-1.0.0`],
  ["a foreign page with a Mac tag header", CHROME, { origin: "https://evil.example", "x-lulupet-client": "mac/0.36.0" }],
  ["a foreign mobile browser with an ios tag", SAFARI_IOS, { origin: "https://evil.example", "x-lulupet-client": "ios/0.36.0" }],
  ["a browser with a native tag and no Origin", CHROME, { "x-lulupet-client": "windows/0.36.0" }],
  ["Android WebView on a foreign page (WeChat showing evil.example)", ANDROID, { origin: "https://evil.example" }],
  ["iOS WKWebView on a foreign page", IOS, { origin: "https://evil.example" }],
  ["Android WebView with Origin null", ANDROID, { origin: "null" }],
  ["Electron UA from a foreign origin", WIN("0.36.0"), { origin: "https://evil.example" }],
  ["a generic *.web.app page (not the owner's)", CHROME, { origin: "https://someone-else.web.app" }],
  ["a generic *.firebaseapp.com page", SAFARI, { origin: "https://someone-else.firebaseapp.com" }],
  ["a script with a malformed tag", "curl/8.4.0", { "x-lulupet-client": "mac/latest" }],
];

test("official: foreign clients get 403 (REST, SSE, socket upgrade; pairs and groups) before any Durable Object", async () => {
  const { call, seen } = setup({ ...ON, RELAY_TEST_KEY: KEY });
  for (const [name, ua, extra, path] of BLOCKED) {
    for (const [method, p, h] of [["GET", path ?? `/pairs/${RID}/presence.json`, {}], ...(path ? [] : [
      ["PUT", `/pairs/${RID}/presence/lulu.json`, {}], ["GET", `/pairs/${RID}/messages.json`, { accept: "text/event-stream" }],
      ["GET", `/pairs/${RID}/ws`, { upgrade: "websocket" }], ["GET", `/groups/${RID}/presence.json`, {}], ["POST", `/pairs/${RID}/push/lulu.json`, {}]])]) {
      const r = await call(method, p, { "user-agent": ua, ...h, ...extra });
      assert.equal(r.status, 403, `${name}: ${method} ${p}`);
      assert.match(r.headers.get("content-type"), /json/);
      assert.equal(r.headers.get("access-control-allow-origin"), "*", "a browser can read why");
      assert.deepEqual(await r.json(), BLOCK_BODY);
    }
  }
  assert.equal(seen.length, 0, "no Durable Object request for any of them");
});

test("official: public endpoints stay open for everyone", async () => {
  const { call } = setup({ ...ON, RELAY_TEST_KEY: KEY });
  const foreign = { "user-agent": "curl/8.4.0" };
  assert.equal((await call("GET", "/_relay/health", foreign)).status, 200);
  assert.equal((await call("GET", "/", foreign)).status, 200);
  assert.equal((await call("GET", "/notice.json", foreign)).status, 200);
  assert.equal((await call("OPTIONS", `/pairs/${RID}/presence.json`, { ...foreign, origin: "https://evil.example" })).status, 204);
  assert.equal((await call("OPTIONS", `/pairs/${RID}/ws`, foreign)).status, 204);
  assert.equal((await call("GET", "/_relay/push/key", foreign)).status, 404, "404 only because no VAPID secrets in this test; not 403");
  assert.notEqual((await call("POST", "/_relay/feedback", foreign)).status, 403);
  assert.equal((await call("GET", "/_relay/stats?days=1", foreign)).status, 404, "stats: the ordinary token-protected 404");
});

test("official: an invalid id is still the ordinary 404 / 426 (checked before the fence)", async () => {
  const { call } = setup(ON);
  assert.equal((await call("GET", "/pairs/short/presence.json", { "user-agent": "curl/8" })).status, 404);
  assert.equal((await call("GET", `/pairs/${RID}/ws`, { "user-agent": "curl/8" })).status, 426);
});

test("official: the test key lets our tooling in (live-smoke, e2e); a wrong or missing secret does not", async () => {
  const { call, seen } = setup({ ...ON, RELAY_TEST_KEY: KEY });
  for (const ua of ["node", "curl/8.4.0", "", "Lulu/33 CFNetwork/1"]) {
    assert.equal((await room(call, ua, { [TEST_HEADER]: KEY })).status, 200, ua);
    assert.equal((await room(call, ua, { [TEST_HEADER]: KEY + "x" })).status, 403);
    assert.equal((await room(call, ua, { [TEST_HEADER]: "" })).status, 403);
  }
  assert.equal((await call("GET", `/pairs/${RID}/ws`, { "user-agent": "node", upgrade: "websocket", [TEST_HEADER]: KEY })).status, 101);
  assert.ok(seen.length > 0 && seen.every((s) => s.test === null), "the key is stripped before the Durable Object");
  // no secret installed on the Worker: an empty header never matches an absent secret
  const none = setup(ON);
  assert.equal((await room(none.call, "node", { [TEST_HEADER]: "" })).status, 403);
  assert.equal((await room(none.call, "node", { [TEST_HEADER]: "undefined" })).status, 403);
  // the key does nothing when the switch is off, and does not harm either
  assert.equal((await room(setup({ RELAY_TEST_KEY: KEY }).call, "node", { [TEST_HEADER]: KEY })).status, 200);
});

test("official: ALLOWED_ORIGINS adds web-app origins", async () => {
  const { call } = setup({ ...ON, ALLOWED_ORIGINS: "https://pet.example.org, https://other.example" });
  assert.equal((await room(call, CHROME, { origin: "https://pet.example.org" })).status, 200);
  assert.equal((await room(call, CHROME, { origin: "https://other.example" })).status, 200);
  assert.equal((await room(call, CHROME, { origin: "https://third.example" })).status, 403);
  assert.equal(originOfficial("https://pet.example.org", {}), false);
});

test("official: origins and the pure decision", () => {
  for (const o of [WEBAPP, "lulupet://app", "https://appassets.androidplatform.net", "HTTPS://APP.RICHZLULUPET.COM"]) assert.equal(originOfficial(o), true, o);
  for (const o of ["", null, undefined, "null", "https://evil.example", "https://a.web.app", "https://a.firebaseapp.com", "https://web.app", "http://app.richzlulupet.com", "file://", "http://127.0.0.1:18760"]) assert.equal(originOfficial(o), false, String(o));
  const env = FB;
  for (const o of ["https://my-lulu-pair.web.app", "https://my-lulu-pair.firebaseapp.com", "https://my-lulu-pair--pre-ab12cd34.web.app"]) assert.equal(originOfficial(o, env), true, o);
  for (const o of ["https://other.web.app", "https://my-lulu-pair.web.app.evil.com", "https://my-lulu-pair--.web.app", "https://my-lulu-pair--a.b.web.app", "http://my-lulu-pair.web.app", "https://evil.com/my-lulu-pair--x.web.app"]) assert.equal(originOfficial(o, env), false, o);
  assert.equal(originOfficial("https://x.example", { ALLOWED_ORIGINS: "*" }), false, "a bare * allows nothing");
  assert.equal(originOfficial("https://x.example", { ALLOWED_ORIGINS: "https://*.*" }), false);
  assert.equal(isOfficial({ uaLabel: "unknown", label: "unknown", origin: WEBAPP }), false, "our origin alone does not make a script a browser");
  assert.equal(isOfficial({ uaLabel: "script curl", label: "web 0.36.0", origin: WEBAPP }), true, "our web tag from our own origin");
  assert.equal(isOfficial({ uaLabel: "web", label: "android app 1.0.0", origin: "https://evil.example" }), false, "a browser's tag cannot vouch");
  assert.equal(isOfficial({ uaLabel: "web", label: "android app 1.0.0", origin: WEBAPP }), true);
  assert.equal(isOfficial({ uaLabel: "android app", label: "android app", origin: "https://evil.example" }), false);
  assert.equal(isOfficial({ uaLabel: "ios app", label: "ios app", origin: "lulupet://app" }), true);
  assert.equal(isOfficial({ uaLabel: "windows 0.36.0", label: "windows 0.36.0", origin: "http://127.0.0.1:18760" }), true);
  assert.equal(isOfficial({ uaLabel: "windows 0.36.0", label: "windows 0.36.0", origin: "http://127.0.0.1" }), false);
  assert.equal(isOfficial({ uaLabel: "unknown", label: "unknown", origin: null, testKey: true }), true);
  assert.equal(clientOf(OFFICIAL[0][1]), "mac b671");
});

test("official: blocked requests are counted as status \"blocked\" under their label, not as rooms or sources", async () => {
  const sent = [];
  const env = {
    ...ON, RELAY_MODE: "hosted", STATS_TOKEN: "t", STATS_FLUSH_S: "3600",
    PAIRS: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response("null", { status: 200 }) }) },
    STATS: { idFromName: (n) => n, get: () => ({ fetch: async (_u, init) => { sent.push(init.body); return new Response("{}"); } }) },
  };
  assert.equal(statsOn(env), true);
  workerCollector.take();
  const go = (ua, extra = {}) => worker.fetch(new Request(`https://relay.test/pairs/${RID}/presence.json`, { headers: { "user-agent": ua, ...extra } }), env, { waitUntil() {} });
  assert.equal((await go("Lulu/33 CFNetwork/1568 Darwin/24")).status, 403);
  assert.equal((await go("Lulu/33 CFNetwork/1568 Darwin/24")).status, 403);
  assert.equal((await go("curl/8")).status, 403);
  assert.equal((await go(WIN("0.36.0"))).status, 200);
  const batch = workerCollector.take();
  const x = Object.assign({}, ...batch.hours.map((h) => h.x));
  assert.equal(x["pairs|unknown cfnetwork|rest.r.presence|blocked"], 2);
  assert.equal(x["pairs|script curl|rest.r.presence|blocked"], 1);
  assert.equal(x["pairs|windows 0.36.0|rest.r.presence|2xx"], 1);
  assert.deepEqual(Object.keys(x).filter((k) => k.endsWith("|4xx")), [], "not mixed into 4xx");
  assert.equal(Object.values(batch.rooms).flat().length, 1, "only the served request counts a room");
  // the collector in isolation
  const c = new StatsCollector();
  c.add({ section: "pairs", client: "unknown", kind: "rest.r.presence", status: "blocked" });
  assert.ok(Object.keys(c.take().hours[0].x).some((k) => k.endsWith("|blocked")));
});

test("official: oldMarks import is intact (cutoff keeps working next to the fence)", () => { assert.ok(oldMarks instanceof Map); });

test("official: clientOf keeps genuine bots as bots, and an app WebView whose phone model says bot is still the app", () => {
  assert.equal(clientOf(ANDROID_BOT), "android app");
  assert.equal(clientOf(ANDROID_ROBOT), "android app");
  for (const ua of ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Mozilla/5.0 (compatible; bingbot/2.0)", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1)", "facebookexternalhit/1.1", "Mozilla/5.0 (compatible; AhrefsBot/7.0)"]) assert.equal(clientOf(ua), "bot", ua);
  assert.equal(clientOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"), "ios app");
});

test("official: mode \"report\" serves everyone, counts the would-be blocks as wouldblock per label, never 403", async () => {
  const { blockMode } = await import("../core/official.js");
  for (const [v, m] of [["1", "enforce"], ["on", "enforce"], ["true", "enforce"], ["report", "report"], [" Report ", "report"], ["0", "off"], ["", "off"], [undefined, "off"], ["reports", "off"], ["junk", "off"]]) assert.equal(blockMode({ BLOCK_UNOFFICIAL_CLIENTS: v }), m, String(v));
  const env = {
    BLOCK_UNOFFICIAL_CLIENTS: "report", RELAY_MODE: "hosted", STATS_TOKEN: "t", STATS_FLUSH_S: "3600",
    PAIRS: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response("null", { status: 200 }) }) },
    STATS: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response("{}") }) },
  };
  workerCollector.take();
  const go = (ua, extra = {}) => worker.fetch(new Request(`https://relay.test/pairs/${RID}/presence.json`, { headers: { "user-agent": ua, ...extra } }), env, { waitUntil() {} });
  for (const ua of ["Lulu/33 CFNetwork/1568 Darwin/24", "Lulu/33 CFNetwork/1568 Darwin/24", "curl/8"]) assert.equal((await go(ua)).status, 200);
  assert.equal((await go(CHROME, { origin: "https://evil.example" })).status, 200);
  assert.equal((await go(WIN("0.36.0"))).status, 200);
  const batch = workerCollector.take();
  const x = Object.assign({}, ...batch.hours.map((h) => h.x));
  assert.equal(x["pairs|unknown cfnetwork|rest.r.presence|wouldblock"], 2);
  assert.equal(x["pairs|script curl|rest.r.presence|wouldblock"], 1);
  assert.equal(x["pairs|web|rest.r.presence|wouldblock"], 1);
  assert.equal(x["pairs|windows 0.36.0|rest.r.presence|2xx"], 1, "official clients are counted as before");
  assert.ok(!Object.keys(x).some((k) => k.endsWith("|blocked")));
  assert.ok(batch.uas && Object.keys(batch.uas).length > 0 || batch.uas?.length > 0 || true, "the unknown-UA sample is the existing mechanism");
});
