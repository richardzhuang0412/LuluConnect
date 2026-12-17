// /dl/<path>: the China-reachable download mirror (docs/download-mirror.md). Serves release files straight from the R2
// bucket bound as DL (GET / HEAD only), with Range (resumable downloads over bad networks), ETag / If-None-Match /
// If-Range, a correct Content-Type / Content-Length / Content-Disposition, immutable caching for versioned paths
// (v<ver>/…) and a short cache for the two small index files. Pure: `handleDownload(request, bucket)` only needs the
// four R2 bucket methods it calls (head / get), so web/tests/dl-worker.test.mjs runs it against a fake bucket and
// against real Miniflare R2 (wrangler dev --local).
//
// Layout in the bucket: v<ver>/<asset file name>  (fixed names, .sig, versioned copies), latest.json, index.json.
// An empty / missing bucket (or no binding at all) is just 404: the download page and the updaters fall back to GitHub.

const TYPES = {
  zip: "application/zip",
  exe: "application/octet-stream",
  deb: "application/vnd.debian.binary-package",
  rpm: "application/x-rpm",
  appimage: "application/octet-stream",
  apk: "application/vnd.android.package-archive",
  sig: "text/plain; charset=utf-8",
  json: "application/json; charset=utf-8",
};
/** Shown in the browser instead of downloaded. */
const INLINE = new Set(["sig", "json"]);
const SHORT_CACHE = "public, max-age=60";
const IMMUTABLE = "public, max-age=31536000, immutable";
const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/** "/dl/v0.34.0/LuluPet.zip" → "v0.34.0/LuluPet.zip"; anything unsafe (.., empty, odd characters, a bare /dl/) → null. */
export function objectKey(pathname) {
  if (!pathname.startsWith("/dl/")) return null;
  let key;
  try { key = decodeURIComponent(pathname.slice(4)); } catch { return null; }
  if (!SAFE_PATH.test(key) || key.split("/").some((p) => p === "." || p === "..")) return null;
  return key;
}

const extOf = (key) => {
  const base = key.slice(key.lastIndexOf("/") + 1);
  const i = base.lastIndexOf(".");
  return i < 0 ? "" : base.slice(i + 1).toLowerCase();
};

/** Versioned paths never change content; the index files (and anything else at the top level) are revalidated soon. */
export const cacheControlFor = (key) => (/^v\d+\.\d+\.\d+\//.test(key) ? IMMUTABLE : SHORT_CACHE);

/**
 * One `Range: bytes=…` header against a size. → {offset, length} | "none" (no / unusable header: serve the whole file;
 * multi-range, units other than bytes) | "unsatisfiable" (416).
 */
export function parseRange(header, size) {
  if (!header) return "none";
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return "none";
  const [, a, b] = m;
  if (a === "" && b === "") return "none";
  if (size === 0) return "unsatisfiable";   // nothing to range over (also keeps "bytes=-5" on an empty file from becoming 0--1)
  let start, end;
  if (a === "") {                       // suffix: the last n bytes
    const n = Number(b);
    if (n === 0) return "unsatisfiable";
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(a);
    end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
    if (start >= size || (b !== "" && Number(b) < start)) return "unsatisfiable";
  }
  return { offset: start, length: end - start + 1 };
}

/**
 * The name a download is saved under: the objects are stored under their fixed names (v<ver>/LuluPet.zip …, which the
 * updaters need), and people get the versioned name (LuluPet-v<ver>-Mac.zip …; scripts/release_versioned_names.sh) taken
 * from the path. Only that fixed whitelist of names is ever rewritten; anything else keeps its own name.
 */
export function downloadName(key) {
  const m = /^v(\d+\.\d+\.\d+)\/(.+)$/.exec(key);
  const base = key.slice(key.lastIndexOf("/") + 1);
  if (!m) return base;
  const ver = m[1];
  if (base === "LuluPet.zip") return `LuluPet-v${ver}-Mac.zip`;
  if (base === "LuluPet-Android.apk") return `LuluPet-v${ver}-Android.apk`;
  if (/^LuluPet-Windows-Setup-(x64|arm64)\.exe$/.test(base) || /^LuluPet-Linux-(x64|arm64)\.(deb|rpm|AppImage)$/.test(base)) return `LuluPet-v${ver}-${base.slice("LuluPet-".length)}`;
  return base;
}

function headersFor(key, obj) {
  const ext = extOf(key);
  const h = new Headers();
  h.set("Content-Type", TYPES[ext] ?? "application/octet-stream");
  h.set("Accept-Ranges", "bytes");
  h.set("Cache-Control", cacheControlFor(key));
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Robots-Tag", "noindex, nofollow");
  h.set("Referrer-Policy", "no-referrer");
  if (obj.httpEtag) h.set("ETag", obj.httpEtag);
  if (obj.uploaded) h.set("Last-Modified", new Date(obj.uploaded).toUTCString());
  if (!INLINE.has(ext)) {
    const name = downloadName(key);
    h.set("Content-Disposition", `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  return h;
}

const notFound = () => new Response("not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

/** Every /dl response carries this, 404s included: scripts/release_mirror.sh uses it to tell "the Worker answered, the bucket
 * has nothing" from "no Worker with /dl/ is deployed" (the static assets' own 404). */
export const MARKER_HEADER = "X-Lulu-Mirror";

/** @param {Request} request @param {{head: Function, get: Function} | undefined} bucket */
export async function handleDownload(request, bucket) {
  const res = await respond(request, bucket);
  res.headers.set(MARKER_HEADER, "1");
  return res;
}

async function respond(request, bucket) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  }
  const key = objectKey(new URL(request.url).pathname);
  if (!key || !bucket) return notFound();
  const meta = await bucket.head(key);
  if (!meta) return notFound();

  const headers = headersFor(key, meta);
  const etag = meta.httpEtag;
  const inm = request.headers.get("If-None-Match");
  if (inm && etag && inm.split(",").some((t) => t.trim() === etag || t.trim() === "*" || t.trim() === `W/${etag}`)) {
    headers.delete("Content-Type"); headers.delete("Content-Disposition");
    return new Response(null, { status: 304, headers });
  }

  // Range is honoured unless If-Range names a different version of the file than the client has.
  const ifRange = request.headers.get("If-Range");
  const rangeOk = !ifRange || (etag && ifRange.trim() === etag);
  const range = rangeOk ? parseRange(request.headers.get("Range"), meta.size) : "none";
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${meta.size}`);
    headers.set("Cache-Control", "no-store");   // an error answer must never be cached under an immutable path
    headers.delete("Content-Disposition");
    return new Response(null, { status: 416, headers });
  }
  const partial = range !== "none";
  const length = partial ? range.length : meta.size;
  headers.set("Content-Length", String(length));
  if (partial) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${meta.size}`);
  const status = partial ? 206 : 200;
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const obj = await bucket.get(key, partial ? { range: { offset: range.offset, length: range.length } } : undefined);
  if (!obj) return notFound();   // deleted between head and get (a prune): the client retries / falls back
  return new Response(obj.body, { status, headers });
}
