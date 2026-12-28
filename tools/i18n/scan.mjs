// A small reader of JS / Swift / Kotlin / HTML for tools/i18n.mjs: every string literal with its line, whether it is
// a t() / tk() / L() / LK() key, and whether it only goes to a log. Comments and regex literals are skipped.

const HAN = /\p{Script=Han}/u;
export const hasHan = (s) => HAN.test(s);

/** `i18n.t` / `i18n.tk` / `i18n.html` for JS files with a local `t`; swT in sw.js. */
const KEY_CALLS = new Set(["t", "tk", "L", "LK", "swT", "i18n.t", "i18n.tk", "i18n.html"]);
const LOG_CALL = /^(console\.\w+|NSLog|log|Log\.\w+|logger\.\w+|print|debugPrint|assert|assertionFailure|preconditionFailure|fatalError)$/;
const IGNORE = "i18n-ignore";
const CONDITION = /^(if|while|for|with)$/;
const AFTER_WORD = new Set(["return", "typeof", "case", "of", "in", "else", "do", "void", "delete", "throw", "await", "yield"]);

/** The code of a JS file with comments, strings and regex literals blanked. */
export function skeleton(src) {
  const skip = [];
  literals(src, "js", skip);
  const out = src.split("");
  for (const [from, to] of skip) for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  return out.join("");
}

/** Whether a JS file binds a name `t` of its own (then a bare t() is not, or may not be, the translation). */
export function bindsT(code) {
  if (/\b(const|let|var|function|class)\s+t\b/.test(code) || /\b(const|let|var)\s[^;]*?,\s*t\s*(=(?![=>])|;|\bof\b)/.test(code) || /\b(const|let|var)\s*[[{][^\]}=;]*(?<![.\w$])t\b(?!\s*:)/.test(code)
    || /(?<![.\w$])t\s*=>/.test(code)) return true;
  // parameter lists: (…) => and name(…) {, but not if (t) { / for (…) {
  for (const m of code.matchAll(/(\b[\w$]+)?\s*\(((?:[^()]|\([^()]*\))*)\)\s*(=>|\{)/g)) {
    if (m[3] === "{" && CONDITION.test(m[1] ?? "")) continue;
    if (m[3] === "{" && (m[1] === "switch" || !m[1])) continue;
    if (/(^|[,{[])\s*(\.\.\.)?t\s*($|[,=}\]])/.test(m[2])) return true;
  }
  return false;
}

/** → [{line, text, key, call, log, ignored, dynamic}] (`dynamic`: the literal is interpolated). `lang`: js | swift |
 * kotlin. `skip` (optional array) collects the [from, to) ranges of comments, strings and regex literals. */
export function literals(src, lang, skip = []) {
  const out = [];
  const lineStarts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (pos) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (lineStarts[m] <= pos) lo = m; else hi = m - 1; }
    return lo + 1;
  };
  const ignoredLine = (n) => src.slice(lineStarts[n - 1], lineStarts[n] ?? src.length).includes(IGNORE);

  const calls = [];   // one entry per open "(" / "[" / "{": the callee name before "(" or ""
  let prev = "";      // the last significant token: a word, or one punctuation character
  let word = "";      // the dotted name ending at `prev`

  function record(start, text, dynamic) {
    const line = lineOf(start);
    const callee = calls[calls.length - 1] ?? "";
    out.push({
      line, text, dynamic,
      key: prev === "(" && KEY_CALLS.has(callee),
      call: callee,
      log: calls.some((c) => LOG_CALL.test(c)),
      ignored: ignoredLine(line),
    });
  }

  /** Reads code from `i`; with `until` (an interpolation's closer) it returns at the unmatched one. */
  function code(i, until = null) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i], d = src[i + 1];
      if (c === "/" && d === "/") { const e = src.indexOf("\n", i), from = i; i = e < 0 ? src.length : e; skip.push([from, i]); continue; }
      if (c === "/" && d === "*") {
        const from = i;
        let nest = 1; i += 2;
        while (i < src.length && nest) {
          if (src[i] === "*" && src[i + 1] === "/") { nest--; i += 2; }
          else if (lang !== "js" && src[i] === "/" && src[i + 1] === "*") { nest++; i += 2; }
          else i++;
        }
        skip.push([from, i]);
        continue;
      }
      if (/\s/.test(c)) { i++; continue; }
      if (c === '"' || (c === "'" && lang === "js") || (c === "`" && lang === "js")) { i = string(i, c, 0); prev = '"'; word = ""; continue; }
      if (c === "#" && lang === "swift") {
        let h = 0; while (src[i + h] === "#") h++;
        if (src[i + h] === '"') { i = string(i + h, '"', h); prev = '"'; word = ""; continue; }
      }
      if (c === "'" && lang === "kotlin") { i += src[i + 1] === "\\" ? 4 : 3; prev = '"'; word = ""; continue; }
      if (c === "/" && lang === "js" && (prev === "" || /^[(,=:[!&|?{};+\-*%<>~^/]$/.test(prev) || AFTER_WORD.has(prev))) {
        let cls = false;
        const from = i;
        for (i++; i < src.length && src[i] !== "\n"; i++) {
          if (src[i] === "\\") i++;
          else if (src[i] === "[") cls = true;
          else if (src[i] === "]") cls = false;
          else if (src[i] === "/" && !cls) break;
        }
        i++; skip.push([from, i]); prev = '"'; word = ""; continue;
      }
      if (/[\p{L}_$]/u.test(c)) {
        let e = i; while (e < src.length && /[\p{L}\p{N}_$]/u.test(src[e])) e++;
        const w = src.slice(i, e);
        word = prev === "." && word ? `${word}.${w}` : w;
        prev = w; i = e; continue;
      }
      if (c === "(" || c === "[" || c === "{") { calls.push(c === "(" && word ? word : ""); depth++; }
      else if (c === ")" || c === "]" || c === "}") {
        if (until === c && depth === 0) return i + 1;
        const closed = calls.pop(); depth--;
        // `if (x) /re/.test(s)`: after a condition's ")" a "/" starts a regex, after any other ")" it divides
        if (c === ")" && CONDITION.test(closed ?? "")) { word = ""; prev = "return"; i++; continue; }
      }
      if (c !== "." && c !== "?") word = "";   // keep the name across `a.b` and `a?.b`
      prev = c; i++;
    }
    return i;
  }

  /** `i` at the opening quote; `hashes` = Swift's raw-string #s. → the index after the string. */
  function string(i, q, hashes) {
    const start = i;
    const triple = lang !== "js" && src.startsWith(q + q + q, i);
    const close = (triple ? q + q + q : q) + "#".repeat(hashes);
    const esc = lang === "swift" ? "\\" + "#".repeat(hashes) : "\\";
    let text = "", dynamic = false;
    i += triple ? 3 : 1;
    const context = { prev, word, depth: calls.length };
    const interpolate = (from, closer) => {
      dynamic = true; prev = ""; word = "";
      calls.push("");
      const e = code(from, closer);
      calls.length = context.depth;
      return e;
    };
    while (i < src.length) {
      if (src.startsWith(close, i)) { i += close.length; break; }
      if (lang === "swift" && src.startsWith(esc + "(", i)) { i = interpolate(i + esc.length + 1, ")"); text += "${}"; continue; }
      if (lang !== "swift" || !hashes) {
        if (src[i] === "\\" && !(lang === "kotlin" && triple)) {
          const n = src[i + 1];
          text += n === "n" ? "\n" : n === "t" ? "\t" : n === "\n" ? "" : n;
          i += 2; continue;
        }
      }
      if ((q === "`" || lang === "kotlin") && src[i] === "$" && src[i + 1] === "{") { i = interpolate(i + 2, "}"); text += "${}"; continue; }
      if (lang === "kotlin" && src[i] === "$" && /[A-Za-z_]/.test(src[i + 1] ?? "")) { dynamic = true; }
      text += src[i++];
    }
    prev = context.prev; word = context.word;
    record(start, text, dynamic);
    skip.push([start, i]);
    return i;
  }

  code(0);
  return out;
}

