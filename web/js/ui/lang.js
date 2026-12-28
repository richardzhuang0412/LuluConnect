// The page's language, set before anything renders: app.js imports this first. Stored per device (never synced):
// `lulupet.uiLang` = "system" | "zh" | "en". Until ENGLISH_RELEASED, nothing happens unless the developer flag
// `localStorage["lulupet.devI18n"] = "1"` is set. Reads localStorage itself (js/ui/store.js would pull in modules
// before the language is set). Changing the language reloads the page. docs/i18n.md.

import en from "../i18n/en.js";
import { ENGLISH_RELEASED, currentTa, getLang, resolveLang, setDictionary, setLang, t } from "../core/i18n.js";

const CHOICE = "lulupet.uiLang", FLAG = "lulupet.devI18n";
export const LANG_DB = "lulupet-i18n";

const read = (k) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } };
const write = (k, v) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* blocked */ } };

/** Whether the language setting exists for this person (released, or the developer flag). */
export const languageSettingVisible = () => ENGLISH_RELEASED || read(FLAG) === "1";

export const languageChoice = () => read(CHOICE);

export function setLanguageChoice(choice, reload = () => globalThis.location?.reload()) {
  write(CHOICE, choice);
  reload();
}

/** Translates static HTML: `data-i18n` (the element's text; the attribute may name the key) and
 * `data-i18n-attr="title,aria-label"` (those attributes). Chinese: nothing to do. */
export function applyI18n(root) {
  if (getLang() === "zh" || !root) return;
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.getAttribute("data-i18n") || el.textContent.trim());
  }
  for (const el of root.querySelectorAll("[data-i18n-attr]")) {
    for (const name of el.getAttribute("data-i18n-attr").split(",").map((s) => s.trim())) {
      const value = el.getAttribute(name);
      if (value) el.setAttribute(name, t(value));
    }
  }
}

/** The service worker cannot read localStorage: it gets the language from IndexedDB (sw.js swLang). */
function publishToWorker(lang, idb = globalThis.indexedDB) {
  if (!idb) return;
  try {
    const req = idb.open(LANG_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(lang, "lang");
        tx.oncomplete = tx.onerror = () => db.close();
      } catch { db.close(); }
    };
  } catch { /* blocked */ }
}

/** The other places that need the language: the service worker and, on Windows / Linux, the main process. While
 * English is hidden both are told "zh", so a language tried with the developer flag does not stick. */
function report(lang, dev) {
  publishToWorker(lang);
  const desktop = globalThis.window?.luluDesktop;
  if (!desktop?.setPrefs) return;
  const prefs = desktop.getPrefsSync?.() ?? {};
  if ((prefs.lang ?? "zh") !== lang || (prefs.devI18n === true) !== dev) {
    Promise.resolve(desktop.setPrefs({ lang, devI18n: dev })).catch(() => {});
  }
}

export function bootLang() {
  setDictionary(en);
  // classic scripts (windows/renderer/desktop-early.js) reach t() here
  if (globalThis.window) globalThis.window.luluI18n = { t, getLang, currentTa };
  const dev = read(FLAG) === "1";
  if (!languageSettingVisible()) {
    setLang("zh");
    report("zh", dev);
    return "zh";
  }
  const nav = globalThis.navigator;
  const stored = languageChoice();
  // ran before: a saved connection, or a version's update log was seen
  const existing = read("lulupet.config") != null || read("lulupet.whatsNewSeen") != null;
  const r = resolveLang({ choice: stored, preferred: nav?.languages ?? [nav?.language].filter(Boolean), existing });
  if (stored !== r.choice) write(CHOICE, r.choice);
  setLang(r.lang);
  const doc = globalThis.document;
  if (doc?.documentElement && r.lang !== "zh") {
    doc.documentElement.lang = r.lang;
    applyI18n(doc);
  }
  report(r.lang, dev);
  return r.lang;
}

bootLang();
