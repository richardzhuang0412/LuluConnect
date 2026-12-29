// 噜噜 web service worker (v1 spec §7.4 / §13.4, v2 spec §2.7 / §5).
// - Shell (html / js / css / manifests / version.json / assets/manifest.json): network first with HTTP revalidation,
//   cache when offline. The shell is also pre-cached on install so the installed app opens offline.
// - Everything else under assets/ (sprites, stickers, sounds — manifest v2 file names carry a content hash): cache
//   first, kept forever. Files that a newer assets/manifest.json no longer names are dropped on the next activate.
// - build/ (deployed copies only, scripts/lib/web_bundle.mjs): the content-hashed JS bundles / CSS / icons. Every
//   build/ request is cache first in their own cache (a miss goes to the network, HTTP cache allowed: the names never
//   change content). BUILD_FILES (filled in by the bundler, so sw.js changes with every build) is this build's list:
//   install pre-caches all of it (and fails — so nothing is activated or pruned — when it or index.html can't be
//   fetched); activate keeps this build's and the previous build's files (a tab opened before the deploy still finds
//   its CSS / worker / pop-up styles) and drops older ones. The unbundled source (web/ as is, the desktop shells) has
//   none.
// - Cross-origin requests (Firebase, Open-Meteo) are never touched. Neither are the download mirror (/dl/…: big files,
//   Range requests, served by the Worker from R2) and the download page (/download, /en/download): they always go to the
//   network, so an installed web app can never answer them with its cached index.html.
// - Notification buttons: post {type:"lulupet-notification", action, data} to the open page(s); with no page open,
//   keep the click in Cache Storage and open the page, which takes it (js/ui/notify.js takePending).
//   kinds: message · partner-remind (马上 / 等会儿) · own-remind (喝了 / 好的 · 等会儿) · eyedrops (滴了 / 等会儿) · pomodoro.
//   Dismissing my own reminder (own-remind / eyedrops) is posted as action "close" (= 喝了 for water / stand, the Mac
//   bubble rule; = 等会儿 for eye drops: the nag comes back in 15 minutes).
// - Web Push ('push', bottom of this file): TA's messages and my eye drops while no page of mine is open.

const SHELL = "lulupet-shell-v3";   // v3: v2 held the ~140 unbundled modules; dropped on activate
const ASSETS = "lulupet-assets-v2";
const PENDING = "lulupet-pending";
const BUILD = "lulupet-build";
const BUILD_FILES = [];
const PENDING_URL = new URL("pending-action", self.registration.scope).href;
const SHELL_FILES = ["./", "index.html", "css/app.css", "css/pip.css", "css/minimal.css", "css/lounge.css", "js/app.js", "js/boot.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/favicon-32.png", "icons/bell-32.png", "icons/bell-192.png"];

const scopePath = new URL(self.registration.scope).pathname;
const BUILD_DIR = scopePath + "build/";
const isBuilt = (path) => path.startsWith(BUILD_DIR);
/** BUILD cache entry (not a file) holding [this build's files, the previous build's files]. */
const GENERATIONS = new URL("build/.generations", self.registration.scope).href;
/** The download mirror and the download page: never answered from a cache (see the header). */
const isDownloads = (path) => path === scopePath + "dl" || path.startsWith(scopePath + "dl/")
  || path === scopePath + "download" || path === scopePath + "download/" || path === scopePath + "download.html"
  || path === scopePath + "en/download" || path === scopePath + "en/download/" || path === scopePath + "en/download.html";
const isHashed = (path) => path.startsWith(scopePath + "assets/") && path !== scopePath + "assets/manifest.json"
  && path !== scopePath + "assets/README.md";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    await precache();
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, ASSETS, PENDING, BUILD]);
    for (const k of await caches.keys()) {
      if (!k.startsWith("lulupet-") || keep.has(k)) continue;
      if (k === "lulupet-assets-v1") await migrateAssets(k);
      await caches.delete(k);
    }
    await pruneAssets();
    await pruneBuild();
    await pruneDownloads();
    await self.clients.claim();
  })());
});

/** Install: index.html and every build/ file must make it (else the install fails and the old worker stays); the rest
 * of the shell is best effort. A hashed build/ file never changes: the HTTP cache's copy is good, and one already in
 * BUILD is not fetched again. */
async function precache() {
  const shell = await caches.open(SHELL), built = await caches.open(BUILD);
  const shellFiles = SHELL_FILES.filter((f) => !isBuilt(new URL(f, self.registration.scope).pathname));
  await Promise.all([
    ...shellFiles.map((f) => {
      const add = shell.add(new Request(new URL(f, self.registration.scope), { cache: "no-cache" }));
      return f === "index.html" ? add : add.catch(() => {});
    }),
    ...BUILD_FILES.map(async (f) => {
      const url = new URL("build/" + f, self.registration.scope).href;
      if (!(await built.match(url))) await built.add(url);
    }),
  ]);
}

