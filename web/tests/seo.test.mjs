// The public copy's /download and /help are searchable (scripts/lib/web_seo.py, run by deploy_web_public.sh only);
// the sources in web/ and the app page stay noindex (a pair's own private copy must not be indexed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, cpSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NOINDEX = '<meta name="robots" content="noindex, nofollow">';

test("seo: sources stay noindex; the public deploy opens only /download and /help", () => {
  for (const f of ["index.html", "download.html", "help.html"]) assert.ok(readFileSync(join(root, "web", f), "utf8").includes(NOINDEX), `web/${f} is noindex`);
  assert.match(readFileSync(join(root, "web", "robots.txt"), "utf8"), /Disallow: \/\s*$/);
  const dir = mkdtempSync(join(tmpdir(), "lulu-seo-"));
  try {
    for (const f of ["index.html", "download.html", "help.html", "robots.txt"]) cpSync(join(root, "web", f), join(dir, f));
    execFileSync("python3", [join(root, "scripts/lib/web_seo.py"), dir, "https://app.example.test"]);
    const dl = readFileSync(join(dir, "download.html"), "utf8"), help = readFileSync(join(dir, "help.html"), "utf8");
    for (const [html, path] of [[dl, "/download"], [help, "/help"]]) {
      assert.ok(!html.includes("noindex"), `${path} indexable`);
      assert.ok(html.includes('<meta name="robots" content="index, follow">'));
      assert.ok(html.includes(`<link rel="canonical" href="https://app.example.test${path}">`));
      assert.match(html, /<title>噜噜桌宠[^<]*<\/title>/);
      assert.match(html, /<meta name="description" content="噜噜桌宠（LuluPet）[^"]+">/);
    }
    assert.ok(readFileSync(join(dir, "index.html"), "utf8").includes(NOINDEX), "the app page stays noindex");
    const robots = readFileSync(join(dir, "robots.txt"), "utf8");
    assert.match(robots, /Allow: \/download\n/); assert.match(robots, /Allow: \/help\n/); assert.match(robots, /Disallow: \/\n/);
    assert.match(robots, /Sitemap: https:\/\/app\.example\.test\/sitemap\.xml/);
    const map = readFileSync(join(dir, "sitemap.xml"), "utf8");
    assert.ok(map.includes("<loc>https://app.example.test/download</loc>") && map.includes("<loc>https://app.example.test/help</loc>"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const deploy = readFileSync(join(root, "scripts/deploy_web_public.sh"), "utf8");
  assert.match(deploy, /web_seo\.py/); assert.match(deploy, /! X-Robots-Tag/);
});
