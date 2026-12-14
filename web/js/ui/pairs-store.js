// localStorage side of the multi-pair model (core/pairs.js): load / save `lulupet.pairs`, the profile character,
// first-boot migration, and per-pair scoped keys. `lulupet.config` always mirrors items[0] (the primary pair).

import { PAIRS_KEY, CHARACTER_KEY, PAIRS_VERSION, parsePairs, migratePairs, reconcilePairs, pairIdFor, scopedPrefix, primaryOf } from "../core/pairs.js";
import { parseConfig } from "./deps.js";

const PREFIX = "lulupet.";
const EMPTY = () => ({ v: PAIRS_VERSION, current: null, items: [] });

function readJson(storage, key) {
  try {
    const raw = storage.getItem(PREFIX + key);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  try { storage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* quota / blocked */ }
}

/**
 * Run once per page load before anything reads the config: migrate, reconcile, save if changed. Never writes
 * `lulupet.config`. Never throws: if the id derivation fails, nothing is written and the app keeps running on the
 * single `lulupet.config` as before (`idFor` is injectable for tests).
 */
export async function bootPairs(storage = localStorage, idFor = pairIdFor) {
  try {
    const rawConfig = readJson(storage, "config");
    const m = await migratePairs({ rawPairs: readJson(storage, PAIRS_KEY), rawConfig, idFor });
    const r = await reconcilePairs(m.pairs, rawConfig, idFor);
    if (m.changed || r.changed) writeJson(storage, PAIRS_KEY, r.pairs);
    if (m.character && readJson(storage, CHARACTER_KEY) == null) writeJson(storage, CHARACTER_KEY, m.character);
    return r.pairs;
  } catch {
    return loadPairs(storage);   // no error text: it could carry config details
  }
}

export const loadPairs = (storage = localStorage) => parsePairs(readJson(storage, PAIRS_KEY)) ?? EMPTY();

/** Save the list; `lulupet.config` is rewritten only when the primary's stored form differs from what is there. */
export function savePairs(pairs, storage = localStorage) {
  writeJson(storage, PAIRS_KEY, pairs);
  const primary = primaryOf(pairs);
  if (!primary) return;
  const want = JSON.stringify(primary.config);
  let have = null;
  try { have = storage.getItem(PREFIX + "config"); } catch { /* blocked */ }
  if (have !== want) {
    try { storage.setItem(PREFIX + "config", want); } catch { /* quota / blocked */ }
  }
}

export function profileCharacter(storage = localStorage) {
  const c = readJson(storage, CHARACTER_KEY);
  return c === "lulu" || c === "lumei" ? c : null;
}
export const setProfileCharacter = (c, storage = localStorage) => writeJson(storage, CHARACTER_KEY, c);

/** Same get / set / remove semantics as ui/store.js `store`, over this pair's key prefix (the primary keeps the legacy names). */
export function scopedStore(id, primary, storage = localStorage) {
  const prefix = scopedPrefix(id, primary);
  return {
    get(k, fallback = null) {
      try {
        const raw = storage.getItem(prefix + k);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(k, v) {
      try { storage.setItem(prefix + k, JSON.stringify(v)); } catch { /* quota / blocked */ }
    },
    remove(k) {
      try { storage.removeItem(prefix + k); } catch { /* blocked */ }
    },
  };
}

/** A pair item's config in normalized form (hosted gets its relay URL), or null. */
export const pairConfig = (item) => parseConfig(item.config);
