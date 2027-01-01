#!/usr/bin/env python3
"""Build the static Lakewood NJ Area Rentals site.

  python3 build.py            # fetch live PDF, parse, write docs/index.html (+ sitemap.xml, robots.txt, 404.html)
  python3 build.py --pdf X    # use a local PDF file instead of fetching

Safety: the parsed listings go through checks.py before anything is written.
If a hard check fails (count collapsed, locations/phones missing, ...) the
build aborts with exit code 1 and leaves listings.json and docs/index.html
untouched, so a PDF layout change never replaces a good site with a bad one.
Soft problems are printed as WARN lines; the build still succeeds.
"""
import argparse, json, pathlib, re, shutil, subprocess, sys, datetime

import checks
import geo
import listed
import pages
import parse as P
import seo

ROOT = pathlib.Path(__file__).parent
DATA = ROOT / "listings.json"
TEMPLATE = ROOT / "site" / "template.html"
SEARCH_CORE = ROOT / "site" / "search-core.js"
NOTES_SYNC = ROOT / "site" / "notes-sync.js"
LEAFLET_CSS = ROOT / "site" / "leaflet.css"     # Leaflet 1.9.4 (BSD-2), inlined because artifact pages may not load stylesheets
OUT = ROOT / "docs" / "index.html"
STREETS = ROOT / "streets.json"      # built by tools/build_streets.py; optional


def counter_code(path=ROOT / "data" / "analytics.json"):
    """The GoatCounter site code from data/analytics.json, or "" (no counting) if unset or not a plain code."""
    try:
        code = str(json.loads(pathlib.Path(path).read_text()).get("goatcounter", "")).strip().lower()
    except (OSError, ValueError, AttributeError):
        return ""
    return code if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", code) else ""


def report_email(path=ROOT / "data" / "contact.json"):
    """The address the fine print gives for reporting an ad (data/contact.json), or "" (no such line) if unset or not a
    plain e-mail address."""
    try:
        address = str(json.loads(pathlib.Path(path).read_text()).get("report_email", "")).strip()
    except (OSError, ValueError, AttributeError):
        return ""
    return address if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", address) else ""


# Fields the site never publishes, in the page's data or in listings.json, whatever the parser reads (owner, 2026-12-23).
# accepts_hud is the list's HUD column: New Jersey law protects a tenant's source of lawful income (housing vouchers), so
# the site never says, shows or sorts by whether an ad takes them (an ad's own text is shown as printed). Never a filter,
# a tag or a page.
NOT_PUBLISHED = ("accepts_hud",)


def _read(file):
    """(what a JSON file holds, "") or (None, why it gave nothing: "missing", "unreadable" or "no JSON")."""
    try:
        return json.loads(pathlib.Path(file).read_text()), ""
    except FileNotFoundError:
        return None, "missing"
    except OSError:
        return None, "unreadable"
    except (ValueError, RecursionError):            # no JSON: an empty file, a merge left unfinished, brackets without end
        return None, "no JSON"


LIVE_SAYS = {"unreadable": "is there and cannot be read", "no JSON": "is not JSON"}


def live_unread():
    """A warning when listings.json is there and gives nothing (it cannot be read, or holds no JSON). A file that is
    not there is a first build and no warning."""
    why = _read(DATA)[1]
    return f"{DATA.name} {LIVE_SAYS[why]}, so its count and its ads are not there to compare with" if why in LIVE_SAYS else ""


def sound(text):
    """Can this text be written to a file? Half a character (a lone surrogate) is valid in JSON and cannot be."""
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def mend(text):
    """Text any file can hold: the two halves of one character (a picture, as a PDF may give it) put together, half a
    character on its own left out."""
    return text if sound(text) else text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "ignore")


def mend_text(listings):
    """Mend every text of every listing, in place. Returns the ids of the listings that needed it."""
    def fixed(v):
        return mend(v) if isinstance(v, str) else [fixed(i) for i in v] if isinstance(v, list) else v
    changed = []
    for x in listings:
        new = {k: fixed(v) for k, v in x.items()}
        if new != x:
            x.update(new)
            changed.append(x.get("id"))
    return changed


def notes_service(path=ROOT / "data" / "notes.json"):
    """Where visitors' notes can be synced and shared: {"url", "signin"}, or None (off) if unset or not a plain https address."""
    try:
        o = json.loads(pathlib.Path(path).read_text())
        url = str(o.get("service", "")).strip().rstrip("/")
    except (OSError, ValueError, AttributeError):
        return None
    if not re.fullmatch(r"https://[a-z0-9.-]+|http://(127\.0\.0\.1|localhost):\d+", url):
        return None
    return {"url": url, "signin": o.get("signin") is True}


