"""When an ad was first listed (listed.py), with real codes from the lists of Aug. 26 to Dec. 23, 2026."""
import copy
import datetime
import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import listed  # noqa: E402
import pages  # noqa: E402

DEC16, DEC23, DEC30 = "Wednesday, Dec. 16, 2026", "Wednesday, Dec. 23, 2026", "Wednesday, Dec. 30, 2026"
KNOWN = json.loads(listed.ISSUE_DATES.read_text())


def ad(code, words=None, phone="732-555-0100", place="Ridge"):
    return {"id": code, "location": place, "phones": [phone], "comments": words or f"Words of {code}"}


def new_ads(issue, batch, n=3):
    return [ad(f"1A{issue - 1000}_{batch}:{i}") for i in range(1, n + 1)]


def build(rows, day, previous=None):
    """What build.py does: the marked rows and the listings.json the next build reads."""
    rows = copy.deepcopy(rows)
    issues = listed.mark(rows, day, previous)
    return {x["id"]: x for x in rows}, {"list_date": day, "listings": rows, "issue_dates": issues}


class Dates(unittest.TestCase):
    def test_the_issue_is_the_digits_before_the_underscore(self):
        for code, want in {"11TT81_1061:7": (1181, 1061), "U1AA181_1062:13": (1181, 1062), "UHH1181_1062:1": (1181, 1062),
                           "AA943_663:9": (943, 663), "p2r4": (None, None), "RCF916:9": (None, None), "UAA_858:9": (None, None)}.items():
            self.assertEqual(listed.numbers({"id": code}), want, code)

    def test_a_known_issue_is_exact_and_one_between_two_known_ones_is_a_range(self):
        for code, want in {"11TT80_1060:3": "Dec. 9, 2026", "1A174_1052:4": "Oct. 2026", "1A172_1047:4": "Sept.\u2013Oct. 2026",
                           "1A169_1042:1": "Sept. 2026", "1A070_848:15": "2024", "1A150_1008:2": "2025\u20132026", "1A166_1036:2": "2026", "1A009_740:12": "2022 or earlier"}.items():
            rows, _ = build([ad(code)] + new_ads(1182, 1064), DEC23)
            self.assertEqual(rows[code]["listed_since"], want, code)
            self.assertFalse(rows[code]["new_this_week"])

    def test_words_for_a_range(self):
        d = datetime.date
        self.assertEqual(listed.label(d(2025, 12, 10), d(2026, 1, 7)), "Dec. 2025\u2013Jan. 2026")
        self.assertEqual(listed.label(d(2024, 11, 1), d(2025, 3, 1)), "2024\u20132025")

    def test_known_issues_are_in_order(self):
        dates = [listed.day(d) for _, d in sorted((int(i), d) for i, d in KNOWN["dates"].items())]
        self.assertNotIn(None, dates)
        self.assertEqual(dates, sorted(dates))
        self.assertEqual(KNOWN["batches"], sorted(KNOWN["batches"], key=lambda p: p[1]))

    def test_a_code_whose_numbers_disagree_is_not_believed(self):
        # Aug. 26: "10RR64_1032:16" reads as issue 1064 (2024), but batch 1032 is of 2026
        rows, _ = build([ad("10RR64_1032:16")] + new_ads(1182, 1064), DEC23)
        self.assertNotIn("listed_since", rows["10RR64_1032:16"])


