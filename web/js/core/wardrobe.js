// 造型衣橱 (v0.30): the model behind the outfit picker sheet (js/ui/wardrobe.js) — sections, badges, seasons,
// the pin / auto-rotation state — and the thumbnail geometry (manifest `outfitThumbs`, built by
// tools/build_web_assets.py). Pure: no DOM, no store; the UI hands in what it read.
//
// Every outfit can be put on any day; a 节日造型 one is only picked by the app itself (launch, rotation) in its season.
// 「新」 = the Mac's rule (LuluCore Wardrobe.newestSince): the outfits whose `since`
// (manifest, copied from outfits.json) is the newest version among the character's outfits — compared as versions,
// not strings. 「不想自动换到它」 = the Mac's `outfitRotationExclude` (badge 不自动换; never on 试玩 cards).

import { getLang, t, tk } from "./i18n.js";
import { choices, inSeason, eligible, regularOutfits, rotationPool } from "./outfits.js";

export const AUTO_MINUTES = 30;
export const SECTION_TITLES = Object.freeze({ daily: tk("日常"), seasonal: tk("节日造型"), trial: tk("试玩") });

/** When the app puts a season's outfits on by itself, in words. */
export const SEASON_WINDOWS = Object.freeze({ christmas: tk("12 月会默认穿"), springFestival: tk("春节前后会默认穿") });

/** "0.28" / "v0.28.1" → [0, 28, 0] / [0, 28, 1]; anything else → null (Mac AppVersion). */
export function parseVersion(s) {
  if (typeof s !== "string") return null;
  const parts = s.trim().replace(/^[vV]/, "").split(".");
  if (parts.length < 1 || parts.length > 3 || !parts.every((p) => /^[0-9]+$/.test(p))) return null;
  const n = parts.map(Number);
  while (n.length < 3) n.push(0);
  return n;
}

const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The newest `since` among `outfits` ([{since}]) as [major, minor, patch], or null when none has one. */
export function newestSince(outfits) {
  let best = null;
  for (const o of outfits) {
    const v = parseVersion(o.since);
    if (v && (!best || cmp(v, best) > 0)) best = v;
  }
  return best;
}

/**
 * outfits: [{id, label, season, trial, since}] in manifest order; current: id worn now; pinned: id or null; yielding:
 * my Mac holds the seat (the picker is read-only); excluded: [ids] marked 「不想自动换到它」; now (ms) + tz for the season.
 * → {sections: [{id, title, cards}], current, pinned, auto, canChoose, canRandomize, newCount}
 *   card: {id, label, current, pinned, seasonal, season, inSeason, seasonText, isNew, excluded, canExclude, trial, enabled}
 */
export function wardrobeModel({ outfits, current, pinned = null, yielding = false, excluded = [], now, tz }) {
  const ids = outfits.map((o) => o.id);
  const seasons = Object.fromEntries(outfits.filter((o) => o.season).map((o) => [o.id, o.season]));
  const trials = outfits.filter((o) => o.trial).map((o) => o.id);
  const labels = Object.fromEntries(outfits.map((o) => [o.id, o.label || o.id]));
  const newest = newestSince(outfits);
  const sinceOf = Object.fromEntries(outfits.map((o) => [o.id, parseVersion(o.since)]));
  const ex = new Set(Array.isArray(excluded) ? excluded : []);
  const rows = choices(ids, labels, seasons, current, trials);
  const cards = rows.map((r) => {
    const season = r.trial ? null : seasons[r.name] ?? null;
    return {
      id: r.name,
      label: labels[r.name],
      current: r.current,
      pinned: r.name === pinned,
      seasonal: !!season,
      season,
      inSeason: !!season && inSeason(season, now, tz),
      seasonText: season ? t(SEASON_WINDOWS[season] ?? tk("节日期间会默认穿")) : null,
      isNew: !!newest && !!sinceOf[r.name] && cmp(sinceOf[r.name], newest) === 0,
      excluded: !r.trial && ex.has(r.name),
      canExclude: !r.trial,
      trial: !!r.trial,
      enabled: !yielding,
    };
  });
  const section = (id, pick) => ({ id, title: t(SECTION_TITLES[id]), cards: cards.filter(pick) });
  const sections = [
    section("daily", (c) => !c.seasonal && !c.trial),
    section("seasonal", (c) => c.seasonal),
    section("trial", (c) => c.trial),
  ].filter((s) => s.cards.length);
  return {
    sections,
    current,
    pinned: pinned != null,
    auto: pinned == null && !yielding,
    canChoose: !yielding,
    // 随机换一套: some other outfit the rotation may pick (Mac Wardrobe.canRandomize)
    canRandomize: !yielding && eligible(rotationPool(regularOutfits(ids, trials), ex), seasons, now, tz).some((o) => o !== current),
    newCount: cards.filter((c) => c.isNew).length,
  };
}

