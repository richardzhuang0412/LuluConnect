// The deployed web is bundled (scripts/lib/web_bundle.mjs via web_build.sh web_bundle): one hashed JS file per page,
// hashed CSS, sw.js told which build/ files exist, build/ served immutable. Skipped without esbuild (relay/node_modules
// or LULU_ESBUILD).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(repo, p), "utf8");
const hasEsbuild = (() => { try { createRequire(join(repo, "relay/package.json")).resolve(process.env.LULU_ESBUILD || "esbuild"); return true; } catch { return false; } })();

test("bundle: both deploys bundle after staging, and serve build/ immutable", () => {
  const pub = read("scripts/deploy_web_public.sh"), own = read("scripts/deploy_web.sh");
  assert.ok(pub.indexOf('web_bundle "$STAGE/public"') > pub.indexOf("PUBLIC_SITE = true"), "public: bundle after the site.js rewrite");
  assert.ok(own.indexOf('web_bundle "$STAGE/public"') > own.indexOf('web_stage "$STAGE/public"'));
  assert.match(pub, /echo "\/build\/\*"\n\s+echo " {2}! Cache-Control"\n\s+echo " {2}Cache-Control: \$WEB_CACHE_HASHED"/);
  assert.match(own, /"source": "\/build\/\*\*", "headers": \[\{"key": "Cache-Control", "value": cache_hashed\}\]/);
  // the source sw.js has an empty list for the bundler to fill
  assert.match(read("web/sw.js"), /^const BUILD_FILES = \[\];$/m);
});

test("bundle: a staged copy becomes one hashed bundle per page; import.meta.url keeps each module's meaning", { skip: !hasEsbuild && "no esbuild" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "lulupet-bundle-"));
  try {
    execFileSync("bash", ["-c", 'source scripts/lib/web_build.sh && web_stage "$1" 0.0.0', "_", dir], { cwd: repo, stdio: "pipe" });
    const { bundle } = await import("../../scripts/lib/web_bundle.mjs");
    await bundle(dir);
    const built = readdirSync(join(dir, "build"));
    for (const h of ["index.html", "help.html", "download.html"]) {
      const html = readFileSync(join(dir, h), "utf8");
      const scripts = [...html.matchAll(/<script type="module" src="([^"]+)">/g)].map((m) => m[1]);
      assert.equal(scripts.length, 1, h);
      assert.match(scripts[0], /^build\/[\w-]+\.[A-Z0-9]{8}\.js$/, h);
      for (const [, href] of html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)) assert.match(href, /^build\/\w+\.[0-9a-f]{10}\.css$/, h);
      for (const [, ref] of html.matchAll(/ (?:src|href)="([^"#:]+\.\w+)"/g)) {
        assert.ok(existsSync(join(dir, ref)), `${h}: ${ref} exists`);
        assert.ok(ref.startsWith("build/") || ref === "manifest.webmanifest" || ref === "js/boot.js" || /^(help|(en\/)?download)\.html$/.test(ref), `${h}: ${ref} is hashed`);
      }
    }
    const app = readFileSync(join(dir, readFileSync(join(dir, "index.html"), "utf8").match(/src="(build\/app\.[^"]+)"/)[1]), "utf8");
    // module-relative URLs: the module's own path against the site root (the bundle sits one level down) …
    assert.match(app, /new URL\("js\/ui\/notify\.js",new URL\("\.\.\/",import\.meta\.url\)\)/);
    // … except hashed copies, which sit next to the bundle
    assert.match(app, /new Worker\(new URL\("tick-worker\.[0-9a-f]{10}\.js",import\.meta\.url\)\)/);
    assert.match(app, /new URL\("world\.[0-9a-f]{10}\.css",import\.meta\.url\)/);
    assert.doesNotMatch(app, /"css\/\w+\.css"/, "page-relative css literals point at build/");
    assert.match(app, /"build\/lounge\.[0-9a-f]{10}\.css"/);
    const sw = readFileSync(join(dir, "sw.js"), "utf8");
    const files = JSON.parse(sw.match(/^const BUILD_FILES = (\[.*\]);$/m)[1]);
    assert.deepEqual(files, [...built].sort());
    for (const f of sw.match(/const SHELL_FILES = \[([^\]]*)\]/)[1].match(/"[^"]+"/g).map((s) => JSON.parse(s))) {
      assert.ok(f === "./" || existsSync(join(dir, f)), `sw pre-caches ${f}`);
      if (f !== "js/boot.js") assert.doesNotMatch(f, /^(css|js)\//, `sw pre-caches the hashed ${f}`);   // boot.js: unhashed on purpose
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
