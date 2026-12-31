// Multi-pair runtime: one channel per pair, all running at once; which pair is current; add / remove, and promoting
// the next pair to primary when the primary is removed. The primary (items[0]) keeps the legacy storage keys, history
// database, push key record and Web Lock name, so a downgraded build still opens it (core/pairs.js naming rules).
// A removed pair's chat history stays on this device (as the Mac's `pairs/<old id>/`): an extra's `lulupet-pair-<id>`
// database is kept, a removed primary's is copied there first. Only a listed pair's database is ever opened, so an
// archived one has no channel and no lock; adding that pair again (same id, pair code and seat) finds its history:
// as an extra in that database, as the primary through openHistory's `archive`. 「清除本机设置」 deletes them all.
//
//   const rt = createPairsRuntime({pairs, createChannel, createStore, deviceId, defaultOutfits, character});
//   rt.on("message", (detail, pair) => …);     // every pair's channel, pairs added later included
//   await rt.startAll({onError});               // the primary; the others while this tab owns the primary's lock
//   rt.watchOtherTabs(() => location.reload());  // another tab changed the pair list → stop, then reload
//   await rt.setCurrent(id);                    // persisted; no channel restarts
//   await rt.add({config, mode, alias});        // throws "full" / "duplicate"
//   await rt.setAlias(id, alias);               // "" clears; pair.name() follows; fires "renamed"
//   const {reload} = await rt.remove(id, {relay}); // fires "removed" once its channel is stopped (the app stops its side state)

import { addPair, removePair, setCurrent as withCurrent, setAlias as withAlias, pairIdFor, scopedPrefix, historyDbName, lockNameFor, pairName,
  PER_PAIR_KEYS } from "../core/pairs.js";
import { validateConfig, storedConfig } from "../core/config.js";
import { savePairs, loadPairs, scopedStore, pairConfig } from "./pairs-store.js";
import { openHistory, moveHistory, deleteHistory, createIDBBackend, createMemoryBackend } from "../net/history-db.js";
import { savePairKey, clearPairKey, readPairKeys } from "../net/push-keys.js";
import { createPairDb } from "../net/pair-db.js";

const PREFIX = "lulupet.";
const CHARACTERS = ["lulu", "lumei"];
const PRIMARY_PUSH_ID = "pair";
const pushKeyId = (id, primary) => (primary ? PRIMARY_PUSH_ID : "pair:" + id);
const otherSeat = (seat) => (seat === "lulu" ? "lumei" : "lulu");
const defaultBackends = (idb) => (name) => (idb ? createIDBBackend(idb, name) : createMemoryBackend());
/**
 * Takes the Web Lock `name` ahead of every tab waiting for it ({steal: true}) and holds it until this page unloads.
 * Resolves once held (at once without Web Locks).
 */
const holdLockDefault = (name) => new Promise((held) => {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) { held(); return; }
  locks.request(name, { steal: true }, () => { held(); return new Promise(() => {}); }).catch(() => held());
});
/** What another tab's write must change for this tab's runtime to be stale: the items, in order (not `current`). */
const itemsKey = (items) => JSON.stringify(items.map((i) => [i.id, i.alias ?? null, i.mode ?? null, storedConfig(i.config)]));
const configKey = (c) => (c && typeof c === "object" ? JSON.stringify(storedConfig(c)) : null);

function storageKeys(storage) {
  const keys = [];
  try { for (let i = 0; i < storage.length; i++) keys.push(storage.key(i)); } catch { /* blocked */ }
  return keys.filter((k) => typeof k === "string");
}
function removeKey(storage, key) {
  try { storage.removeItem(key); } catch { /* blocked */ }
}
/** A pair's per-pair keys: the legacy PER_PAIR_KEYS for the primary, every `lulupet.pair.<id>.*` key for an extra. */
function removeScopedKeys(storage, id, primary) {
  if (primary) { for (const k of PER_PAIR_KEYS) removeKey(storage, PREFIX + k); return; }
  const prefix = scopedPrefix(id, false);
  for (const key of storageKeys(storage)) if (key.startsWith(prefix)) removeKey(storage, key);
}
const dropDatabase = (idb, name) => deleteHistory(idb, name).catch((e) => console.error(e));

