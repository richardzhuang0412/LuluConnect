// Multi-pair model: one profile holds up to MAX_PAIRS pairs. Pure data + naming rules; no DOM, no storage access.
// Stored as localStorage `lulupet.pairs` = {v: 1, current, items: [{id, config, alias?, mode?, addedAt}]}. `config` is in
// the `lulupet.config` stored form. Pair ids are routing ids / hashes, never codes. items[0] is the primary pair: it keeps
// the legacy storage / database / lock names so a downgraded build still opens it.

import { validateConfig, storedConfig } from "./config.js";
import { parseHostedCode, derive, base32lower } from "./e2e.js";
import { CHAR_NAME } from "./seat-pick.js";
import * as i18n from "./i18n.js";

export const PAIRS_KEY = "pairs";
export const CHARACTER_KEY = "character";
export const PAIRS_VERSION = 1;
export const MAX_PAIRS = 5;
export const ALIAS_MAX = 12;
/** Storage keys that exist once per pair (the primary keeps the legacy unscoped name). `lulupet.remindPairs` is not one:
 * it is profile-level (it names the pair of every snoozed reminder), so it survives removing / promoting the primary. */
export const PER_PAIR_KEYS = Object.freeze(["lastReadTs", "outbox", "sentKeys", "answeredReminds", "seatUnverified", "push",
  "upgradeNoticedFor", "upgradePingSent"]);

const MODES = ["couple", "friend"];

/** Stable id for a (non-solo) config: hosted = relay routing id; self-hosted = "f" + 32 hash chars of url + code. */
export async function pairIdFor(config) {
  if (!config || config.server === "solo") throw new Error("solo has no pair id");
  if (config.server === "hosted") {
    const secret = parseHostedCode(config.pairCode);
    if (!secret) throw new Error("bad hosted code");
    return (await derive(secret)).routingId;
  }
  const data = new TextEncoder().encode(config.databaseURL + "\n" + config.pairCode);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data));
  return "f" + base32lower(digest).slice(0, 32);
}

const cleanMode = (m) => (MODES.includes(m) ? m : undefined);
function cleanAlias(a) {
  if (typeof a !== "string") return undefined;
  const t = a.trim();
  return t !== "" && [...t].length <= ALIAS_MAX ? t : undefined;
}
const clipAlias = (a) => (typeof a === "string" ? [...a.trim()].slice(0, ALIAS_MAX).join("").trim() || undefined : undefined);

function makeItem({ id, config, mode, alias, addedAt }) {
  const item = { id, config, addedAt };
  const m = cleanMode(mode);
  if (m) item.mode = m;
  const al = alias;
  if (al) item.alias = al;
  return item;
}

/** Stored value → Pairs, or null when it is not {v: 1, items: []}. Bad / solo / duplicate / surplus items are dropped. */
export function parsePairs(raw) {
  if (raw === null || typeof raw !== "object" || raw.v !== PAIRS_VERSION || !Array.isArray(raw.items)) return null;
  const items = [];
  const seen = new Set();
  for (const it of raw.items) {
    if (items.length >= MAX_PAIRS) break;
    if (it === null || typeof it !== "object" || typeof it.id !== "string" || it.id === "" || seen.has(it.id)) continue;
    const r = validateConfig(it.config);
    if (!r.ok || r.config.server === "solo") continue;
    seen.add(it.id);
    items.push(makeItem({
      id: it.id, config: storedConfig(r.config), mode: it.mode, alias: cleanAlias(it.alias),
      addedAt: Number.isFinite(it.addedAt) ? it.addedAt : 0,
    }));
  }
  const current = items.some((i) => i.id === raw.current) ? raw.current : (items[0]?.id ?? null);
  return { v: PAIRS_VERSION, current, items };
}

export function addPair(pairs, { id, config, mode, alias }, now) {
  if (pairs.items.length >= MAX_PAIRS) throw new Error("full");
  if (pairs.items.some((i) => i.id === id)) throw new Error("duplicate");
  const items = [...pairs.items, makeItem({ id, config, mode, alias: cleanAlias(alias), addedAt: now })];
  return { ...pairs, items, current: pairs.items.length === 0 ? id : pairs.current };
}

