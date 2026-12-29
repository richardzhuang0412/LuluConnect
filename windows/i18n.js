// The Electron main process's t(): same rules as web/js/core/i18n.js (shared vectors web/tests/vectors/i18n.json),
// reading Resources/i18n/en.json. The page tells the language through desktop:setPrefs ({lang, devI18n}) and who TA is
// with the tray info; default Chinese. Call it as i18n.t("…").
const fs = require("fs");

/** The release gate, as web/js/core/i18n.js ENGLISH_RELEASED (web/tests/i18n.test.mjs checks they agree). */
const ENGLISH_RELEASED = true;

let lang = "zh";
let dict = null;
let file = null;
let taProvider = null;

function init(jsonPath) { file = jsonPath; dict = null; }

/** → the language in use: English only when released or the page runs with the developer flag. */
function setLang(l, dev = false) {
  lang = l === "en" && (ENGLISH_RELEASED || dev === true) ? "en" : "zh";
  return lang;
}

const setTaProvider = (f) => { taProvider = f; };

function load() {
  if (dict === null) {
    try { dict = JSON.parse(fs.readFileSync(file, "utf8")) ?? {}; } catch { dict = {}; }
  }
  return dict;
}

function taText(token, who) {
  const w = typeof who === "string" ? { name: who } : who;
  let s = w?.name || (w?.friend ? "your friend" : "your partner");
  if (!w?.name && token[0] === "T") s = "Y" + s.slice(1);
  return token.endsWith("'s") ? `${s}'s` : s;
}

function t(key, params) {
  const p = params ?? {};
  let text = null;
  if (lang !== "zh") {
    const d = load();
    const e = Object.hasOwn(d, key) ? d[key] : null;
    if (typeof e === "string") text = e;
    else if (typeof e?.other === "string") text = p[e.by ?? "n"] === 1 && typeof e.one === "string" ? e.one : e.other;
  }
  const at = key.lastIndexOf("@@");
  return (text ?? (at > 0 ? key.slice(0, at) : key)).replace(/\{(Ta's|ta's|[A-Za-z_][A-Za-z0-9_]*)\}/g, (m, name) => {
    if (text !== null && /^[Tt]a('s)?$/.test(name)) return taText(name, Object.hasOwn(p, "ta") ? p.ta : (taProvider?.() ?? null));
    return Object.hasOwn(p, name) ? String(p[name] ?? "") : m;
  });
}

/** Marks a key for a constant table that is translated where it is shown. */
const tk = (key) => key;

module.exports = { ENGLISH_RELEASED, init, setLang, setTaProvider, getLang: () => lang, t, tk };