def previous_build():
    """The listings.json this build replaces, or {} when there is none to read."""
    old = _read(DATA)[0]
    return old if isinstance(old, dict) else {}


def names_seen():
    """(the names every earlier list used, a warning). A file that is there and holds no list of names is a warning, and
    is left as it is: taken for an empty record it lost 98 old names without a word."""
    file = geo.NEIGHBORHOODS_SEEN_FILE
    names, why = _read(file)
    if why == "missing":
        return [], ""
    if not isinstance(names, list):
        return [], (f"{file.name} holds no list of names, so it was not written: put it back from git "
                    f"(git checkout data/{file.name}) and build again")
    return [mend(n) for n in names if isinstance(n, str)], ""


def previous_count(old):
    count = old.get("count")
    whole = isinstance(count, int) and not isinstance(count, bool)                       # never a word, whatever the file holds
    return count if whole and count >= 0 else None


def date_warnings(list_date, old):
    """What is wrong with this list's date or with the listings.json it is compared with (`old`)."""
    text = lambda v: v if isinstance(v, str) else ""
    was, out = text(old.get("list_date")), []
    a, b = seo.iso_date(was), seo.iso_date(text(list_date))
    if a and b and a > b:
        out.append(f"the list being built ({list_date}) is older than the one in {DATA.name} ({was}): an older list "
                   f"overwrites newer data, and no ad is compared with it")
    if list_date and not b:
        out.append(f"the list's date ({list_date!r}) does not read as a day: an older list cannot be told from a newer one, "
                   f"\"Listed since\" takes the date from the issue number, and the sitemap carries no date for the main page "
                   f"or for a search page whose listings changed")
    if not old.get("listings"):
        out.append(live_unread() or f"no earlier {DATA.name} to read, so a renewed ad shows the date of its new code")
    return out


def drop_alike_marks(listings):
    """A mark that reads the same on every row is not believed (checks.alike_marks: a font's name or a grey changed, and
    the page would call every apartment a basement, or every home furnished). Leave such a mark out of the listings,
    so the page says nothing where it would otherwise say something false. What the ad's own words say stays: that
    it is furnished, and a number it says to text. Returns the fields left out."""
    fields = [field for field, _ in checks.alike_marks(listings)]
    for x in listings:
        if "basement" in fields:
            x.pop("basement", None)
        if "furnishing" in fields:
            x.pop("furnishing", None)
            x["furnished"] = P.says_furnished(x.get("comments") or "")      # what the ad's own words say
        if "texts" in fields:
            x.pop("texts", None)
            said = P.said_to_text(x.get("comments") or "", x.get("phones") or [])     # "Call/text 347-578-4191."
            if said:
                x["texts"] = said
    return fields


def locate(listings, places):
    """Put every listing on the map (in place); returns the town centres used for "Jackson"-style listings."""
    also = geo.load_neighborhood_also()
    street_index = geo.load_street_index()
    for x in listings:
        printed = x["location"]
        # an ad that gives only a town but names its street in the description: the street goes into the location
        new_location, _ = geo.locate_by_description(x["location"], x.get("comments"), places)
        if new_location:
            x["location"] = new_location
        x.pop("location_printed", None)
        areas = geo.listing_areas(x["location"], also, places)   # listed under each of these neighbourhoods too
        if areas:
            x["areas"] = areas
        else:
            x.pop("areas", None)
        g = geo.resolve(x["location"], places)
        x["lat"], x["lng"] = g["lat"], g["lng"]
        x["geo"] = g["precision"]            # "place", "town" or None
        x["geo_unknown"] = g["unknown"]      # names missing from places.json
        x["geo_unverified"] = g["unverified"]  # names on an unchecked OSM pin
        x["geo_spread"] = g["spread"]          # miles between the places an averaged pin sits among
        if geo.looks_like_address(x["location"]):   # an address is never a neighbourhood: remember where it was mapped
            e = places.get(geo.normalize(x["location"])) or {}
            x["geo_neighborhood"] = e.get("neighborhood")
        # the title people read: a listing with a street is "Street, Town" (owner, 2026-12-02); the pin above used the printed text
        title, from_description = geo.standard_location(x["location"], x.get("comments"), places, street_index)
        if title and title != printed:
            x["location"], x["location_printed"] = title, printed
        if from_description:                      # a street only the description names: listed under it too
            x["areas"] = list(dict.fromkeys(x.get("areas", []) + from_description))

    # "Jackson" / "Toms River" alone mean the Jewish area there (the average of the places named in that town), not the township centre
    centers = geo.town_centers(listings, places)
    geo.apply_town_centers(listings, centers)
    return centers


