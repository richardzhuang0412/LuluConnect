// The public copy's /download and /help are searchable (scripts/lib/web_seo.py, run by deploy_web_public.sh only);
// the sources in web/ and the app page stay noindex (a pair's own private copy must not be indexed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NOINDEX = '<meta name="robots" content="noindex, nofollow">';

test("seo: sources stay noindex; the public deploy opens only /download and /help", () => {
  for (const f of ["index.html", "download.html", "en/download.html", "help.html", "en/help.html"]) assert.ok(readFileSync(join(root, "web", f), "utf8").includes(NOINDEX), `web/${f} is noindex`);
  assert.match(readFileSync(join(root, "web", "robots.txt"), "utf8"), /Disallow: \/\s*$/);
  const dir = mkdtempSync(join(tmpdir(), "lulu-seo-"));
  try {
    for (const f of ["index.html", "download.html", "en/download.html", "help.html", "en/help.html", "robots.txt"]) cpSync(join(root, "web", f), join(dir, f));
    execFileSync("python3", [join(root, "scripts/lib/web_seo.py"), dir, "https://app.example.test"]);
    const dl = readFileSync(join(dir, "download.html"), "utf8"), help = readFileSync(join(dir, "help.html"), "utf8");
    for (const [html, path] of [[dl, "/download"], [help, "/help"]]) {
      assert.ok(!html.includes("noindex"), `${path} indexable`);
      assert.ok(html.includes('<meta name="robots" content="index, follow">'));
      assert.ok(html.includes(`<link rel="canonical" href="https://app.example.test${path}">`));
      assert.match(html, /<title>噜噜桌宠[^<]*<\/title>/);
      assert.match(html, /<meta name="description" content="噜噜桌宠（LuluPet）[^"]+">/);
    }
    const en = readFileSync(join(dir, "en/download.html"), "utf8");
    assert.ok(en.includes('<meta name="robots" content="index, follow">'));
    assert.ok(en.includes('<link rel="canonical" href="https://app.example.test/en/download">'));
    assert.match(en, /<title>Download LuluPet[^<]*<\/title>/);
    // the two languages point at each other (hreflang), both pages listing both
    for (const html of [dl, en]) {
      for (const [lang, path] of [["zh-CN", "/download"], ["en", "/en/download"], ["x-default", "/download"]]) {
        assert.ok(html.includes(`<link rel="alternate" hreflang="${lang}" href="https://app.example.test${path}">`), `${lang} ${path}`);
      }
    }
    const enHelp = readFileSync(join(dir, "en/help.html"), "utf8");
    assert.ok(enHelp.includes('<meta name="robots" content="index, follow">'));
    assert.ok(enHelp.includes('<link rel="canonical" href="https://app.example.test/en/help">'));
    assert.match(enHelp, /<title>LuluPet Help[^<]*<\/title>/);
    for (const html of [help, enHelp]) {
      for (const [lang, path] of [["zh-CN", "/help"], ["en", "/en/help"], ["x-default", "/help"]]) {
        assert.ok(html.includes(`<link rel="alternate" hreflang="${lang}" href="https://app.example.test${path}">`), `${lang} ${path}`);
      }
    }
    assert.ok(readFileSync(join(dir, "index.html"), "utf8").includes(NOINDEX), "the app page stays noindex");
    const robots = readFileSync(join(dir, "robots.txt"), "utf8");
    assert.match(robots, /Allow: \/download\n/); assert.match(robots, /Allow: \/help\n/); assert.match(robots, /Disallow: \/\n/);
    assert.match(robots, /Allow: \/en\/download\n/); assert.match(robots, /Allow: \/en\/help\n/);
    assert.match(robots, /Sitemap: https:\/\/app\.example\.test\/sitemap\.xml/);
    const map = readFileSync(join(dir, "sitemap.xml"), "utf8");
    assert.ok(map.includes("<loc>https://app.example.test/download</loc>") && map.includes("<loc>https://app.example.test/help</loc>"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const deploy = readFileSync(join(root, "scripts/deploy_web_public.sh"), "utf8");
  assert.match(deploy, /web_seo\.py/); assert.match(deploy, /! X-Robots-Tag/);
});

test("seo: the English download page ships only once English is released", () => {
  const dir = mkdtempSync(join(tmpdir(), "lulu-en-gate-"));
  try {
    for (const released of [false, true]) {
      // a small web/ with the flag set either way, staged and rewritten as a public deploy does
      const repo = join(dir, String(released)), out = join(repo, "out");
      for (const f of ["index.html", "download.html", "en/download.html", "help.html", "en/help.html", "robots.txt", "js/core/i18n.js"]) cpSync(join(root, "web", f), join(repo, "web", f));
      const flag = join(repo, "web/js/core/i18n.js"), src = readFileSync(flag, "utf8");
      assert.match(src, /^export const ENGLISH_RELEASED = (true|false);/m);
      writeFileSync(flag, src.replace(/^export const ENGLISH_RELEASED = \w+;/m, `export const ENGLISH_RELEASED = ${released};`));
      execFileSync("bash", ["-c", 'source "$1/scripts/lib/web_build.sh" && web_stage out 0.0.0', "_", root], { cwd: repo, stdio: "pipe" });
      execFileSync("python3", [join(root, "scripts/lib/web_seo.py"), out, "https://app.example.test"]);
      assert.equal(existsSync(join(out, "en")), released);
      for (const f of ["download.html", "help.html", "robots.txt", "sitemap.xml"]) {
        const text = readFileSync(join(out, f), "utf8");
        if (!released) assert.ok(!/en\/download|en\/help|hreflang|>English</.test(text), `${f} says nothing about the English pages`);
        else assert.match(text, f === "help.html" ? /en\/help/ : /en\/download/, f);
      }
      assert.match(readFileSync(join(out, "download.html"), "utf8"), /<a href="help\.html#install">[^<]*<\/a>/, "the other links stay");
      // a link the gate does not take out stops the build while English is unreleased
      const page = join(repo, "web/download.html"), html = readFileSync(page, "utf8");
      for (const link of ["href='en/download.html'", 'href="/en/download.html"', "href='en/help.html'"]) {
        writeFileSync(page, html.replace("</body>", `<a ${link}>English</a>\n</body>`));
        const r = spawnSync("bash", ["-c", 'source "$1/scripts/lib/web_build.sh" && web_stage out2 0.0.0', "_", root], { cwd: repo, encoding: "utf8" });
        assert.equal(r.status === 0, released, link);
        if (!released) assert.match(r.stderr, /English is not released/);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("seo: every app bundle takes the English download page out through the same gate", () => {
  for (const f of ["scripts/ios_bundle_web.sh", "scripts/windows_installers.sh", "scripts/linux_installers.sh", "android/app/build.gradle.kts"]) {
    assert.match(readFileSync(join(root, f), "utf8"), /(?=.*scripts\/lib\/web_build\.sh).*web_english_gate/, f);
  }
});
