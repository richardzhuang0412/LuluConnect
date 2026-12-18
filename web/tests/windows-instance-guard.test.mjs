// An old LuluPet (0.28 …) still running (tray, or started at login by an old Run entry) after the user installed the new one:
// the single-instance lock is per data folder, so the new app used to quit silently and the user kept seeing the old window,
// "v0.28.0" and the update nag. windows/instance-guard.js: atomic marker, same-vs-unknown holder (never kills anything),
// and repointing the Run entries that are clearly ours. All with fake fs / registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const G = require(join(ROOT, "windows/instance-guard.js"));
const U = require(join(ROOT, "windows/update-check.js"));
const tmp = () => mkdtempSync(join(tmpdir(), "lulu-guard-"));
const EXE = "C:\\Users\\a\\AppData\\Local\\Programs\\LuluPet\\LuluPet.exe";

test("marker: atomic write (no temp file left), read back, clear only your own", () => {
  const d = tmp();
  try {
    assert.equal(G.readMarker(nodeFs, d), null);
    assert.ok(G.writeMarker(nodeFs, d, { pid: 10, version: "0.36.0", exe: EXE }));
    assert.deepEqual(readdirSync(d), ["instance.json"]);
    assert.equal(G.readMarker(nodeFs, d).exe, EXE);
    G.clearMarker(nodeFs, d, 11);
    assert.ok(existsSync(join(d, "instance.json")));
    G.clearMarker(nodeFs, d, 10);
    assert.ok(!existsSync(join(d, "instance.json")));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("marker: garbage / wrong shape = no marker", () => {
  const d = tmp();
  try {
    writeFileSync(join(d, "instance.json"), "{not json");
    assert.equal(G.readMarker(nodeFs, d), null);
    writeFileSync(join(d, "instance.json"), JSON.stringify({ pid: 5, version: "0.36.0" }));   // no exe
    assert.equal(G.readMarker(nodeFs, d), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("marker: rename fails -> direct write; both fail -> false without throwing", () => {
  const d = tmp();
  try {
    const noRename = { ...nodeFs, renameSync() { throw new Error("EPERM"); } };
    assert.equal(G.writeMarker(noRename, d, { pid: 2, version: "0.36.0", exe: EXE }), true);
    assert.deepEqual(readdirSync(d), ["instance.json"]);
    assert.equal(G.readMarker(nodeFs, d).pid, 2);
    const noWrite = { ...nodeFs, writeFileSync() { throw new Error("EPERM"); }, renameSync() { throw new Error("EPERM"); } };
    assert.equal(G.writeMarker(noWrite, d, { pid: 3, version: "0.36.0", exe: EXE }), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("holder: same only when version AND exe (case-insensitive, Chinese path ok) match and the pid is alive; everything else unknown", () => {
  const ZH = "C:\\Users\\小明\\AppData\\Local\\Programs\\LuluPet\\LuluPet.exe";
  const m = { pid: 5, version: "0.36.0", exe: ZH };
  const base = { marker: m, myVersion: "0.36.0", myExe: ZH.toUpperCase(), isAlive: (p) => p === 5 };
  assert.equal(G.classifyHolder(base), "same");
  assert.equal(G.classifyHolder({ ...base, marker: null }), "unknown");                       // a 0.28-0.35 holder writes no marker
  assert.equal(G.classifyHolder({ ...base, marker: { ...m, version: "0.35.1" } }), "unknown");
  assert.equal(G.classifyHolder({ ...base, marker: { ...m, exe: "D:\\other\\LuluPet.exe" } }), "unknown");   // another copy
  assert.equal(G.classifyHolder({ ...base, isAlive: () => false }), "unknown");
});

test("pidAlive: ESRCH = gone, EPERM = alive", () => {
  assert.equal(G.pidAlive(() => {}, 3), true);
  assert.equal(G.pidAlive(() => { const e = new Error("x"); e.code = "ESRCH"; throw e; }, 4), false);
  assert.equal(G.pidAlive(() => { const e = new Error("x"); e.code = "EPERM"; throw e; }, 4), true);
});

test("holder dialog: explains, gives the manual steps, one button, never offers to kill", () => {
  const t = G.HOLDER_DIALOG;
  assert.equal(t.buttons.length, 1);
  for (const w of ["退出", "任务管理器", "electron.exe", "开始", "开机"]) assert.ok((t.message + t.detail).includes(w), w);
});

test("module and main.js never kill: no taskkill, no process.kill with a signal, no SIGKILL", () => {
  for (const f of ["windows/instance-guard.js", "windows/main.js"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /taskkill|SIGKILL|\.kill\([^)]*,\s*["']SIG/i, f);
  }
});

// ---- Run entries (fake registry)
const SRC = "C:\\src\\LuluPet\\windows";
const exists = (f) => [`${SRC}\\main.js`, `${SRC}\\update-check.js`].includes(f);
const plan = (items) => G.planAutostartFixes({ items, myExe: EXE, exists });

test("reg query output parses; values with quotes and args split", () => {
  const out = `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    OneDrive    REG_SZ    "C:\\x\\OneDrive.exe" /background\r\n    LuluPet.Windows    REG_SZ    "D:\\old\\LuluPet.exe"\r\n    Bad    REG_DWORD    0x1\r\n`;
  const items = G.parseRegQuery(out);
  assert.deepEqual(items.map((i) => i.name), ["OneDrive", "LuluPet.Windows"]);
  assert.deepEqual(G.parseRunValue('"D:\\old\\LuluPet.exe" --profile=a "x y"'), { exe: "D:\\old\\LuluPet.exe", args: ["--profile=a", '"x y"'] });
  assert.equal(G.parseRunValue('"unterminated'), null);
});

test("autostart: a profile entry pointing at another install that still exists is left alone; a missing one is repointed", () => {
  const ex = (f) => f === "D:\\second\\LuluPet.exe";
  const item = (exe) => [{ name: "LuluPet.Windows.lumei", value: `"${exe}" --profile=lumei` }];
  assert.deepEqual(G.planAutostartFixes({ items: item("D:\\second\\LuluPet.exe"), myExe: EXE, exists: ex }), []);
  assert.equal(G.planAutostartFixes({ items: item("D:\\gone\\LuluPet.exe"), myExe: EXE, exists: ex })[0].action, "repoint");
});

test("autostart: our entry pointing at an old install is repointed, profile args kept", () => {
  assert.deepEqual(plan([{ name: "LuluPet.Windows.lumei", value: '"D:\\old\\LuluPet.exe" --profile=lumei' }]),
    [{ action: "repoint", name: "LuluPet.Windows.lumei", value: `"${EXE}" --profile=lumei` }]);
});

test("autostart: our entry pointing at a source-run electron.exe (folder holds our files): repointed, source folder arg dropped", () => {
  const r = plan([{ name: "LuluPet.Windows", value: `"C:\\src\\LuluPet\\windows\\node_modules\\electron\\dist\\electron.exe" "${SRC}" --profile=lulu` }]);
  assert.deepEqual(r, [{ action: "repoint", name: "LuluPet.Windows", value: `"${EXE}" --profile=lulu` }]);
});

test("autostart: legacy electron.app.Electron entry pointing at our source run / an old LuluPet.exe is removed", () => {
  assert.deepEqual(plan([{ name: "electron.app.Electron", value: `"C:\\e\\electron.exe" "${SRC}"` }]), [{ action: "remove", name: "electron.app.Electron" }]);
  assert.deepEqual(plan([{ name: "electron.app.Electron", value: '"D:\\old\\LuluPet.exe"' }]), [{ action: "remove", name: "electron.app.Electron" }]);
});

test("autostart: other apps' entries, electron.exe of some other project, and an entry already on this exe are never touched", () => {
  assert.deepEqual(plan([
    { name: "OneDrive", value: '"C:\\x\\OneDrive.exe" /background' },
    { name: "electron.app.Electron", value: '"C:\\e\\electron.exe" "C:\\other-project"' },     // not ours: no LuluPet files there
    { name: "electron.app.Electron", value: '"C:\\Users\\a\\AppData\\Local\\SomeApp\\SomeApp.exe"' },
    { name: "LuluPet.Windows", value: `"${EXE.toLowerCase()}"` },                              // already current (case-insensitive)
    { name: "LuluPet.Windows.dev", value: '"C:\\Tools\\other.exe"' },                          // our name but a foreign target
    { name: "LuluPetX", value: '"D:\\old\\LuluPet.exe"' },                                      // similar name, not ours
  ]), []);
});

test("fixAutostart (async): Chinese paths round-trip; reads with reg query, writes with reg add / delete; a failing reg is harmless", async () => {
  const calls = [];
  const ZH = "C:\\用户\\小明\\噜噜桌宠\\LuluPet.exe";
  const reg = async (args) => {
    calls.push(args);
    return args[0] === "query" ? `    LuluPet.Windows    REG_SZ    "D:\\旧版\\LuluPet.exe" --x\r\n    electron.app.Electron    REG_SZ    "D:\\old\\LuluPet.exe"\r\n    Other    REG_SZ    "C:\\o.exe"\r\n` : "";
  };
  const done = await G.fixAutostart({ reg, myExe: ZH, exists });
  assert.equal(done.length, 2);
  assert.deepEqual(calls[1], ["add", G.RUN_KEY, "/v", "LuluPet.Windows", "/t", "REG_SZ", "/d", `"${ZH}" --x`, "/f"]);
  assert.deepEqual(calls[2], ["delete", G.RUN_KEY, "/v", "electron.app.Electron", "/f"]);
  assert.deepEqual(await G.fixAutostart({ reg: async () => { throw new Error("no reg"); }, myExe: EXE, exists }), []);
  const src = readFileSync(join(ROOT, "windows/main.js"), "utf8");
  assert.match(src, /chcp 65001>nul & reg query/);
});

test("never nag on the latest version", () => {
  assert.equal(U.isNewer("0.36.0", "0.36.0"), false);
  assert.equal(U.isNewer("v0.35.1", "0.36.0"), false);
  assert.equal(U.isNewer("0.36.0", "0.28.0"), true);
});

test("main.js wiring: marker after the lock and cleared on quit; same-version relaunch exits at once, otherwise the dialog; no shortcut repoint; autostart fix deferred", () => {
  const src = readFileSync(join(ROOT, "windows/main.js"), "utf8");
  const lost = src.slice(src.indexOf("if (!gotLock) {"), src.indexOf("instanceGuard.writeMarker"));
  assert.match(lost, /holder === "same"\)\s*\{\s*app\.quit\(\);\s*process\.exit\(0\);/);
  assert.match(lost, /app\.once\("ready"[\s\S]*HOLDER_DIALOG/);
  assert.match(src, /clearMarker\(fs, app\.getPath\("userData"\)/);
  assert.match(src, /setTimeout\(fixOldAutostart, \d+\)/);
  assert.doesNotMatch(src, /repointShortcuts|repointOldShortcuts/);
  for (const f of ["windows_installers.sh", "linux_installers.sh"]) assert.match(readFileSync(join(ROOT, "scripts", f), "utf8"), /windows\/instance-guard\.js/);
});