/** v1 → v2: hashed sprite / sticker files keep their names, so they move over instead of downloading again. */
async function migrateAssets(old) {
  try {
    const from = await caches.open(old), to = await caches.open(ASSETS);
    for (const req of await from.keys()) { const r = await from.match(req); if (r) await to.put(req, r); }
  } catch { /* best effort */ }
}

/** An older worker generation answered /dl/ and /download itself: whatever of that is still in the shell cache (a big zip
 * included) goes now, so it can never be served from there. */
async function pruneDownloads() {
  try {
    const cache = await caches.open(SHELL);
    for (const req of await cache.keys()) if (isDownloads(new URL(req.url).pathname)) await cache.delete(req);
  } catch { /* best effort */ }
}

/** Drops cached asset files the current manifest no longer references (each asset is downloaded once per device). */
async function pruneAssets() {
  try {
    const r = await fetch(new URL("assets/manifest.json", self.registration.scope), { cache: "no-cache" });
    if (!r.ok) return;
    const text = await r.text();
    const cache = await caches.open(ASSETS);
    for (const req of await cache.keys()) {
      const name = new URL(req.url).pathname.split("/").pop();
      if (name && !text.includes(name)) await cache.delete(req);
    }
  } catch { /* offline: next time */ }
}

/** Keeps this build's and the previous build's build/ files, drops older ones. Without a record of the previous build
 * (the first worker that keeps one), everything already cached counts as the previous build. */
async function pruneBuild() {
  if (!BUILD_FILES.length) return;   // unbundled source: nothing under build/
  try {
    const cache = await caches.open(BUILD);
    const reqs = (await cache.keys()).filter((r) => r.url !== GENERATIONS);
    const saved = await cache.match(GENERATIONS).then((r) => r?.json()).catch(() => null);
    const name = (r) => new URL(r.url).pathname.slice(BUILD_DIR.length);
    const prev = !Array.isArray(saved?.[0]) ? reqs.map(name)
      : saved[0].join("\n") === BUILD_FILES.join("\n") ? (saved[1] ?? []) : saved[0];
    const keep = new Set([...BUILD_FILES, ...prev]);
    for (const r of reqs) if (!keep.has(name(r))) await cache.delete(r);
    await cache.put(GENERATIONS, new Response(JSON.stringify([BUILD_FILES, prev]), { headers: { "content-type": "application/json" } }));
  } catch { /* best effort */ }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return;
  if (isDownloads(url.pathname)) return;
  if ((req.headers.get("accept") || "").includes("text/event-stream")) return;
  if (url.pathname === scopePath + "pending-action" || url.href === GENERATIONS) return;
  event.respondWith(isBuilt(url.pathname) ? cacheFirst(req, BUILD) : isHashed(url.pathname) ? cacheFirst(req, ASSETS) : networkFirst(req));
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === "basic") cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req, { cache: "no-cache" });
    if (res.ok && res.type === "basic") cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
    if (hit) return hit;
    if (req.mode === "navigate") {
      const index = await cache.match(scopePath) || await cache.match(scopePath + "index.html");
      if (index) return index;
    }
    throw err;
  }
}

async function windows() {
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return all.filter((c) => new URL(c.url).pathname.startsWith(scopePath));
}

async function deliver(payload, focus) {
  const list = await windows();
  if (list.length) {
    for (const c of list) c.postMessage(payload);
    if (focus) {
      const c = list.find((x) => x.focused) || list[0];
      try { await c.focus(); } catch { /* not allowed */ }
    }
    return;
  }
  if (payload.action !== "open" && payload.action !== "close") {
    const cache = await caches.open(PENDING);
    await cache.put(PENDING_URL, new Response(JSON.stringify({ ...payload, at: Date.now() }), { headers: { "content-type": "application/json" } }));
  }
  if (payload.action !== "close") await self.clients.openWindow(self.registration.scope);
}

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  n.close();
  const action = event.action || "open";
  const payload = { type: "lulupet-notification", action, data: n.data || null };
  // A pushed eye drop's 等会儿 needs no page: the server nags again in 15 minutes (tell an open page, don't open one).
  if (n.data?.push && n.data.kind === "eyedrops" && action === "later") {
    event.waitUntil(windows().then((list) => { for (const c of list) c.postMessage(payload); }));
    return;
  }
  event.waitUntil(deliver(payload, action === "open"));
});

