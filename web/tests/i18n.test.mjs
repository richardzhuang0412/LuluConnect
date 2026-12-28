// UI translations (docs/i18n.md): the shared t() rules (web, Electron main; Swift checks the same vectors), the
// dictionary checks, the literal guard over the whole repo, and the converted feedback form in English.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { ENGLISH_RELEASED, getLang, resolveLang, setDictionary, setLang, setTaProvider, systemLang, t } from "../js/core/i18n.js";
import { applyI18n, bootLang } from "../js/ui/lang.js";
import en from "../js/i18n/en.js";
import * as F from "../js/core/feedback.js";
import { REPLY_NOTICE } from "../js/core/feedback-threads.js";
import { check, compareBaseline, generate, parseBaseline, readDictionaries, shadowed } from "../../tools/i18n.mjs";
import { literals, htmlLiterals } from "../../tools/i18n/scan.mjs";

const V = JSON.parse(readFileSync(new URL("./vectors/i18n.json", import.meta.url), "utf8"));
const main = createRequire(import.meta.url)("../../windows/i18n.js");

/** Run in a language, then back to the Chinese default (the suite can share one process). */
function inLanguage(lang, dictionary, fn) {
  setDictionary(dictionary);
  setLang(lang);
  try { return fn(); } finally { setLang("zh"); setDictionary(en); }
}

/** sw.js's swT with a dictionary of our own. */
function workerT(dictionary) {
  const code = /^\/\/ i18n:code-begin$([\s\S]*?)^\/\/ i18n:code-end$/m.exec(readFileSync(new URL("../sw.js", import.meta.url), "utf8"))[1];
  return vm.runInNewContext(`${code}; swT`, { SW_EN: dictionary });
}

test("i18n vectors: the web's t(), the Electron main process's and the service worker's agree", () => {
  const dir = mkdtempSync(join(tmpdir(), "lulu-i18n-"));
  try {
    writeFileSync(join(dir, "en.json"), JSON.stringify(V.dictionary));
    main.init(join(dir, "en.json"));
    const sw = workerT(V.dictionary);
    for (const c of V.text) {
      const who = () => c.current ?? null;
      setTaProvider(who);
      main.setTaProvider(who);
      const note = `${c.lang} ${c.key} ${JSON.stringify(c.params)}`;
      inLanguage(c.lang, V.dictionary, () => assert.equal(t(c.key, c.params), c.out, `web ${note}`));
      main.setLang(c.lang, true);
      assert.equal(main.t(c.key, c.params), c.out, `main ${note}`);
      if (!c.current) assert.equal(sw(c.key, c.params, c.lang), c.out, `sw ${note}`);   // the worker has no current pair
    }
  } finally { setTaProvider(null); main.setTaProvider(null); main.setLang("zh"); rmSync(dir, { recursive: true, force: true }); }
});

test("i18n: English stays hidden everywhere until released", () => {
  assert.equal(main.ENGLISH_RELEASED, ENGLISH_RELEASED);
  const swift = readFileSync(new URL("../../Sources/LuluCore/L10n.swift", import.meta.url), "utf8");
  assert.equal(/englishReleased = (true|false)/.exec(swift)[1], String(ENGLISH_RELEASED));
  if (!ENGLISH_RELEASED) {
    assert.equal(main.setLang("en"), "zh", "the main process has the same gate");
    assert.equal(main.setLang("en", true), "en", "developer flag");
  }
  main.setLang("zh");
});

test("i18n: default is Chinese; existing installs stay Chinese, new installs follow the system", () => {
  assert.equal(getLang(), "zh");
  for (const c of V.system) assert.equal(systemLang(c.preferred), c.lang, String(c.preferred));
  for (const c of V.resolve) assert.deepEqual(resolveLang(c), { lang: c.lang, choice: c.store }, JSON.stringify(c));
});

test("i18n: the page's boot is hidden until released; the developer flag turns the rules on", () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map([["lulupet.uiLang", "en"]]);
  const hadWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const sent = [];
  let prefs = { lang: "en", devI18n: true };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { luluDesktop: {
    getPrefsSync: () => prefs, setPrefs: (p) => { sent.push(p); prefs = { ...prefs, ...p }; } } } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) } });
  try {
    assert.equal(bootLang(), "zh", "a stored choice does nothing while hidden");
    assert.deepEqual(sent, [{ lang: "zh", devI18n: false }], "and the main process is told Chinese");
    assert.equal(window.luluI18n.t("发送"), "发送", "classic scripts reach t()");
    data.set("lulupet.devI18n", "1");
    assert.equal(bootLang(), "en");
    data.delete("lulupet.uiLang");
    data.set("lulupet.config", "{}");
    assert.equal(bootLang(), "zh", "an existing install stays Chinese");
    assert.equal(data.get("lulupet.uiLang"), "zh");
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage;
    if (hadWindow) Object.defineProperty(globalThis, "window", hadWindow); else delete globalThis.window;
    setLang("zh");
  }
});

