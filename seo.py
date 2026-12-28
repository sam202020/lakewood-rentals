"""What search engines and link previews are told about the site.

build.py puts head_tags() into the page and writes sitemap.xml and robots.txt next to it.
The share image docs/og.png is a fixed picture made by tools/build_og_image.py (no date in it,
so it does not change every week).
"""
import datetime
import html
import json
import re

SITE_URL = "https://lakewoodnjrentals.com/"        # must match docs/CNAME (tested)
SITE_NAME = "Lakewood NJ Area Rentals"
# Other names offered to Google for the site name in results, best first, the bare domain last as Google advises.
ALTERNATE_NAMES = ["Lakewood NJ Rentals", "lakewoodnjrentals.com"]
SHARE_TITLE = "Lakewood NJ Area Rentals: apartments, houses and rooms"
IMAGE_URL = SITE_URL + "og.png"
IMAGE_ALT = "Lakewood NJ Area Rentals. Search by neighborhood, street or shul."
# The colour a phone browser gives its own bar: the page's top bar (--card in site/template.html), light and dark.
THEME_LIGHT = "#FFFFFF"
THEME_DARK = "#1C1F18"

_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def iso_date(list_date):
    """'Wednesday, Nov. 25, 2026' -> '2026-11-25'; None when it can't be read."""
    m = re.search(r"([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})", list_date or "")
    if not m or m.group(1)[:3].lower() not in _MONTHS:
        return None
    try:
        return datetime.date(int(m.group(3)), _MONTHS.index(m.group(1)[:3].lower()) + 1, int(m.group(2))).isoformat()
    except ValueError:
        return None


def description(count, list_date):
    updated = f" Updated {list_date}." if list_date else ""
    return (f"{count} apartments, houses and rooms for rent in and around Lakewood, NJ. "
            f"Search by neighborhood, street or shul.{updated}")


def head_tags(count, list_date):
    """The <meta>/<link> lines for the page head."""
    text = description(count, list_date)
    tags = [
        ("name", "description", text),
        ("property", "og:type", "website"),
        ("property", "og:site_name", SITE_NAME),
        ("property", "og:title", SHARE_TITLE),
        ("property", "og:description", text),
        ("property", "og:url", SITE_URL),
        ("property", "og:locale", "en_US"),
        ("property", "og:image", IMAGE_URL),
        ("property", "og:image:type", "image/png"),
        ("property", "og:image:width", "1200"),
        ("property", "og:image:height", "630"),
        ("property", "og:image:alt", IMAGE_ALT),
        ("name", "twitter:card", "summary_large_image"),
        ("name", "twitter:title", SHARE_TITLE),
        ("name", "twitter:description", text),
        ("name", "twitter:image", IMAGE_URL),
    ]
    lines = [f'<link rel="canonical" href="{SITE_URL}">']
    lines += [f'<meta {kind}="{key}" content="{html.escape(value, quote=True)}">' for kind, key, value in tags]
    lines += [f'<meta name="theme-color" content="{THEME_LIGHT}" media="(prefers-color-scheme: light)">',
              f'<meta name="theme-color" content="{THEME_DARK}" media="(prefers-color-scheme: dark)">',
              json_ld(count, list_date)]
    return "\n".join(lines)


def json_ld(count, list_date):
    """Structured data: only what the site is called and where it lives (schema.org WebSite), which is what Google
    uses for the site name in results. No list of listings: Google has no rental result to feed, and the listings
    change every week (plan section 5.2)."""
    data = {"@context": "https://schema.org", "@type": "WebSite", "name": SITE_NAME,
            "alternateName": ALTERNATE_NAMES, "url": SITE_URL,
            "description": description(count, list_date), "inLanguage": "en-US"}
    day = iso_date(list_date)
    if day:
        data["dateModified"] = day
    # "<" is written as \u003c so text from the PDF can never close the script block
    return ('<script type="application/ld+json">' +
            json.dumps(data, ensure_ascii=False).replace("<", "\\u003c") + "</script>")


def sitemap(list_date, pages=()):
    """The main page, dated by the rental list, and the neighbourhood and topic pages as [(path, lastmod)]: each of
    those has its own date, which moves only when its listings do (pages.py)."""
    rows = [("", iso_date(list_date))] + list(pages)
    urls = "".join(f"  <url><loc>{SITE_URL}{path}</loc>{f'<lastmod>{day}</lastmod>' if day else ''}</url>\n"
                   for path, day in rows)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n")


def robots():
    return f"User-agent: *\nAllow: /\n\nSitemap: {SITE_URL}sitemap.xml\n"


def not_found_page():
    """docs/404.html: what GitHub Pages (and Cloudflare Pages) show for an address that does not exist.
    Self-contained (no script, no outside files but the icon), with a way back to the listings; links are
    absolute because the missing address can be at any depth. Not for search engines (noindex)."""
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Page not found | {SITE_NAME}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="{THEME_LIGHT}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="{THEME_DARK}" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
  :root {{ --paper: #FBFAF7; --ink: #1C1F1D; --muted: #6B7169; --accent: #1E5C3F; --on-accent: #FFFFFF; --rule: #D2CFC3; }}
  @media (prefers-color-scheme: dark) {{
    :root {{ --paper: #14160F; --ink: #ECEDE4; --muted: #9DA298; --accent: #6DB78C; --on-accent: #10231A; --rule: #3B4033; color-scheme: dark; }}
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         padding: 24px max(20px, env(safe-area-inset-right, 0px)) 24px max(20px, env(safe-area-inset-left, 0px));
         background: var(--paper); color: var(--ink);
         font: 16px/1.5 "Libre Franklin", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }}
  main {{ max-width: 34rem; }}
  .brand {{ font-weight: 800; letter-spacing: -.02em; color: var(--ink); text-decoration: none; }}
  h1 {{ font-size: clamp(28px, 7vw, 40px); line-height: 1.1; letter-spacing: -.02em; margin: 28px 0 10px; text-wrap: balance; }}
  p {{ margin: 0 0 22px; color: var(--muted); }}
  .go {{ display: inline-block; background: var(--accent); color: var(--on-accent); font-weight: 700; text-decoration: none;
        padding: 12px 18px; border-radius: 8px; }}
  .go:focus-visible, .brand:focus-visible {{ outline: 2px solid var(--accent); outline-offset: 3px; }}
  .small {{ margin-top: 26px; padding-top: 16px; border-top: 1px solid var(--rule); font-size: 13.5px; }}
  .small a {{ color: inherit; }}
</style>
</head>
<body>
<main>
  <a class="brand" href="/">{SITE_NAME}</a>
  <h1>This page isn&rsquo;t here</h1>
  <p>The address may be mistyped, or the link may be old. The current rental list is on the main page.</p>
  <a class="go" href="/">See this week&rsquo;s rentals</a>
  <p class="small">An unofficial index of the Masa U&rsquo;Matan Lakewood Rental List.
  <a href="https://masaumatan.com/MasaRentals.pdf" rel="noopener">Original PDF list</a></p>
</main>
</body>
</html>
"""
