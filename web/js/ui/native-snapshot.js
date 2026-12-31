// A small snapshot of the page for a native shell that shows it outside the page: the iOS app's home-screen widget
// (ios/README.md). The app passes it on through `window.luluDesktop.widgetSnapshot(snapshot)`; nothing else reads it.
// Pure: app.js gathers the values, this only shapes and trims them (the widget has room for a line, not a story).

import { conditionFromWMO, emoji } from "../core/weather.js";

const LINE_MAX = 60;
const CHARACTERS = ["lulu", "lumei"];
const str = (v, max = 40) => (typeof v === "string" && v ? v.slice(0, max) : null);
const look = (l) => ({ character: CHARACTERS.includes(l?.character) ? l.character : "lulu", outfit: str(l?.outfit) });

/** 「☀️ 23°」 from a cached weather snapshot (weather-card.js `snapshotFor`), or null. */
export function weatherLine(snap) {
  if (!snap || !Number.isFinite(snap.temperature)) return null;
  const condition = snap.condition ?? conditionFromWMO(snap.code, snap.cloudCover);
  return `${emoji(condition, snap.isDay)} ${Math.round(snap.temperature)}°`;
}

/**
 * Who I am in the pair the widget is about: what TA sees on my seat there. `own` = the pet in the app {character,
 * outfit} (the primary pair's seat); `mine` = that pair's last read of my seat {identity: {character, outfit},
 * yielding}, undefined until read. Another pair's seat can hold another character (my Mac or an earlier install wrote it).
 */
export function myLookIn({ own, primary, mine }) {
  const seat = mine?.identity;
  if (primary || !CHARACTERS.includes(seat?.character)) return own;
  if (mine.yielding) return { character: seat.character, outfit: seat.outfit };   // my Mac is on that seat, in its own outfit
  return seat.character === own.character ? own : { character: seat.character, outfit: own.outfit };   // app.js publishLook sends mine to every pair
}

/**
 * solo: 一个人用 (no TA). me / ta: {character, outfit}; taName; badge: partnerBadge() ({dot, text}); online;
 * place: TA's presence place ({name}); weather: weatherLine(…) or null; last: {mine, line, at} (the latest message
 * either way) or null; now (ms). → a plain JSON-able object, version 1.
 */
export function widgetSnapshot({ solo = false, me, ta, taName, badge, online = false, place = null, weather = null, last = null, now = Date.now() }) {
  const line = last && typeof last.line === "string" ? last.line.replace(/\s+/g, " ").trim() : "";
  return {
    v: 1,
    at: now,
    solo: !!solo,
    me: look(me),
    ta: solo ? null : {
      ...look(ta),
      name: str(taName, 12) ?? "TA",
      online: !!online,
      dot: str(badge?.dot, 8) ?? "",
      status: str(badge?.text, 30) ?? "",
      place: str(place?.name, 20),
      weather: str(weather, 16),
    },
    last: line ? {
      mine: !!last.mine,
      line: line.length > LINE_MAX ? line.slice(0, LINE_MAX - 1) + "…" : line,
      at: Number.isFinite(last.at) ? last.at : now,
    } : null,
  };
}
