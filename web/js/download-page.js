// The download page (download.html, https://app.richzlulupet.com/download): one big button for this device, the other
// systems collapsed below, a 3-step picture guide per system (drawn in CSS, all in the HTML). The files come from our
// own domain (/dl/…, the R2 mirror: reachable from mainland China); /dl/latest.json says which version and how big.
// When that is missing (bucket empty / not deployed yet) the buttons point at the GitHub release instead and the page
// says it may be slow. No storage, no analytics; the only request is latest.json from the same origin.

export const FALLBACK_BASE = "https://github.com/richardzhuang0412/LuluConnect/releases/latest/download/";
export const LATEST_URL = "/dl/latest.json";
export const LATEST_TIMEOUT_MS = 6000;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const VER_RE = /^\d+\.\d+\.\d+$/;

/**
 * Which system is this? → { os: "win" | "mac" | "linux" | "android" | "ios" | "other", arch: "x64" | "arm64" }.
 * `cpu` = userAgentData's high-entropy architecture ("arm" / "x86"), which the UA string of Windows on ARM hides.
 * An iPad in desktop mode says "Macintosh" but has a touch screen; a real Mac has none.
 */
export function detectPlatform({ ua = "", platform = "", maxTouchPoints = 0, cpu = null } = {}) {
  const armUA = /\b(arm64|aarch64|armv8)\b/i.test(ua) || /\barm\b/i.test(String(cpu || ""));
  // The UA string decides; navigator.platform / userAgentData.platform only when the UA names no system at all (a
  // spoofed UA keeps the real platform, which would otherwise win).
  const from = (s) => {
    if (/android/i.test(s)) return "android";
    if (/iphone|ipad|ipod/i.test(s) || (/mac/i.test(s) && maxTouchPoints > 1)) return "ios";
    if (/windows|win32|win64/i.test(s)) return "win";
    if (/macintosh|mac os|macintel|macos/i.test(s)) return "mac";
    if (/cros/i.test(s)) return "other";
    if (/linux|x11/i.test(s)) return "linux";
    return null;
  };
  const os = from(ua) ?? from(platform) ?? "other";
  return { os, arch: armUA ? "arm64" : "x64" };
}

/** latest.json → { version, date, items, assets: {name: {size, sha256}} } or null when it is not a usable manifest. */
export function parseLatest(obj) {
  if (!obj || typeof obj !== "object" || !VER_RE.test(String(obj.version))) return null;
  if (!obj.assets || typeof obj.assets !== "object") return null;
  const assets = {};
  for (const [name, v] of Object.entries(obj.assets)) {
    if (!NAME_RE.test(name) || !v || typeof v !== "object") continue;
    assets[name] = { size: Number.isFinite(v.size) && v.size > 0 ? v.size : null, sha256: typeof v.sha256 === "string" ? v.sha256 : null };
  }
  return {
    version: obj.version,
    date: typeof obj.date === "string" ? obj.date.slice(0, 10) : "",
    items: Array.isArray(obj.items) ? obj.items.filter((x) => typeof x === "string") : [],
    macArchs: Array.isArray(obj.macArchs) ? obj.macArchs.filter((x) => typeof x === "string") : [],
    assets,
  };
}

/** The Mac zip runs on Intel only when latest.json says its binary has an x86_64 slice (a missing field / manifest = no). */
export function macHasIntel(latest) {
  return !!(latest && latest.macArchs.includes("x86_64"));
}

/** Where a fixed-name asset is downloaded from: our mirror when latest.json lists it, else the GitHub release (slow in China). */
export function assetLink(latest, name) {
  if (latest && latest.assets[name]) return { href: `/dl/v${latest.version}/${name}`, size: latest.assets[name].size, mirror: true };
  return { href: FALLBACK_BASE + name, size: null, mirror: false };
}

/** The name the browser saves a mirror download under (the Worker's Content-Disposition; scripts/release_versioned_names.sh). */
export function versionedName(version, fixed) {
  if (fixed === "LuluPet.zip") return `LuluPet-v${version}-Mac.zip`;
  if (fixed === "LuluPet-Android.apk") return `LuluPet-v${version}-Android.apk`;
  return /^LuluPet-(Windows-Setup|Linux)-(x64|arm64)\.\w+$/.test(fixed) ? `LuluPet-v${version}-${fixed.slice(8)}` : fixed;
}

/** File names in the guide text (the commands to type) follow what the browser really saves: the versioned name for a
 * mirror download, the fixed name for the release page. */
export function savedNames(latest, text) {
  return text.replace(/LuluPet(?:-(?:Windows-Setup|Linux)-(?:x64|arm64)\.\w+|\.zip|-Android\.apk)/g,
    (m) => (latest && latest.assets[m] ? versionedName(latest.version, m) : m));
}

export function fmtSize(bytes) {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

/** Fetches /dl/latest.json (short timeout); null on 404 / bad JSON / network / timeout. */
export async function loadLatest(fetchFn = globalThis.fetch, timeoutMs = LATEST_TIMEOUT_MS) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(LATEST_URL, { cache: "no-cache", signal: ctl?.signal });
    if (!res.ok) return null;
    return parseLatest(await res.json());
  } catch { return null; } finally { if (timer) clearTimeout(timer); }
}