def make_data(listings, list_date, places, centers, seen):
    """Everything the page needs, from located listings and the curated files. Writes nothing.

    `seen` is the neighbourhood names earlier builds showed (data/neighborhoods_seen.json).
    A listing that has a field named in NOT_PUBLISHED loses it here: the page, listings.json and the pages for search
    engines are all written from this data, so none of them can carry such a field."""
    for x in listings:
        for key in NOT_PUBLISHED:
            x.pop(key, None)
    # the permanent record of every place name a list has used (data/neighborhoods_seen.json). The page's own
    # Neighborhood and Street lists show only places with a current listing (owner, 2026-11-26)
    nb_counts = geo.neighborhood_counts(listings, sorted({P.tidy_location(n) for n in seen}))

    data = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "list_date": list_date,
        "source_url": P.SOURCE_URL,
        "source_site": "https://masaumatan.com",
        "count": len(listings),
        "listings": listings,
        "neighborhoods": [{"name": k, "n": nb_counts[k]} for k in sorted(nb_counts)],
        # resolved places only, for the page's "Near" picker
        "places": {k: {"name": e.get("name") or k.title(), "lat": centers[k.title()]["lat"] if k.title() in centers and k in geo.TOWNS else e["lat"],
                       "lng": centers[k.title()]["lng"] if k.title() in centers and k in geo.TOWNS else e["lng"]}
                   for k, e in places.items() if e.get("lat") is not None},
        # tidy, de-duplicated names for the "Near" drop-down
        "picker": geo.picker_entries(places),
    }
    for item in data["picker"]:                    # the town entries ("Jackson") sit in the Jewish area too
        c = centers.get(item["name"])
        if c and item["name"].lower() in geo.TOWNS:
            item["lat"], item["lng"] = c["lat"], c["lng"]
    # every street in the area, so any street can be searched ("nearest this street")
    try:
        streets, data["picker"] = geo.streets_for_page(json.loads(STREETS.read_text()), data["picker"])
    except (OSError, ValueError):
        streets = None
    if streets:
        data["streets"] = streets
    data["preferred"] = geo.load_preferred_streets()
    data["area_streets"] = geo.load_area_streets()            # streets that are also listed as areas
    # shuls (Google Maps), so "near this shul" works. A shul that is also a neighbourhood ("Kol Shimshon",
    # "Bais Medrash Lutzk"/"Lutzk", BMG) is listed once, as the neighbourhood.
    all_shuls = geo.load_shuls()
    # every shul as a marker on the map (also the ones merged into a neighbourhood in the drop-down)
    data["shulpins"] = [[x["name"], x["lat"], x["lng"], x["town"], x["address"]] for x in all_shuls]
    shuls, data["picker"] = geo.merge_shuls(all_shuls, data["picker"])
    if shuls:
        data["shuls"] = [[s["name"], s["lat"], s["lng"], s["town"], s["address"]] + ([s["aka"]] if s["aka"] else [])
                         for s in shuls]
    data["counter"] = counter_code()          # anonymous visit / call-tap counts ("" = off)
    data["notes"] = notes_service()           # syncing and sharing visitors' notes (None = off)
    data["report"] = report_email()           # where the fine print says to report an ad ("" = it gives no address)
    return data


def description_warnings(listings, places):
    """WARN lines for an ad whose location is just a town and whose description names a street that is not a saved place."""
    out = []
    for x in listings:
        _, missing = geo.locate_by_description(x["location"], x.get("comments"), places)
        if missing:
            out.append(f"WARN: {x['location']!r} ({x['id']}): the description names {', '.join(missing)}, not in places.json - "
                       "check it on Google Maps and add it, and the location will say it")
    return out


def list_warnings(data):
    """WARN lines for listings that are in neither the Neighborhood nor the Street list. The lists are grouped by the
    page's own script, so this runs it with Node (tools/check_lists.js)."""
    node = shutil.which("node")
    if not node:
        return ["NOTE: Node is not installed, so the neighbourhood and street lists were not checked"]
    try:
        r = subprocess.run([node, str(ROOT / "tools" / "check_lists.js")], input=json.dumps(data), capture_output=True,
                           text=True, timeout=120, check=True)
    except (OSError, subprocess.SubprocessError) as e:
        return [f"WARN: could not check the neighbourhood and street lists: {e}"]
    return r.stdout.splitlines()


