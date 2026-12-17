#!/usr/bin/env python3
"""wrangler.json for the public web copy (scripts/deploy_web_public.sh; web/tests/dl-worker.e2e.test.mjs runs the same).

  web_wrangler_config.py OUT.json NAME DOMAIN MODE BUCKET

MODE live → the custom domain route; preview → none. BUCKET (may be empty) → the download mirror: the Worker
./worker/index.mjs (web-worker/) runs for /dl and /dl/* only and serves them from that R2 bucket (binding DL); every
other request is answered by the static assets alone. Empty BUCKET → static assets only, no Worker code.
"""
import json
import sys

path, name, domain, mode, bucket = sys.argv[1:6]
cfg = {
    "name": name,
    "compatibility_date": "2025-09-01",
    "assets": {"directory": "./public", "html_handling": "auto-trailing-slash", "not_found_handling": "none"},
    "workers_dev": False,
    "preview_urls": True,
    "observability": {"enabled": False, "logs": {"enabled": False, "invocation_logs": False}},
}
if bucket:
    cfg["main"] = "./worker/index.mjs"
    cfg["assets"].update({"binding": "ASSETS", "run_worker_first": ["/dl", "/dl/*"]})
    cfg["r2_buckets"] = [{"binding": "DL", "bucket_name": bucket}]
if mode == "live":
    cfg["routes"] = [{"pattern": domain, "custom_domain": True}]
json.dump(cfg, open(path, "w"), indent=1)
