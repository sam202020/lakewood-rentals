"""Tests for the weekly data-quality gate (checks.py) and its use in build.py.

Run:  python3 -m unittest discover -s tests -v
"""
import contextlib
import copy
import io
import json
import os
import pathlib
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import build  # noqa: E402
import checks  # noqa: E402
import geo  # noqa: E402

TYPES = ["Apartment", "Apartment", "House", "Townhouse / Attached", "Room"]


def make(n=200, **over):
    """n plausible listings; `over` overrides fields on every listing."""
    rows = []
    for i in range(n):
        x = {
            "id": f"L{i}", "type": TYPES[i % len(TYPES)], "location": f"Raintree {i}",
            "phones": [f"732-555-{i:04d}"], "comments": "Nice place. Available immediately.",
            "rent": 2000 + i, "bedrooms_num": 2,
        }
        x.update(over)
        rows.append(x)
    return rows


class Hard(unittest.TestCase):
    def test_good_data_passes_clean(self):
        self.assertEqual(checks.check(make(), previous_count=210), ([], []))

    def test_first_run_has_no_previous_count(self):
        self.assertEqual(checks.check(make(), previous_count=None)[0], [])

    def test_too_few_listings(self):
        errors, _ = checks.check(make(40))
        self.assertTrue(any("only 40 listings" in e for e in errors))

    def test_count_collapse_vs_last_week(self):
        errors, _ = checks.check(make(150), previous_count=231)   # -35%
        self.assertTrue(any("fell" in e for e in errors))

    def test_moderate_drop_is_fine(self):
        self.assertEqual(checks.check(make(180), previous_count=231)[0], [])  # -22%

    def test_growth_is_fine(self):
        self.assertEqual(checks.check(make(300), previous_count=200)[0], [])

    def test_missing_locations(self):
        rows = make()
        for x in rows[:40]:          # 80% have a location
            x["location"] = ""
        errors, _ = checks.check(rows)
        self.assertTrue(any("location" in e for e in errors))

    def test_missing_phones(self):
        rows = make()
        for x in rows[:40]:
            x["phones"] = []
        errors, _ = checks.check(rows)
        self.assertTrue(any("phone" in e for e in errors))

    def test_a_few_gaps_are_tolerated_but_a_missing_phone_is_always_named(self):
        rows = make()
        for x in rows[:2]:           # 2 of ~200 locations blank: tolerated
            x["location"] = ""
        rows[3]["phones"] = []       # 1 phone missing: not a hard failure, but never silent
        errors, warnings = checks.check(rows)
        self.assertEqual(errors, [])
        self.assertTrue(any("no phone number" in w and rows[3]["id"] in w for w in warnings))

    def test_every_listing_has_a_phone_is_the_clean_case(self):
        self.assertFalse(any("no phone number" in w for w in checks.check(make())[1]))

    def test_unrecognised_type_is_flagged(self):
        rows = make()
        rows[5]["type"] = "Other"
        self.assertTrue(any("no recognised type" in w for w in checks.check(rows)[1]))

    def test_a_whole_type_missing(self):
        rows = [x for x in make() if x["type"] != "House"]
        errors, _ = checks.check(rows)
        self.assertTrue(any("'House'" in e for e in errors))

    def test_the_november_regression_is_caught(self):
        """The old parser dropped ~11% of listings and lost the location on ~40%."""
        rows = make(206)
        for x in rows[:83]:
            x["location"] = ""
        errors, _ = checks.check(rows, previous_count=239)
        self.assertTrue(errors)