def embed_json(data):
    """The data block inside the page. Listing text comes from advertisers, so "<" is written as \\u003c: no text can
    close the <script> block and become part of the page (JSON.parse reads it back as "<")."""
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def render_page(data):
    """The complete public page: a full HTML document (standards mode), the template split at its <!--__BODY__--> mark."""
    head, mark, body = TEMPLATE.read_text().partition("<!--__BODY__-->")
    if not mark:
        raise ValueError("site/template.html lost its <!--__BODY__--> mark")
    head = head.replace(
        "<!--__SEO__-->", seo.head_tags(data["count"], data["list_date"])
    ).replace(
        "/*__LEAFLET_CSS__*/", LEAFLET_CSS.read_text()
    )
    body = body.replace(
        "/*__SEARCH_CORE__*/", SEARCH_CORE.read_text()
    ).replace(
        "/*__NOTES_SYNC__*/", NOTES_SYNC.read_text()
    ).replace(
        "/*__DATA__*/null", embed_json(data)       # last, so nothing in the data is ever treated as a placeholder
    )
    return ('<!doctype html>\n<html lang="en">\n<head>\n' + head.rstrip() +
            '\n<link rel="icon" href="favicon.svg" type="image/svg+xml">\n</head>\n<body>\n' +
            body.strip() + "\n</body>\n</html>\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf", help="local PDF path (default: fetch live)")
    args = ap.parse_args()

    src = args.pdf or P.SOURCE_URL
    list_date, listings = P.parse(P.fetch_pdf(src))
    printed = []                                         # every line this build prints, for the count in its last one

    def say(line):
        line = mend(line)                                # a line is text too: half a character from a file or the PDF stopped the print
        printed.append(line)
        print(line)

    for page_no, text in P.SKIPPED:
        say(f"NOTE: left out an ad banner on page {page_no}: {text}")
    for page_no, text in P.ODD:
        say(f"WARN: page {page_no}: {text}")
    list_date = mend(list_date) if isinstance(list_date, str) else list_date
    mended = mend_text(listings)
    if mended:
        say(f"WARN: {len(mended)} ad(s) held half a character, which no file can hold; mended or left out: "
            f"{', '.join(str(i) for i in mended)}")

    places = geo.load_places()
    centers = locate(listings, places)

    old = previous_build()
    remember = listed.mark(listings, list_date, old)         # "Listed since" and "New this week"

    errors, warnings = checks.check(listings, previous_count(old), marks=True)
    for w in warnings:
        say(f"WARN: {w}")
    if errors:
        for e in errors:
            print(f"ABORT: {e}", file=sys.stderr)
        print("Keeping existing listings.json and docs/index.html unchanged.", file=sys.stderr)
        sys.exit(1)

    for field in drop_alike_marks(listings):
        say(f"WARN: left out of the page because it reads the same on every row: {field}")
    for warning in date_warnings(list_date, old):
        say(f"WARN: {warning}")
    names, broken = names_seen()
    if broken:
        say(f"WARN: {broken}")
    data = make_data(listings, list_date, places, centers, names)
    for line in description_warnings(listings, places) + list_warnings(data):
        say(line)
    # listings.json stays small and readable: the street lines live in streets.json and only go into the page
    # (`remember` is for the next build: listed.py)
    stored = {**{k: v for k, v in data.items() if k != "streets"}, **remember}
    # Every text is made ready before the first file is opened: opening a file empties it, and a text that cannot be
    # written (half a character from somewhere) would leave listings.json empty behind a build that stopped.
    seen = (json.dumps(sorted(n["name"] for n in data["neighborhoods"]), indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    kept, page = json.dumps(stored, indent=2, ensure_ascii=False).encode("utf-8"), render_page(data).encode("utf-8")
    if not broken:
        geo.NEIGHBORHOODS_SEEN_FILE.write_bytes(seen)
    DATA.write_bytes(kept)
    OUT.write_bytes(page)
    # for search engines, next to the page
    entries, lines = pages.build(data, OUT.parent)       # neighbourhood and topic pages
    for line in lines:
        say(line)
    (OUT.parent / "sitemap.xml").write_text(seo.sitemap(list_date, entries))
    (OUT.parent / "robots.txt").write_text(seo.robots())
    (OUT.parent / "404.html").write_text(seo.not_found_page())
    count = sum(1 for line in printed if line.startswith("WARN"))       # all of them, not only the ones checks.py gave
    print(f"built {OUT}  ({len(listings)} listings, list_date={list_date!r}, "
          f"{count} warning{'s' if count != 1 else ''})")


if __name__ == "__main__":
    main()
