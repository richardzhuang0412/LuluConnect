// scripts/deploy_web_public.sh --dry-run (stages + bundles the site and prints the generated wrangler.json; deploys nothing)
// under `set -u`: the download-mirror switches LULU_WEB_DL_BUCKET / LULU_WEB_NO_DOWNLOADS, and the config generator itself.
// The dry run needs esbuild and wrangler from relay/node_modules (cd relay && npm ci); skipped without them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");
const skip = (!existsSync(join(REPO, "relay/node_modules/esbuild")) || !existsSync(join(REPO, "relay/node_modules/.bin/wrangler"))) && "relay/node_modules missing (cd relay && npm ci)";

function dryRun(env = {}) {
  const r = spawnSync("bash", [join(REPO, "scripts/deploy_web_public.sh"), "--dry-run"], {
    cwd: REPO, encoding: "utf8", timeout: 120_000,
    env: { ...process.env, LULU_WEB_SKIP_TESTS: "1", WRANGLER_SEND_METRICS: "false", CI: "1", ...env },
  });
  const m = /--- wrangler\.json\n([\s\S]*?)\n==> /.exec(r.stdout);
  return { r, cfg: m ? JSON.parse(m[1]) : null };
}

test("deploy dry-run (set -u): default → Worker + R2 binding DL → lulupet-downloads, only /dl* runs the Worker", { skip }, () => {
  const { r, cfg } = dryRun();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(cfg, r.stdout);
  assert.equal(cfg.main, "./worker/index.mjs");
  assert.deepEqual(cfg.r2_buckets, [{ binding: "DL", bucket_name: "lulupet-downloads" }]);
  assert.deepEqual(cfg.assets.run_worker_first, ["/dl", "/dl/*"]);
  assert.equal(cfg.assets.binding, "ASSETS");
  assert.equal(cfg.observability.enabled, false);
});

test("deploy dry-run: LULU_WEB_DL_BUCKET renames the bucket; LULU_WEB_NO_DOWNLOADS=1 → static assets only; a bad name is refused", { skip }, () => {
  assert.equal(dryRun({ LULU_WEB_DL_BUCKET: "my-dl" }).cfg.r2_buckets[0].bucket_name, "my-dl");
  const none = dryRun({ LULU_WEB_NO_DOWNLOADS: "1" });
  assert.equal(none.r.status, 0, none.r.stdout + none.r.stderr);
  assert.equal(none.cfg.main, undefined);
  assert.equal(none.cfg.r2_buckets, undefined);
  assert.equal(none.cfg.assets.run_worker_first, undefined);
  const bad = dryRun({ LULU_WEB_DL_BUCKET: "Bad_Name" });
  assert.notEqual(bad.r.status, 0);
  assert.match(bad.r.stderr, /LULU_WEB_DL_BUCKET looks wrong/);
});

test("wrangler config generator: bucket empty → no Worker code; live mode adds the custom domain", () => {
  const dir = mkdtempSync(join(tmpdir(), "lulu-wcfg-"));
  try {
    const gen = (mode, bucket) => {
      const out = join(dir, `${mode}-${bucket || "none"}.json`);
      const r = spawnSync("python3", [join(REPO, "scripts/lib/web_wrangler_config.py"), out, "lulupet-web", "app.example.test", mode, bucket], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(readFileSync(out, "utf8"));
    };
    assert.equal(gen("live", "").main, undefined);
    assert.deepEqual(gen("live", "lulupet-downloads").routes, [{ pattern: "app.example.test", custom_domain: true }]);
    assert.equal(gen("preview", "lulupet-downloads").routes, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