class Soft(unittest.TestCase):
    def test_leftover_abbreviation_warns_but_does_not_fail(self):
        rows = make()
        rows[3]["location"] = "Westgt."
        errors, warnings = checks.check(rows)
        self.assertEqual(errors, [])
        self.assertTrue(any("Westgt." in w and "rule" in w for w in warnings))

    def test_each_known_short_form_is_flagged(self):
        for raw in ("Westgt.", "New Engl. Village", "Centrl.", "W. Cnty. Ln.", "Lkwd.",
                    "Jksn.", "PLP", "Holly Oaks, Manch.", "Clubat Jackson 21", "Saratoga / TR"):
            with self.subTest(raw=raw):
                rows = make()
                rows[0]["location"] = raw
                self.assertTrue(checks.check(rows)[1], raw)

    def test_expanded_names_do_not_warn(self):
        rows = make()
        rows[0]["location"] = "Pine Lake Park, Manchester"
        rows[1]["location"] = "Club at Jackson 21"
        rows[2]["location"] = "Mackenzie Area Toms River"
        rows[3]["location"] = "Lakewood Commons Area"
        self.assertEqual(checks.check(rows), ([], []))

    def test_malformed_location_warns(self):
        rows = make()
        rows[0]["location"] = "Beautifulmodernfurnishedroom"
        self.assertTrue(any("malformed" in w for w in checks.check(rows)[1]))

    def test_many_empty_descriptions_warn(self):
        rows = make()
        for x in rows[:40]:
            x["comments"] = ""
        self.assertTrue(any("no description" in w for w in checks.check(rows)[1]))

    def test_many_glued_descriptions_warn(self):
        rows = make(comments="Beautifulnewtopofthelinefurnished home")
        self.assertTrue(any("run-together" in w for w in checks.check(rows)[1]))

    def test_rent_coverage_warns(self):
        rows = make(rent=None)
        self.assertTrue(any("numeric rent" in w for w in checks.check(rows)[1]))


