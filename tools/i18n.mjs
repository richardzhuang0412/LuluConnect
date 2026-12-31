#!/usr/bin/env node
// UI translations (docs/i18n.md). Dictionaries: assets/i18n/en/{common,mac,web,desktop,mobile,changelog}.json, keyed by the
// Chinese source text.
//
//   node tools/i18n.mjs                    write web/js/i18n/en.js, Resources/i18n/en.json and sw.js's SW_EN
//   node tools/i18n.mjs --check            fail on: conflicting keys, missing / extra placeholders, untranslated keys,
//                                          a t() that is not the translation, stale generated files, the literal guard.
//                                          Unused keys and same-English duplicates warn until ENGLISH_RELEASED.
//   node tools/i18n.mjs --update-baseline  ratchet tools/i18n/baseline.json down (--allow-growth: only after MOVING
//                                          existing literals between files)
//
// The guard: Chinese literals outside t() / tk() / L() / LK() (HTML: data-i18n) are counted per file against
// tools/i18n/baseline.json, which may only shrink. Run by web/tests/i18n.test.mjs and scripts/release.sh.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGLISH_RELEASED } from "../web/js/core/i18n.js";
import { bindsT, hasHan, htmlLiterals, literals, skeleton } from "./i18n/scan.mjs";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DICTIONARIES = ["common", "mac", "web", "desktop", "mobile", "changelog"];
const WEB_OUT = "web/js/i18n/en.js", JSON_OUT = "Resources/i18n/en.json", SW = "web/sw.js", BASELINE = "tools/i18n/baseline.json";
const SW_BLOCK = /(^\/\/ i18n:dict-begin[^\n]*\n)[\s\S]*?(^\/\/ i18n:dict-end)/m;
const TA_TOKENS = new Set(["ta", "Ta", "ta's", "Ta's"]);

/** Where user-facing text lives: [directory or file, extensions]. */
const SOURCES = [
  ["Sources/LuluPet", [".swift"]], ["Sources/LuluCore", [".swift"]], ["Sources/LuluSync", [".swift"]],
  ["web/js", [".js"]], ["web/sw.js"], ["web", [".html"], false], ["windows", [".js"], false], ["windows/renderer", [".js", ".html"]],
  ["android/app/src/main/java", [".kt"]], ["android/renderer", [".js"]], ["ios/LuluPet", [".swift"]], ["ios/LuluWidget", [".swift"]],
  ["ios/Shared", [".swift"]], ["ios/renderer", [".js"]], ["relay/core/push.js"], ["functions/src", [".js"]],
];
/** Developer-only and generated files; the download and help pages get separate /en pages instead. */
const SKIP = /(^|\/)(Demo\w*|DebugSnapshot|\w*Hooks|Offscreen)\.swift$|^web\/js\/(ui\/dev|i18n)\/|^web\/(download|help)\.html$/;

export function sourceFiles(root = ROOT) {
  const out = [];
  const walk = (p, ext, deep) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) {
      for (const n of readdirSync(p).sort()) if (n !== "node_modules") {
        const child = join(p, n);
        if (deep || !statSync(child).isDirectory()) walk(child, ext, deep);
      }
    } else if (!ext || ext.some((e) => p.endsWith(e))) {
      const rel = relative(root, p).split(sep).join("/");
      if (!SKIP.test(rel)) out.push(rel);
    }
  };
  for (const [dir, ext, deep = true] of SOURCES) walk(join(root, dir), ext, deep);
  return out;
}

/** → {used: Map key → first "file:line", loose: {file: [{line, text}]}, errors} */
export function scanSources(root = ROOT) {
  const used = new Map(), loose = {}, errors = [];
  for (const file of sourceFiles(root)) {
    let src = readFileSync(join(root, file), "utf8");
    if (file === SW) src = src.replace(SW_BLOCK, (m) => m.replace(/[^\n]/g, " "));   // the generated dictionary
    if (file.endsWith(".js") && file !== "web/js/core/i18n.js") errors.push(...shadowed(file, src));
    const found = file.endsWith(".html") ? htmlLiterals(src)
      : literals(src, file.endsWith(".swift") ? "swift" : file.endsWith(".kt") ? "kotlin" : "js");
    for (const l of found) {
      if (l.key) {
        if (l.dynamic) errors.push(`${file}:${l.line}: a key cannot be interpolated; write {name} and pass it as a parameter: ${l.text}`);
        else if (hasHan(l.text) && !used.has(l.text)) used.set(l.text, `${file}:${l.line}`);
      } else if (!l.log && !l.ignored && hasHan(l.text)) {
        (loose[file] ??= []).push({ line: l.line, text: l.text });
      }
    }
  }
  for (const e of changelog(root)) for (const item of e.items) if (!used.has(item)) used.set(item, `assets/changelog.json v${e.version}`);
  for (const [key, where] of dataKeys(root)) if (!used.has(key)) used.set(key, where);
  return { used, loose, errors };
}

