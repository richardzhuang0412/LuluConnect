# Shared by scripts/deploy_web.sh (a pair's own Firebase Hosting) and scripts/deploy_web_public.sh (the author's public
# copy on Cloudflare): the one place that decides what of web/ is deployed and which response headers it gets.
# Source it from the repo root; it defines functions and variables only.

# Same CSP as the <meta> in web/index.html (the header also covers sw.js / workers). The relay host is
# web/js/core/hosted.js RELAY_URL (docs/upgrade-compat.md: change all three together).
WEB_CSP="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; worker-src 'self'; connect-src 'self' https://*.firebaseio.com https://*.firebasedatabase.app https://api.open-meteo.com https://geocoding-api.open-meteo.com https://relay.richzlulupet.com wss://relay.richzlulupet.com; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

# Sent with every response (name, value).
WEB_HEADERS=(
  "Content-Security-Policy" "$WEB_CSP"
  "X-Robots-Tag" "noindex, nofollow"
  "Referrer-Policy" "no-referrer"
  "X-Content-Type-Options" "nosniff"
  "Permissions-Policy" "camera=(), microphone=(), geolocation=(), payment=()"
)
# Caching: everything revalidates (no-cache) — HTML, sw.js, version.json, manifests, icons, the unbundled js/ + css/ —
# except the content-hashed files under /assets/ (sprites, stickers, outfit thumbs) and /build/ (web_bundle: JS
# bundles, CSS, the tick worker), which never change under their name (immutable for a year); /assets/manifest.json
# is not hashed and revalidates.
WEB_CACHE_DEFAULT="no-cache"
WEB_CACHE_HASHED="public, max-age=31536000, immutable"

# The web tests (skipped when the checkout has no web/tests or no Node).
web_run_tests() {
  if [[ -d web/tests ]] && command -v node >/dev/null; then
    echo "==> node --test web/tests"
    node --test "web/tests/**/*.test.mjs" >/dev/null || { echo "✗ web tests failed (run: node --test \"web/tests/**/*.test.mjs\")" >&2; return 1; }
  fi
}

# web_english_gate DEST: take the English download and help pages (en/) and the links to them out of a copy of web/ until ENGLISH_RELEASED
# (the app's own flag; unreadable = not yet). Fails when any is still there. Also used by the app bundles.
web_english_gate() {
  local dest="$1"
  if grep -q '^export const ENGLISH_RELEASED = true;' "$dest/js/core/i18n.js"; then return 0; fi
  rm -rf "$dest/en"
  [[ ! -e "$dest/en" ]] || { echo "✗ the English pages are in $dest, but English is not released" >&2; return 1; }
  local page
  for page in download.html help.html; do
    [[ -f "$dest/$page" ]] || continue
    sed -i.bak '/href="en\//d' "${dest:?}/${page:?}" && rm -f "${dest:?}/${page:?}.bak"
    if grep -Eq "href=[\"']/?en/" "$dest/$page"; then
      echo "✗ $page in $dest still links to an English page, but English is not released" >&2; return 1
    fi
  done
}

# web_stage DEST VERSION: copy what is served into DEST — web/ minus tests, dev harnesses and notes — and write
# version.json; the English pages are left out until ENGLISH_RELEASED. Nothing else (no source maps, no build step: the web app is plain static files).
web_stage() {
  local dest="$1" ver="$2"
  mkdir -p "$dest"
  rsync -a --exclude tests/ --exclude 'js/ui/dev/' --exclude '.DS_Store' --exclude '*.md' web/ "$dest/"
  printf '{"version": "%s"}\n' "$ver" > "$dest/version.json"
  web_english_gate "$dest" || return 1
  [[ ! -e "$dest/tests" && ! -e "$dest/js/ui/dev" ]] || { echo "✗ dev files in the staged site" >&2; return 1; }
}

# web_bundle DEST: bundle the staged site in place (scripts/lib/web_bundle.mjs — one minified, content-hashed JS bundle
# per HTML page plus lazily loaded chunks, hashed CSS, all under DEST/build/; index.html / help.html / sw.js point at
# them). Run it after any rewrite of the staged sources (deploy_web_public.sh's js/site.js). esbuild comes from
# relay/node_modules (pinned in relay/package.json); installed with `npm ci` there when missing.
web_bundle() {
  if [[ -z "${LULU_ESBUILD:-}" && ! -d relay/node_modules/esbuild ]]; then
    echo "==> relay/: npm ci（esbuild，打包网页版用）"
    ( cd relay && npm ci --no-audit --no-fund --loglevel=error ) || { echo "✗ npm ci in relay/ failed" >&2; return 1; }
  fi
  node scripts/lib/web_bundle.mjs "$1" || return 1
  [[ -n "$(ls "$1"/build/app.*.js 2>/dev/null)" ]] || { echo "✗ no build/app.*.js in the staged site" >&2; return 1; }
}

# web_summary DEST VERSION: one line about what is going out.
web_summary() {
  echo "==> 网页版 v$2：$(find "$1" -type f | wc -l | tr -d ' ') 个文件，$(du -sh "$1" | cut -f1)"
}
