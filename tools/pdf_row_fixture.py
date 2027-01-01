#!/usr/bin/env python3
"""Copy real rows out of a rental PDF into tests/fixtures/pdf_rows.json, so a row the parser got wrong becomes a test.

A row is kept as the parser itself meets it: its words, the characters left of the description with their fonts
(a skinny or bold A, italics, the code in tiny type), and the page's drawings in the row (the grey box behind the type
letter, a bath count drawn as shapes). tests/test_parser.py puts such rows on a stand-in page and runs the real parser.

    python3 tools/pdf_row_fixture.py MasaRentals.pdf two_or_three=6,U1AA179_1059:5 banner=2,@236.3

Each argument is  name=page,id  (the listing's id as the build prints it) or  name=page,@top  (the row whose band starts
at that height, for a row that is not a listing). Rows already in the file under other names are kept; `--list PAGE`
prints the page's rows to pick from. Coordinates are rounded to 0.01 point.
"""
import bisect
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pdfplumber  # noqa: E402

import parse as P  # noqa: E402

FILE = ROOT / "tests" / "fixtures" / "pdf_rows.json"
EDGE = P.COMMENTS_X + 7          # characters and drawings left of here are kept (the description's words are kept whole)
NOTE = ("Real rows of the rental PDF as the parser meets them, for tests/test_parser.py (made by "
        "tools/pdf_row_fixture.py). Per row: band [top, bottom]; words [text, x0, x1, top, bottom]; chars [text, font, "
        "size, x0, x1, top, bottom] left of the description; rects [x0, x1, top, bottom, filled, colour]; curves the "
        "same plus their points.")


def r2(v):
    return round(float(v), 2)


def colour(c):
    if c is None or isinstance(c, (int, float)):
        return c
    try:
        return [round(float(v), 3) for v in c]
    except (TypeError, ValueError):
        return None


def page_rows(page, page_no):
    """[(band, words, listing or None)] for every row of the page, exactly as parse._parse_page_by_cells splits it."""
    cells = P.row_cells(page)
    tops = [c[0] for c in cells]
    rows = [[] for _ in cells]
    for w in P.page_words(page):
        cy = (w["top"] + w["bottom"]) / 2
        i = bisect.bisect_right(tops, cy + 0.01) - 1
        if i >= 0 and cy <= cells[i][1] + 2:
            rows[i].append(w)
    marks = P.row_marks(page, cells)
    return [(cells[i], rows[i], P.parse_row(rows[i], page_no, i, marks[i])) for i in range(len(cells))], cells


def entry(page, cells, i, words, made_from):
    tops = [c[0] for c in cells]

    def mine(o):                                  # the row parse.row_marks gives a character or a drawing to
        cy = (o["top"] + o["bottom"]) / 2
        j = bisect.bisect_right(tops, cy + 0.01) - 1
        return j == i and cy <= cells[i][1] + 2

    box = lambda o: [r2(o["x0"]), r2(o["x1"]), r2(o["top"]), r2(o["bottom"])]
    shape = lambda o: box(o) + [bool(o.get("fill")), colour(o.get("non_stroking_color"))]
    return {
        "from": made_from,
        "band": [r2(cells[i][0]), r2(cells[i][1])],
        "words": [[w["text"]] + box(w) for w in words],
        "chars": [[c["text"], c["fontname"], r2(c["size"])] + box(c)
                  for c in page.chars if mine(c) and c["x0"] < EDGE and str(c["text"]).strip()],
        "rects": [shape(o) for o in page.rects if mine(o) and o["x0"] < EDGE],
        "curves": [shape(o) + [[[round(float(x), 3), round(float(y), 3)] for x, y in o.get("pts") or []]]
                   for o in page.curves if mine(o) and o["x0"] < EDGE],
    }


def write(data):
    lines = ["{", ' "_note": ' + json.dumps(NOTE) + ",", ' "rows": {']
    names = list(data["rows"])
    for n, name in enumerate(names):
        row = data["rows"][name]
        lines.append(f"  {json.dumps(name)}: {{")
        keys = list(row)
        for k, key in enumerate(keys):
            end = "," if k < len(keys) - 1 else ""
            if key in ("words", "chars", "rects", "curves") and row[key]:
                lines.append(f"   {json.dumps(key)}: [")
                lines += ["    " + json.dumps(item, ensure_ascii=False) + ("," if j < len(row[key]) - 1 else "")
                          for j, item in enumerate(row[key])]
                lines.append("   ]" + end)
            else:
                lines.append(f"   {json.dumps(key)}: {json.dumps(row[key], ensure_ascii=False)}{end}")
        lines.append("  }" + ("," if n < len(names) - 1 else ""))
    lines += [" }", "}", ""]
    FILE.write_text("\n".join(lines), encoding="utf-8")


def main(argv):
    if len(argv) < 2:
        sys.exit(__doc__)
    pdf_path, args = argv[0], argv[1:]
    data = json.loads(FILE.read_text(encoding="utf-8")) if FILE.exists() else {"rows": {}}
    with pdfplumber.open(pdf_path) as pdf:
        m = re.search(r"Rental List of\s+(.+?20\d\d)", pdf.pages[0].extract_text() or "")      # as parse.parse finds it
        list_date = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
        if args[0] == "--list":
            page_no = int(args[1])
            rows, _ = page_rows(pdf.pages[page_no - 1], page_no)
            for band, words, x in rows:
                print(f"@{band[0]:.1f}  " + (f"{x['id']}  {x['location']}" if x else "(not a listing) "
                                              + " ".join(w["text"] for w in words)[:60]))
            return
        cache = {}
        for arg in args:
            name, _, where = arg.partition("=")
            page_s, _, key = where.partition(",")
            page_no = int(page_s)
            page = pdf.pages[page_no - 1]
            if page_no not in cache:
                cache[page_no] = page_rows(page, page_no)
            rows, cells = cache[page_no]
            hit = [i for i, (band, words, x) in enumerate(rows)
                   if (key.startswith("@") and abs(band[0] - float(key[1:])) < 0.6) or (x and x["id"] == key)]
            if len(hit) != 1:
                sys.exit(f"{arg}: {len(hit)} rows match on page {page_no} (try --list {page_no})")
            data["rows"][name] = entry(page, cells, hit[0], rows[hit[0]][1], f"{list_date or pathlib.Path(pdf_path).name}, page {page_no}")    # never the path: the fixture is public
            print(f"{name}: page {page_no}, band {rows[hit[0]][0]}")
    write(data)
    print(f"wrote {FILE} ({FILE.stat().st_size:,} bytes, {len(data['rows'])} rows)")


if __name__ == "__main__":
    main(sys.argv[1:])
