#!/usr/bin/env node
// Approved third-party apps for the hosted relay (relay/core/apps.js, docs/upgrade-compat.md §50, docs/relay-access.md).
//
//   node relay/scripts/app-key.mjs new <id> <name> [--limit N] [--beat S]   make a key; prints it ONCE (hand it to the applicant)
//   node relay/scripts/app-key.mjs rotate <id>                              new key for an existing id (old one stops after push)
//   node relay/scripts/app-key.mjs revoke <id>                              mark the app revoked (then push + deploy)
//   node relay/scripts/app-key.mjs list                                     the approved apps (no keys exist to show)
//   node relay/scripts/app-key.mjs push                                     prints the exact wrangler command (runs nothing)
//
// The list lives in ~/LuluPet-keys/approved-apps.json (override: --file <path> or $LULUPET_APPS_FILE), mode 600, HASHES ONLY:
// [{"id","name","keyHash":"<sha256 hex>","dailyLimit","minBeatS","revoked"}]. It is the value of the Wrangler secret APPROVED_APPS.
// This tool never runs wrangler and never deploys.
import { randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DAILY_LIMIT, DEFAULT_MIN_BEAT_S } from "../core/apps.js";

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const defaultFile = () => process.env.LULUPET_APPS_FILE || join(homedir(), "LuluPet-keys", "approved-apps.json");
export const hashKey = (key) => createHash("sha256").update(key).digest("hex");
/** A fresh key: "lla_" + 32 url-safe characters (192 random bits). */
export const makeKey = () => `lla_${randomBytes(24).toString("base64url")}`;

export function load(file) {
  if (!existsSync(file)) return [];
  const v = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(v)) throw new Error(`${file} is not a JSON list`);
  return v;
}
export function save(file, list) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  chmodSync(file, 0o600);
}

/** Adds an app → {key, entry}; throws on a bad / taken id. The key is returned, never stored. */
export function addApp(file, id, name, { limit = DEFAULT_DAILY_LIMIT, beat = DEFAULT_MIN_BEAT_S } = {}) {
  id = String(id ?? "").toLowerCase();
  if (!ID.test(id)) throw new Error("id: lowercase letters, digits and '-', 1-32 characters, e.g. lulu-fork");
  if (!String(name ?? "").trim()) throw new Error("name is required");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("--limit must be a positive integer");
  if (!(beat > 0)) throw new Error("--beat must be a positive number");
  const list = load(file);
  if (list.some((e) => e.id === id)) throw new Error(`"${id}" already exists: ids are never reused (revoking keeps the entry); to change its key use \`rotate ${id}\`, otherwise pick another id`);
  const key = makeKey();
  const entry = { id, name: String(name).trim().slice(0, 80), keyHash: hashKey(key), dailyLimit: limit, minBeatS: beat, revoked: false };
  list.push(entry);
  save(file, list);
  return { key, entry };
}

export function revokeApp(file, id) {
  const list = load(file);
  const e = list.find((x) => x.id === String(id ?? "").toLowerCase());
  if (!e) throw new Error(`no app "${id}"`);
  e.revoked = true;
  save(file, list);
  return e;
}

/** Replaces the key of an existing app (also an un-revoke): returns {key, entry}; the old key stops working once pushed. */
export function rotateApp(file, id) {
  const list = load(file);
  const e = list.find((x) => x.id === String(id ?? "").toLowerCase());
  if (!e) throw new Error(`no app "${id}"`);
  const key = makeKey();
  e.keyHash = hashKey(key);
  e.revoked = false;
  save(file, list);
  return { key, entry: e };
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
export const pushCommand = (file) => `cd relay/worker && npx wrangler secret put APPROVED_APPS < ${q(file)}`;

function parse(argv) {
  const pos = [], o = { file: defaultFile(), limit: DEFAULT_DAILY_LIMIT, beat: DEFAULT_MIN_BEAT_S };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === "--file") o.file = resolve(next());
    else if (a === "--limit") o.limit = Number(next());
    else if (a === "--beat") o.beat = Number(next());
    else pos.push(a);
  }
  return { cmd: pos[0], pos: pos.slice(1), o };
}

/** The CLI; `out` receives the lines to print (tests capture them). */
export function main(argv, out = console.log) {
  const { cmd, pos, o } = parse(argv);
  if (cmd === "new") {
    const { key, entry } = addApp(o.file, pos[0], pos.slice(1).join(" "), { limit: o.limit, beat: o.beat });
    out("Key for the applicant (shown ONCE, not stored anywhere; send it privately):", "", `  ${key}`, "",
      "Entry added to " + o.file + " (hash only):", JSON.stringify(entry, null, 2), "",
      "Next: `app-key.mjs push` prints the command that puts the list on the relay, then it is live.");
  } else if (cmd === "rotate") {
    const { key, entry } = rotateApp(o.file, pos[0]);
    out("New key (shown ONCE; the old key stops working once pushed):", "", `  ${key}`, "", JSON.stringify(entry, null, 2), "", `Next: ${pushCommand(o.file)}`);
  } else if (cmd === "revoke") {
    const e = revokeApp(o.file, pos[0]);
    out(`Revoked "${e.id}" in ${o.file}. Not effective until you run: ${pushCommand(o.file)}`);
  } else if (cmd === "list") {
    const list = load(o.file);
    if (!list.length) out(`(no approved apps in ${o.file})`);
    for (const e of list) out(`${e.revoked ? "REVOKED " : "active  "} ${e.id.padEnd(20)} ${String(e.dailyLimit).padStart(8)}/day  beat>=${e.minBeatS}s  ${e.name}`);
  } else if (cmd === "push") {
    load(o.file);
    out(`Run (this tool does not): ${pushCommand(o.file)}`);
  } else {
    out("usage: app-key.mjs new <id> <name> [--limit N] [--beat S] | rotate <id> | revoke <id> | list | push   [--file <path>]");
    return 1;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`app-key: ${e.message}`); process.exitCode = 1; }
}
