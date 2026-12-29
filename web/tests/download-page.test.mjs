// The download page (web/download.html + js/download-page.js): platform detection, latest.json parsing and the
// mirror-or-fallback links, plus what the static page must say (the exact install steps of the README, no GitHub in the
// visible text, nothing from outside our own origin). Rendering at phone / desktop widths: tools/e2e_download_page.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { macHasIntel, detectPlatform, parseLatest, assetLink, fmtSize, loadLatest, FALLBACK_BASE, versionedName, savedNames } from "../js/download-page.js";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(repo, p), "utf8");
const html = read("web/download.html");
const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ");

const UA = {
  win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  winArm: "Mozilla/5.0 (Windows NT 10.0; ARM64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  linuxArm: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  chromeos: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
};

test("download page: detects the system and the CPU", () => {
  assert.deepEqual(detectPlatform({ ua: UA.win }), { os: "win", arch: "x64" });
  assert.deepEqual(detectPlatform({ ua: UA.winArm }), { os: "win", arch: "arm64" });
  assert.deepEqual(detectPlatform({ ua: UA.win, cpu: "arm" }), { os: "win", arch: "arm64" }, "Windows on ARM hides it in the UA: the client hint says arm");
  assert.deepEqual(detectPlatform({ ua: UA.win, cpu: "x86" }), { os: "win", arch: "x64" });
  assert.equal(detectPlatform({ ua: UA.mac, platform: "macOS" }).os, "mac");
  assert.equal(detectPlatform({ ua: UA.iphone }).os, "ios");
  assert.equal(detectPlatform({ ua: UA.mac, maxTouchPoints: 5 }).os, "ios", "an iPad in desktop mode");
  assert.equal(detectPlatform({ ua: UA.android }).os, "android", "Android before Linux");
  assert.deepEqual(detectPlatform({ ua: UA.linux }), { os: "linux", arch: "x64" });
  assert.deepEqual(detectPlatform({ ua: UA.linuxArm }), { os: "linux", arch: "arm64" });
  assert.equal(detectPlatform({ ua: UA.chromeos }).os, "other");
  assert.equal(detectPlatform({ ua: "curl/8" }).os, "other");
  assert.equal(detectPlatform({}).os, "other");
});

test("download page: latest.json is validated; unusable manifests are null", () => {
  const good = { version: "0.34.0", date: "2026-12-15T10:00:00Z", items: ["a", 3, "b"], assets: { "LuluPet.zip": { size: 236000000, sha256: "ab" }, "../evil": { size: 1 }, "x.sig": "no" } };
  const p = parseLatest(good);
  assert.equal(p.version, "0.34.0");
  assert.equal(p.date, "2026-12-15");
  assert.deepEqual(p.items, ["a", "b"]);
  assert.deepEqual(Object.keys(p.assets), ["LuluPet.zip"], "path tricks and non-objects are dropped");
  for (const bad of [null, [], "x", {}, { version: "1.2", assets: {} }, { version: "0.34.0" }, { version: "0.34.0", assets: 5 }]) assert.equal(parseLatest(bad), null);
});

test("download page: links go to our mirror when latest.json lists the file, else to the release page (slow in China)", () => {
  const latest = parseLatest({ version: "0.34.0", assets: { "LuluPet.zip": { size: 236978176 } } });
  assert.deepEqual(assetLink(latest, "LuluPet.zip"), { href: "/dl/v0.34.0/LuluPet.zip", size: 236978176, mirror: true });
  assert.equal(assetLink(latest, "LuluPet-Android.apk").href, FALLBACK_BASE + "LuluPet-Android.apk", "a file the mirror lacks falls back");
  assert.equal(assetLink(null, "LuluPet.zip").mirror, false);
  assert.equal(fmtSize(236978176), "226 MB");
  assert.equal(fmtSize(5 * 1024 * 1024), "5.0 MB");
  assert.equal(fmtSize(null), "");
});

