// UI language (docs/i18n.md). The Chinese source text is the key: t("还有 {n} 条", {n}). Chinese needs no dictionary,
// and a key without a translation shows the Chinese. Same rules as Sources/LuluCore/L10n.swift and windows/i18n.js
// (shared vectors: web/tests/vectors/i18n.json). Pure and import-free (functions/vendor copies this file as it is):
// the page's boot (js/ui/lang.js) hands in the dictionary and the language.

/** Stays false until every screen of phase 1 is translated: until then the language is always Chinese unless the
 * developer flag is set (localStorage `lulupet.devI18n`). Swift: L10n.englishReleased. */
export const ENGLISH_RELEASED = true;
export const LANGS = ["zh", "en"];
export const CHOICES = ["system", "zh", "en"];

let lang = "zh";
let dict = {};
let taProvider = null;

export const getLang = () => lang;
export const setLang = (l) => { lang = LANGS.includes(l) ? l : "zh"; };
export const setDictionary = (d) => { dict = d ?? {}; };
/** Who "TA" is when a call does not say: → {name, friend} of the current pair, or null (no pair). */
export const setTaProvider = (f) => { taProvider = f; };
export const currentTa = () => taProvider?.() ?? null;

/** The locale for dates, times and numbers in the current language. */
export const locale = () => (lang === "en" ? "en-US" : "zh-CN");

/** "更新@@button" → "更新" (the part after @@ only tells two uses of one Chinese string apart). */
const source = (key) => {
  const i = key.lastIndexOf("@@");
  return i > 0 ? key.slice(0, i) : key;
};

/** {ta} {Ta} {ta's} {Ta's}: English only, no Chinese counterpart. The pair's own name, else your partner / friend. */
function taText(token, who) {
  const w = typeof who === "string" ? { name: who } : who;
  let s = w?.name || (w?.friend ? "your friend" : "your partner");
  if (!w?.name && token[0] === "T") s = "Y" + s.slice(1);
  return token.endsWith("'s") ? `${s}'s` : s;
}

/** `{name}` → params.name, in one pass (a value with braces stays as it is); unknown placeholders stay, a null value
 * is empty. `translated`: the TA tokens are filled from params.ta, else from the current pair. */
export function fill(text, params, translated = false) {
  const p = params ?? {};
  return text.replace(/\{(Ta's|ta's|[A-Za-z_][A-Za-z0-9_]*)\}/g, (m, name) => {
    if (translated && /^[Tt]a('s)?$/.test(name)) return taText(name, Object.hasOwn(p, "ta") ? p.ta : currentTa());
    return Object.hasOwn(p, name) ? String(p[name] ?? "") : m;
  });
}

/** A dictionary entry → the form to use, or null (nothing usable: show the Chinese). A plural {one, other} is picked by
 * `params.n`, or by the placeholder its `by` names. */
function form(e, params) {
  if (typeof e === "string") return e;
  if (typeof e?.other !== "string") return null;
  return params?.[e.by ?? "n"] === 1 && typeof e.one === "string" ? e.one : e.other;
}

/** The text for `key` in the current language. */
export function t(key, params) {
  const text = lang !== "zh" && Object.hasOwn(dict, key) ? form(dict[key], params) : null;
  return fill(text ?? source(key), params, text !== null);
}

/** Marks a key for a constant table that is translated where it is shown: {label: tk("小")} … t(x.label). */
export const tk = (key) => key;

/** The device's language from its preference list: Chinese of any kind, else English (nothing known: Chinese). */
export const systemLang = (preferred = []) => (!preferred[0] || /^zh\b/i.test(preferred[0]) ? "zh" : "en");

/**
 * The language to run in. `choice` = what is stored on this device ("system" | "zh" | "en" | null = nothing yet),
 * `existing` = this device ran LuluPet before: it stays Chinese until switched; a new install follows the system.
 * → {lang, choice} (`choice` is what to store).
 */
export function resolveLang({ choice = null, preferred = [], existing = false } = {}) {
  const c = CHOICES.includes(choice) ? choice : existing ? "zh" : "system";
  return { lang: c === "system" ? systemLang(preferred) : c, choice: c };
}
