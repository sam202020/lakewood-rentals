#!/usr/bin/env python3
"""Plain HTML pages that search engines can read: one per neighbourhood and town, one per topic, and an index.

build.py calls build() after it writes the main page. To look at the pages without fetching the PDF:

  python3 pages.py --out preview      # the whole site, from listings.json, into preview/ (docs/ is not touched)

Rules (business plan 5.3): no page per listing and none per shul; a neighbourhood page that has been published is
never removed (with no listings it says so and points to the nearest ones); phone numbers are not in the HTML, a
"Show phone" button puts them there; a page's sitemap date moves only when its listings change.
The site's own words on a page (title, paragraph, headings, tags) describe the home or the lease and never who the
tenant should be (owner, 2026-12-23); an ad's own text is shown as printed.
"""
import argparse, base64, hashlib, html, json, pathlib, re, shutil, subprocess

import geo
import listed
import parse
import seo
import towns

ROOT = pathlib.Path(__file__).parent
STATE_NAME = "pages-state.json"          # in docs/, so the weekly routine's `git add docs` keeps it
SHUL_MILES = 0.5
MAX_SHULS = 10
MAX_NEARBY = 8
MIN_AREA_LISTINGS = 2                  # a neighbourhood with one listing is a thin page; once published it stays

TOWN_PAGES = ("Jackson", "Toms River", "Howell", "Manchester", "Brick")      # Lakewood is the main page
NOT_PAGES = {"Lakewood", "55+ Communities"}            # the second is the 55+ topic page
NEAR_NOT_IN = {"BMG", "Beis Shalom", "Aisle 9"}                             # a building or a shop: "near", not "in"

def is_furnished(x, i):
    """Furnished, as the "Furnished rentals" page below decides it."""
    return bool(i["furnished"]) and not re.search(r"\bnot furnished\b", x.get("comments") or "", re.I)


# slug, title, one paragraph, test(listing, info)
# A title and its paragraph are the site's own words: they describe the home or the lease, never who the tenant should be,
# and a page is picked by facts about the home, not by such words in the ad (owner, 2026-12-23; see CLAUDE.md).
TOPICS = [
    ("55-plus", "55+ community rentals", "Homes in 55+ (age-restricted) communities, including the Fairways and the "
     "Enclave.", lambda x, i: i["age55"]),
    # the address it was published at (2026-12-15) stays; the page was "Choson / Kallah apartments" until 2026-12-23
    ("choson-kallah", "Furnished one-bedroom apartments", "Furnished apartments with one bedroom.",
     lambda x, i: x.get("type") == "Apartment" and x.get("bedrooms_num") == 1 and is_furnished(x, i)),
    ("short-term", "Short-term rentals", "Listings that offer a short term: by the night, the week or a few months.",
     lambda x, i: i["short"]),
    ("rooms", "Rooms for rent", "A room in a shared house or apartment.", lambda x, i: x.get("type") == "Room"),
    # the page's own rule (LakewoodSearch.enrich, x._furnished): the paper's furnished mark, a grey box, or the ad's words
    ("furnished", "Furnished rentals", "Listings that are furnished, partly furnished, or offered with or without "
     "furniture.", lambda x, i: i["furnished"]),
]

PHONE = re.compile(r"(?:\+|\b011[-. ])(?!1\b)\d{1,3}(?:[-. ]\d{2,4}){3,4}(?!\d)|(?<!\d)(?:\(?\d{3}\)?[-./ ]?)?\d{3}[-. ]\d{4}(?!\d)|(?<!\d)\d{10}(?!\d)")
NO_PHONE = re.compile(r"\s*(?:/|sq|per\b|an?\s(?:day|week|month|night)\b)", re.I)      # "$800-1000/mo.", "900-1200 square feet"


def esc(text):
    return html.escape(str(text), quote=True)


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower().replace("&", " and ").replace("+", " plus ")).strip("-")


def phone_button(number, area, texts=False, no_call=False):
    """The number is stored reversed and base64'd: not readable in the page's text until the button is tapped.
    `texts`: the paper prints it in italics, so it can receive texts and gets a text link beside its call link.
    `no_call`: the ad says "Text only" or "No calls", so it gets a text link and no call link."""
    hidden = base64.b64encode(str(number)[::-1].encode()).decode()
    how = ' data-how="text"' if no_call else ' data-how="both"' if texts else ""
    label = "Show number (text only)" if no_call else "Show phone"
    return f'<button type="button" class="phone" data-p="{hidden}" data-area="{esc(area)}"{how}>{label}</button>'