/** The 更新日志 entries, newest first: every item needs its English in changelog.json (translated with t(item) / L(item)). */
function changelog(root) {
  const path = join(root, "assets/changelog.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
}

/** Names that are data, not literals, translated with t(name) where shown: sticker and outfit names from the asset
 * manifest, and each sticker's English search words (`<name>@@keywords`, js/core/stickers.js). */
function dataKeys(root) {
  const file = "web/assets/manifest.json", path = join(root, file);
  if (!existsSync(path)) return [];
  const m = JSON.parse(readFileSync(path, "utf8"));
  const names = [
    ...(m.stickers ?? []).flatMap((s) => [s.label, `${s.label}@@keywords`]),
    ...Object.values(m.characters ?? {}).flatMap((c) => Object.values(c.outfits ?? {}).map((o) => o.label)),
  ];
  return names.filter((n) => hasHan(n)).map((n) => [n, file]);
}

/** A file that says `t("…")` must mean the translation: import `t` from i18n.js and bind no other `t`. Else write
 * `i18n.t("…")` (`import * as i18n from "…/core/i18n.js"`). */
export function shadowed(file, src) {
  const code = skeleton(src);
  const imports = [...src.matchAll(/^import\s*\{([^}]*)\}\s*from\s*["'][^"']*i18n\.js["']/gm)]
    .flatMap((m) => m[1].split(",").map((s) => s.trim()));
  if (imports.includes("t") && bindsT(code.replace(/^import[^\n]*$/gm, ""))) {
    return [`${file}: imports t from i18n.js but also has a variable or parameter named t: use \`import * as i18n\` and i18n.t()`];
  }
  return literals(src, "js").filter((l) => l.key && (l.call === "t" || l.call === "tk") && !imports.includes(l.call))
    .map((l) => `${file}:${l.line}: ${l.call}() here is not the translation (not imported from i18n.js): use i18n.${l.call}()`);
}

/** The top-level keys of a JSON object as written (JSON.parse silently keeps the last of two equal keys). */
function writtenKeys(text) {
  const keys = [];
  let depth = 0;
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}[\]]/g)) {
    if (m[0] === "{" || m[0] === "[") depth++;
    else if (m[0] === "}" || m[0] === "]") depth--;
    else if (depth === 1 && m[1]) keys.push(JSON.parse(m[0].slice(0, -m[1].length)));
  }
  return keys;
}