test("i18n: data-i18n translates text and attributes, only when not Chinese", () => {
  const el = (attrs, text = "") => ({ textContent: text, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; }, attrs });
  const a = el({ "data-i18n": "" }, "发送"), b = el({ "data-i18n-attr": "title, aria-label", title: "发送" });
  const root = { querySelectorAll: (s) => (s === "[data-i18n]" ? [a] : [b]) };
  applyI18n(root);
  assert.equal(a.textContent, "发送");
  inLanguage("en", { "发送": "Send" }, () => applyI18n(root));
  assert.equal(a.textContent, "Send");
  assert.equal(b.attrs.title, "Send");
});

test("i18n: the feedback form in English, and unchanged in Chinese", () => {
  assert.equal(F.CATEGORIES[1].label, "💡 想要的功能");
  inLanguage("en", en, () => {
    assert.equal(F.CATEGORIES[1].label, "💡 Idea");
    assert.equal(F.MESSAGES.tooLong, "2000 characters max");
    assert.equal(t(REPLY_NOTICE), "The author replied to your feedback 💬");
    assert.match(F.CATEGORIES[0].placeholder, /after I chose to visit your partner,/);
    setTaProvider(() => ({ name: "Mei" }));
    assert.match(F.CATEGORIES[0].placeholder, /after I chose to visit Mei,/);
    setTaProvider(null);
    assert.match(F.sentAlongLine("web", "0.29.0"), /^Also sent: platform and version \(Web 0\.29\.0\),/);
    assert.equal(F.buildFeedbackPayload({ category: "bug", text: "x", platform: "web", version: "1.0.0" }).lang, "en");
  });
  assert.equal(F.buildFeedbackPayload({ category: "bug", text: "x", platform: "web", version: "1.0.0" }).lang, "zh");
});

test("i18n: dictionary checks (duplicates, conflicts, placeholders, plurals, TA)", () => {
  const texts = {
    common: '{"甲":"A","乙 {x}":"B {y}","丙":"C","看 TA":"See {ta}, {Ta\'s} pet","{ta}":"x"}',
    web: '{"甲":"A2","丙":"C","丁 {n} 个":{"one":"one","other":"{n}"},"丁 {n} 个":{"other":"{n}"},"戊":{"other":"E"},"己 {m}":{"by":"m","one":"one","other":"{m}"}}',
  };
  const r = readDictionaries(texts, false);
  const errors = r.errors.join("\n");
  assert.match(errors, /conflicting key in common\.json and web\.json: 甲/);
  assert.match(errors, /duplicate key in web\.json: 丁/);
  assert.match(errors, /missing placeholder \{x\}: 乙/);
  assert.match(errors, /extra placeholder \{y\}: 乙/);
  assert.match(errors, /picked by \{n\}, which the key lacks.*戊/);
  assert.match(errors, /\{ta\} is built in/);
  assert.doesNotMatch(errors, /看 TA|己|丙/);
  assert.match(r.warnings.join("\n"), /duplicate key in common\.json and web\.json: 丙/);
  assert.match(readDictionaries(texts, true).errors.join("\n"), /duplicate key in common\.json and web\.json: 丙/);
});

test("i18n: the scanner tells keys, logs, ignored lines and comments apart", () => {
  const js = literals('// "注释"\n/* "注释" */\nconst r = /"/g, a = t("甲"), b = "乙";\nconsole.log("丙", x);\nh(`丁${t("戊", { n: "己" })}`); // 说明\nwire("庚"); // i18n-ignore\n', "js");
  assert.deepEqual(js.filter((l) => !l.key && !l.log && !l.ignored).map((l) => l.text).sort(), ["丁${}", "乙", "己"]);
  assert.deepEqual(js.filter((l) => l.key).map((l) => l.text), ["甲", "戊"]);
  const swift = literals('NSLog("记 %@", x)\nText("a \\(ok ? "甲" : L("乙")) 丙")\nlet s = #"丁 "引号" "#\nLK("戊")', "swift");
  assert.deepEqual(swift.filter((l) => !l.key && !l.log).map((l) => l.text), ["甲", "a ${} 丙", '丁 "引号" ']);
  assert.deepEqual(swift.filter((l) => l.key).map((l) => l.text), ["乙", "戊"]);
  const re = literals('if (x) /"甲/.test(s);\nwhile (y) /\'/.exec(s);\nconst half = f(a) / 2, b = i18n.t("乙") / 1, c = "丙";', "js");
  assert.deepEqual(re.map((l) => [l.text, l.key]), [["乙", true], ["丙", false]]);
  const html = htmlLiterals('<!-- 注 -->\n<p data-i18n>甲</p>\n<button title="乙" data-i18n-attr="title">丙</button>');
  assert.deepEqual(html.filter((l) => l.key).map((l) => l.text), ["甲", "乙"]);
  assert.deepEqual(html.filter((l) => !l.key).map((l) => l.text), ["丙"]);
});