/**
 * The primary was removed and `id` (now `pairs.items[0]`) takes its place, under the legacy names:
 * 1. the old primary's legacy PER_PAIR_KEYS go; 2. `lulupet.pair.<id>.<k>` → `lulupet.<k>` (scoped copies removed);
 * 3. with `archive` ({id, config} of the old primary), its history is archived from `lulupet` to `lulupet-pair-<old id>`
 * (kept on this device; only when DB lulupet holds its record); then this pair's history moves from `lulupet-pair-<id>`
 * to `lulupet` (only when that database holds its record; the old primary's rows never stay in `lulupet`);
 * 4. push key "pair:<id>" → "pair"; 5. `lulupet.pairs` saved, `lulupet.config` mirrors it.
 * Call it once the old primary's and this pair's channels are stopped and their history handles closed.
 * @param {{storage: Storage, idb: IDBFactory, id: string, pairs: object, archive?: {id: string, config: object},
 *   makeHistory?: (name) => object}} o
 */
export async function promoteData({ storage = globalThis.localStorage, idb = globalThis.indexedDB, id, pairs, archive, makeHistory }) {
  const item = pairs.items.find((i) => i.id === id);
  if (!item) throw new Error("not a pair");
  const backendFor = makeHistory ?? defaultBackends(idb);
  // 1 + 2 (remove() already dropped the old primary's keys; repeated here so promoteData stands on its own)
  removeScopedKeys(storage, id, true);
  const prefix = scopedPrefix(id, false);
  for (const key of storageKeys(storage)) {
    if (!key.startsWith(prefix)) continue;
    try { storage.setItem(PREFIX + key.slice(prefix.length), storage.getItem(key)); } catch { /* quota / blocked */ }
    removeKey(storage, key);
  }
  // 3: the old primary's rows are archived first (a failure is logged: promotion goes on, as it must); then moveHistory
  // clears the target, so the old primary's rows leave `lulupet` either way; an empty target is cleared too.
  const from = historyDbName(id, false), to = historyDbName(id, true);
  if (archive) {
    try {
      await moveHistory({ from: backendFor(to), to: backendFor(historyDbName(archive.id, false)),
        who: { pairCode: archive.config.pairCode, seat: archive.config.seat } });
    } catch (e) { console.error(e); }
  }
  try {
    const n = await moveHistory({ from: backendFor(from), to: backendFor(to), who: { pairCode: item.config.pairCode, seat: item.config.seat } });
    if (n === 0) { const t = backendFor(to); await t.open(); try { await t.clear(); } finally { t.close(); } }
  } catch (e) { console.error(e); }
  await dropDatabase(idb, from);
  // 4
  try {
    const had = (await readPairKeys(idb)).some((r) => r.id === pushKeyId(id, false));
    await clearPairKey(idb, PRIMARY_PUSH_ID);
    if (had) {
      await savePairKey(item.config, idb, PRIMARY_PUSH_ID);   // same pair code → the same {routingId, key}
      await clearPairKey(idb, pushKeyId(id, false));
    }
  } catch (e) { console.error(e); }
  // 5
  savePairs(pairs, storage);
}

/**
 * 「清除本机设置」: what the pairs keep outside `lulupet.*` — every `lulupet-pair-<id>` history database (the other
 * pairs' from `pairs`, read before localStorage is cleared, plus every one the browser lists: removed pairs' archived
 * histories) and every `"pair:<id>"` push key record, so neither a chat history nor a key that still opens their
 * pushes stays behind. The primary's database `lulupet` and `"pair"` record are the caller's (as before multi-pair).
 * Never throws.
 */
export async function forgetOtherPairs({ pairs, idb = globalThis.indexedDB }) {
  if (!idb) return;
  const names = new Set((pairs?.items ?? []).slice(1).map((i) => historyDbName(i.id, false)));
  try {
    if (typeof idb.databases === "function") {
      for (const d of await idb.databases()) if (typeof d?.name === "string" && d.name.startsWith(historyDbName("", false))) names.add(d.name);
    }
  } catch { /* cannot list: the listed pairs' only */ }
  let keys = [];
  try { keys = (await readPairKeys(idb)).filter((r) => typeof r.id === "string" && r.id.startsWith("pair:")); } catch { /* none */ }
  await Promise.allSettled([...[...names].map((n) => dropDatabase(idb, n)), ...keys.map((r) => clearPairKey(idb, r.id))]);
}

/**
 * The pair a message / reminder follow-up belongs to. No recorded pair id (一个人用, data from before multi-pair) →
 * `fallback()` (the current pair); a recorded id → that pair, or null once it has been removed: never another pair, so
 * a reply goes back to the pair it came from or nowhere.
 */