def description(text, area, no_call=False, texts=(), phones=()):
    """The ad's own words, escaped, with any phone number written inside them behind a button too. `no_call`: the ad
    says "Text only" or "No calls", so a number in its text gets a text link and no call link, like its other numbers.
    `texts`: the ad's numbers that take a text. A number written in the words is answered as its own button is: the
    button after "Call/text" used to become a call link alone, and the same number's own button a call and a text
    link. Any other number in the words is a call link, as it always was (also one given for WhatsApp: a text link
    there would be a new rule, and the owner's to make). Every button holds the number as a listing stores it, so it
    is dialled with its area code however the ad wrote it ("905-0200" was tel:9050200), and shown so once tapped.
    `phones`: the ad's own numbers. Seven figures that end one of them are that number; any others are 732's, and none at
    all when they are a price or a size ("$800-1000/mo.", "900-1200 square feet")."""
    out, last = [], 0
    for m in PHONE.finditer(text):
        digits = re.sub(r"\D", "", m.group(0))
        if len(digits) == 7:
            own = [p for p in phones if re.sub(r"\D", "", str(p)).endswith(digits)]
            if not own and (text[:m.start()].rstrip().endswith("$") or NO_PHONE.match(text, m.end())):
                continue                                      # a price or a size: it stays in the words
            number = own[0] if own else f"{parse.LOCAL_AREA_CODE}-{digits[:3]}-{digits[3:]}"
        elif len(digits) != 10:
            number = m.group(0)                               # from abroad ("011-972-52-555-1234"): as it is printed
        else:
            number = f"{digits[:3]}-{digits[3:6]}-{digits[6:]}"
        out += [esc(text[last:m.start()]), phone_button(number, area, number in texts, no_call)]
        last = m.end()
    return "".join(out) + esc(text[last:])


def listing_html(x, i):
    # "Basement apartment" or "Apartment (not basement)", as the main page says it; every other type as before
    facts = [(i.get("kind") if x.get("type") == "Apartment" else None) or x.get("type") or "Rental"]
    if x.get("bedrooms"):
        facts.append(f"{x['bedrooms']} bed")
    if x.get("baths"):
        facts.append(f"{x['baths']} bath")
    if i.get("halfBaths"):                                # the paper draws "3 2/2": three baths and two half baths
        facts.append(f"{i['halfBaths']} half bath")
    tags = (["New this week"] if i["isNew"] else []) + ([i["furnishedLabel"]] if i.get("furnishedLabel") else []) + i["tags"]
    how = i.get("contact") or {}
    no_call = bool(how.get("noCall"))
    takes = how.get("texts") or []                        # the ad's numbers that take a text
    parts = [f'<li class="item"><h3>{esc(x["location"])}</h3>',
             f'<p class="facts">{esc(" · ".join(facts))} · <b>{esc(x.get("rent_display") or "Ask for price")}</b></p>']
    if tags:
        parts.append('<p class="tags">' + "".join(f"<span>{esc(t)}</span>" for t in tags) + "</p>")
    if x.get("comments"):
        parts.append(f'<p class="text">{description(x["comments"], i["area"], no_call, takes, x.get("phones") or [])}</p>')
    pays = list(x.get("utilities_included") or []) + list(x.get("landlord_pays_also") or [])      # "Heat", and "HOA"
    if pays:
        parts.append(f'<p class="facts">Landlord pays: {esc(", ".join(pays))}</p>')
    if x.get("listed_since"):
        parts.append(f'<p class="small">{esc(listed.since(x))}</p>')
    # The note printed with the numbers ("Prefer text", "Text only", "Extension 1"). It is written the way a description
    # is, so a number inside a note is behind a button too. A note beside one of several numbers ("Extension 102")
    # follows that number; any other note follows them all.
    note = f'<span class="how">{description(how["note"], i["area"], no_call, takes, x.get("phones") or [])}</span>' if how.get("note") else ""
    own = how.get("noteFor") or ""
    buttons = []
    for p in x.get("phones") or []:
        buttons.append(phone_button(p, i["area"], p in (how.get("texts") or []), no_call))
        if note and own == p:
            buttons.append(note)
    if note and note not in buttons:
        buttons.append(note)
    parts.append('<p class="call">' + " ".join(buttons) + "</p></li>")
    return "".join(parts)


