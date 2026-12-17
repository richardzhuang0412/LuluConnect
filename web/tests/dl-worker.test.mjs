// The /dl/* download mirror (web-worker/dl.mjs): GET / HEAD from an R2 bucket with Range, ETag, Content-Disposition,
// cache headers and 404s — against a fake bucket here (the same code against real Miniflare R2: dl-worker.e2e.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDownload, objectKey, parseRange, cacheControlFor, downloadName } from "../../web-worker/dl.mjs";
import worker from "../../web-worker/index.mjs";

/** The two R2 methods dl.mjs uses, over a Map of key → Uint8Array. */
function fakeBucket(files) {
  const meta = (key, bytes) => ({ key, size: bytes.length, httpEtag: `"etag-${key}-${bytes.length}"`, uploaded: new Date("2026-12-15T10:00:00Z") });
  return {
    calls: [],
    async head(key) { const b = files.get(key); return b ? meta(key, b) : null; },
    async get(key, opts) {
      this.calls.push([key, opts]);
      const b = files.get(key);
      if (!b) return null;
      const r = opts?.range;
      const part = r ? b.subarray(r.offset, r.offset + r.length) : b;
      return { ...meta(key, b), body: new Blob([part]).stream() };
    },
  };
}
const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => i % 251);
const files = () => new Map([
  ["v0.34.0/LuluPet.zip", bytes(1000)],
  ["v0.34.0/LuluPet.zip.sig", new TextEncoder().encode("c2ln")],
  ["v0.34.0/LuluPet-v0.34.0-Mac.zip", bytes(1000)],
  ["v0.34.0/LuluPet-Linux-x64.AppImage", bytes(10)],
  ["latest.json", new TextEncoder().encode('{"version":"0.34.0"}')],
]);
const req = (path, init) => new Request("https://app.example.test" + path, init);

test("dl: GET returns the whole file with type, length, etag, disposition and immutable cache", async () => {
  const res = await handleDownload(req("/dl/v0.34.0/LuluPet.zip"), fakeBucket(files()));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.equal(res.headers.get("content-length"), "1000");
  assert.equal(res.headers.get("accept-ranges"), "bytes");
  assert.match(res.headers.get("etag"), /^"etag-/);
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="LuluPet-v0\.34\.0-Mac\.zip"; filename\*=UTF-8''LuluPet-v0\.34\.0-Mac\.zip$/);
  assert.equal(res.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.ok(res.headers.get("last-modified"));
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes(1000));
});

test("dl: content types per asset kind; .sig and latest.json are inline", async () => {
  const b = fakeBucket(new Map([...files(), ...["a.deb", "a.rpm", "a.apk", "a.exe"].map((n) => [`v1.0.0/${n}`, bytes(3)])]));
  const type = async (p) => (await handleDownload(req(p), b)).headers.get("content-type");
  assert.equal(await type("/dl/v1.0.0/a.deb"), "application/vnd.debian.binary-package");
  assert.equal(await type("/dl/v1.0.0/a.rpm"), "application/x-rpm");
  assert.equal(await type("/dl/v1.0.0/a.apk"), "application/vnd.android.package-archive");
  assert.equal(await type("/dl/v1.0.0/a.exe"), "application/octet-stream");
  assert.equal(await type("/dl/v0.34.0/LuluPet-Linux-x64.AppImage"), "application/octet-stream");
  const sig = await handleDownload(req("/dl/v0.34.0/LuluPet.zip.sig"), b);
  assert.equal(sig.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(sig.headers.get("content-disposition"), null);
  const latest = await handleDownload(req("/dl/latest.json"), b);
  assert.equal(latest.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(latest.headers.get("content-disposition"), null);
  assert.equal(latest.headers.get("cache-control"), "public, max-age=60", "latest.json is revalidated within a minute");
});

test("dl: HEAD has the same headers and no body, and never reads the object", async () => {
  const b = fakeBucket(files());
  const res = await handleDownload(req("/dl/v0.34.0/LuluPet.zip", { method: "HEAD" }), b);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-length"), "1000");
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.equal(await res.text(), "");
  assert.equal(b.calls.length, 0);
  const part = await handleDownload(req("/dl/v0.34.0/LuluPet.zip", { method: "HEAD", headers: { Range: "bytes=0-9" } }), b);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-length"), "10");
});

test("dl: Range → 206 with Content-Range and exactly those bytes (start-end, open end, suffix)", async () => {
  const b = fakeBucket(files());
  const get = async (range) => handleDownload(req("/dl/v0.34.0/LuluPet.zip", { headers: { Range: range } }), b);
  let r = await get("bytes=100-199");
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), "bytes 100-199/1000");
  assert.equal(r.headers.get("content-length"), "100");
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), bytes(1000).subarray(100, 200));
  r = await get("bytes=990-");
  assert.equal(r.headers.get("content-range"), "bytes 990-999/1000");
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), bytes(1000).subarray(990));
  r = await get("bytes=-5");
  assert.equal(r.headers.get("content-range"), "bytes 995-999/1000");
  r = await get("bytes=900-5000");                           // end past the file is clamped
  assert.equal(r.headers.get("content-range"), "bytes 900-999/1000");
  assert.deepEqual(b.calls.at(-1)[1], { range: { offset: 900, length: 100 } });
});