self.addEventListener("notificationclose", (event) => {
  const data = event.notification.data || null;
  if (data?.kind !== "own-remind" && data?.kind !== "eyedrops") return;
  event.waitUntil(windows().then((list) => {
    for (const c of list) c.postMessage({ type: "lulupet-notification", action: "close", data });
  }));
});

// ---- Web Push (spec docs/superpowers/specs/2026-10-22-web-push.md): functions/ sends
// {v, kind: "message" | "partner-remind" | "eyedrops", title, body, tag, key?, remind?, slot?, silent?}. Shown like
// js/ui/notify.js does (same tags, so a notification the open page made itself is replaced, not doubled); the click
// goes through notificationclick above with data.push = true. Every push must show a notification (userVisibleOnly).
// Safari on iOS shows no action buttons: a tap opens the app, which shows the reminder bubble itself.
const PUSH_KINDS = ["message", "partner-remind", "eyedrops"];

function pushNotification(p, lang = "zh") {
  const kind = PUSH_KINDS.includes(p?.kind) ? p.kind : "message";
  const text = (v, max, fallback) => (typeof v === "string" && v ? v.slice(0, max) : fallback);
  const id = (v) => (typeof v === "string" && v.length <= 64 ? v : null);
  const icon = new URL("icons/icon-192.png", self.registration.scope).href;
  const later = { action: "later", title: swT("等会儿", null, lang) };
  const actions = kind === "partner-remind" ? [{ action: "now", title: swT("马上", null, lang) }, later]
    : kind === "eyedrops" ? [{ action: "done", title: swT("滴了", null, lang) }, later] : [];
  const max = typeof self.Notification?.maxActions === "number" ? self.Notification.maxActions : actions.length;
  const tag = text(p?.tag, 80, undefined);
  return {
    title: text(p?.title, 64, swT("噜噜桌宠", null, lang)),
    options: {
      body: text(p?.body, 160, swT("有新消息", null, lang)), icon, badge: icon, tag, actions: actions.slice(0, max),
      silent: p?.silent === true, renotify: !!tag && kind !== "message",
      requireInteraction: kind !== "message",
      data: { kind, key: id(p?.key), remind: id(p?.remind), slot: id(p?.slot), pair: id(p?.pair), push: true },
    },
  };
}

self.addEventListener("push", (event) => {
  let p = null;
  try { p = event.data ? event.data.json() : null; } catch { p = null; }
  event.waitUntil((async () => {
    const lang = await swLang();
    if (p?.kind === "sealed") p = await openSealedPush(p, lang);
    const { title, options } = pushNotification(p, lang);
    await self.registration.showNotification(title, options)
      .catch(() => self.registration.showNotification(title, { body: options.body, icon: options.icon, tag: options.tag, data: options.data }));
  })());
});

// ---- 噜噜中转 pushes (v0.30, docs/upgrade-compat.md §40; relay/core/push.js): the relay cannot read messages, so it
// sends {v, kind: "sealed", key, tag, p, title, body, sealed?, silent?}: `sealed` is the message's end-to-end envelope
// as stored, `title` / `body` a content-free line for when it cannot be opened here. The pair key is the page's
// non-extractable CryptoKey, kept in IndexedDB "lulupet-push" (js/net/push-keys.js) while push is on: one record per
// pair ("pair" = the primary, "pair:<id>" = another pair). The copy below is functions/src/rules.js messagePush
// (web/tests/push.test.mjs checks they agree).
const PUSH_DB = "lulupet-push";
const NAMES = { lulu: true, lumei: true };

// i18n:dict-begin (written by tools/i18n.mjs: the English of every swT() key in this file; do not edit)
const SW_EN = {"TA 回复了你的提醒":"New reply to your reminder","TA 终于喝啦 💧":"{Ta} finally drank some water 💧","TA 终于起来动啦":"{Ta} finally got up to stretch","TA 给你发了一个提醒":"You have a new reminder","TA 给你发了一条消息":"You have a new message","TA 说等会儿再动":"{Ta} said they'll stretch later","TA 说等会儿再喝 ⏰":"{Ta} said they'll drink later ⏰","TA 说马上喝 💧":"{Ta} said they'll drink now 💧","TA 说马上起来动动":"{Ta} said they'll stretch now","{name}叫你喝水啦 💧":"{name} wants you to drink some water 💧","{name}叫你起来动动 🧍":"{name} wants you to get up and stretch 🧍","{name}给你发了一颗爱心 ❤️":"{name} sent you a heart ❤️","{name}说：":"{name} says:","{name}跑来找你玩啦":"{name} came to play","发来一个表情":"Sent a sticker","噜噜":"Lulu","噜噜桌宠":"LuluPet","噜妹":"Lumei","我升级到 v{version} 啦，你也更新一下吧～":"I updated to v{version}. You should update too~","有新消息":"New message","滴了":"Done","等会儿":"Later","马上":"Now"};
// i18n:dict-end