test("i18n: a t() that is not the translation is reported; i18n.t() always works", () => {
  const imp = 'import { t } from "../core/i18n.js";\n';
  assert.deepEqual(shadowed("a.js", imp + 'x(t("甲"), xs.map((s) => s.t), { t: 1 });\nif (ok) { y(); }'), []);
  for (const local of ["const t = 1;", "const a = 1, t = 2;", "let a,\n  t;", "xs.map((t) => t);", "xs.map(t => t);", "function f(a, t) {}", "const { t } = o;", "for (const t of xs) {}", "o = { m(t) { return 1; } };"]) {
    assert.match(shadowed("a.js", imp + local)[0] ?? "", /also has a variable or parameter named t/, local);
  }
  assert.match(shadowed("a.js", 'const t = document.body;\nt("甲");')[0], /not the translation/);
  assert.deepEqual(shadowed("a.js", 'import * as i18n from "../core/i18n.js";\nxs.map((t) => i18n.t("甲", { t }));'), []);
});

test("i18n: code finds elements by hooks, not by words that get translated", () => {
  const src = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
  const has = (f, ...parts) => { const s = src(f); for (const p of parts) assert.ok(s.includes(p), `${f}: ${p}`); };
  has("web/js/app.js", "view.ta.dataset.presence =", 'act: "visit"', 'act: "peek"', "window.__luluAct = act");
  assert.equal(src("web/js/app.js").match(/webOnly: true/g)?.length, 3);
  has("web/js/ui/compose.js", "dataset: { act: kind }");
  has("web/js/ui/settings-tab.js", 'named("me", meSection())', 'named(canChooseLayout() ? "window" : "backdrop", windowSection())', "el.dataset.sec = id");
  has("web/js/ui/minimal/settings-section.js", 'dataset: { sec: "mode" }');
  has("windows/renderer/desktop-menu.js", "triggerByAct(act)", "it.act === act", "if (it.webOnly) continue;");
  has("windows/renderer/desktop-early.js", 'triggerByAct?.("visit")', 'triggerByAct?.("peek")', 'actBtn.dataset?.act === "peek"',
    'sec.dataset.sec === "me"', 'sec.dataset.sec === "window" || sec.dataset.sec === "backdrop"', ".dataset.presence");
  has("android/renderer/android-early.js", '["mode", "backdrop"]', "sec.dataset.sec");
  has("ios/renderer/ios-early.js", "dataset.presence");
  has("web/js/ui/minimal/run.js", "setTaProvider(");
  has("web/js/ui/lounge/controller.js", "ta: currentTa()");
  has("windows/renderer/lounge.js", "setTaProvider(() => ta)");
});

test("i18n: sw.js gets the English of its own swT() keys", () => {
  const sw = '// i18n:dict-begin\nconst SW_EN = {"旧":"old"};\n// i18n:dict-end\nswT("甲", null, l); t("乙");';
  assert.match(generate({ common: { "甲": "A", "乙": "B" } }, sw)["web/sw.js"], /const SW_EN = \{"甲":"A"\};\n\/\/ i18n:dict-end/);
});

test("i18n: a baseline in a merge conflict keeps the longer list of each file", () => {
  const text = '{\n<<<<<<< HEAD\n "a.js": ["甲"],\n "b.js": ["乙"]\n=======\n "a.js": ["甲", "丙"]\n>>>>>>> other\n}\n';
  assert.deepEqual(parseBaseline(text), { baseline: { "a.js": ["甲", "丙"], "b.js": ["乙"] }, state: "conflict" });
  assert.equal(parseBaseline(null).state, "missing");
});

test("i18n guard: the baseline may only shrink, and the message names the new literal", () => {
  const at = (text, line) => ({ text, line });
  assert.deepEqual(compareBaseline({ "a.js": [at("改过的", 1)] }, { "a.js": ["原来的"] }), []);
  assert.match(compareBaseline({ "a.js": [at("甲", 1), at("新的", 7)] }, { "a.js": ["甲"] })[0], /a\.js:7: "新的"/);
  assert.match(compareBaseline({}, { "a.js": ["甲"] })[0], /--update-baseline/);
});

test("i18n: dictionaries, generated files and no new untranslated Chinese in the app", () => {
  const { errors } = check();
  assert.equal(errors.length, 0, `\n${errors.join("\n")}\n`);
});