export const pairForId = (rt, id, fallback) => (id == null ? fallback() : rt.get(id));

/**
 * The pair a snoozed reminder's follow-up answers (`lulupet.remindPairs`, profile-level): a recorded id → that pair, or
 * null once removed; none recorded (a snooze from before multi-pair, or the map lost it) → the current pair only while
 * there is at most one pair; with 2+ pairs nobody is guessed (null: a plain reminder, no reply), as remindOwner.
 */
export const pairForRemind = (rt, id, fallback) => (id == null ? (rt.count() > 1 ? null : fallback()) : rt.get(id));

/**
 * Who answers a button on TA's reminder notification (马上 / 等会儿):
 * - the notification recorded its pair (`recorded`): that pair, or {gone} once it was removed (nothing is sent);
 * - none recorded (older notifications, own-Firebase pushes): the pair already holding that reminder; else, with one
 *   pair (or 一个人用), that pair as before; with 2+ pairs {unsure}: nobody is guessed, the app opens and the reminder
 *   is answered from its bubble once it arrives.
 * @returns {{pair: object} | {gone: true} | {unsure: true}}
 */
export function remindOwner({ pairs, get, recorded, key }) {
  if (recorded != null) { const pair = get(recorded); return pair ? { pair } : { gone: true }; }
  const holder = pairs.find((p) => p.st.pendingReminds.has(key));
  if (holder) return { pair: holder };
  return pairs.length === 1 ? { pair: pairs[0] } : { unsure: true };
}

/**
 * @param {object} o
 *   pairs            the loaded `lulupet.pairs` (bootPairs)
 *   createChannel / createStore   loadNet(); createStore(storage, prefix)
 *   character        the profile character (identity default while no Mac has written my seat)
 *   makeHistory      (dbName) → history backend (default IndexedDB)
 *   disablePush      async (pair) → turn the removed pair's push off (wired by the app)
 *   deleteRelay      async (config) → delete the pair's relay data (default createPairDb(config).delPair())
 */
