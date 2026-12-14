// The web site directory an e2e / measuring script serves: web/ as is, or (LULU_WEB_BUILD=1) the deployed form —
// scripts/lib/web_build.sh web_stage (web/ minus tests and dev files) + scripts/lib/web_bundle.mjs (esbuild bundles
// under build/), built into `dest`. version.json stays "0.0.0-dev" like the source, so the app behaves the same.
import { execFileSync } from "node:child_process";
import { cpSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Stages (and with bundle, bundles) web/ into `dest`; returns `dest`. */
export async function buildWebDir(dest, { bundle = true, version = "0.0.0-dev" } = {}) {
  execFileSync("bash", ["-c", 'source scripts/lib/web_build.sh && web_stage "$1" "$2"', "_", dest, version], { cwd: ROOT, stdio: "pipe" });
  if (bundle) await (await import("../scripts/lib/web_bundle.mjs")).bundle(dest);
  return dest;
}

/** LULU_WEB_BUILD=1 → a bundled copy under `work` plus the dev harnesses (js/ui/dev: the e2e pages open ?dev=1, whose
 * seat reader is there; the deployed site has none); otherwise web/ itself. */
export async function webDir(work) {
  if (process.env.LULU_WEB_BUILD !== "1") return join(ROOT, "web");
  const dest = await buildWebDir(join(work, "site"));
  cpSync(join(ROOT, "web/js/ui/dev"), join(dest, "js/ui/dev"), { recursive: true });
  return dest;
}