test("dl: unsatisfiable range → 416 with bytes */size; unusable ones (multi-range, wrong unit) → the whole file", async () => {
  const b = fakeBucket(files());
  const get = (range) => handleDownload(req("/dl/v0.34.0/LuluPet.zip", { headers: { Range: range } }), b);
  const r = await get("bytes=1000-1100");
  assert.equal(r.status, 416);
  assert.equal(r.headers.get("content-range"), "bytes */1000");
  assert.equal(r.headers.get("cache-control"), "no-store", "an error under an immutable path is never cached");
  assert.equal((await get("bytes=500-100")).status, 416);
  assert.equal((await get("bytes=-0")).status, 416);
  assert.equal((await get("bytes=0-1,5-9")).status, 200);
  assert.equal((await get("items=0-9")).status, 200);
  assert.equal((await get("bytes=-")).status, 200);
});

test("dl: If-None-Match → 304; If-Range with the current etag keeps the range, a stale one sends the whole file", async () => {
  const b = fakeBucket(files());
  const etag = (await handleDownload(req("/dl/v0.34.0/LuluPet.zip", { method: "HEAD" }), b)).headers.get("etag");
  const nm = await handleDownload(req("/dl/v0.34.0/LuluPet.zip", { headers: { "If-None-Match": etag } }), b);
  assert.equal(nm.status, 304);
  assert.equal(nm.headers.get("etag"), etag);
  assert.equal(await nm.text(), "");
  const keep = await handleDownload(req("/dl/v0.34.0/LuluPet.zip", { headers: { Range: "bytes=0-9", "If-Range": etag } }), b);
  assert.equal(keep.status, 206);
  const stale = await handleDownload(req("/dl/v0.34.0/LuluPet.zip", { headers: { Range: "bytes=0-9", "If-Range": '"old"' } }), b);
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get("content-length"), "1000");
});