/** The badges of a card, in display order (Mac: 当前, 已固定, 节日造型, 新, 不自动换; 试玩 is the web's): [{kind, text}]. */
export function badges(card) {
  return [
    card.current ? { kind: "current", text: t("当前@@outfit") } : null,
    card.pinned ? { kind: "pinned", text: t("已固定") } : null,
    card.seasonal ? { kind: "seasonal", text: t("节日造型") } : null,
    card.trial ? { kind: "trial", text: t("试玩") } : null,
    card.isNew ? { kind: "new", text: t("新@@outfit") } : null,
    card.excluded ? { kind: "excluded", text: t("不自动换") } : null,
  ].filter(Boolean);
}

/** A card's accessible name: 「小熊，当前，已固定」 / 「圣诞树，节日造型，12 月会默认穿」. */
export function cardName(card) {
  return [card.label, ...badges(card).map((b) => b.text), card.seasonText,
    !card.enabled && !card.current ? t("现在不能换") : null].filter(Boolean).join(getLang() === "en" ? ", " : "，");
}

/**
 * The stored exclusions after 「不想自动换到它」 on / off (Mac Wardrobe.effect(.setExcluded) + ConfigStore format):
 * all = {character: [ids]}; → the new dict (sorted list; the character's entry removed when empty), or null = no change
 * (unknown outfit, a 试玩 one, or already so).
 */
export function setExcluded(all, character, outfit, on, { ids, trials = [] }) {
  if (!ids.includes(outfit) || trials.includes(outfit)) return null;
  const cur = new Set(Array.isArray(all?.[character]) ? all[character] : []);
  if (cur.has(outfit) === on) return null;
  if (on) cur.add(outfit); else cur.delete(outfit);
  const next = { ...(all && typeof all === "object" && !Array.isArray(all) ? all : {}) };
  if (cur.size) next[character] = [...cur].sort(); else delete next[character];
  return next;
}

/**
 * CSS for one thumbnail cell shown `px` CSS pixels wide: {width, height, size: [bgW, bgH], pos: [x, y]} (background-size
 * / -position in px). thumbs = manifest.outfitThumbs[c] {w, h, cols, count}; index = outfits[o].thumb.
 */
export function thumbStyle(thumbs, index, px) {
  const s = px / thumbs.w;
  const rows = Math.ceil(thumbs.count / thumbs.cols);
  return {
    width: px,
    height: Math.round(thumbs.h * s),
    size: [thumbs.cols * thumbs.w * s, rows * thumbs.h * s],
    pos: [-(index % thumbs.cols) * thumbs.w * s, -Math.floor(index / thumbs.cols) * thumbs.h * s],
  };
}

/**
 * The hover animation, drawn on a canvas `px` wide (height px × crop[3] / crop[2]): the idle sprite sheet's cell `cell`
 * (manifest clip {cols, w, h, src}) placed so that source rect `crop` ([x, y, w, h], outfits[o].thumbCrop) fills the
 * canvas — the same framing as the still thumbnail; the canvas clips what reaches past it.
 * → drawImage arguments {sx, sy, sw, sh, dx, dy, dw, dh}.
 */
export function spriteDraw(clip, crop, px, cell) {
  const s = px / crop[2];               // source px → canvas px
  return {
    sx: (cell % clip.cols) * clip.w, sy: Math.floor(cell / clip.cols) * clip.h, sw: clip.w, sh: clip.h,
    dx: -crop[0] * s, dy: -crop[1] * s, dw: clip.src[0] * s, dh: clip.src[1] * s,
  };
}