class WeekToWeek(unittest.TestCase):
    def setUp(self):
        self.old = [ad("1A070_848:15"), ad("p2r4", "No code on this one")]
        self.rows16 = self.old + new_ads(1181, 1062)
        _, self.dec16 = build(self.rows16, DEC16, {"list_date": "Wednesday, Dec. 9, 2026", "listings": [ad("1A070_848:15")]})

    def test_new_ads_are_new_for_one_week(self):
        rows, _ = build(self.rows16 + new_ads(1182, 1064) + new_ads(1182, 1063), DEC23, self.dec16)
        fresh = {i for i, x in rows.items() if x["new_this_week"]}
        self.assertEqual(fresh, {f"1A182_{b}:{n}" for b in (1063, 1064) for n in (1, 2, 3)})      # both batches
        self.assertEqual(rows["1A181_1062:1"]["listed_since"], "Dec. 16, 2026")

    def test_an_ad_with_no_code_is_dated_by_the_list_it_first_stood_in(self):
        rows, _ = build([ad("p5r9", "No code on this one"), ad("p7r1", "Another without a code")] + new_ads(1182, 1064), DEC23, self.dec16)
        self.assertEqual(rows["p5r9"]["listed_since"], "Dec. 16, 2026")            # known by its words: made-up ids change weekly
        self.assertTrue(rows["p7r1"]["new_this_week"])

    def test_a_renewed_ad_keeps_its_first_date(self):
        renewed = ad("1A182_1064:9", "Words of 1A070_848:15")
        rows, _ = build([renewed] + new_ads(1182, 1064), DEC23, self.dec16)
        self.assertEqual((rows["1A182_1064:9"]["listed_since"], rows["1A182_1064:9"]["new_this_week"]), ("2024", False))

    def test_redrawn_type_letters_are_the_same_ad_and_a_second_home_under_its_code_is_not(self):
        redrawn = ad("1AA181_1062:1", "Changed words")
        rows, _ = build([redrawn] + new_ads(1182, 1064), DEC23, self.dec16)
        self.assertEqual(rows["1AA181_1062:1"]["listed_since"], "Dec. 16, 2026")
        rows, _ = build([redrawn, ad("1A181_1062:1")] + new_ads(1182, 1064), DEC23, self.dec16)
        self.assertFalse(rows["1A181_1062:1"]["new_this_week"])
        self.assertTrue(rows["1AA181_1062:1"]["new_this_week"])

    def test_an_ad_entered_after_last_weeks_list_is_new_now_and_keeps_that_date(self):
        late = ad("11AA81_1062:16")                                                  # issue 1181, not in the Dec. 16 list
        rows, dec23 = build(self.rows16 + [late] + new_ads(1182, 1064), DEC23, self.dec16)
        self.assertEqual((rows[late["id"]]["listed_since"], rows[late["id"]]["new_this_week"]), ("Dec. 23, 2026", True))
        again, _ = build(self.rows16 + [late] + new_ads(1182, 1064), DEC23, dec23)   # the same list built twice
        self.assertEqual(again, rows)
        after, _ = build([late] + new_ads(1183, 1065), DEC30, dec23)
        self.assertEqual((after[late["id"]]["listed_since"], after[late["id"]]["new_this_week"]), ("Dec. 23, 2026", False))

    def test_later_issues_are_remembered_and_a_skipped_week_is_exact(self):
        _, dec23 = build(new_ads(1182, 1064), DEC23, self.dec16)
        _, jan6 = build(new_ads(1182, 1064) + new_ads(1183, 1065), "Wednesday, Jan. 6, 2027", dec23)      # no list on Dec. 30
        self.assertEqual(jan6["issue_dates"]["1183"], "2027-01-06")
        rows, _ = build(new_ads(1183, 1065) + new_ads(1184, 1067), "Wednesday, Jan. 13, 2027", jan6)
        self.assertEqual(rows["1A183_1065:1"]["listed_since"], "Jan. 6, 2027")

    def test_a_garbled_code_never_becomes_the_newest_issue(self):
        _, saved = build(new_ads(1182, 1064) + [ad(f"1A999_1064:{i}") for i in range(5, 9)], DEC23, self.dec16)
        self.assertNotIn("1999", saved["issue_dates"])

    def test_nothing_is_said_when_the_lists_date_does_not_read_and_an_odd_previous_file_is_no_trouble(self):
        rows, _ = build(new_ads(1182, 1064), None)
        self.assertTrue(all("listed_since" not in x and "new_this_week" not in x for x in rows.values()))
        for odd in (None, {}, [], {"listings": [3, None], "list_date": DEC16}, {"listings": None, "issue_dates": None}):
            rows, _ = build(new_ads(1182, 1064), DEC23, odd)
            self.assertTrue(rows["1A182_1064:1"]["new_this_week"], odd)


class SearchPages(unittest.TestCase):
    def test_the_date_is_on_the_search_pages(self):
        info = {"isNew": False, "tags": [], "area": "Ridge"}
        x = dict(ad("1A182_1064:1"), listed_since="Dec. 23, 2026")
        self.assertIn("Listed since Dec. 23, 2026", pages.listing_html(x, info))
        self.assertNotIn("Listed since", pages.listing_html(ad("1A182_1064:1"), info))


if __name__ == "__main__":
    unittest.main()
