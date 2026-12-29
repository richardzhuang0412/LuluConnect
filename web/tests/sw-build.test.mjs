// sw.js and the bundled deploy's build/ files (scripts/lib/web_bundle.mjs fills BUILD_FILES): pre-cache that must
// succeed, cache-first for every build/ name, two generations kept across a deploy, the old shell cache dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ORIGIN = "https://app.example.invalid";
const SCOPE = ORIGIN + "/";
const keyOf = (r) => (typeof r === "string" ? r : r instanceof URL ? r.href : r.url);

/** Cache Storage in memory: caches.open / keys / delete; Cache add / put / match / keys / delete. */
function fakeCaches() {
  const all = new Map();
  const make = (fetchFn) => ({
    open: async (name) => {
      if (!all.has(name)) all.set(name, new Map());
      const m = all.get(name);
      return {
        put: async (req, res) => { m.set(keyOf(req), res); },
        match: async (req) => m.get(keyOf(req))?.clone(),
        keys: async () => [...m.keys()].map((u) => new Request(u)),
        delete: async (req) => m.delete(keyOf(req)),
        add: async (req) => {
          const res = await fetchFn(req);
          if (!res.ok) throw new TypeError(`add: ${res.status}`);
          m.set(keyOf(req), res);
        },
      };
    },
    keys: async () => [...all.keys()],
    delete: async (name) => all.delete(name),
  });
  return { all, make, names: (name) => [...(all.get(name)?.keys() ?? [])].map((u) => u.slice(SCOPE.length)) };
}

/** sw.js as the bundler leaves it (BUILD_FILES = files), against `server` (path → body; missing = 404). */
function loadSW(files, server, store = fakeCaches()) {
  const listeners = {};
  const fetched = [];
  const fetchFn = async (req, init) => {
    const url = keyOf(req);
    fetched.push({ path: url.slice(SCOPE.length), cache: init?.cache ?? (req instanceof Request ? req.cache : "default") });
    const body = server.get(url.slice(SCOPE.length));
    const res = body === undefined ? new Response("nope", { status: 404 }) : new Response(body, { status: 200 });
    return Object.defineProperty(res, "type", { value: "basic" });   // same-origin, as in a browser
  };
  const self = {
    registration: { scope: SCOPE },
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    clients: { matchAll: async () => [], claim: async () => {} },
    skipWaiting: async () => {},
  };
  const src = readFileSync(new URL("../sw.js", import.meta.url), "utf8").replace("const BUILD_FILES = [];", `const BUILD_FILES = ${JSON.stringify(files)};`);
  vm.runInNewContext(src, { self, caches: store.make(fetchFn), URL, Request, Response, Promise, JSON, Date, Set, fetch: fetchFn });
  const life = async (type) => { let p = null; listeners[type]({ waitUntil: (x) => { p = x; } }); await p; };
  const get = async (path) => {
    let p = null;
    listeners.fetch({ request: new Request(SCOPE + path), respondWith: (x) => { p = x; } });
    const res = await p;
    return { status: res.status, body: await res.text() };
  };
  /** Does the worker answer this path itself (respondWith) or leave it to the browser / network? */
  const handles = (path, headers = {}) => {
    let handled = false;
    listeners.fetch({ request: new Request(SCOPE + path, { headers }), respondWith: () => { handled = true; } });
    return handled;
  };
  return { life, get, handles, fetched, store };
}

const site = (files, extra = {}) => new Map([["", "<html>"], ["index.html", "<html>"], ["manifest.webmanifest", "{}"],
  ["assets/manifest.json", "{}"], ...files.map((f) => ["build/" + f, "body of " + f]), ...Object.entries(extra)]);
const A = ["app.AAAA1111.js", "app.aaaa111111.css", "pip.aaaa222222.css"];
const B = ["app.BBBB2222.js", "app.bbbb111111.css", "pip.bbbb222222.css"];
const C = ["app.CCCC3333.js", "app.cccc111111.css", "pip.cccc222222.css"];

test("sw build: install pre-caches every build/ file; fails (nothing activates) if one or index.html is missing", async () => {
  const ok = loadSW(A, site(A));
  await ok.life("install");
  assert.deepEqual(ok.store.names("lulupet-build").sort(), A.map((f) => "build/" + f).sort());
  assert.ok(ok.store.names("lulupet-shell-v3").includes("index.html"));

  const noBundle = site(A); noBundle.delete("build/" + A[0]);
  await assert.rejects(loadSW(A, noBundle).life("install"));
  const noIndex = site(A); noIndex.delete("index.html");
  await assert.rejects(loadSW(A, noIndex).life("install"));
  const noIcon = site(A);   // optional shell files (icons, manifest) are best effort
  noIcon.delete("manifest.webmanifest");
  await loadSW(A, noIcon).life("install");
});