class MarksFromThePdf(unittest.TestCase):
    """build.py passes marks=True: listings straight from a PDF should carry what the paper says with its type."""

    def read(self, **over):
        """A list as a real PDF gives it: most apartments are basements, a third of the boxes are light, most numbers
        are in italics, a few ads have a note."""
        rows = make(texts=["732-555-0000"], furnishing="unfurnished", **over)
        for n, x in enumerate(rows):
            if x["type"] == "Apartment":
                x["basement"] = n % 14 != 0
            if n % 3 == 0:
                x["furnishing"] = "furnished"
            if n % 7 == 0:
                x.pop("texts", None)
        rows[0]["contact_note"] = "Prefer text"
        return rows

    def alike(self, rows, marks=True):
        return [w for w in checks.check(rows, None, marks=marks)[1] if w.startswith("read from the PDF, but all alike")]

    def warning(self, rows, marks=True):
        return [w for w in checks.check(rows, None, marks=marks)[1] if w.startswith("not read from the PDF")]

    def test_a_list_read_whole_is_clean(self):
        self.assertEqual(checks.check(self.read(), None, marks=True), ([], []))

    def test_each_missing_mark_is_named(self):
        rows = self.read()
        for x in rows:
            x.pop("basement", None)
        self.assertEqual(len(self.warning(rows)), 1)
        self.assertIn("which apartments are basements", self.warning(rows)[0])
        self.assertNotIn("grey box", self.warning(rows)[0])
        rows = self.read()
        for x in rows:
            del x["furnishing"]
        self.assertIn("the furnished mark (the grey box)", self.warning(rows)[0])
        rows = self.read()
        for x in rows[:150]:
            x.pop("texts", None)
        self.assertIn("which numbers take texts (italics)", self.warning(rows)[0])
        rows = self.read()
        del rows[0]["contact_note"]
        self.assertIn("the notes under the phone numbers", self.warning(rows)[0])
        self.assertEqual(checks.check(rows, None, marks=True)[0], [])           # a warning: the build still goes out

    def test_a_few_gaps_are_fine(self):
        rows = self.read()
        del rows[4]["furnishing"]
        next(x for x in rows if x["type"] == "Apartment").pop("basement")
        for x in rows[:100]:
            x.pop("texts", None)                                                     # half the numbers in italics is ordinary
        self.assertEqual(self.warning(rows), [])

    def test_a_mark_missing_on_a_fifth_of_the_rows_is_named(self):
        rows = self.read()
        for x in [x for x in rows if x["type"] == "Apartment"][::5]:
            x.pop("basement", None)
        self.assertIn("which apartments are basements", self.warning(rows)[0])
        rows = self.read()
        for x in rows[::5]:
            del x["furnishing"]
        self.assertIn("the furnished mark (the grey box)", self.warning(rows)[0])

    def test_a_mark_that_reads_the_same_on_every_row_is_named(self):
        self.assertEqual(self.alike(self.read()), [])
        rows = self.read()
        for x in rows:
            if "basement" in x:
                x["basement"] = True                                           # a bold face named without "Bold"
        self.assertEqual(len(self.alike(rows)), 1)
        self.assertIn("every apartment is a basement apartment", self.alike(rows)[0])
        for x in rows:
            if "basement" in x:
                x["basement"] = False
        self.assertIn("every apartment is not a basement apartment", self.alike(rows)[0])
        rows = self.read()
        for x in rows:
            x["furnishing"] = "furnished"                                      # the dark boxes printed a little lighter
        self.assertIn("every listing is furnished (the grey box)", self.alike(rows)[0])
        for x in rows:
            x["furnishing"] = "unfurnished"
        self.assertIn("no listing is furnished (the grey box)", self.alike(rows)[0])
        rows = self.read()
        for x in rows[::2]:
            x["furnishing"] = "optional"                                       # split boxes beside dark ones: a real mix
        self.assertEqual(self.alike(rows), [])
        for n, x in enumerate(rows):
            x["furnishing"] = "optional" if n % 2 else "furnished"             # light and split, and not one dark box
        self.assertIn("every listing is furnished (the grey box)", self.alike(rows)[0])
        rows = self.read()
        for x in rows:
            if "basement" in x:
                x["basement"] = True
        next(x for x in rows if x["type"] == "House")["basement"] = False     # the mark is an apartment's: a house's says nothing
        self.assertIn("every apartment is a basement apartment", self.alike(rows)[0])
        rows = self.read()
        for x in rows:
            x["texts"] = list(x["phones"])                                     # every font named Italic
        self.assertIn("every number takes texts (italics)", self.alike(rows)[0])
        self.assertEqual(checks.check(rows, None, marks=True)[0], [])           # warnings: the build still goes out
        self.assertEqual(self.alike(rows, marks=False), [])
        self.assertIn("the build leaves such a mark out of the page", self.alike(rows)[0])

    def test_a_mark_that_reads_the_same_on_every_row_is_left_out_of_the_listings(self):
        rows = self.read()
        before = copy.deepcopy(rows)
        self.assertEqual(build.drop_alike_marks(rows), [])                      # a real mix: nothing is touched
        self.assertEqual(rows, before)
        for x in rows:
            if "basement" in x:
                x["basement"] = True                                           # a bold face named without "Bold"
        self.assertEqual(build.drop_alike_marks(rows), ["basement"])
        self.assertFalse(any("basement" in x for x in rows))
        self.assertEqual([(x.get("furnishing"), x.get("furnished"), x.get("texts")) for x in rows],
                         [(x.get("furnishing"), x.get("furnished"), x.get("texts")) for x in before])   # the other marks stay
        self.assertEqual(checks.alike_marks(rows), [])                          # and nothing is left to doubt
        rows = self.read()
        for n, x in enumerate(rows):
            x["furnishing"], x["furnished"] = "furnished", True                # the dark boxes printed a little lighter
            x["comments"] = "Partly furnished. Nice." if n == 3 else "(not furnished) Nice." if n == 4 else "Nice home."
        self.assertEqual(build.drop_alike_marks(rows), ["furnishing"])
        self.assertFalse(any("furnishing" in x for x in rows))
        self.assertEqual([n for n, x in enumerate(rows) if x["furnished"]], [3])           # only what an ad's own words say
        rows = self.read()
        for x in rows:
            x["texts"] = list(x["phones"])                                     # every face named Italic
            x["basement"] = False
        rows[5]["comments"] = "Private entry. Daily/weekly/monthly. Call/text 732-555-0005."         # the ad's own words say to text it
        rows[6]["comments"] = "Call or text 732-555-9999 after six."                                  # ... a number that is not this ad's
        rows[8].update(phones=["732-555-0008", "848-555-0008"], texts=["732-555-0008", "848-555-0008"], comments="Call 732-555-0008. Text: (848) 555-0008")
        self.assertEqual(build.drop_alike_marks(rows), ["basement", "texts"])
        self.assertEqual({n: x["texts"] for n, x in enumerate(rows) if "texts" in x}, {5: ["732-555-0005"], 8: ["848-555-0008"]})
        self.assertFalse(any("basement" in x for x in rows))
        self.assertEqual(rows[0]["contact_note"], "Prefer text")                # what the ad asks in words is kept

    def test_a_handful_of_rows_proves_nothing(self):
        def basements(n):                                   # the font was read on n apartments only, and all n are basements
            rows = self.read()
            for x in rows:
                x.pop("basement", None)
            for x in [x for x in rows if x["type"] == "Apartment"][:n]:
                x["basement"] = True
            return self.alike(rows)
        self.assertEqual(basements(19), [])
        self.assertEqual(len(basements(20)), 1)             # twenty rows alike are worth a look
        self.assertIn("every apartment is a basement apartment", basements(20)[0])

        def boxes(n):                                       # the grey box was read on n rows only, and all n are light
            rows = self.read()
            for i, x in enumerate(rows):
                x.pop("furnishing", None)
                if i < n:
                    x["furnishing"] = "furnished"
            return [field for field, _ in checks.alike_marks(rows)]
        self.assertEqual((boxes(19), boxes(20)), ([], ["furnishing"]))
        italics = lambda n: [field for field, _ in checks.alike_marks(make(n, texts=["732-555-0000"]))]      # a list of n ads, each number in italics
        self.assertEqual((italics(19), italics(20)), ([], ["texts"]))

    def test_a_note_worded_in_a_new_way_is_named(self):
        new = lambda rows: [w for w in checks.check(rows, None, marks=True)[1] if "worded in a way the page has not met" in w]
        rows = self.read()
        for x, note in zip(rows, sorted(checks.KNOWN_NOTES) + ["Extension 0", "Extension 102"]):
            x["contact_note"] = note
        self.assertEqual(new(rows), [])
        rows[3]["contact_note"], rows[3]["id"] = "Texts only", "1A1_1:1"
        rows[4]["contact_note"] = "No calls after 9"
        self.assertEqual(len(new(rows)), 1)
        self.assertIn("2 note(s)", new(rows)[0])
        self.assertIn("'Texts only' (1A1_1:1)", new(rows)[0])
        self.assertIn("'No calls after 9'", new(rows)[0])
        self.assertEqual([w for w in checks.check(rows, None)[1] if "has not met" in w], [])     # only a build from a PDF says so

    def test_nothing_is_said_about_data_that_did_not_come_from_a_pdf(self):
        self.assertEqual(self.warning(make(), marks=False), [])
        self.assertEqual(len(self.warning(make())), 1)                         # the same rows as a PDF build: all four named
        self.assertEqual(self.warning(make())[0].count(";"), 4)



