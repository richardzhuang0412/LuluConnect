// What one Worker isolate keeps in memory between requests, and the constants the tests need.
//
// Kept out of index.js on purpose: workerd treats every named export of the main module as an entrypoint and refuses
// to start when one is not a function or handler object ("Incorrect type for map entry 'THROTTLE_MEMO_MS'"). So
// index.js exports only functions and classes; constants and per-isolate objects live here.

import { StatsCollector } from "../../core/stats.js";
import { AppQuota } from "../../core/apps.js";

/** How long this isolate repeats a room's "room" / "writes" 429 by itself (index.js throttledAnswer). */
export const THROTTLE_MEMO_MS = 2_000;
/** "pairs/<id> room" | "pairs/<id> writes" → until (ms). */
export const throttle = new Map();
/** §38: this isolate's statistics counters (memory only; core/stats.js). */
export const collector = new StatsCollector();
/** 停用旧版本: room → when this isolate last told the room's object about a request it rejected (≤ 1 per room per hour). */
export const oldMarks = new Map();

// v0.35.2: tools reads per minute per device + room (edge-cache.js HotTracker): this isolate's memory only.
import { HotTracker } from "./edge-cache.js";
export const hotReads = new HotTracker();

/** §50: this isolate's view of the approved apps' daily request counts (core/apps.js: synced with the statistics flush). */
export const appQuota = new AppQuota();
