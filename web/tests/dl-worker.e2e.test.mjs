// The deployed shape of the download mirror, run locally: the REAL wrangler config that scripts/deploy_web_public.sh
// writes (scripts/lib/web_wrangler_config.py), the bundled site as static assets, web-worker/ as the Worker, and a
// Miniflare R2 bucket (`wrangler dev --local`; no account, nothing deployed, no network). Checks that /dl/* comes from R2
// with Range / HEAD / 404, that an EMPTY bucket gives 404 (and the download page still loads), and that the page and the
// rest of the site are still served by the assets. Skipped when wrangler is not installed (cd relay && npm ci).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWebDir } from "../../tools/web_build_dir.mjs";
import { freePort } from "./net.helpers.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WRANGLER = join(REPO, "relay/node_modules/.bin/wrangler");
const skip = !existsSync(WRANGLER) && "wrangler not installed (cd relay && npm ci)";
const tmp = mkdtempSync(join(tmpdir(), "lulu-dl-e2e-"));
const persist = join(tmp, "state");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", XDG_CONFIG_HOME: join(tmp, "xdg"), CI: "1", NO_COLOR: "1" };
let proc = null, base = "";
const BODY = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

function put(key, file, extra = []) {
  execFileSync(WRANGLER, ["r2", "object", "put", `lulupet-downloads/${key}`, "--file", file, "--local", "--persist-to", persist, ...extra],
    { cwd: tmp, env, stdio: "pipe" });
}

before(async () => {
  if (skip) return;
  await buildWebDir(join(tmp, "public"), { version: "9.9.9" });
  mkdirSync(join(tmp, "worker"));
  cpSync(join(REPO, "web-worker"), join(tmp, "worker"), { recursive: true });
  execFileSync("python3", [join(REPO, "scripts/lib/web_wrangler_config.py"), join(tmp, "wrangler.json"), "lulupet-web", "app.example.test", "preview", "lulupet-downloads"]);
  const port = await freePort();
  proc = spawn(WRANGLER, ["dev", "--local", "-c", join(tmp, "wrangler.json"), "--ip", "127.0.0.1", "--port", String(port),
    "--inspector-port", String(await freePort()), "--persist-to", persist], { cwd: tmp, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout.on("data", (d) => { out += d; });
  proc.stderr.on("data", (d) => { out += d; });
  base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  for (;;) {
    try { if ((await fetch(base + "/version.json")).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline || proc.exitCode !== null) throw new Error(`wrangler dev did not start: ${out.slice(-600)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
});
after(() => { if (proc) proc.kill("SIGTERM"); rmSync(tmp, { recursive: true, force: true }); });

test("dl e2e: an empty bucket → /dl/* is 404, and the download page and the app are still served by the assets", { skip }, async () => {
  for (const p of ["/dl/latest.json", "/dl/v9.9.9/LuluPet.zip", "/dl/", "/dl"]) assert.equal((await fetch(base + p)).status, 404, p);
  const page = await fetch(base + "/download");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /下载噜噜桌宠/);
  assert.equal((await fetch(base + "/")).status, 200);
  assert.equal((await fetch(base + "/help")).status, 200);
});

test("dl e2e: files in R2 are served with Range, HEAD, ETag and the right headers", { skip }, async () => {
  const f = join(tmp, "blob.bin"); writeFileSync(f, BODY);
  put("v9.9.9/LuluPet.zip", f);
  put("v9.9.9/LuluPet-Linux-x64.deb", f);
  const j = join(tmp, "latest.json"); writeFileSync(j, JSON.stringify({ version: "9.9.9", date: "2026-12-16", items: ["x"], assets: { "LuluPet.zip": { size: BODY.length } } }));
  put("latest.json", j);

  const res = await fetch(base + "/dl/v9.9.9/LuluPet.zip");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.equal(res.headers.get("content-length"), String(BODY.length));
  assert.match(res.headers.get("content-disposition"), /attachment; filename="LuluPet-v9\.9\.9-Mac\.zip"/);
  assert.equal(res.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.ok(res.headers.get("etag"));
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), BODY);

  const part = await fetch(base + "/dl/v9.9.9/LuluPet.zip", { headers: { Range: "bytes=1000-1999" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 1000-1999/${BODY.length}`);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), BODY.subarray(1000, 2000));
  const tail = await fetch(base + "/dl/v9.9.9/LuluPet.zip", { headers: { Range: "bytes=-100" } });
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), BODY.subarray(BODY.length - 100));
  assert.equal((await fetch(base + "/dl/v9.9.9/LuluPet.zip", { headers: { Range: "bytes=99999-" } })).status, 416);

  const head = await fetch(base + "/dl/v9.9.9/LuluPet.zip", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(BODY.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  const nm = await fetch(base + "/dl/v9.9.9/LuluPet.zip", { headers: { "If-None-Match": res.headers.get("etag") } });
  assert.equal(nm.status, 304);

  assert.equal((await fetch(base + "/dl/v9.9.9/LuluPet-Linux-x64.deb")).headers.get("content-type"), "application/vnd.debian.binary-package");
  const latest = await fetch(base + "/dl/latest.json");
  assert.equal(latest.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal((await latest.json()).version, "9.9.9");
  assert.equal((await fetch(base + "/dl/v9.9.9/nope.zip")).status, 404);
  assert.equal((await fetch(base + "/dl/v9.9.9/LuluPet.zip", { method: "POST" })).status, 405);
});
