// The native shells' English (docs/i18n.md): Android res/values + values-en and iOS Lulu.strings stay in step, the
// release gate agrees with the web's, and native text is only read through the app's own language setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGLISH_RELEASED } from "../js/core/i18n.js";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(repo, p), "utf8");
const KT = "android/app/src/main/java/com/lulupet/android";

const strings = (dir) => new Map([...read(`android/app/src/main/res/${dir}/strings.xml`).matchAll(/<string name="(\w+)">([\s\S]*?)<\/string>/g)].map((m) => [m[1], m[2]]));
const args = (s) => [...s.matchAll(/%\d\$[sd]/g)].map((m) => m[0]).sort();

test("android: every string has its English, with the same arguments; installed names are not translated", () => {
  const zh = strings("values"), en = strings("values-en");
  assert.equal(zh.get("app_name"), "噜噜桌宠");
  assert.ok(!en.has("app_name"), "the launcher label is the installed name");
  assert.deepEqual([...en.keys()].sort(), [...zh.keys()].filter((k) => k !== "app_name").sort());
  for (const [k, v] of en) {
    assert.deepEqual(args(v), args(zh.get(k)), k);
    assert.ok(v.length > 0, k);
  }
});

test("android: the same release gate; native text goes through L10n, the page reports the language", () => {
  assert.equal(/ENGLISH_RELEASED = (true|false)/.exec(read(`${KT}/L10n.kt`))[1], String(ENGLISH_RELEASED));
  for (const f of readdirSync(join(repo, KT)).filter((f) => f.endsWith(".kt") && f !== "L10n.kt")) {
    assert.doesNotMatch(read(`${KT}/${f}`), /getString\(R\.string\./, `${f}: use L10n.text (getString follows the system language)`);
  }
  const early = read("android/renderer/android-early.js"), bridge = read(`${KT}/Bridge.kt`);
  for (const m of ["langPrefs", "setLang"]) {
    assert.match(early, new RegExp(`native\\.${m}\\(`));
    assert.match(bridge, new RegExp(`@JavascriptInterface\\s+fun ${m}\\(`));
  }
});

const table = (p) => new Map([...read(p).matchAll(/^"(\w+)" = "((?:[^"\\]|\\.)*)";$/gm)].map((m) => [m[1], m[2]]));

test("ios: both tables have the same ids and arguments; every id asked for exists; same release gate", () => {
  const zh = table("ios/Shared/lulu-zh.strings"), en = table("ios/Shared/lulu-en.strings");
  assert.ok(zh.size > 0);
  assert.deepEqual([...en.keys()], [...zh.keys()]);
  const at = (s) => [...s.matchAll(/%(?:\d\$)?@/g)].map((m) => m[0]).sort();
  for (const [k, v] of en) assert.deepEqual(at(v), at(zh.get(k)), k);
  for (const dir of ["ios/LuluPet", "ios/LuluWidget", "ios/Shared"]) {
    for (const f of readdirSync(join(repo, dir)).filter((f) => f.endsWith(".swift"))) {
      for (const m of read(`${dir}/${f}`).matchAll(/LuluL10n\.text\("(\w+)"/g)) assert.ok(zh.has(m[1]), `${f}: ${m[1]}`);
    }
  }
  assert.equal(/englishReleased = (true|false)/.exec(read("ios/Shared/LuluL10n.swift"))[1], String(ENGLISH_RELEASED));
});

test("ios: App Intent titles are literals with English and Chinese in every *.lproj (they follow the phone's language)", () => {
  const src = read("ios/LuluWidget/LuluIntents.swift");
  const keys = [...src.matchAll(/(?:title: LocalizedStringResource = |IntentDescription\()"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 2 * [...src.matchAll(/: AppIntent \{/g)].length, "a title and a description each");
  const rows = (lang) => new Map([...read(`ios/LuluWidget/${lang}.lproj/Localizable.strings`).matchAll(/^"([^"]+)" = "([^"]+)";$/gm)].map((m) => [m[1], m[2]]));
  for (const lang of ["en", "zh-Hans", "zh-Hant"]) {
    const t = rows(lang);
    assert.deepEqual([...t.keys()].sort(), [...keys].sort(), lang);
    for (const [k, v] of t) if (lang === "en") assert.doesNotMatch(v, /[\u4e00-\u9fff]/, k); else assert.equal(v, k);
  }
  assert.equal(read("ios/LuluPet.xcodeproj/project.pbxproj").match(/LuluWidget\.entitlements;\s*DEVELOPMENT_LANGUAGE = en;/g)?.length, 2, "other languages → English, as the app");
});