class CustomDomain(unittest.TestCase):
    def test_docs_cname_names_the_domain(self):
        # GitHub Pages serves docs/ on this domain only while this file is there. If it is lost, the site drops off the domain.
        self.assertEqual((ROOT / "docs" / "CNAME").read_text().strip(), "lakewoodnjrentals.com")


class BuildGate(unittest.TestCase):
    """build.py must not write anything when a hard check fails."""

    def run_build(self, listings, existing=None, tmp=None, date="Wednesday, Test 1, 2026", argv=(), to_file=False):
        """Run the build on `listings` in a folder of its own. What it printed is in self.said afterwards. `to_file`:
        it prints to a real stream (a file written as UTF-8, like a terminal or the routine's log), which refuses text
        that a StringIO takes."""
        tmp = tmp or pathlib.Path(tempfile.mkdtemp())
        data, out = tmp / "listings.json", tmp / "index.html"
        seen_file = tmp / "neighborhoods_seen.json"   # never the real data/neighborhoods_seen.json
        if existing is not None:
            data.write_text(json.dumps(existing))
        out.write_text("OLD PAGE")
        said = open(tmp / "printed.txt", "w+", encoding="utf-8", newline="") if to_file else io.StringIO()
        self.addCleanup(said.close)
        with mock.patch.object(build, "DATA", data), mock.patch.object(build, "OUT", out), \
                mock.patch.object(geo, "NEIGHBORHOODS_SEEN_FILE", seen_file), \
                mock.patch.object(build.P, "fetch_pdf", lambda src: src), \
                mock.patch.object(build.P, "parse", lambda f: (date, listings)), \
                mock.patch.object(sys, "argv", ["build.py", *argv]), contextlib.redirect_stdout(said):
            try:
                build.main()
                code = 0
            except SystemExit as e:
                code = e.code
        self.said = (said.seek(0), said.read())[1] if to_file else said.getvalue()
        return code, data, out, seen_file

    def test_bad_parse_aborts_and_leaves_files_alone(self):
        before = {"count": 231, "listings": []}
        code, data, out, _ = self.run_build(make(120), existing=before)   # -48%
        self.assertEqual(code, 1)
        self.assertEqual(out.read_text(), "OLD PAGE")
        self.assertEqual(json.loads(data.read_text()), before)

    def test_good_parse_writes_page_and_data(self):
        code, data, out, _ = self.run_build(make(200), existing={"count": 210, "listings": []})
        self.assertEqual(code, 0)
        self.assertNotEqual(out.read_text(), "OLD PAGE")
        self.assertEqual(json.loads(data.read_text())["count"], 200)
        self.assertIn("Raintree 7", out.read_text())
        self.assertIn("<loc>https://lakewoodnjrentals.com/</loc>", (out.parent / "sitemap.xml").read_text())
        self.assertIn("sitemap.xml", (out.parent / "robots.txt").read_text())

    def test_rebuild_keeps_the_custom_domain_file(self):
        tmp = pathlib.Path(tempfile.mkdtemp())          # stands in for docs/
        (tmp / "CNAME").write_text("lakewoodnjrentals.com")
        code, _, out, _ = self.run_build(make(200), tmp=tmp)
        self.assertEqual(code, 0)
        self.assertNotEqual(out.read_text(), "OLD PAGE")
        self.assertEqual((tmp / "CNAME").read_text(), "lakewoodnjrentals.com")

    def test_warnings_do_not_block_the_build(self):
        rows = make(200)
        rows[0]["location"] = "Westgt."
        code, _, out, _ = self.run_build(rows)
        self.assertEqual(code, 0)
        self.assertNotEqual(out.read_text(), "OLD PAGE")

    def test_what_the_parser_could_not_read_is_printed_as_a_warning(self):
        odd = [(3, "the bedrooms cell of 1A1_1:1 reads 'x', which is no count of bedrooms")]
        with mock.patch.object(build.P, "ODD", odd), mock.patch.object(build.P, "SKIPPED", [(2, "FREE Hachnosas Orchim")]):
            code, _, out, _ = self.run_build(make(200))
        self.assertEqual(code, 0)                                                    # warnings: the page still goes out
        self.assertNotEqual(out.read_text(), "OLD PAGE")
        self.assertIn("WARN: page 3: the bedrooms cell of 1A1_1:1 reads 'x', which is no count of bedrooms\n", self.said)
        self.assertIn("NOTE: left out an ad banner on page 2: FREE Hachnosas Orchim\n", self.said)
        # the build reads a PDF, so it asks for the paper's marks: these made-up rows have none
        self.assertIn("WARN: not read from the PDF: which apartments are basements (skinny or bold A); the furnished mark", self.said)

    def coded(self, n=200):
        """Listings with codes as the paper prints them: twenty to a batch, one issue of the paper for each batch."""
        rows = make(n)
        for i, x in enumerate(rows):
            x["id"] = f"1A{173 + i // 20}_{1049 + i // 20}:{i % 20 + 1}"
        return rows

    DEC16, DEC23 = "Wednesday, Dec. 16, 2026", "Wednesday, Dec. 23, 2026"

    def test_a_mark_that_reads_the_same_on_every_row_is_left_out_of_the_page(self):
        rows = make(200, texts=["732-555-0000"], furnishing="unfurnished", furnished=False)
        for n, x in enumerate(rows):
            if x["type"] == "Apartment":
                x["basement"] = True                                                 # a bold face named without "Bold": every A a basement
            if n % 3 == 0:
                x["furnishing"], x["furnished"] = "furnished", True
            if n % 7 == 0:
                x.pop("texts")
        code, data, out, _ = self.run_build(rows, date=self.DEC23)
        self.assertEqual(code, 0)
        self.assertIn("read from the PDF, but all alike: every apartment is a basement apartment", self.said)
        self.assertIn("WARN: left out of the page because it reads the same on every row: basement\n", self.said)
        self.assertEqual(self.said.count("left out of the page because"), 1)
        lines = self.said.splitlines()                                               # ... and the last line counts it with the rest
        self.assertTrue(lines[-1].endswith(f", {sum(1 for line in lines if line.startswith('WARN'))} warnings)"), lines[-1])
        stored = json.loads(data.read_text())["listings"]
        self.assertFalse(any("basement" in x for x in stored))
        self.assertNotRegex(out.read_text(), r'"basement":(?:true|false)')                                   # not in the page's data either
        mixed = copy.deepcopy(rows)
        for x in mixed[:5]:
            x["basement"] = x["type"] != "Apartment"                                 # one bold A among them: a real mix, and it stays
        code, data, out, _ = self.run_build(mixed, date=self.DEC23)
        self.assertNotIn("left out of the page because", self.said)
        self.assertRegex(out.read_text(), r'"basement":true')
        self.assertEqual(sum(1 for x in stored if x.get("furnishing") == "furnished"), 67)                  # the marks that are a real mix stay
        self.assertEqual(sum(1 for x in stored if x.get("texts")), 171)

    def test_the_last_line_counts_every_warning_the_build_printed(self):
        rows = self.coded()
        newer = {"count": 200, "list_date": self.DEC23, "listings": [{"id": x["id"]} for x in rows]}
        for x in rows[:3]:
            x["phones"] = []                                                         # a warning of checks.py: ads with no number
        self.run_build(copy.deepcopy(rows), existing=newer, date=self.DEC16)         # ... and one of the build's own: an older list
        lines = self.said.splitlines()
        warned = [line for line in lines if line.startswith("WARN")]
        self.assertTrue(any("no phone number" in line for line in warned) and any("is older than" in line for line in warned), warned)
        self.assertTrue(lines[-1].endswith(f"(200 listings, list_date='Wednesday, Dec. 16, 2026', {len(warned)} warnings)"), lines[-1])
        self.run_build(make(200, comments="Nice place."), date=self.DEC23)           # one warning, or none: the word follows the count
        lines = self.said.splitlines()
        n = sum(1 for line in lines if line.startswith("WARN"))
        self.assertTrue(lines[-1].endswith(f", {n} warning{'s' if n != 1 else ''})"), lines[-1])
        failed = "WARN: the neighbourhood and topic pages were not rebuilt: no Node"   # what pages.py says is counted too
        with mock.patch.object(build.pages, "build", lambda data, out: ([], [failed])):
            self.run_build(make(200, comments="Nice place."), date=self.DEC23)
        lines = self.said.splitlines()
        self.assertIn(failed, lines)
        self.assertTrue(lines[-1].endswith(f", {n + 1} warning{'s' if n + 1 != 1 else ''})"), lines[-1])

    def test_a_build_that_cannot_write_its_text_leaves_every_file_as_it_was(self):
        before = {"count": 200, "list_date": self.DEC16, "listings": []}
        tmp = pathlib.Path(tempfile.mkdtemp())
        with mock.patch.object(build, "render_page", lambda data: "page \ud800"), self.assertRaises(UnicodeEncodeError):
            self.run_build(self.coded(), existing=before, tmp=tmp, date=self.DEC23)
        self.assertEqual(json.loads((tmp / "listings.json").read_text()), before)
        self.assertEqual((tmp / "index.html").read_text(), "OLD PAGE")
        self.assertFalse((tmp / "neighborhoods_seen.json").exists())

    def test_a_date_that_reads_as_no_day_is_a_warning(self):
        self.run_build(make(200, comments="Nice place."), date="Wednesday, Dec.23rd 2026")
        self.assertIn("WARN: the list's date ('Wednesday, Dec.23rd 2026') does not read as a day", self.said)
        for date in (self.DEC23, "Wed., Dec. 23, 2026", "December 23, 2026"):
            self.run_build(make(200, comments="Nice place."), date=date)
            self.assertNotIn("does not read as a day", self.said, date)
        self.run_build(make(200, comments="Nice place."), date=None)                 # no date at all has its own warning, and one is enough
        self.assertNotIn("does not read as a day", self.said)

    def tags(self, data):
        rows = json.loads(data.read_text())["listings"]
        return [bool(x["new_this_week"]) for x in rows], [bool(x.get("back")) for x in rows]

    def test_the_build_compares_the_list_with_the_one_it_replaces(self):
        rows = self.coded()                                                          # the last batch carries this week's issue, 1182
        last_week = {"count": 190, "list_date": self.DEC16, "listings": copy.deepcopy(rows[:170] + rows[180:185])}
        code, data, out, _ = self.run_build(copy.deepcopy(rows), existing=last_week, date=self.DEC23)
        self.assertEqual(code, 0)
        new, back = self.tags(data)
        self.assertEqual(new, [False] * 170 + [True] * 10 + [False] * 5 + [True] * 15)       # ten entered late, 15 of this issue
        self.assertEqual(back, [False] * 200)
        self.assertEqual(out.read_text().count('"new_this_week":true'), 25)
        self.assertNotIn("issue_dates", out.read_text())                             # for the next build only
        # the routine runs twice on a Wednesday: the second run says the same, also when the date is worded otherwise
        for date in (self.DEC23, "Wed., Dec. 23, 2026", "Wednesday, Dec.23rd 2026", self.DEC23):
            before = json.loads(data.read_text())
            code, data, _, _ = self.run_build(copy.deepcopy(rows), existing=before, date=date)
            again = json.loads(data.read_text())
            self.assertEqual((code, again["listings"], again["listed_on"]), (0, before["listings"], "2026-12-23"), date)

    def test_an_older_list_built_over_a_newer_one_is_a_warning(self):
        rows = self.coded()
        newer = {"count": 200, "list_date": self.DEC23, "listings": copy.deepcopy(rows)}
        code, data, _, _ = self.run_build(copy.deepcopy(rows), existing=newer, date=self.DEC16)
        self.assertEqual(code, 0)
        self.assertEqual(self.said.count("WARN: the list being built (Wednesday, Dec. 16, 2026) is older than the one in "
                                         "listings.json (Wednesday, Dec. 23, 2026)"), 1)
        for was in (self.DEC16, "Wednesday, Dec. 9, 2026"):                          # ... and never without cause
            self.run_build(copy.deepcopy(rows), existing=dict(newer, list_date=was), date=self.DEC16)
            self.assertNotIn("is older than", self.said)

    def test_a_listings_file_of_another_shape_does_not_stop_the_build(self):
        for existing in ([1, 2], 5, "text", None, {"list_date": self.DEC16, "listings": 5}, {"list_date": 7, "listings": [{"id": "1A1_1:1"}]},
                         {"list_date": self.DEC16, "listings": [3, None, {}, {"id": 5, "phones": 7}, {"id": "1A173_1049:1", "listed": "x", "seen": 4}],
                          "issue_dates": {"x": 3, "1183": 4}, "listed_on": 6}, {"list_date": self.DEC23, "listings": [], "issue_dates": [1]}):
            code, data, out, _ = self.run_build(self.coded(), existing=existing, date=self.DEC23)
            self.assertEqual(code, 0, existing)
            self.assertNotEqual(out.read_text(), "OLD PAGE", existing)
            self.assertEqual(json.loads(data.read_text())["count"], 200, existing)

    def test_a_listings_json_that_gives_nothing_is_said(self):
        for text, said in (("<<<<<<< HEAD\n{}", "listings.json is not JSON"), ("", "listings.json is not JSON"), (None, "no earlier listings.json to read")):
            tmp = pathlib.Path(tempfile.mkdtemp())
            if text is not None:
                (tmp / "listings.json").write_text(text)
            code, data, _, _ = self.run_build(self.coded(), tmp=tmp, date=self.DEC23)
            self.assertEqual(code, 0)
            self.assertEqual(self.said.count("WARN: " + said), 1, text)
            self.assertEqual(sum(self.tags(data)[0]), 20)                            # the codes alone still say what is new

    @unittest.skipIf(os.name != "posix" or os.geteuid() == 0, "needs a file its own owner may not read")
    def test_a_listings_json_that_is_there_and_cannot_be_read_is_said(self):
        tmp = pathlib.Path(tempfile.mkdtemp())
        (tmp / "listings.json").write_text("{}")
        (tmp / "listings.json").chmod(0o200)                                         # may be written, not read
        self.addCleanup((tmp / "listings.json").chmod, 0o600)
        self.assertEqual(self.run_build(self.coded(), tmp=tmp, date=self.DEC23)[0], 0)
        self.assertIn("WARN: listings.json is there and cannot be read", self.said)

    def test_half_a_character_never_stops_the_build(self):
        """A character the PDF gives in two halves (a picture in an ad) cannot be written to a file as it stands. It is
        mended in the ads, in the list's date, in what is read back from other files and in every line the build prints."""
        bad = "\ud83d"
        rows = self.coded()
        rows[0]["comments"] = "Nice place \ud83c\udfe0 by the lake."                # the two halves of one picture: mended
        rows[1]["comments"] = "Quiet" + bad + " street."                             # half a character alone: left out
        rows[2]["location"] = "Raintree" + bad
        last_week = {"count": 200, "list_date": "Wednesday, Dec. 30, 2026" + bad, "listings": [{"id": "1A173_1049:99" + bad, "phones": [bad]}]}
        tmp = pathlib.Path(tempfile.mkdtemp())
        (tmp / "neighborhoods_seen.json").write_text(json.dumps(["Old" + bad + " Place"]))
        with mock.patch.object(build.P, "ODD", [(3, "the bedrooms cell reads 'x" + bad + "'")]):
            code, data, out, seen = self.run_build(rows, existing=last_week, tmp=tmp, date=self.DEC23 + bad, to_file=True)
        self.assertEqual(code, 0)
        stored = json.loads(data.read_bytes().decode("utf-8"))                       # a file any program can read
        self.assertEqual([stored["listings"][0]["comments"], stored["listings"][1]["comments"], stored["listings"][2]["location"], stored["list_date"]],
                         ["Nice place \U0001f3e0 by the lake.", "Quiet street.", "Raintree", self.DEC23])
        self.assertNotIn(bad, json.dumps(stored, ensure_ascii=False))
        self.assertIn("Old Place", json.loads(seen.read_bytes().decode("utf-8")))
        self.assertIn("\U0001f3e0", out.read_bytes().decode("utf-8"))
        self.assertIn(f"WARN: 3 ad(s) held half a character, which no file can hold; mended or left out: {rows[0]['id']}, {rows[1]['id']}, {rows[2]['id']}", self.said)
        self.assertIn("WARN: page 3: the bedrooms cell reads 'x'\n", self.said)
        self.assertIn("is older than the one in listings.json (Wednesday, Dec. 30, 2026)", self.said)

    def test_half_a_character_inside_a_list_is_mended_too(self):
        x = {"id": "1A1_9:0", "comments": "Nice room", "phones": ["732-555-0101\ud800"], "areas": ["Ridge\ud800", ["deep\ud800"]], "rent": 5}
        self.assertEqual(build.mend_text([x]), ["1A1_9:0"])
        self.assertEqual((x["phones"], x["areas"], x["rent"]), (["732-555-0101"], ["Ridge", ["deep"]], 5))
        json.dumps(x, ensure_ascii=False).encode("utf-8")

    def test_a_file_of_brackets_without_end_is_no_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = pathlib.Path(tmp) / "x.json"
            file.write_text("[" * 200000)
            self.assertEqual(build._read(file), (None, "no JSON"))

    def test_a_names_file_that_cannot_be_read_is_said_and_kept(self):
        """data/neighborhoods_seen.json is the record of every name a list has used: an empty or broken file was taken for
        an empty record, and 98 old names were gone without a word."""
        for text in ("", "<<<<<<< HEAD\n[]", "{}"):
            tmp = pathlib.Path(tempfile.mkdtemp())
            (tmp / "neighborhoods_seen.json").write_text(text)
            code, _, out, seen = self.run_build(self.coded(), tmp=tmp, date=self.DEC23)
            self.assertEqual((code, seen.read_text()), (0, text))
            self.assertNotEqual(out.read_text(), "OLD PAGE")
            self.assertIn("WARN: neighborhoods_seen.json holds no list of names", self.said)
        self.run_build(self.coded(), date=self.DEC23)                                # not there: a first build, written as always
        self.assertNotIn("holds no list of names", self.said)

    def test_neighborhood_history_goes_to_the_patched_file_not_the_real_one(self):
        """Fixture listings ('Raintree 0' .. 'Raintree 199') must never land in the real
        data/neighborhoods_seen.json - regression test for a bug where they did."""
        real_file = geo.NEIGHBORHOODS_SEEN_FILE
        before = real_file.read_text() if real_file.exists() else None
        try:
            code, _, _, seen_file = self.run_build(make(200), existing={"count": 210, "listings": []})
            self.assertEqual(code, 0)
            self.assertIn("Raintree 7", json.loads(seen_file.read_text()))        # the mocked file got it
            after = real_file.read_text() if real_file.exists() else None
            self.assertEqual(before, after)                                      # the real file did not change
            self.assertNotIn("Raintree 7", json.loads(real_file.read_text()))
        finally:
            self.assertEqual(geo.NEIGHBORHOODS_SEEN_FILE, real_file)             # the patch was undone



if __name__ == "__main__":
    unittest.main()