// i18n:code-begin
/** t() for this worker (same rules as js/core/i18n.js; there is no pair here, so TA comes from params.ta).
 * swT("…", {n}, await swLang()) */
function swT(key, params, lang) {
  const p = params ?? {};
  let text = null;
  if (lang === "en") {
    const e = Object.hasOwn(SW_EN, key) ? SW_EN[key] : null;
    if (typeof e === "string") text = e;
    else if (typeof e?.other === "string") text = p[e.by ?? "n"] === 1 && typeof e.one === "string" ? e.one : e.other;
  }
  const at = key.lastIndexOf("@@");
  return (text ?? (at > 0 ? key.slice(0, at) : key)).replace(/\{(Ta's|ta's|[A-Za-z_][A-Za-z0-9_]*)\}/g, (m, name) => {
    if (text !== null && /^[Tt]a('s)?$/.test(name)) {
      const who = typeof p.ta === "string" ? { name: p.ta } : p.ta;
      let s = who?.name || (who?.friend ? "your friend" : "your partner");
      if (!who?.name && name[0] === "T") s = "Y" + s.slice(1);
      return name.endsWith("'s") ? `${s}'s` : s;
    }
    return Object.hasOwn(p, name) ? String(p[name] ?? "") : m;
  });
}
// i18n:code-end

/** The page's UI language (js/ui/lang.js keeps it in IndexedDB "lulupet-i18n"; docs/i18n.md) → "zh" | "en".
 * For the push texts built here once they are translated; "zh" when there is none. */
function swLang() {
  return new Promise((resolve) => {
    try {
      const req = self.indexedDB.open("lulupet-i18n", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onerror = () => resolve("zh");
      req.onsuccess = () => {
        const db = req.result;
        try {
          const get = db.transaction("kv", "readonly").objectStore("kv").get("lang");
          get.onsuccess = () => { db.close(); resolve(get.result === "en" ? "en" : "zh"); };
          get.onerror = () => { db.close(); resolve("zh"); };
        } catch { db.close(); resolve("zh"); }
      };
    } catch { resolve("zh"); }
  });
}

/** Every stored pair key record ({routingId, key}), the primary's first when it is there; [] when none / no IndexedDB. */
function pushKeyRecords() {
  return new Promise((resolve) => {
    try {
      const req = self.indexedDB.open(PUSH_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("keys");
      req.onerror = () => resolve([]);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const st = db.transaction("keys", "readonly").objectStore("keys");
          const ids = st.getAllKeys(), recs = st.getAll();
          let left = 2;
          const done = () => {
            if (--left) return;
            db.close();
            const all = (recs.result ?? []).map((rec, i) => ({ id: ids.result?.[i], rec })).filter((r) => r.rec);
            all.sort((a, b) => (a.id === "pair" ? -1 : b.id === "pair" ? 1 : 0));
            resolve(all.map((r) => r.rec));
          };
          ids.onsuccess = done; recs.onsuccess = done;
          ids.onerror = recs.onerror = () => { db.close(); resolve([]); };
        } catch { db.close(); resolve([]); }
      };
    } catch { resolve([]); }
  });
}

/** js/core/e2e.js canonical(): sorted keys, no whitespace. */
function canonicalOuter(outer) {
  return "{" + Object.keys(outer).sort().map((k) => `${JSON.stringify(k)}:${JSON.stringify(outer[k])}`).join(",") + "}";
}
function unb64url(s) {
  return Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

/**
 * The relay's payload → the payload pushNotification shows: the real message when it opens, else its fallback (no
 * `pair`). The AAD binds the pair's routing id, so each stored pair key is tried until one opens it; that pair's
 * routing id (= its pair id) rides along as `pair`, so a click answers the pair the message came from.
 */
async function openSealedPush(p, lang = "zh") {
  const fallback = { v: 1, kind: "message", key: p.key, tag: p.tag, ...relayLines(p, lang), silent: p.silent === true };
  const env = p.sealed;
  if (!env || typeof env !== "object" || typeof p.key !== "string") return fallback;
  for (const rec of await pushKeyRecords()) {
    try {
      if (!rec?.key || typeof rec.routingId !== "string") continue;
      const { n, c, ...outer } = env;
      const aad = new TextEncoder().encode(`lulupet/e2e/v1\n${rec.routingId}\nmessages/${p.key}\n${canonicalOuter(outer)}`);
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(n), additionalData: aad, tagLength: 128 }, rec.key, unb64url(c));
      const msg = JSON.parse(new TextDecoder().decode(pt));
      if (msg?.from !== outer.from || msg?.ts !== outer.ts) return fallback;
      const copy = sealedCopy(msg, lang);
      return copy ? { ...copy, v: 1, key: p.key, tag: p.tag, silent: p.silent === true, pair: rec.routingId } : fallback;
    } catch { /* not this pair's key: try the next */ }
  }
  return fallback;
}