const placeholders = (s) => new Set([...s.matchAll(/\{([Tt]a's|[A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]));

/** {name: json text} → {entries: {file: {key: value}}, errors, warnings}: duplicates, conflicts, placeholders. */
export function readDictionaries(texts, released = ENGLISH_RELEASED) {
  const entries = {}, errors = [], warnings = [], seen = new Map();
  for (const [name, text] of Object.entries(texts)) {
    let data;
    try { data = JSON.parse(text); } catch (e) { errors.push(`${name}.json: ${e.message}`); continue; }
    entries[name] = data;
    for (const key of writtenKeys(text)) {
      if (!seen.has(key)) { seen.set(key, name); continue; }
      const other = seen.get(key);
      if (other === name) errors.push(`duplicate key in ${name}.json: ${key}`);
      else if (JSON.stringify(entries[other]?.[key]) !== JSON.stringify(data[key])) errors.push(`conflicting key in ${other}.json and ${name}.json: ${key}`);
      else (released ? errors : warnings).push(`duplicate key in ${other}.json and ${name}.json: ${key}`);
    }
    for (const [key, value] of Object.entries(data)) {
      const want = placeholders(key.replace(/@@[^@]*$/, ""));
      if ([...want].some((p) => TA_TOKENS.has(p))) errors.push(`${name}.json: {ta} is built in and only for the English: ${key}`);
      const plural = typeof value === "object" && value !== null;
      const by = plural ? value.by ?? "n" : null;
      if (plural && (typeof value.other !== "string" || Object.keys(value).some((k) => k !== "one" && k !== "other" && k !== "by"))) {
        errors.push(`${name}.json: a plural is {"one": …, "other": …, "by": …}: ${key}`); continue;
      }
      if (plural && !want.has(by)) errors.push(`${name}.json: the plural is picked by {${by}}, which the key lacks ("by" names another): ${key}`);
      const forms = plural ? Object.entries(value).filter(([k]) => k !== "by") : [["", value]];
      for (const [form, s] of forms) {
        if (typeof s !== "string" || !s) { errors.push(`${name}.json: empty translation: ${key}`); continue; }
        const got = placeholders(s);
        const missing = [...want].filter((p) => !got.has(p) && !(form === "one" && p === by));
        const extra = [...got].filter((p) => !want.has(p) && !TA_TOKENS.has(p));
        const where = `${name}.json${form ? ` (${form})` : ""}`;
        if (missing.length) errors.push(`${where}: missing placeholder {${missing.join("}, {")}}: ${key}`);
        if (extra.length) errors.push(`${where}: extra placeholder {${extra.join("}, {")}}: ${key}`);
      }
    }
  }
  return { entries, errors, warnings };
}

/** The page's 更新日志 shows this many versions (js/ui/sheets.js openChangelog): it gets no English for the older ones. */
const WEB_LOG_VERSIONS = 12;

/** The generated files. The page gets everything but mac.json (of changelog.json only `log`'s newest versions); Resources/i18n/en.json (Mac and the Electron main
 * process) gets everything; sw.js gets the keys its swT() calls name. `sw` = sw.js as it is now. */
export function generate(entries, sw, log = []) {
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const merge = (names) => sorted(Object.fromEntries(names.flatMap((n) => Object.entries(entries[n] ?? {}))));
  const all = merge(DICTIONARIES);
  const page = merge(DICTIONARIES.filter((n) => n !== "mac" && n !== "changelog"));
  for (const item of log.slice(0, WEB_LOG_VERSIONS).flatMap((e) => e.items)) if (Object.hasOwn(entries.changelog ?? {}, item)) page[item] = entries.changelog[item];
  const out = {
    [WEB_OUT]: `// Generated by tools/i18n.mjs from assets/i18n/en/*.json. Do not edit.\nexport default ${JSON.stringify(sorted(page), null, 1)};\n`,
    [JSON_OUT]: `${JSON.stringify(all, null, 1)}\n`,
  };
  if (sw != null) {
    const keys = literals(sw.replace(SW_BLOCK, "$1$2"), "js").filter((l) => l.key && l.call === "swT").map((l) => l.text);
    const dict = sorted(Object.fromEntries(keys.filter((k) => Object.hasOwn(all, k)).map((k) => [k, all[k]])));
    out[SW] = sw.replace(SW_BLOCK, (m, begin, end) => `${begin}const SW_EN = ${JSON.stringify(dict)};\n${end}`);
  }
  return out;
}

const HOWTO = `
  Wrap the text: t("…{n}", {n}) (web, windows/) or L("…{n}", ["n": n]) (Swift), add its English to
  assets/i18n/en/*.json and run \`node tools/i18n.mjs\`. Text that must stay Chinese (wire text, installed names):
  end the line with \`// i18n-ignore\` and say why. After removing literals: \`node tools/i18n.mjs --update-baseline\`.
  See docs/i18n.md.`;

/** The guard: {file: [literal]} found now vs the baseline → error strings. */
export function compareBaseline(loose, baseline) {
  const errors = [];
  for (const file of new Set([...Object.keys(loose), ...Object.keys(baseline)])) {
    const now = loose[file] ?? [], was = baseline[file] ?? [];
    if (now.length > was.length) {
      const left = new Map();
      for (const s of was) left.set(s, (left.get(s) ?? 0) + 1);
      const fresh = now.filter((l) => { const n = left.get(l.text) ?? 0; left.set(l.text, n - 1); return n <= 0; });
      errors.push(`${file}: ${now.length} Chinese literals outside t()/L(), baseline ${was.length}. New or changed:\n`
        + fresh.map((l) => `      ${file}:${l.line}: ${JSON.stringify(l.text)}`).join("\n"));
    } else if (now.length < was.length) {
      errors.push(`${file}: ${now.length} Chinese literals, baseline ${was.length}: run \`node tools/i18n.mjs --update-baseline\``);
    }
  }
  return errors;
}

const texts = (root) => Object.fromEntries(DICTIONARIES.map((n) => [n, readFileSync(join(root, `assets/i18n/en/${n}.json`), "utf8")]));
const readText = (root, file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : null);

/** The baseline file's text → {baseline, state: "ok" | "conflict" | "missing"}. With merge conflict markers each file
 * gets the longer of the two sides' lists, so merged tracks can only shrink it. */
export function parseBaseline(text) {
  const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
  if (text != null && !/^<<<<<<< /m.test(text)) {
    const b = parse(text);
    return b ? { baseline: b, state: "ok" } : { baseline: {}, state: "missing" };
  }
  if (text == null) return { baseline: {}, state: "missing" };
  const sides = [[], []];
  let at = "both";
  for (const line of text.split("\n")) {
    if (line.startsWith("<<<<<<< ")) at = "ours";
    else if (line.startsWith("||||||| ")) at = "base";
    else if (line === "=======" && at !== "both") at = "theirs";
    else if (line.startsWith(">>>>>>> ")) at = "both";
    else {
      if (at === "both" || at === "ours") sides[0].push(line);
      if (at === "both" || at === "theirs") sides[1].push(line);
    }
  }
  const [a, b] = sides.map((s) => parse(s.join("\n")));
  if (!a || !b) return { baseline: {}, state: "missing" };
  for (const [file, list] of Object.entries(b)) if (list.length > (a[file]?.length ?? 0)) a[file] = list;
  return { baseline: a, state: "conflict" };
}

export const readBaseline = (root = ROOT) => parseBaseline(readText(root, BASELINE));

/** Everything --check reports → {errors, warnings}. */
export function check(root = ROOT) {
  const { entries, errors, warnings } = readDictionaries(texts(root));
  const scan = scanSources(root);
  errors.push(...scan.errors);
  const translated = new Set(Object.values(entries).flatMap((d) => Object.keys(d)));
  for (const [key, where] of scan.used) if (!translated.has(key)) errors.push(`${where}: no English for: ${key}`);
  for (const key of translated) if (!scan.used.has(key)) (ENGLISH_RELEASED ? errors : warnings).push(`unused key (no t()/L() has it): ${key}`);
  for (const [out, text] of Object.entries(generate(entries, readText(root, SW), changelog(root)))) {
    if (readText(root, out) !== text) errors.push(`${out} is stale: run \`node tools/i18n.mjs\``);
  }
  const { baseline, state } = readBaseline(root);
  const guard = state === "ok" ? compareBaseline(scan.loose, baseline)
    : [`${BASELINE} is ${state === "conflict" ? "in a merge conflict" : "missing or unreadable"}: run \`node tools/i18n.mjs --update-baseline\``];
  if (guard.length) errors.push(...guard, HOWTO);
  return { errors, warnings };
}

export const count = (loose) => Object.values(loose).reduce((n, a) => n + a.length, 0);

function main(args) {
  if (args.includes("--check")) {
    const { errors, warnings } = check();
    for (const w of warnings) console.warn(`  ! ${w}`);
    if (errors.length) { console.error(`✗ i18n:\n  ${errors.join("\n  ")}`); process.exit(1); }
    console.log(`✓ i18n: dictionaries, generated files and the literal guard (${count(readBaseline().baseline)} in the baseline)`);
  } else if (args.includes("--update-baseline")) {
    const { loose } = scanSources();
    const { baseline: before, state } = readBaseline();
    const grown = Object.keys(loose).filter((f) => loose[f].length > (before[f]?.length ?? 0));
    if (grown.length && state !== "missing" && !args.includes("--allow-growth")) {
      console.error(`✗ the baseline may only shrink:\n  ${compareBaseline(loose, before).join("\n  ")}\n${HOWTO}`);
      process.exit(1);
    }
    if (state === "missing") console.warn(`  ! ${BASELINE} was missing or unreadable: written from the sources as they are`);
    const next = Object.fromEntries(Object.keys(loose).sort().map((f) => [f, loose[f].map((l) => l.text).sort()]));
    writeFileSync(join(ROOT, BASELINE), JSON.stringify(next, null, 1) + "\n");
    console.log(`baseline: ${count(next)} literals in ${Object.keys(next).length} files`);
  } else {
    const { entries, errors } = readDictionaries(texts(ROOT));
    if (errors.length) { console.error(`✗ i18n:\n  ${errors.join("\n  ")}`); process.exit(1); }
    for (const [out, text] of Object.entries(generate(entries, readText(ROOT, SW), changelog(ROOT)))) {
      mkdirSync(dirname(join(ROOT, out)), { recursive: true });
      writeFileSync(join(ROOT, out), text);
      console.log(`wrote ${out}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
