// The lulupet-web Worker (scripts/deploy_web_public.sh). Everything but /dl/* is served by Workers static assets without
// invoking this code (assets.run_worker_first = ["/dl", "/dl/*"]); /dl/* is the R2-backed download mirror (dl.mjs).
import { handleDownload } from "./dl.mjs";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/dl" || pathname.startsWith("/dl/")) return handleDownload(request, env.DL);
    return env.ASSETS.fetch(request);
  },
};