/** HTML: text nodes and attribute values with their line; `key` when marked data-i18n / data-i18n-attr. */
export function htmlLiterals(src) {
  const out = [];
  const clean = src.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, (m) => m.replace(/[^\n]/g, " "));
  const re = /<([A-Za-z][\w-]*)((?:\s+[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>|<\/[^>]*>|<![^>]*>|[^<]+/g;
  let line = 1, open = null;
  for (const m of clean.matchAll(re)) {
    const tok = m[0];
    if (m[1]) {
      const attrs = {};
      for (const a of m[2].matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1]] = a[2] ?? a[3] ?? a[4] ?? "";
      const marked = (attrs["data-i18n-attr"] ?? "").split(",").map((s) => s.trim());
      for (const [name, value] of Object.entries(attrs)) {
        if (name.startsWith("data-i18n")) continue;
        out.push({ line, text: value, key: marked.includes(name), ignored: false });
      }
      open = "data-i18n" in attrs ? { key: attrs["data-i18n"] } : null;
      if (open?.key) out.push({ line, text: open.key, key: true, ignored: false });
    } else if (tok[0] !== "<") {
      const text = tok.trim().replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
      // with data-i18n="key" the text is only what Chinese shows
      if (text) out.push({ line: line + tok.slice(0, tok.length - tok.trimStart().length).split("\n").length - 1, text, key: !!open, ignored: false });
      if (text) open = null;
    } else open = null;
    line += tok.split("\n").length - 1;
  }
  return out;
}