// ---------------------------------------------------------------- the page

/** The words this script writes itself, by the page's <html lang>: download.html (Chinese) and en/download.html. */
const TEXT = {
  zh: {
    size: (s) => `约 ${s}`,   // i18n-ignore: the Chinese page's own words
    others: "别的系统的下载和安装教程",   // i18n-ignore: the Chinese page's own words
    copied: "已复制",   // i18n-ignore: the Chinese page's own words
    copyFailed: "复制不了，请手动选中",   // i18n-ignore: the Chinese page's own words
    latest: (version, date) => `最新版 v${version}${date ? " · " + date : ""} · 免费，不用注册账号。`,   // i18n-ignore: the Chinese page's own words
    fallback: "国内下载通道暂时没开，先走备用下载，可能会比较慢；如果下不动，过一会儿再试，或者先用网页版。",   // i18n-ignore: the Chinese page's own words
  },
  en: {
    size: (s) => `About ${s}`,
    others: "Downloads and guides for other systems",
    copied: "Copied",
    copyFailed: "Couldn’t copy. Select it yourself",
    latest: (version, date) => `Latest version v${version}${date ? " · " + date : ""} · Free, no account needed.`,
    fallback: "Our download server isn’t available right now, so these are backup links and may be slow. If a download won’t finish, try again later or use the web app.",
  },
};
const textFor = (doc) => (/^en\b/i.test(doc?.documentElement?.lang ?? "") ? TEXT.en : TEXT.zh);

function fill(root, { latest, arch, text }) {
  const sub = (s) => s.replace("{arch}", arch);
  root.classList.toggle("arch-x64", arch === "x64");
  root.classList.toggle("arch-arm64", arch === "arm64");
  for (const a of root.querySelectorAll("[data-asset]")) {
    const link = assetLink(latest, sub(a.dataset.asset));
    a.href = link.href;
    const size = a.querySelector("[data-size]");
    if (size) size.textContent = link.size ? text.size(fmtSize(link.size)) : "";
  }
  const intel = macHasIntel(latest);
  for (const n of root.querySelectorAll("[data-mac-intel]")) n.hidden = !intel;
  for (const n of root.querySelectorAll("[data-mac-arm-only]")) n.hidden = intel;
  for (const n of root.querySelectorAll("[data-fname]")) n.textContent = savedNames(latest, sub(n.dataset.fname));
  for (const n of root.querySelectorAll("[data-cmd]")) n.textContent = savedNames(latest, sub(n.dataset.cmd));
}

function layout(doc, os, text) {
  const slot = doc.getElementById("main-slot"), box = doc.getElementById("plats");
  const sections = [...box.querySelectorAll(":scope > .plat")];
  const main = sections.find((s) => s.dataset.plat === os);
  if (!main) return;                                   // unknown system: every guide stays open, in order
  slot.appendChild(main);
  const others = doc.createElement("details");
  others.className = "others";
  const sum = doc.createElement("summary");
  sum.textContent = text.others;
  others.appendChild(sum);
  for (const s of sections.filter((x) => x !== main)) {
    const d = doc.createElement("details");
    d.className = "plat-box";
    const t = doc.createElement("summary");
    t.textContent = s.dataset.title;
    d.append(t, s);
    others.appendChild(d);
  }
  box.appendChild(others);
}

export async function init(win = globalThis.window) {
  const doc = win.document, nav = win.navigator;
  const text = textFor(doc);
  const state = { arch: "x64", latest: null, text };
  const first = detectPlatform({ ua: nav.userAgent, platform: nav.userAgentData?.platform || nav.platform || "", maxTouchPoints: nav.maxTouchPoints || 0 });
  state.arch = first.arch;
  layout(doc, first.os, text);
  const render = () => fill(doc.body, state);
  render();

  doc.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-arch-set],[data-copy]");
    if (!t) return;
    if (t.dataset.archSet) { state.arch = t.dataset.archSet; render(); return; }
    const copy = t.dataset.copy;
    Promise.resolve(nav.clipboard?.writeText?.(copy)).then(() => { t.textContent = text.copied; }, () => { t.textContent = text.copyFailed; });
  });

  // Windows on ARM says x64 in the UA string; Chromium can tell the real CPU.
  nav.userAgentData?.getHighEntropyValues?.(["architecture"]).then((v) => {
    const again = detectPlatform({ ua: nav.userAgent, platform: nav.userAgentData.platform || "", cpu: v.architecture });
    if (again.arch !== state.arch) { state.arch = again.arch; render(); }
  }).catch(() => {});

  state.latest = await loadLatest(win.fetch.bind(win));
  render();
  const line = doc.getElementById("ver-line"), note = doc.getElementById("note");
  if (state.latest) {
    line.textContent = text.latest(state.latest.version, state.latest.date);
  } else {
    note.textContent = text.fallback;
    note.hidden = false;
  }
  doc.documentElement.dataset.ready = state.latest ? "mirror" : "fallback";
}

if (typeof document !== "undefined" && typeof window !== "undefined") init(window);