test("download page: loadLatest → null on 404, bad JSON, network error and timeout; the manifest otherwise", async () => {
  const ok = { ok: true, json: async () => ({ version: "1.0.0", assets: {} }) };
  assert.equal((await loadLatest(async () => ok)).version, "1.0.0");
  assert.equal(await loadLatest(async () => ({ ok: false, status: 404 })), null);
  assert.equal(await loadLatest(async () => ({ ok: true, json: async () => { throw new Error("bad json"); } })), null);
  assert.equal(await loadLatest(async () => { throw new TypeError("network"); }), null);
  const t0 = Date.now();
  const hang = (_u, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(new Error("aborted"))));
  assert.equal(await loadLatest(hang, 50), null, "a hanging request is given up");
  assert.ok(Date.now() - t0 < 2000);
});

test("download page: the visible text is Chinese, never says GitHub, and loads nothing from outside", () => {
  assert.ok(!/github/i.test(text), "no GitHub in the visible text");
  assert.ok(!/https?:\/\/(?!app\.richzlulupet)/.test(html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "")), "no external URL in the page");
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'/);
  assert.ok(!/<style|style="|\son[a-z]+="|<link[^>]+(fonts|cdn)/i.test(html), "no inline styles / handlers / font links (CSP, China)");
  assert.ok(!/@import|url\(["']?https?:/.test(read("web/css/download.css")), "the css loads nothing external");
});

test("download page: carries every step the guides promise (Windows, Mac as in the README, Linux, Android, iPhone, keeping data)", () => {
  for (const s of ["Windows 已保护你的电脑", "更多信息", "仍要运行", "拖进「应用程序」", "系统设置 → 隐私与安全性", "仍要打开", "点「完成」",
    "sudo apt install", "sudo dnf install", "chmod +x", ".AppImage", "允许「安装未知应用」", "暂不支持", "网页版", "配对和聊天记录都会保留", "Apple 芯片", "Intel"]) {
    assert.ok(text.includes(s) || html.includes(s), `page says: ${s}`);
  }
  // The Mac wording and the quarantine command are the README's.
  const readme = read("README.md");
  const mac = readme.slice(readme.indexOf("## Mac 安装"), readme.indexOf("## Windows 安装"));
  const cmd = "xattr -dr com.apple.quarantine /Applications/LuluPet.app";
  assert.ok(mac.includes(cmd) && html.includes(cmd));
  for (const s of ["仍要打开", "隐私与安全性", "完成", "右键点 LuluPet → 打开"]) assert.ok(mac.includes(s) && html.includes(s), s);
  // every button names a file that release.sh publishes under a fixed name
  const names = new Set([...html.matchAll(/data-asset="([^"]+)"/g)].map((m) => m[1].replace("{arch}", "x64")));
  assert.deepEqual([...names].sort(), ["LuluPet-Android.apk", "LuluPet-Linux-x64.AppImage", "LuluPet-Linux-x64.deb", "LuluPet-Linux-x64.rpm", "LuluPet-Windows-Setup-x64.exe", "LuluPet.zip"]);
  // …and each of those has a versioned copy (so the mirror holds it), per scripts/release_versioned_names.sh
  for (const n of names) {
    const v = execFileSync("bash", ["-c", 'source scripts/release_versioned_names.sh; versioned_name 1.0.0 "$1"', "_", n], { cwd: repo, encoding: "utf8" });
    assert.match(v, /^LuluPet-v1\.0\.0-/, n);
  }
});

test("download page: bundled into the public deploy (hashed script and css, ships next to index.html)", async () => {
  const { buildWebDir } = await import("../../tools/web_build_dir.mjs");
  const dir = mkdtempSync(join(tmpdir(), "lulupet-dlpage-"));
  try {
    await buildWebDir(join(dir, "site"), { version: "0.0.0" });
    const out = readFileSync(join(dir, "site/download.html"), "utf8");
    assert.match(out, /<script type="module" src="build\/download-page\.[A-Za-z0-9]+\.js"><\/script>/);
    assert.match(out, /<link rel="stylesheet" href="build\/download\.[a-f0-9]+\.css">/);
    assert.ok(readdirSync(join(dir, "site/build")).some((f) => /^download-page\./.test(f)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("download page: versionedName matches release_versioned_names.sh and the Worker; commands follow the saved name", async () => {
  const names = ["LuluPet.zip", "LuluPet-Windows-Setup-x64.exe", "LuluPet-Windows-Setup-arm64.exe", "LuluPet-Linux-x64.deb", "LuluPet-Linux-arm64.rpm", "LuluPet-Linux-x64.AppImage", "LuluPet-Android.apk"];
  const { downloadName } = await import("../../web-worker/dl.mjs");
  for (const n of names) {
    const bash = execFileSync("bash", ["-c", 'source scripts/release_versioned_names.sh; versioned_name 1.2.3 "$1"', "_", n], { cwd: repo, encoding: "utf8" }).trim();
    assert.equal(versionedName("1.2.3", n), bash, n);
    assert.equal(downloadName(`v1.2.3/${n}`), bash, `Worker: ${n}`);
  }
  const latest = parseLatest({ version: "1.2.3", assets: { "LuluPet-Linux-x64.deb": { size: 1 } } });
  assert.equal(savedNames(latest, "sudo apt install ./LuluPet-Linux-x64.deb"), "sudo apt install ./LuluPet-v1.2.3-Linux-x64.deb");
  assert.equal(savedNames(null, "sudo apt install ./LuluPet-Linux-x64.deb"), "sudo apt install ./LuluPet-Linux-x64.deb", "release page: the fixed name");
  assert.equal(savedNames(latest, "sudo dnf install ./LuluPet-Linux-x64.rpm"), "sudo dnf install ./LuluPet-Linux-x64.rpm", "a file the mirror lacks is the GitHub one");
});

test("download page: Intel is promised only when latest.json.macArchs lists x86_64 (the live release may still be arm64-only)", () => {
  const mk = (extra) => parseLatest({ version: "0.34.0", assets: { "LuluPet.zip": { size: 1 } }, ...extra });
  assert.equal(macHasIntel(mk({ macArchs: ["arm64", "x86_64"] })), true);
  assert.equal(macHasIntel(mk({ macArchs: ["arm64"] })), false);
  assert.equal(macHasIntel(mk({})), false, "an old latest.json without the field");
  assert.equal(macHasIntel(mk({ macArchs: "x86_64" })), false);
  assert.equal(macHasIntel(null), false, "no manifest (GitHub fallback)");
  assert.match(html, /<p[^>]*data-mac-intel hidden>/, "the Intel wording starts hidden");
  assert.match(html, /<p[^>]*data-mac-arm-only>[^<]*<b>Apple 芯片（M1 及以后）<\/b>[^]*?Intel 的 Mac 暂时没有安装包/, "the Apple-silicon-only wording is the default");
});

test("download page (English): the same installer links, systems and steps as the Chinese one, and a link both ways", () => {
  const en = read("web/en/download.html");
  const all = (s, re) => [...s.matchAll(re)].map((m) => m[1]);
  for (const attr of ["data-asset", "data-plat", "data-fname", "data-cmd", "data-arch-set", "data-copy"]) {
    const re = new RegExp(`${attr}="([^"]+)"`, "g");
    assert.deepEqual(all(en, re), all(html, re), attr);
  }
  assert.equal(all(en, /<li class="(step)">/g).length, all(html, /<li class="(step)">/g).length);
  assert.match(en, /<html lang="en">/);
  assert.match(en, /src="\.\.\/js\/download-page\.js"/);
  assert.match(html, /<a href="en\/download\.html" hreflang="en" lang="en">English<\/a>/);
  assert.match(en, /<a href="\.\.\/download\.html" hreflang="zh-CN" lang="zh-CN">中文<\/a>/);
  // Chinese only where it names something on screen that is Chinese: the language link, the installer button, the app
  const rest = en.replace(/<[^>]+lang="zh-CN"[^>]*>[^<]*<\/\w+>/g, "");
  assert.ok(!/\p{Script=Han}/u.test(rest), "no other Chinese");
  assert.ok(!/github/i.test(en.replace(/<[^>]+>/g, " ")));
  assert.match(en, /<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'/);
  assert.ok(!/<style|style="|\son[a-z]+="/i.test(en));
});
