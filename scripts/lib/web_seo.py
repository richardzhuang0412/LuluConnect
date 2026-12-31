#!/usr/bin/env python3
"""Make the public copy's download and help pages searchable (scripts/deploy_web_public.sh only).

web/*.html say `noindex, nofollow` and web/robots.txt disallows everything: right for a pair's own private copy
(scripts/deploy_web.sh) and for the app itself. On the author's public site two pages are meant to be found by a
search for 「噜噜桌宠」: /download, /help, and their English versions /en/download and /en/help. This rewrites those staged pages (robots
meta, description, canonical, hreflang, Open Graph), and writes robots.txt + sitemap.xml. The app page (index.html) stays noindex.

Without a staged en/ (web_stage leaves it out until English is released) the English pages are mentioned nowhere.

Usage: web_seo.py <staged public dir> <https://domain>
"""
import re, sys
from pathlib import Path

PAGES = {
    "download.html": ("/download", "噜噜桌宠下载 · 官方下载页（Windows / Mac / Linux / 安卓）",
                      "噜噜桌宠（LuluPet）官方下载页：给两个人用的桌面宠物，会跑到对方桌面串门、传话。Windows、Mac（Apple 芯片和 Intel）、"
                      "Linux、安卓都能下载，带图文安装教程，免费，不用注册。"),
    "help.html": ("/help", "噜噜桌宠帮助 · 安装教程和常见问题",
                  "噜噜桌宠（LuluPet）的安装教程和常见问题：Windows、Mac、Linux、安卓怎么安装，怎么配对，连不上怎么办。"),
    "en/download.html": ("/en/download", "Download LuluPet · Official download page (Windows, Mac, Linux, Android)",
                         "LuluPet is a desktop pet for two that runs over to your partner's or friend's screen to visit and deliver "
                         "messages. Download it for Windows, Mac (Apple silicon and Intel), Linux or Android, with picture "
                         "guides. Free, no account needed."),
    "en/help.html": ("/en/help", "LuluPet Help · Installation guides and FAQ",
                     "Help for LuluPet, a desktop pet for two: how to install it on Windows, Mac, Linux and Android, how to set "
                     "up your own Firebase database, and what to do when it won't connect."),
}
# The same page in two languages: each points at both (hreflang), the Chinese one being the default.
PAIRS = [("/download", "/en/download"), ("/help", "/en/help")]
# IndexNow key (public by design: the file /<key>.txt proves the site owner asked for a crawl; api.indexnow.org → Bing etc.).
INDEXNOW_KEY = "54c04489064c4188cd9b5dc4c5484abf"
NOINDEX = '<meta name="robots" content="noindex, nofollow">'


def esc(s):
    return s.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


def rewrite(html, origin, path, title, desc, english):
    url = origin + path
    pair = next((p for p in PAIRS if path in p), None) if english else None
    if NOINDEX not in html:
        raise SystemExit("web_seo: robots meta not found")
    alternates = [f'<link rel="alternate" hreflang="{lang}" href="{origin}{p}">'
                  for lang, p in (zip(("zh-CN", "en", "x-default"), (*pair, pair[0])) if pair else ())]
    tags = "\n  ".join([
        '<meta name="robots" content="index, follow">',
        f'<meta name="description" content="{esc(desc)}">',
        f'<link rel="canonical" href="{url}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:site_name" content="{"LuluPet" if path.startswith("/en/") else "噜噜桌宠"}">',
        f'<meta property="og:title" content="{esc(title)}">',
        f'<meta property="og:description" content="{esc(desc)}">',
        f'<meta property="og:url" content="{url}">',
        *alternates,
    ])
    html = html.replace(NOINDEX, tags, 1)
    html, n = re.subn(r"<title>.*?</title>", f"<title>{esc(title)}</title>", html, count=1, flags=re.S)
    if n != 1:
        raise SystemExit("web_seo: <title> not found")
    return html


def main(dest, origin):
    dest, origin = Path(dest), origin.rstrip("/")
    english = (dest / "en/download.html").exists()
    pages = {n: v for n, v in PAGES.items() if english or not n.startswith("en/")}
    for name, (path, title, desc) in pages.items():
        f = dest / name
        f.write_text(rewrite(f.read_text(encoding="utf-8"), origin, path, title, desc, english), encoding="utf-8")
    en_rule, en_help = ("Allow: /en/download\n", "Allow: /en/help\n") if english else ("", "")
    (dest / "robots.txt").write_text(
        f"User-agent: *\nAllow: /download\n{en_rule}Allow: /help\n{en_help}Allow: /css/\nAllow: /build/\nAllow: /icons/\nAllow: /{INDEXNOW_KEY}.txt\nDisallow: /\n\n"
        f"Sitemap: {origin}/sitemap.xml\n", encoding="utf-8")
    (dest / f"{INDEXNOW_KEY}.txt").write_text(INDEXNOW_KEY, encoding="utf-8")
    urls = "".join(f"  <url><loc>{origin}{p}</loc></url>\n" for p, _, _ in pages.values())
    (dest / "sitemap.xml").write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n',
        encoding="utf-8")


if __name__ == "__main__":
    main(*sys.argv[1:3])
