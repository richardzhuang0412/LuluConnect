// 「旧版还在运行」和「开机启动项指着旧版」的处理（Windows 升级后仍显示旧版本号，见 tasks/lessons.md 2026-12-18）。
//
// 单实例锁按用户数据文件夹（%APPDATA%\LuluPet-Windows）加锁，和安装位置、版本无关。旧版进程还在（托盘里、开机时被旧的启动项
// 拉起、或从源码目录用 electron.exe 跑的）时，新版拿不到锁：以前悄悄退出，用户看到的就是旧窗口、旧版本号、一直的更新提示。
//
// 这里只做两件事，从不结束任何进程、从不删用户数据：
//   1. 每个实例拿到锁后在数据文件夹里原子地写 instance.json（pid、版本、exe）。新实例拿不到锁时：同版本、记录的 exe 就是我们自己这个 exe、进程还活着
//      → "same"（照旧悄悄退出，唤出已有桌宠）；其余一律 "unknown" → 弹一个说明，让用户自己退出旧版。
//   2. 开机启动（HKCU Run）里明确是我们的条目（已知名字，或指向带着我们程序文件的 electron.exe）指着别的拷贝时，改指向现在这个。
"use strict";

const path = require("path");
const i18n = require("./i18n");

const MARKER_NAME = "instance.json";
const markerPath = (userData) => path.join(userData, MARKER_NAME);
const norm = (p) => String(p || "").replace(/\//g, "\\").toLowerCase();

function readMarker(fs, userData) {
  try {
    const m = JSON.parse(fs.readFileSync(markerPath(userData), "utf8"));
    if (m && Number.isInteger(m.pid) && m.pid > 0 && typeof m.version === "string" && typeof m.exe === "string") return m;
  } catch {}
  return null;
}

/** 先写临时文件再改名；改名失败（被杀毒软件占着等）就直接写；都失败也不要紧：没有记录 = 弹说明，是安全的一边。 */
function writeMarker(fs, userData, { pid, version, exe }) {
  const body = JSON.stringify({ pid, version, exe, startedAt: new Date().toISOString() });
  const tmp = `${markerPath(userData)}.${pid}.tmp`;
  try {
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, markerPath(userData));
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
  }
  try { fs.writeFileSync(markerPath(userData), body); return true; } catch { return false; }
}

/** 退出时只删自己写的那份（pid 对得上才删）。 */
function clearMarker(fs, userData, pid) {
  try {
    const m = readMarker(fs, userData);
    if (m && m.pid === pid) fs.unlinkSync(markerPath(userData));
  } catch {}
}

function pidAlive(kill, pid) {
  try { kill(pid, 0); return true; } catch (e) { return !!(e && e.code === "EPERM"); }
}

/**
 * 拿不到单实例锁时，占着锁的是不是同版本的我们自己："same" = 记录的版本相同、记录的 exe 就是现在这个 exe（Windows 不分大小写）、进程还活着。
 * 其他（没有记录——旧版本不写、版本不同、exe 不同、进程不在）一律 "unknown"，只会导致弹说明，所以是安全的。
 * 不去查进程的真实程序路径（要起 PowerShell，慢、会被拦、中文系统上还是 GBK）；代价：记录没清掉、pid 又被别的程序用了，
 * 就当 "same" 悄悄退出——和以前的行为一样。
 */
function classifyHolder({ marker, myVersion, myExe, isAlive }) {
  if (!marker || marker.version !== myVersion || norm(marker.exe) !== norm(myExe) || !isAlive(marker.pid)) return "unknown";
  return "same";
}

const HOLDER_DIALOG = {
  get title() { return i18n.t("噜噜桌宠"); },
  get message() { return i18n.t("旧版本的噜噜桌宠还在运行，新版本现在打不开"); },
  get detail() {
    return [
      i18n.t("有一个旧版本（或另一份拷贝）的噜噜桌宠还开着，占着位置，所以新版本没法打开。你看到的旧版本号和更新提示都是它的。"),
      "",
      i18n.t("请先把它关掉："),
      i18n.t("1. 在屏幕右下角（可能要点「^」展开）找到 🍊 图标，右键 → 「退出」；"),
      i18n.t("2. 找不到的话，按 Ctrl + Shift + Esc 打开任务管理器，结束「噜噜桌宠」、「LuluPet」或「electron.exe」；"),
      i18n.t("3. 如果每次开机它都会自己出来，是旧的开机启动项在起它：关掉后从「开始」菜单打开噜噜桌宠一次，新版本会把开机启动改成指向自己。"),
      "",
      i18n.t("然后从「开始」菜单重新打开噜噜桌宠。聊天记录、配对信息和设置都保留，不会被删除。"),
    ].join("\n");
  },
  get buttons() { return [i18n.t("知道了")]; },
};