def listings_html(rows, info):
    return '<ul class="list">' + "".join(listing_html(x, info[x["id"]]) for x in rows) + "</ul>"


def links_html(items):
    """[(path, label, note)] -> a list of links."""
    return '<ul class="links">' + "".join(
        f'<li><a href="/{esc(path)}">{esc(label)}</a>{f" <span>{esc(note)}</span>" if note else ""}</li>'
        for path, label, note in items) + "</ul>"


def count_note(n):
    return f"{n} listing{'' if n == 1 else 's'}"


def render(path, title, summary, body, data):
    url = seo.SITE_URL + path
    day = data["list_date"]
    full = f"{title} | {seo.SITE_NAME}"
    head = [("name", "description", summary), ("property", "og:type", "website"),
            ("property", "og:site_name", seo.SITE_NAME), ("property", "og:title", full),
            ("property", "og:description", summary), ("property", "og:url", url), ("property", "og:image", seo.IMAGE_URL)]
    metas = "\n".join(f'<meta {kind}="{key}" content="{esc(value)}">' for kind, key, value in head)
    font = ("https://fonts.googleapis.com/css2?family=Libre+Franklin:wght@400;600;700;800&display=swap")
    address = data.get("report") or ""           # data/contact.json; with none set the fine print gives no address
    report = f' To report an ad, write to <a href="mailto:{esc(address)}">{esc(address)}</a>.' if address else ""
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{esc(full)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="{esc(url)}">
{metas}
<meta name="theme-color" content="{seo.THEME_LIGHT}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="{seo.THEME_DARK}" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/pages.css">
<link rel="stylesheet" href="{esc(font)}" media="print" onload="this.media='all'">
</head>
<body>
<header><a class="brand" href="/">{seo.SITE_NAME}</a> <a href="/neighborhoods/">Neighborhoods</a></header>
<main>
<h1>{esc(title)}</h1>
{body}
</main>
<footer>
<p><a class="go" href="/">Search and map all {data["count"]} listings</a></p>
<p>An unofficial index of the Masa U&rsquo;Matan Lakewood Rental List ({esc(day)}), not affiliated with Masa U&rsquo;Matan.
Always confirm details with the landlord. <a href="{esc(data["source_site"])}" rel="noopener">masaumatan.com</a> &middot;
<a href="{esc(data["source_url"])}" rel="noopener">original PDF&nbsp;list</a>.</p>
<p>Each ad is the advertiser&rsquo;s own text from Masa U&rsquo;Matan&rsquo;s list, with abbreviations spelled out.{report}</p>
<p>To list your property, or once a unit is rented, contact Masa U&rsquo;Matan at 732-364-9392.</p>
<p id="countLine" hidden>Visits (new or returning) and taps on call and text buttons are counted anonymously, without cookies.</p>
<p id="countNote" hidden><b>Not counting this device (add #count to the address to count it again).</b></p>
</footer>
<script src="/pages.js" data-counter="{esc(data.get("counter") or "")}" defer></script>
</body>
</html>
"""


def listing_hash(rows):
    """What a page says about its listings, so its date in the sitemap moves only when that changes. The first five are
    as they always were; the rest are added only where a listing has them, so a list read without them hashes as before."""
    keep = []
    for x in rows:
        row = [x["id"], x["location"], x.get("rent_display"), x.get("comments"), x.get("phones")]
        more = {k: x[k] for k in ("basement", "bedrooms_max", "den", "half_baths", "furnishing", "contact_note", "texts",
                                  "contact_note_for", "landlord_pays_also", "rent_week", "rent_for")
                if x.get(k) not in (None, "", [], False) or (k == "basement" and k in x)}
        keep.append(row + ([more] if more else []))
    return hashlib.sha256(json.dumps(sorted(keep, key=lambda r: r[0]), ensure_ascii=False).encode()).hexdigest()[:16]


def groups_from_node(data):
    node = shutil.which("node")
    if not node:
        raise OSError("Node is not installed")
    r = subprocess.run([node, str(ROOT / "tools" / "page_groups.js")], input=json.dumps(data), capture_output=True,
                       text=True, timeout=120, check=True)
    return json.loads(r.stdout)


def load_state(out_dir):
    try:
        state = json.loads((out_dir / STATE_NAME).read_text())
        # half a character (valid in JSON, in no file) in a page's name stopped every later build
        return json.loads(json.dumps(state, ensure_ascii=False).encode("utf-16-le", "surrogatepass").decode("utf-16-le", "ignore"))
    except (OSError, ValueError):
        return {}


def build(data, out_dir):
    """Write every page under out_dir. Returns [(path, lastmod)] for the sitemap, and the lines to print."""
    out_dir = pathlib.Path(out_dir)
    old = load_state(out_dir)
    try:
        g = groups_from_node(data)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        # last week's pages stay as they are: better stale than gone
        return ([(p, s["lastmod"]) for p, s in sorted(old.items())],
                [f"WARN: the neighbourhood and topic pages were not rebuilt: {e}"])
    info = g["info"]
    by_id = {x["id"]: x for x in data["listings"]}
    rows = [by_id[i] for i in g["order"]]
    today = seo.iso_date(data["list_date"]) or ""

    # ---- the places that get a page: current ones, plus every one published before ----
    places = {}                                         # path -> {name, town, lat, lng, rows, kind}
    for n in g["neighborhoods"]:
        if n["name"] in NOT_PAGES or n["name"] in TOWN_PAGES:
            continue
        ids = set(n["ids"])
        path = f"neighborhoods/{slug(n['name'])}/"
        if path in places:
            path = f"neighborhoods/{slug(n['name'] + ' ' + n['town'])}/"
        if len(ids) < MIN_AREA_LISTINGS and path not in old:
            continue
        places[path] = {"kind": "area", "name": n["name"], "town": n["town"] or "Lakewood", "lat": n["lat"], "lng": n["lng"],
                        "rows": [x for x in rows if x["id"] in ids]}
    for town in TOWN_PAGES:                             # a town's page has every listing pinned inside it
        inside = [x for x in rows if x.get("lat") is not None and towns.town_of(x["lat"], x["lng"]) == town]
        path = f"neighborhoods/{slug(town)}/"
        if inside or path in old:
            lat, lng = towns.TOWN_CENTERS[town]
            places[path] = {"kind": "town", "name": town, "town": town, "lat": lat, "lng": lng, "rows": inside}
    for path, s in old.items():
        if path.startswith("neighborhoods/") and path != "neighborhoods/" and path not in places:
            places[path] = {"kind": s["kind"], "name": s["name"], "town": s["town"], "lat": s["lat"], "lng": s["lng"],
                            "rows": []}

    state, written = {}, {}

    def keep(path, shown, **extra):
        h = listing_hash(shown)
        before = old.get(path) or {}
        # a page whose listings did not change keeps its date; one left without a date (built while the list's own
        # date did not read as a day) gets this list's
        state[path] = dict(extra, hash=h, lastmod=(before.get("lastmod") if before.get("hash") == h else "") or today)

    live = [(p, v) for p, v in places.items() if v["rows"] and v["kind"] == "area"]
    for path, p in places.items():
        in_town = p["kind"] == "town"
        word = "near" if p["name"] in NEAR_NOT_IN else "in"
        title = f"Rentals {word} {p['name']}, NJ" if in_town else f"Rentals {word} {p['name']}, {p['town']} NJ"
        n = len(p["rows"])
        if n:
            summary = (f"{count_note(n)} of apartments, houses and rooms for rent {word} {p['name']}"
                       f"{'' if in_town else ', ' + p['town']}, NJ. Updated {data['list_date']}.")
            body = [f'<p class="lead">{esc(count_note(n))} · updated {esc(data["list_date"])}</p>', listings_html(p["rows"], info)]
        else:
            summary = f"Rentals {word} {p['name']}, NJ. Nothing is listed there this week; see the areas nearby."
            body = [f'<p class="lead">Nothing is listed {esc(word)} {esc(p["name"])} this week '
                    f'({esc(data["list_date"])}). These areas nearby have listings.</p>']
        if p["lat"] is not None:
            near = sorted((geo.haversine_miles(p["lat"], p["lng"], v["lat"], v["lng"]), v["name"], q, len(v["rows"]))
                          for q, v in live if q != path and v["lat"] is not None)[:MAX_NEARBY]
            if near:
                body.append("<h2>Nearby neighborhoods</h2>" +
                            links_html([(q, name, count_note(k)) for _, name, q, k in near]))
            if not in_town:
                shuls = sorted((geo.haversine_miles(p["lat"], p["lng"], s[1], s[2]), s[0], s[4])
                               for s in data.get("shulpins") or [])
                shuls = [s for s in shuls if s[0] <= SHUL_MILES][:MAX_SHULS]
                if shuls:
                    body.append(f"<h2>Shuls near {esc(p['name'])}</h2><ul class=\"links\">" + "".join(
                        f"<li>{esc(name)} <span>{esc(address)}</span></li>" for _, name, address in shuls) +
                        "</ul><p class=\"small\">Within about half a mile of the middle of the neighborhood.</p>")
        written[path] = render(path, title, summary, "\n".join(body), data)
        keep(path, p["rows"], kind=p["kind"], name=p["name"], town=p["town"], lat=p["lat"], lng=p["lng"])

    topics = []
    for key, title, about, test in TOPICS:
        path = f"{key}/"
        shown = [x for x in rows if test(x, info[x["id"]])]
        title = f"{title} in the Lakewood NJ area"
        topics.append((path, title.replace(" in the Lakewood NJ area", ""), count_note(len(shown))))
        body = (f'<p class="lead">{esc(about)}</p><p class="lead">{esc(count_note(len(shown)))} · updated '
                f'{esc(data["list_date"])}</p>' + (listings_html(shown, info) if shown else "<p>None this week.</p>"))
        written[path] = render(path, title, f"{about} {count_note(len(shown))}, updated {data['list_date']}.", body, data)
        keep(path, shown, kind="topic")

    def index_of(kind):
        return [(p, v["name"], count_note(len(v["rows"]))) for p, v in
                sorted(places.items(), key=lambda pv: pv[1]["name"].lower()) if v["kind"] == kind and v["rows"]]

    body = ("<h2>By kind of rental</h2>" + links_html(topics) + "<h2>By town</h2>" + links_html(index_of("town")) +
            "<h2>By neighborhood</h2>" + links_html(index_of("area")))
    written["neighborhoods/"] = render("neighborhoods/", "Rentals by neighborhood, Lakewood NJ area",
                                       "Apartments, houses and rooms for rent by neighborhood in and around Lakewood, NJ.",
                                       body, data)
    keep("neighborhoods/", rows, kind="index")

    for path, text in written.items():
        target = out_dir / path / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)
    for name in ("pages.css", "pages.js"):
        shutil.copyfile(ROOT / "site" / name, out_dir / name)
    (out_dir / STATE_NAME).write_text(json.dumps(state, indent=1, ensure_ascii=False, sort_keys=True) + "\n")
    return ([(p, s["lastmod"]) for p, s in sorted(state.items())],
            [f"built {len(written)} neighbourhood and topic pages"])


def main():
    """The whole site from the saved listings.json, with no download: for looking at changes."""
    import build as site

    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="folder to write the site into")
    out = pathlib.Path(ap.parse_args().out)
    saved = json.loads((ROOT / "listings.json").read_text())
    listings = saved["listings"]
    for x in listings:
        x["location"] = x.get("location_printed") or x["location"]
    places = geo.load_places()
    centers = site.locate(listings, places)
    data = site.make_data(listings, saved["list_date"], places, centers, geo.load_neighborhoods_seen())
    out.mkdir(parents=True, exist_ok=True)
    (out / "index.html").write_text(site.render_page(data))
    if out.resolve() != (ROOT / "docs").resolve():
        for name in ("favicon.svg", "og.png"):
            shutil.copyfile(ROOT / "docs" / name, out / name)
    entries, lines = build(data, out)
    (out / "sitemap.xml").write_text(seo.sitemap(data["list_date"], entries))
    (out / "robots.txt").write_text(seo.robots())
    (out / "404.html").write_text(seo.not_found_page())
    print("\n".join(lines))


if __name__ == "__main__":
    main()