test("dl: missing file, empty bucket and no bucket binding at all → 404 (never cached); a bare /dl/ is not a listing", async () => {
  const empty = fakeBucket(new Map());
  for (const [path, bucket] of [["/dl/v9.9.9/LuluPet.zip", fakeBucket(files())], ["/dl/latest.json", empty], ["/dl/latest.json", undefined], ["/dl/", fakeBucket(files())], ["/dl/v0.34.0/", fakeBucket(files())]]) {
    const res = await handleDownload(req(path), bucket);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
});

test("dl: only GET and HEAD; unsafe paths are 404 and never reach the bucket", async () => {
  const b = fakeBucket(files());
  const post = await handleDownload(req("/dl/latest.json", { method: "POST", body: "x" }), b);
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  for (const p of ["/dl/../secret", "/dl/v0.34.0/../../x", "/dl/%2e%2e/x", "/dl/v0.34.0//LuluPet.zip", "/dl/.hidden", "/dl/a%00b", "/dl/a\\b", "/dl/%E4%B8%AD", "/dl/%zz"]) {
    assert.equal((await handleDownload(req(p), b)).status, 404, p);
  }
  assert.equal(objectKey("/dl/v0.34.0/LuluPet-v0.34.0-Mac.zip"), "v0.34.0/LuluPet-v0.34.0-Mac.zip");
  assert.equal(objectKey("/dl/latest.json"), "latest.json");
  assert.equal(objectKey("/download"), null);
});

test("dl: parseRange / cacheControlFor basics", () => {
  assert.deepEqual(parseRange("bytes=0-0", 10), { offset: 0, length: 1 });
  assert.deepEqual(parseRange("bytes=-20", 10), { offset: 0, length: 10 });
  assert.equal(parseRange(null, 10), "none");
  assert.equal(cacheControlFor("v0.34.0/x.zip"), "public, max-age=31536000, immutable");
  assert.equal(cacheControlFor("latest.json"), "public, max-age=60");
  assert.equal(cacheControlFor("index.json"), "public, max-age=60");
});

test("worker: /dl and /dl/* go to the bucket, anything else to the static assets", async () => {
  const env = { DL: fakeBucket(files()), ASSETS: { fetch: async () => new Response("asset", { status: 200 }) } };
  assert.equal((await worker.fetch(req("/dl/latest.json"), env)).status, 200);
  assert.equal((await worker.fetch(req("/dl"), env)).status, 404);
  assert.equal(await (await worker.fetch(req("/download"), env)).text(), "asset");
  assert.equal((await worker.fetch(req("/dl/latest.json"), { ASSETS: env.ASSETS })).status, 404, "no R2 binding: 404, not an error");
});

test("dl: an empty file has no satisfiable range (no 'bytes 0--1/0')", async () => {
  const b = fakeBucket(new Map([["v1.0.0/empty.zip", new Uint8Array(0)]]));
  for (const range of ["bytes=0-", "bytes=-5", "bytes=0-0"]) {
    const r = await handleDownload(req("/dl/v1.0.0/empty.zip", { headers: { Range: range } }), b);
    assert.equal(r.status, 416, range);
    assert.equal(r.headers.get("content-range"), "bytes */0");
  }
  assert.equal((await handleDownload(req("/dl/v1.0.0/empty.zip"), b)).status, 200);
  assert.deepEqual([parseRange("bytes=-5", 0), parseRange("bytes=0-", 0)], ["unsatisfiable", "unsatisfiable"]);
});

test("dl: people get the versioned file name (from the path, whitelist only); the object keeps its fixed name", () => {
  assert.equal(downloadName("v0.34.0/LuluPet.zip"), "LuluPet-v0.34.0-Mac.zip");
  assert.equal(downloadName("v0.34.0/LuluPet-Windows-Setup-arm64.exe"), "LuluPet-v0.34.0-Windows-Setup-arm64.exe");
  assert.equal(downloadName("v0.34.0/LuluPet-Linux-x64.AppImage"), "LuluPet-v0.34.0-Linux-x64.AppImage");
  assert.equal(downloadName("v0.34.0/LuluPet-Android.apk"), "LuluPet-v0.34.0-Android.apk");
  assert.equal(downloadName("v0.34.0/other.zip"), "other.zip", "not whitelisted: its own name");
  assert.equal(downloadName("v0.34.0/LuluPet.zip.sig"), "LuluPet.zip.sig");
  assert.equal(downloadName("latest.json"), "latest.json");
});

test("dl: every response (200, 206, 304, 404, 405, 416) carries X-Lulu-Mirror so release_mirror.sh can tell it from the assets' 404", async () => {
  const b = fakeBucket(files());
  const reqs = [req("/dl/latest.json"), req("/dl/v0.34.0/LuluPet.zip", { headers: { Range: "bytes=0-9" } }), req("/dl/v0.34.0/LuluPet.zip", { headers: { Range: "bytes=5000-" } }),
    req("/dl/nope.zip"), req("/dl/"), req("/dl/latest.json", { method: "POST", body: "x" }), req("/dl/latest.json", { method: "HEAD" })];
  for (const r of reqs) assert.equal((await handleDownload(r, b)).headers.get("x-lulu-mirror"), "1", `${r.method} ${new URL(r.url).pathname}`);
  assert.equal((await handleDownload(req("/dl/latest.json"), undefined)).headers.get("x-lulu-mirror"), "1", "no bucket binding");
});