test("sw build: a tab from the previous deploy still gets its files after the new worker activates; older ones go", async () => {
  const store = fakeCaches();
  const a = loadSW(A, site(A), store);
  await a.life("install"); await a.life("activate");
  // deploy B: the server no longer has A's files
  const b = loadSW(B, site(B), store);
  await b.life("install"); await b.life("activate");
  for (const f of A) assert.deepEqual(await b.get("build/" + f), { status: 200, body: "body of " + f }, `old ${f} from the cache`);
  assert.ok(!b.fetched.some((x) => A.some((f) => x.path === "build/" + f)), "never asked the network for A's files");
  // deploy C: B is the previous build, A is dropped
  const c = loadSW(C, site(C), store);
  await c.life("install"); await c.life("activate");
  const names = store.names("lulupet-build").filter((n) => n !== "build/.generations").sort();
  assert.deepEqual(names, [...B, ...C].map((f) => "build/" + f).sort());
  // the same worker activating again keeps both
  await c.life("activate");
  assert.equal(store.names("lulupet-build").filter((n) => n !== "build/.generations").length, 6);
});

test("sw build: every build/ name is cache first; a miss uses the HTTP cache (no forced revalidation)", async () => {
  const extra = { "build/world.dddd333333.css": "world" };
  const sw = loadSW(A, site(A, extra));
  await sw.life("install"); await sw.life("activate");
  sw.fetched.length = 0;
  assert.equal((await sw.get("build/" + A[1])).status, 200);
  assert.deepEqual(sw.fetched, [], "a cached bundle: no network");
  assert.equal((await sw.get("build/world.dddd333333.css")).body, "world");   // not in BUILD_FILES: still cache first
  assert.deepEqual(sw.fetched.map((x) => x.cache), ["default"]);
  await sw.get("build/world.dddd333333.css");
  assert.equal(sw.fetched.length, 1, "kept after the first fetch");
  assert.equal((await sw.get("build/gone.eeee444444.css")).status, 404);
  // the shell stays network first with revalidation
  await sw.get("index.html");
  assert.equal(sw.fetched.at(-1).cache, "no-cache");
});

test("sw build: activate drops the v2 shell cache (the unbundled modules), keeps the others", async () => {
  const store = fakeCaches();
  const sw = loadSW(A, site(A), store);
  const old = await sw.store.make(async () => new Response("")).open("lulupet-shell-v2");
  await old.put(SCOPE + "js/core/config.js", new Response("x"));
  await (await sw.store.make(async () => new Response("")).open("lulupet-pending")).put(SCOPE + "pending-action", new Response("{}"));
  await sw.life("install"); await sw.life("activate");
  const names = [...store.all.keys()].sort();
  assert.ok(!names.includes("lulupet-shell-v2"));
  assert.ok(names.includes("lulupet-shell-v3") && names.includes("lulupet-build") && names.includes("lulupet-pending"));
});

test("sw build: the unbundled source (BUILD_FILES empty) pre-caches only the shell and prunes nothing", async () => {
  const store = fakeCaches();
  const sw = loadSW([], site([]), store);
  await sw.life("install"); await sw.life("activate");
  assert.deepEqual(store.names("lulupet-build"), []);
});

test("sw: the download mirror (/dl/…) and the download page (/download) are never intercepted", async () => {
  const sw = loadSW(A, site(A));
  await sw.life("install"); await sw.life("activate");
  for (const p of ["dl/latest.json", "dl/v0.34.0/LuluPet.zip", "dl/", "dl", "download", "download/", "download.html", "en/download", "en/download/", "en/download.html"]) {
    assert.equal(sw.handles(p), false, `${p} goes straight to the network`);
  }
  // Range requests were already skipped; the shell still is handled
  assert.equal(sw.handles("dl/v0.34.0/LuluPet.zip", { range: "bytes=0-9" }), false);
  assert.equal(sw.handles("index.html"), true);
  assert.equal(sw.handles("downloads-are-fun.txt"), true, "only the exact names are excluded");
});

test("sw: activate deletes /dl/ and /download entries an older worker cached in the shell cache, keeps the rest", async () => {
  const store = fakeCaches();
  const shell = store.all.set("lulupet-shell-v3", new Map()).get("lulupet-shell-v3");
  for (const p of ["dl/v0.34.0/LuluPet.zip", "dl/latest.json", "download", "download.html", "index.html", "manifest.webmanifest"]) shell.set(SCOPE + p, new Response("x"));
  const sw = loadSW(A, site(A), store);
  await sw.life("install"); await sw.life("activate");
  assert.deepEqual([...shell.keys()].map((u) => u.slice(SCOPE.length)).filter((p) => /^(dl|download)/.test(p)), []);
  assert.ok(shell.has(SCOPE + "index.html") && shell.has(SCOPE + "manifest.webmanifest"), "the shell stays");
});