// ---------------------------------------------------------------- 开机启动项（HKCU\...\Run）

const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const LEGACY_NAME = "electron.app.Electron";

/** `reg query` 的输出 → [{name, value}]（只认 REG_SZ）。 */
function parseRegQuery(text) {
  const items = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = /^\s+(\S+)\s+REG_SZ\s+(.*?)\s*$/.exec(line);
    if (m) items.push({ name: m[1], value: m[2] });
  }
  return items;
}

/** `"C:\x\LuluPet.exe" --profile=a` → { exe, args: ["--profile=a"] }；没有引号的整串当作 exe（带参数的会认不出来 → 不动）。 */
function parseRunValue(value) {
  const v = String(value || "").trim();
  if (v.startsWith('"')) {
    const end = v.indexOf('"', 1);
    if (end < 0) return null;
    const rest = v.slice(end + 1).trim();
    return { exe: v.slice(1, end), args: rest ? rest.match(/"[^"]*"|\S+/g) : [] };
  }
  return /\.exe$/i.test(v) ? { exe: v, args: [] } : null;
}

const baseName = (p) => String(p || "").split(/[\\/]/).pop().toLowerCase();
const stripQuotes = (s) => String(s).replace(/^"|"$/g, "");

/** 指向带着我们程序文件的 electron.exe（源码运行：electron.exe "<windows 文件夹>" …）？ */
function isOurSourceRun(parsed, exists) {
  if (baseName(parsed.exe) !== "electron.exe") return false;
  const dir = parsed.args.map(stripQuotes).find((a) => !a.startsWith("-"));
  return !!dir && exists(path.win32.join(dir, "main.js")) && exists(path.win32.join(dir, "update-check.js"));
}

/**
 * 哪些开机启动项要改。只动「明确是我们的」：
 *   - 名字是 LuluPet.Windows 或 LuluPet.Windows.<profile>，指向别处的 LuluPet.exe（旧位置的安装版）或带着我们程序文件的 electron.exe
 *     → repoint：改指向 myExe，--profile 之类的参数原样保留（源码文件夹那一项去掉）；
 *   - 旧版没设名字时写的 electron.app.Electron，指向 LuluPet.exe 或带着我们程序文件的 electron.exe → remove（现在的名字另有一条）。
 * 别的程序的条目、指向别的东西的条目、已经指向 myExe 的，都不动。
 */
function planAutostartFixes({ items, myExe, exists }) {
  const plan = [];
  for (const { name, value } of items) {
    const known = name === "LuluPet.Windows" || name.startsWith("LuluPet.Windows.");
    if (!known && name !== LEGACY_NAME) continue;
    const parsed = parseRunValue(value);
    if (!parsed || norm(parsed.exe) === norm(myExe)) continue;
    const ours = baseName(parsed.exe) === "lulupet.exe" || isOurSourceRun(parsed, exists);
    if (!ours) continue;
    // 带 --profile 的那几条：指向的另一份安装还在，多半是有意装的第二份，不动；只改目标已经不存在的、或源码运行的
    if (name !== "LuluPet.Windows" && name !== LEGACY_NAME && baseName(parsed.exe) === "lulupet.exe" && exists(parsed.exe)) continue;
    if (known) {
      const args = baseName(parsed.exe) === "electron.exe" ? parsed.args.filter((a) => stripQuotes(a).startsWith("-")) : parsed.args;
      plan.push({ action: "repoint", name, value: [`"${myExe}"`, ...args].join(" ") });
    } else {
      plan.push({ action: "remove", name });
    }
  }
  return plan;
}

/** reg 是 async (args) => 输出文本（读的时候要按 UTF-8 解，见 main.js 的 fixOldAutostart）。返回做了哪些。 */
async function fixAutostart({ reg, myExe, exists }) {
  let items;
  try { items = parseRegQuery(await reg(["query", RUN_KEY])); } catch { return []; }
  const done = [];
  for (const step of planAutostartFixes({ items, myExe, exists })) {
    try {
      if (step.action === "repoint") await reg(["add", RUN_KEY, "/v", step.name, "/t", "REG_SZ", "/d", step.value, "/f"]);
      else await reg(["delete", RUN_KEY, "/v", step.name, "/f"]);
      done.push(step);
    } catch {}
  }
  return done;
}

module.exports = {
  MARKER_NAME, markerPath, readMarker, writeMarker, clearMarker, pidAlive, classifyHolder, HOLDER_DIALOG,
  RUN_KEY, parseRegQuery, parseRunValue, planAutostartFixes, fixAutostart,
};
