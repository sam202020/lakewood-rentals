# Lakewood NJ Area Rentals

A searchable web index of Lakewood / Jackson area rentals, rebuilt every week from
the **Masa U'Matan** rental list PDF (<https://masaumatan.com/MasaRentals.pdf>).

This is an unofficial search tool. It is not affiliated with Masa U'Matan, and every
view links back to `masaumatan.com` and the original PDF. The PDF is authoritative.

## How it works

```
MasaRentals.pdf  ──►  parse.py  ──►  listings.json  ──►  build.py  ──►  docs/index.html
   (live, weekly)      (pdfplumber,       (structured        (injects JSON        (self-contained
                        table cells)       listing data)       into template)      static page)
```

- **`parse.py`** — downloads the PDF and turns it into structured records
  (type, bedrooms, baths, location, rent, utilities included, phone numbers,
  description). The PDF is a ruled table: each listing's row is found from the
  cells drawn on the page (a text-based fallback covers a page that has none).
  It also reads what the paper says with its type and drawings rather than in
  words: a basement apartment (a skinny A), a furnished unit (a light grey box),
  a number that takes texts (italics), the note under a number ("Prefer text",
  "Text only"), and bath counts drawn as shapes (`data/drawn_digits.json`).
- **`build.py`** — runs the parser against the live PDF (or a local `--pdf`),
  checks the result with `checks.py`, writes `listings.json`, and injects it
  into `site/template.html` to produce `docs/index.html`. The build looks for
  every ad in the `listings.json` it replaces (`listed.py`), so it can say since
  when an ad is listed and which ads are new this week.
- **`checks.py`** — the weekly data-quality gate. *Hard* failures abort the
  build without touching any file (fewer than 60 listings, count down >30%
  from last week, <95% with a location, <98% with a phone, or no apartments,
  no houses or no townhouses at all). *Soft* problems (an unexpanded abbreviation like "Westgt.",
  run-together words, many empty descriptions) print `WARN:` lines and still
  publish, so you know which rule to add to `parse.py`.
- **`site/template.html`** + **`site/search-core.js`** - the page: search, filters, sort, map, light/dark. `build.py`
  writes a complete HTML document; the listing data is embedded with `<` escaped, because listing text comes from
  advertisers. At runtime the page loads Leaflet (cdnjs, integrity-checked), OpenStreetMap map pictures, Google Fonts
  and, on the public domain only, the GoatCounter visit counter.

The public site is <https://lakewoodnjrentals.com> (GitHub Pages serves `docs/`).

## Rebuild locally

```bash
python3 -m pip install -r requirements.txt  # use -m pip, not a bare `pip`:
                                             # on some images `pip` and `python3`
                                             # resolve to different interpreters
python3 build.py                 # fetch the live PDF and rebuild
python3 build.py --pdf some.pdf  # use a local PDF instead
open docs/index.html
```

## Map coordinates ("Near" / closest-to-me)

Locations are neighborhoods and streets, not addresses, so each listing is placed
at the middle of the place(s) it names (`geo.py`). Coordinates live in
`places.json`. When the weekly report warns that place names are missing, check
each one on **Google Maps** and add it by hand (`lat`/`lng`, `"source": "manual"`
and a `note` saying where the point came from; see `CLAUDE.md`). Manual entries are
never overwritten. `tools/geocode_places.py` only makes a first guess from
OpenStreetMap, often a wrong one: never commit its pins unchecked.
Listings that can't be placed still show, but sort last by distance.
Visitors can sort by distance from a neighborhood or from their browser location
(which never leaves their device).

## Visitors' notes on other devices

Stars and notes stay in the visitor's browser. `site/notes-sync.js` and the service in `notes-service/` can also sync them by private
link, share a list, and offer an optional email sign-in. On when `data/notes.json` names the service (`signin` switches the email part); see `notes-service/README.md`.

## Tests

```bash
npm run test:all          # everything below
npm run test:search       # node --test tests/search.test.js tests/notes.test.js (also runs python3 for the sample week)
npm run test:locations    # python3 -m unittest discover -s tests
RENTAL_PDF=/path/to/MasaRentals.pdf npm run test:all     # also checks the parser on a real PDF
python3 tools/faults.py --file parse.py                  # breaks the code on purpose, a line at a time: a test must fail
```

Tests never depend on this week's list: those that need real listings use the frozen week in `tests/fixtures/week.json`
(`tests/week_data.py` builds the page data from it with the current code). The weekly list itself is checked by
`checks.py` during the build. A test that reads `listings.json` would pass one week and block the next refresh.

`tools/faults.json` keeps the single faults that were tried on the code that reads the PDF and says how an ad is reached
(a word dropped from a list, a condition turned round, a guard taken out). `python3 tools/faults.py` puts each into a copy
of the repo and runs that file's tests there; a fault that every test passes is a rule no test holds. All of them take
roughly a quarter of an hour (`--jobs 6`), one file's far less (`--file`, `--name`, `--list`). `tests/test_faults.py` fails when a fault no
longer fits its line: write it again for the new line, or take it out.

## Notes

- There are no npm dependencies: `package.json` only names the test scripts.
- Parsing is best-effort against a PDF that is laid out for print. Occasional quirks (a missing location, a
  run-together word) are expected; the original PDF is the source of truth.