export function removePair(pairs, id) {
  const items = pairs.items.filter((i) => i.id !== id);
  const promoted = pairs.items[0]?.id === id && items.length > 0 ? items[0].id : null;
  const current = items.some((i) => i.id === pairs.current) ? pairs.current : (items[0]?.id ?? null);
  return { pairs: { ...pairs, items, current }, promoted };
}

export const setCurrent = (pairs, id) => (pairs.items.some((i) => i.id === id) ? { ...pairs, current: id } : pairs);

export function setAlias(pairs, id, alias) {
  const al = clipAlias(alias);
  return {
    ...pairs,
    items: pairs.items.map((i) => {
      if (i.id !== id) return i;
      const { alias: _drop, ...rest } = i;
      return al ? { ...rest, alias: al } : rest;
    }),
  };
}

export const primaryOf = (pairs) => pairs.items[0] ?? null;
export const currentOf = (pairs) => pairs.items.find((i) => i.id === pairs.current) ?? null;
export const isPrimary = (pairs, id) => pairs.items[0]?.id === id;

/** localStorage key prefix for a pair's per-pair keys. */
export const scopedPrefix = (id, primary) => (primary ? "lulupet." : "lulupet.pair." + id + ".");
/** IndexedDB history database name. */
export const historyDbName = (id, primary) => (primary ? "lulupet" : "lulupet-pair-" + id);
/** Web Lock name that makes one tab own the pair's channel. */
export const lockNameFor = (id, primary) => (primary ? "lulupet-channel" : "lulupet-channel:" + id);

/** What this pair is called on screen: the alias, else the partner character's name. */
export const pairName = (item, partnerCharacter) => item.alias || (CHAR_NAME[partnerCharacter] && i18n.t(CHAR_NAME[partnerCharacter]));

const pairedOf = (rawConfig) => {
  const r = validateConfig(rawConfig);
  return r.ok && r.config.server !== "solo" ? r.config : null;
};

/**
 * Build the pairs list from storage values (already JSON-parsed) the first time, so an existing profile keeps working.
 * A parsable `rawPairs` is returned unchanged. Otherwise a paired config becomes the single primary item
 * (`addedAt: 0` marks "came from migration"); a solo / missing config gives zero items. `character` is the profile character.
 */
export async function migratePairs({ rawPairs, rawConfig, idFor }) {
  const v = validateConfig(rawConfig);
  const character = v.ok ? (v.config.server === "solo" ? v.config.character : v.config.seat) : null;
  const existing = parsePairs(rawPairs);
  if (existing) return { pairs: existing, character, changed: false };
  const paired = pairedOf(rawConfig);
  const empty = { v: PAIRS_VERSION, current: null, items: [] };
  if (!paired) return { pairs: empty, character, changed: true };
  const id = await idFor(storedConfig(paired));
  return { pairs: { v: PAIRS_VERSION, current: id, items: [makeItem({ id, config: storedConfig(paired), addedAt: 0 })] }, character, changed: true };
}

/**
 * `lulupet.config` may have been rewritten (setup form, older build): make items[0] match it again. A different pair id
 * replaces items[0] in place (mode / alias cleared; a duplicate further down is dropped), or becomes the primary when
 * the list is empty. Same id but a different stored form (e.g. the seat) just refreshes items[0].config.
 * A solo or missing config leaves the list alone.
 */
export async function reconcilePairs(pairs, rawConfig, idFor) {
  const paired = pairedOf(rawConfig);
  if (!paired) return { pairs, changed: false };
  const config = storedConfig(paired);
  const id = await idFor(config);
  const first = pairs.items[0];
  if (!first) return { pairs: addPair(pairs, { id, config }, 0), changed: true };
  if (first.id === id) {
    if (JSON.stringify(first.config) === JSON.stringify(config)) return { pairs, changed: false };
    return { pairs: { ...pairs, items: [{ ...first, config }, ...pairs.items.slice(1)] }, changed: true };
  }
  const items = [makeItem({ id, config, addedAt: first.addedAt }), ...pairs.items.slice(1).filter((i) => i.id !== id)];
  const current = items.some((i) => i.id === pairs.current) ? pairs.current : id;
  return { pairs: { ...pairs, items, current }, changed: true };
}
