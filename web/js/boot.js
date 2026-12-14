// Recovery when the page's own script or styles did not load (a classic script: it must work when the module graph
// does not). The deployed index.html names content-hashed files under build/; a page that names files the server no
// longer has (opened from an old copy around a deploy) would stay on 「噜噜正在赶来…」 for good. app.js sets
// window.__luluBooted as its first statement; at `load` (which waits for this async script, the module and the style
// sheets) a missing flag or a style sheet without rules → reload once (sessionStorage: at most once a minute), which
// fetches the current index.html. Nothing else: no inline code (CSP script-src 'self').
(() => {
  const KEY = "lulupet.bootRetry";
  const check = () => {
    const css = [...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => !l.sheet);
    if (window.__luluBooted && !css) return;
    try {
      const last = Number(sessionStorage.getItem(KEY)) || 0;
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch { return; }   // no storage: no loop guard, no reload
    location.reload();
  };
  if (document.readyState === "complete") check(); else addEventListener("load", check, { once: true });
})();