export function createPairsRuntime({ pairs, createChannel, createStore, deviceId, defaultOutfits, character,
  storage = globalThis.localStorage, idb = globalThis.indexedDB, makeHistory, disablePush = async () => {},
  deleteRelay = (config) => createPairDb(config).delPair({ timeoutMs: 15_000 }), now = () => Date.now(), holdLock = holdLockDefault }) {
  const backendFor = makeHistory ?? defaultBackends(idb);
  const byId = new Map();
  const handlers = new Map();        // type → [fn(detail, pair)]
  const currentFns = [];             // fn(pair, previous)
  const histories = new Map();       // id → Promise<History>
  // add / remove / setCurrent run one at a time, each on the live list (a remove racing an add can't undo it).
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  let spent = false;                 // a remove answered {reload: true}: this runtime no longer matches storage
  // The other pairs' channels run only while this tab owns the primary's channel (its Web Lock). A tab showing
  // 「在别的标签页打开」 holds and waits for no other pair's lock, so it never takes over a pair another tab removes.
  let running = false;               // startAll ran: the other pairs follow the primary's ownership from then on
  let onStartError = (pair, e) => console.error(e);
  const started = new Set();         // ids of the other pairs whose channel this runtime started
  const startChannel = (pair) => Promise.resolve(pair.channel.start()).catch((e) => onStartError(pair, e));
  function followPrimary(state) {
    if (!running || spent) return;
    const owns = rt.primary()?.channel.active === true;
    for (const pair of rt.list()) {
      if (pair.primary) continue;
      if (owns && !started.has(pair.id)) { started.add(pair.id); startChannel(pair); }
      else if (state === "elsewhere" && started.has(pair.id)) { started.delete(pair.id); pair.channel.stop(); }
    }
  }

  const safely = (fn, ...args) => { try { fn(...args); } catch (err) { console.error(err); } };
  const listen = (pair, type, fn) => pair.channel.addEventListener(type, (e) => safely(fn, e.detail || {}, pair));
  const emit = (type, detail, pair) => { for (const fn of handlers.get(type) ?? []) safely(fn, detail, pair); };
  const currentChanged = (pair, previous) => { for (const fn of currentFns) safely(fn, pair, previous); };

  /** `extra`: not the primary pair (Windows / Linux: the local 设置 → 我 identity and the Mac check are the primary's only). */
  function identityDefaults(item, primary) {
    const d = {};
    if (CHARACTERS.includes(character)) d.character = character;
    if (item.mode) d.mode = item.mode;
    if (!primary) d.extra = true;
    return d;
  }

  function makePair(item, primary) {
    const config = pairConfig(item);
    const channel = createChannel({
      config, store: createStore(storage, scopedPrefix(item.id, primary)), deviceId, defaultOutfits,
      identityDefaults: identityDefaults(item, primary), lockName: lockNameFor(item.id, primary),
    });
    const st = { partner: null, partnerKnown: false, online: false, wasOnline: null, connected: false, link: null, unread: new Set(), pendingReminds: new Map() };
    const pair = {
      id: item.id, item, config, primary, channel, st,
      store: scopedStore(item.id, primary, storage),
      dbName: historyDbName(item.id, primary),
      archiveDb: primary ? historyDbName(item.id, false) : null,   // openHistory's `archive` (this pair removed as primary before)
      name: () => pairName(pair.item, CHARACTERS.includes(st.partner?.character) ? st.partner.character : otherSeat(config.seat)),
    };
    for (const [type, fns] of handlers) for (const fn of fns) listen(pair, type, fn);
    if (primary) channel.addEventListener("connection", (e) => followPrimary(e.detail?.state));
    return pair;
  }

  pairs.items.forEach((item, i) => byId.set(item.id, makePair(item, i === 0)));

  /** Stop the channel and close its history handle (the database may be moved or deleted next). */
  async function retire(pair) {
    started.delete(pair.id);
    pair.channel.stop();
    const h = histories.get(pair.id);
    histories.delete(pair.id);
    if (h) { try { (await h).close(); } catch { /* never opened */ } }
  }

  const rt = {
    list: () => pairs.items.map((i) => byId.get(i.id)),
    get: (id) => byId.get(id) ?? null,
    current: () => byId.get(pairs.current) ?? null,
    primary: () => (pairs.items[0] ? byId.get(pairs.items[0].id) : null),
    count: () => pairs.items.length,
    totalUnread: () => rt.list().reduce((n, p) => n + p.st.unread.size, 0),

    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
      for (const pair of byId.values()) listen(pair, type, fn);
    },
    onCurrentChange(fn) { currentFns.push(fn); },

    /** Persisted; no channel restarts. Queued behind any add / remove in progress (resolves when done). */
    setCurrent(id) {
      return serial(() => {
        if (spent || !byId.has(id) || pairs.current === id) return;
        const previous = rt.current();
        pairs = withCurrent(pairs, id);
        savePairs(pairs, storage);
        currentChanged(byId.get(id), previous);
      });
    },

    /** 改备注: saved (at most ALIAS_MAX characters, "" clears); `pair.item` is replaced, so `pair.name()` follows. */
    setAlias(id, alias) {
      return serial(() => {
        if (spent || !byId.has(id)) return;
        pairs = withAlias(pairs, id, alias);
        savePairs(pairs, storage);
        const pair = byId.get(id);
        pair.item = pairs.items.find((i) => i.id === id);
        emit("renamed", { pair }, pair);
      });
    },

    /** The page is about to reload (连接 → 删除中转数据 on the last pair): no add / remove / setCurrent / setAlias writes after this. */
    freeze() { spent = true; },

    /**
     * Starts the primary's channel; every other pair's starts once this tab owns the primary's (and stops while another
     * tab does). `onError(pair, error)`: a channel that failed to start (default console.error).
     */
    async startAll({ onError } = {}) {
      if (onError) onStartError = onError;
      running = true;
      const primary = rt.primary();
      if (!primary) return;
      const done = startChannel(primary);
      followPrimary();   // no Web Locks (or a test channel): it owns the channel already
      await done;
    },
    stopAll() {
      running = false;
      started.clear();
      for (const p of byId.values()) p.channel.stop();
    },

    /**
     * Another tab of this profile added, removed, promoted or renamed a pair (or cleared the settings): this runtime is
     * stale, so it stops every channel and stops writing, then `onStale()` (the app reloads). Only with 2+ pairs before
     * or after the change: a one-pair profile behaves as before. Switching the current pair elsewhere is not a change.
     */
    watchOtherTabs(onStale, target = globalThis) {
      const onStorage = (e) => {
        if (spent || (e.storageArea != null && e.storageArea !== storage)) return;
        if (e.key != null && e.key !== PREFIX + "pairs" && e.key !== PREFIX + "config") return;
        const fresh = loadPairs(storage);
        if (Math.max(pairs.items.length, fresh.items.length) < 2) return;
        let config = null;
        try { config = JSON.parse(storage.getItem(PREFIX + "config")); } catch { /* blocked / bad JSON */ }
        if (itemsKey(fresh.items) === itemsKey(pairs.items) && configKey(config) === configKey(pairs.items[0]?.config)) return;
        spent = true;
        rt.stopAll();
        safely(onStale);
      };
      target?.addEventListener?.("storage", onStorage);
      return () => target?.removeEventListener?.("storage", onStorage);
    },

    /** The pair's local record (for messages arriving while its 记录 tab is not open). Opened once. */
    history(pair) {
      if (!histories.has(pair.id)) {
        histories.set(pair.id, openHistory({ pairCode: pair.item.config.pairCode, seat: pair.item.config.seat },
          { backend: backendFor(pair.dbName), name: pair.dbName,
            archive: pair.archiveDb ? (makeHistory ? backendFor(pair.archiveDb) : pair.archiveDb) : undefined }));
      }
      return histories.get(pair.id);
    },

    add({ config, mode, alias } = {}) {
      return serial(async () => {
        if (spent) throw new Error("reload");
        const v = validateConfig(config);
        if (!v.ok || v.config.server === "solo") throw new Error("bad config");
        const stored = storedConfig(v.config);
        const id = await pairIdFor(stored);
        const previous = rt.current();
        pairs = addPair(pairs, { id, config: stored, mode, alias }, now());   // throws "full" / "duplicate"
        savePairs(pairs, storage);
        const pair = makePair(pairs.items.find((i) => i.id === id), pairs.items[0].id === id);
        byId.set(id, pair);
        if (pair.primary) { running = true; startChannel(pair); } else followPrimary();
        emit("added", { pair }, pair);
        if (rt.current() !== previous) currentChanged(rt.current(), previous);
        return pair;
      });
    },

    /**
     * Removes a pair from this device. With `relay`, a hosted pair's relay data is deleted first (a failure rejects
     * before anything local changes); a self-hosted Firebase pair's database is never deleted (as today).
     * - an extra pair: channel, push, its keys and push key record go; its history database stays (archived)
     *   → {reload: false}
     * - the primary with others left: its history is archived to `lulupet-pair-<id>`, the next pair is promoted
     *   (promoteData) → {reload: true}
     * - the last pair: like today's un-pair, only the channel and `lulupet.config` go (the chat history, the legacy
     *   keys and the push record stay) → {reload: true}, the welcome page
     * After {reload: true} the runtime is spent: the page must reload (further add / remove reject).
     */
    remove(id, { relay = false } = {}) {
      return serial(async () => {
        if (spent) throw new Error("reload");
        const pair = byId.get(id);
        if (!pair) return { reload: false };
        if (relay && pair.config.server === "hosted") await pair.channel.whileSilent(() => deleteRelay(pair.config));
        const previous = rt.current();
        // The primary goes and another pair is promoted: this tab takes the primary's lock ahead of a tab waiting for it,
        // and keeps it until the reload, so that tab never runs the removed pair (or reads its data mid-move).
        if (pair.primary && pairs.items.length > 1) await holdLock(lockNameFor(id, true));
        if (pairs.items.length === 1) {
          await retire(pair);
          byId.delete(id);
          pairs = removePair(pairs, id).pairs;   // before "removed": its handlers see an empty list, never a gone pair
          emit("removed", { pair }, pair);
          savePairs(pairs, storage);
          removeKey(storage, PREFIX + "config");
          spent = true;
          return { reload: true };
        }
        await retire(pair);
        try { await disablePush(pair); } catch (e) { console.error(e); }
        removeScopedKeys(storage, id, pair.primary);
        await clearPairKey(idb, pushKeyId(id, pair.primary));
        const { pairs: next, promoted } = removePair(pairs, id);   // from the live list, after the awaits
        byId.delete(id);
        pairs = next;
        emit("removed", { pair }, pair);
        if (promoted) {
          // The old primary is closed above; the promoted pair stops too, so nothing writes its old names while its
          // data moves under the legacy ones (the old primary's history is archived, then DB lulupet is refilled).
          spent = true;
          await retire(byId.get(promoted));
          await promoteData({ storage, idb, id: promoted, pairs, archive: { id, config: pair.item.config }, makeHistory: backendFor });
          return { reload: true };
        }
        savePairs(pairs, storage);   // its history database stays: archived, opened again only if it is added again
        if (rt.current() !== previous) currentChanged(rt.current(), previous);
        return { reload: false };
      });
    },
  };
  return rt;
}
