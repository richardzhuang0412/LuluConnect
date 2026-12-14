#!/usr/bin/env node
// Bundles a staged web site in place (scripts/lib/web_build.sh web_bundle; used by deploy_web.sh and
// deploy_web_public.sh, and by tools/measure_web_load.mjs / the e2e scripts with LULU_WEB_BUILD=1).
//
//   node scripts/lib/web_bundle.mjs DIR
//
// DIR is a copy of web/ (web_stage output, site.js already rewritten for the public copy). Why: the source is ~140 ES
// modules, which the browser discovers one import at a time; across a 300 ms round trip (mainland China → Cloudflare)
// that waterfall alone took many seconds. After this:
// - each HTML entry's <script type="module"> → ONE minified ESM bundle under build/. No code splitting: the lazily
//   imported parts (极简 mode, the net layer) are small, and over a lossy far link one more file costs more than the
//   bytes (measured: same time, half the requests). They stay lazily evaluated (esbuild wraps them).
// - css/*.css and js/ui/world/world.css, and the tick worker, → content-hashed copies under build/; HTML <link>s,
//   the "css/x.css" literals in JS (pop-up / PiP windows) and sw.js's pre-cache list point at them. Icons that the
//   HTML itself shows (src= / href= "icons/…") get a hashed copy too; manifest.webmanifest, notifications and sw.js
//   keep using icons/ (unchanged names, revalidated).
// - every file under build/ carries a content hash in its name and never changes: served `immutable` (web_build.sh)
// - `import.meta.url` keeps meaning the source module's own URL (each use is rewritten to
//   new URL("<the module's path>", <site root>)), so sw.js, its scope, version.json, assets/ and icons resolve as before
// - sw.js: BUILD_FILES = the files under build/ (pre-cached on install; this build's and the previous build's are kept
//   on activate). sw.js therefore changes with every build, so browsers pick up the new service worker.
// - js/boot.js stays unhashed (index.html loads it async): it reloads once when the hashed files did not load.
// The unbundled js/ and css/ stay in DIR (nothing in index.html loads them any more; harmless and small). The Windows /
// Linux / Android shells do not use this: they serve web/ unbundled (their overrides replace single modules).
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = "build";   // root-relative output directory; bundles live one level below the root (see ROOT_EXPR)
const ROOT_EXPR = 'new URL("../", import.meta.url)';

/** esbuild: $LULU_ESBUILD (a package dir) or relay/node_modules (pinned in relay/package.json; `cd relay && npm ci`). */
function loadEsbuild() {
  const req = createRequire(join(REPO, "relay/package.json"));
  const id = process.env.LULU_ESBUILD || "esbuild";
  try { return req(id); } catch {
    throw new Error("esbuild not found: run `cd relay && npm ci` (or set LULU_ESBUILD=<esbuild package dir>)");
  }
}