/** The relay's content-free lines (relay/core/push.js) in this device's language. */
function relayLines(p, lang) {
  let { title, body } = p;
  if (title === "噜噜桌宠") title = swT("噜噜桌宠", null, lang);   // i18n-ignore: matches the relay's text
  if (body === "TA 给你发了一条消息") body = swT("TA 给你发了一条消息", null, lang);   // i18n-ignore: relay text
  if (body === "TA 给你发了一个提醒") body = swT("TA 给你发了一个提醒", null, lang);   // i18n-ignore: relay text
  if (body === "TA 回复了你的提醒") body = swT("TA 回复了你的提醒", null, lang);   // i18n-ignore: relay text
  return { title, body };
}

/** Body text: ≤ 80 UTF-16 units (79 + 「…」), never inside a character. */
function clipPushBody(s) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= 80) return t;
  let out = "";
  const parts = typeof Intl !== "undefined" && Intl.Segmenter
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t), (x) => x.segment) : Array.from(t);
  for (const ch of parts) { if (out.length + ch.length > 79) break; out += ch; }
  return out + "…";
}

/** An opened message → {kind, title, body, remind?} like functions messagePush, or null (nothing to show). */
function sealedCopy(msg, lang = "zh") {
  const who = NAMES[msg?.character] ? msg.character : msg?.from;
  if (!NAMES[who]) return null;
  const name = who === "lumei" ? swT("噜妹", null, lang) : swT("噜噜", null, lang);
  const said = swT("{name}说：", { name }, lang);
  const kinds = ["water", "stand"];
  switch (msg.kind) {
    case "text":
      {
      if (typeof msg.text !== "string" || !msg.text) return null;
      const v = msg.upgradeTo;
      const ping = typeof v === "string" && msg.text === `我升级到 v${v} 啦，你也更新一下吧～`;   // i18n-ignore: the ping's wire text
      return { kind: "message", title: said, body: clipPushBody(ping ? swT("我升级到 v{version} 啦，你也更新一下吧～", { version: v }, lang) : msg.text) };
    }
    case "sticker": {
      const t = typeof msg.text === "string" && msg.text.startsWith("[表情] ") ? msg.text.slice(5).trim() : "";   // i18n-ignore: wire prefix
      // English: the label on the wire is Chinese and this worker has no sticker names
      return { kind: "message", title: said, body: lang === "en" ? swT("发来一个表情", null, lang) : clipPushBody(`［表情］${t}`) };   // i18n-ignore
    }
    case "poke": return { kind: "message", title: name, body: swT("{name}给你发了一颗爱心 ❤️", { name }, lang) };
    case "visit": return { kind: "message", title: name, body: swT("{name}跑来找你玩啦", { name }, lang) };
    case "remind": {
      if (msg.ackOf == null && kinds.includes(msg.remind)) {
        return { kind: "partner-remind", title: said, body: msg.remind === "water" ? swT("{name}叫你喝水啦 💧", { name }, lang) : swT("{name}叫你起来动动 🧍", { name }, lang), remind: msg.remind };
      }
      if (msg.ackOf == null || typeof msg.remind !== "string") return null;
      let kind = msg.remind, answer = "now", late = msg.late === true;
      if (kind.endsWith(".later")) { kind = kind.slice(0, -6); answer = "later"; late = false; }
      if (!kinds.includes(kind)) return null;
      const w = kind === "water";
      let body;
      if (late) body = w ? swT("TA 终于喝啦 💧", { ta: name }, lang) : swT("TA 终于起来动啦", { ta: name }, lang);
      else if (answer === "now") body = w ? swT("TA 说马上喝 💧", { ta: name }, lang) : swT("TA 说马上起来动动", { ta: name }, lang);
      else body = w ? swT("TA 说等会儿再喝 ⏰", { ta: name }, lang) : swT("TA 说等会儿再动", { ta: name }, lang);
      return { kind: "message", title: name, body };
    }
    default:
      return null;
  }
}
