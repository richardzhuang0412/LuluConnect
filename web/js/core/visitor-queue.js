// Visitor queue rules (multi-pair phase 3, port of the Mac VisitorQueue; times in ms). While one pair's visitor is on
// screen, another pair's messages wait here: FIFO by pair, a pair's later messages join its entry, at most `cap` pairs.
// An entry older than maxWaitMs is not walked in late; next() hands its items back as `late` (the away/queued batch).
// The visitor may stay far longer (each of its pair's live messages restarts the stay), so the caller also arms a timer
// for nextDeadline() and hands takeStale() to the same late path when it fires.

export const VISITOR_MAX_WAIT_MS = 120_000;
export const VISITOR_QUEUE_CAP = 3;

/** An incoming message from another pair queues only behind a pair-owned visitor on screen. A via-less (card) visitor has no pair, so followers merge as before. */
export const queuesBehindVisitor = ({ local, visitorPresent, incoming, visitor }) =>
  !local && visitorPresent && visitor != null && incoming != null && incoming !== visitor;

export class VisitorQueue {
  #entries = [];   // { pair, items, at }: `at` is when the pair first queued

  constructor({ maxWaitMs = VISITOR_MAX_WAIT_MS, cap = VISITOR_QUEUE_CAP } = {}) {
    this.maxWaitMs = maxWaitMs;
    this.cap = cap;
  }

  /** Pairs in waiting order. */
  get pairs() { return this.#entries.map((e) => e.pair); }

  get isEmpty() { return this.#entries.length === 0; }

  /** "joined" a pair already waiting, "queued" a new pair, "overflow" a new pair with the queue full (caller sends it to the away batch). */
  offer(item, pair, now) {
    const entry = this.#entries.find((e) => e.pair === pair);
    if (entry) { entry.items.push(item); return "joined"; }
    if (this.#entries.length >= this.cap) return "overflow";
    this.#entries.push({ pair, items: [item], at: now });
    return "queued";
  }

  /** Pops the oldest entry that has not gone stale; stale ones before it come back as `late` items. */
  next(now) {
    const late = [];
    while (this.#entries.length) {
      const e = this.#entries.shift();
      if (now - e.at > this.maxWaitMs) late.push(...e.items);
      else return { admit: { pair: e.pair, items: e.items }, late };
    }
    return { admit: null, late };
  }

  /** When the oldest entry goes stale (ms), or null with nobody waiting. */
  nextDeadline() {
    return this.#entries.length ? Math.min(...this.#entries.map((e) => e.at)) + this.maxWaitMs : null;
  }

  /** Takes every stale entry (wherever it sits); returns their items in waiting order, the fresh keep their places. */
  takeStale(now) {
    const stale = this.#entries.filter((e) => now - e.at > this.maxWaitMs);
    this.#entries = this.#entries.filter((e) => !stale.includes(e));
    return stale.flatMap((e) => e.items);
  }

  /** Removes one pair's entry (the pair was removed); returns its items. */
  drop(pair) {
    const i = this.#entries.findIndex((e) => e.pair === pair);
    return i < 0 ? [] : this.#entries.splice(i, 1)[0].items;
  }

  /** Withdraws the items `pred` matches (handled elsewhere); an entry left empty goes. Returns them in waiting order. */
  removeWhere(pred) {
    const out = [];
    for (const e of this.#entries) {
      const keep = [];
      for (const item of e.items) (pred(item) ? out : keep).push(item);
      e.items = keep;
    }
    this.#entries = this.#entries.filter((e) => e.items.length);
    return out;
  }

  /** Empties the queue; returns every item in waiting order. */
  removeAll() { return this.#entries.splice(0).flatMap((e) => e.items); }
}