const hash10 = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 10);
const toPosix = (p) => p.split(sep).join("/");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function bundle(dir) {
  dir = realpathSync(resolve(dir));   // esbuild reports real paths (macOS: /var → /private/var)
  const esbuild = loadEsbuild();
  mkdirSync(join(dir, OUT), { recursive: true });

  // 1. Content-hashed copies of the style sheets and the worker. hashed: root-relative source path → root-relative copy.
  const hashed = new Map();
  const copyHashed = (rel) => {
    const buf = readFileSync(join(dir, rel));
    const ext = posix.extname(rel);
    const base = posix.basename(rel, ext);
    const name = `${OUT}/${base}.${hash10(buf)}${ext}`;
    writeFileSync(join(dir, name), buf);
    hashed.set(rel, name);
  };
  for (const f of readdirSync(join(dir, "css")).filter((f) => f.endsWith(".css")).sort()) copyHashed(`css/${f}`);
  for (const rel of ["js/ui/world/world.css", "js/net/tick-worker.js"]) if (existsSync(join(dir, rel))) copyHashed(rel);

  // "css/x.css" literals (resolved against the page, i.e. the site root) → their hashed copy.
  const literalSwaps = [...hashed].filter(([k]) => k.startsWith("css/"));
  const swapLiterals = (text) => {
    for (const [from, to] of literalSwaps) text = text.replace(new RegExp(`(["'])${esc(from)}\\1`, "g"), `$1${to}$1`);
    return text;
  };

  // 2. Source rewrite while bundling: import.meta.url stays the module's own URL.
  const jsRoot = join(dir, "js");
  const rewrite = {
    name: "lulu-module-urls",
    setup(b) {
      // Dev harnesses (js/ui/dev) are not staged; their imports only run with ?dev=… Left as imports of the source path
      // (as seen from build/), so a copy that has them (tools/web_build_dir.mjs for the e2e scripts) still loads them.
      b.onResolve({ filter: /\/dev\// }, (a) => ({ path: "../" + toPosix(relative(dir, resolve(dirname(a.importer), a.path))), external: true }));
      b.onLoad({ filter: /\.js$/ }, (a) => {
        const rel = toPosix(relative(dir, a.path));
        let text = readFileSync(a.path, "utf8");
        if (!a.path.startsWith(jsRoot + sep)) throw new Error(`unexpected module outside js/: ${a.path}`);
        // new URL("<lit>", import.meta.url) of a hashed file → the copy next to the bundle.
        text = text.replace(/new URL\(\s*(["'])([^"']+)\1\s*,\s*import\.meta\.url\s*\)/g, (m, q, lit) => {
          const target = posix.normalize(posix.join(posix.dirname(rel), lit));
          const h = hashed.get(target);
          return h ? `new URL(${JSON.stringify(posix.basename(h))}, __LULU_BUNDLE_URL__)` : m;
        });
        // Any other use: the source module's own URL. (The bundle's own URL, above, goes in last.)
        text = text.replace(/import\.meta\.url/g, `new URL(${JSON.stringify(rel)}, ${ROOT_EXPR}).href`)
          .replace(/__LULU_BUNDLE_URL__/g, "import.meta.url");
        return { contents: swapLiterals(text), loader: "js" };
      });
    },
  };

  // 3. Entries: every <script type="module" src> of the root HTML files.
  const htmls = readdirSync(dir).filter((f) => f.endsWith(".html")).sort();
  const scriptRe = /<script type="module" src="([^"]+)"><\/script>/g;
  const entries = [...new Set(htmls.flatMap((h) => [...readFileSync(join(dir, h), "utf8").matchAll(scriptRe)].map((m) => m[1])))];
  const result = await esbuild.build({
    absWorkingDir: dir,
    entryPoints: entries.map((e) => join(dir, e)),
    bundle: true, splitting: false, format: "esm", minify: true, charset: "utf8", legalComments: "none",
    outdir: join(dir, OUT), entryNames: "[name].[hash]",
    metafile: true, logLevel: "warning", plugins: [rewrite],
  });

  // entry source → its bundle (both root-relative)
  const outs = Object.entries(result.metafile.outputs).map(([p, o]) => [toPosix(relative(dir, resolve(dir, p))), o]);
  const outOf = new Map(outs.filter(([, o]) => o.entryPoint).map(([p, o]) => [toPosix(relative(dir, resolve(dir, o.entryPoint))), p]));
  for (const e of entries) if (!outOf.has(e)) throw new Error(`no bundle for ${e}`);

  // 4. HTML: hashed style sheets, icons and the bundle.
  for (const h of htmls) {
    let html = readFileSync(join(dir, h), "utf8");
    html = html.replace(/ (src|href)="(icons\/[^"]+)"/g, (m, attr, rel) => {
      if (!existsSync(join(dir, rel))) return m;
      if (!hashed.has(rel)) copyHashed(rel);
      return ` ${attr}="${hashed.get(rel)}"`;
    });
    html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => (hashed.has(href) ? `<link rel="stylesheet" href="${hashed.get(href)}">` : m));
    html = html.replace(scriptRe, (m, src) => `<script type="module" src="${outOf.get(src)}"></script>`);
    writeFileSync(join(dir, h), html);
  }

  // 5. sw.js: the pre-cached shell names the hashed files; BUILD_FILES = everything under build/.
  const swPath = join(dir, "sw.js");
  if (existsSync(swPath)) {
    let sw = swapLiterals(readFileSync(swPath, "utf8"));
    const app = outOf.get("js/app.js");
    if (app) sw = sw.replace(/"js\/app\.js"/g, JSON.stringify(app));
    const files = readdirSync(join(dir, OUT)).sort();
    const before = sw;
    sw = sw.replace(/const BUILD_FILES = \[\];/, `const BUILD_FILES = ${JSON.stringify(files)};`);
    if (sw === before) throw new Error("sw.js: no `const BUILD_FILES = [];` to fill");
    writeFileSync(swPath, sw);
  }
  return { entries: Object.fromEntries(outOf), files: readdirSync(join(dir, OUT)).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir || !existsSync(dir)) { console.error("usage: node scripts/lib/web_bundle.mjs DIR"); process.exit(2); }
  bundle(dir).then((r) => console.log(`==> bundled: ${Object.entries(r.entries).map(([k, v]) => `${k} → ${v}`).join(", ")} (${r.files} files in ${OUT}/)`),
    (e) => { console.error(`✗ web bundle: ${e.message}`); process.exit(1); });
}
