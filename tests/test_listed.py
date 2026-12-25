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
    remember = listed.mark(rows, day, previous)
    return {x["id"]: x for x in rows}, {"list_date": day, "listings": rows, **remember}


class Dates(unittest.TestCase):
    def test_the_issue_is_the_digits_before_the_underscore(self):
        for code, want in {"11TT81_1061:7": (1181, 1061), "U1AA181_1062:13": (1181, 1062), "UHH1181_1062:1": (1181, 1062),
                           "AA943_663:9": (943, 663), "p2r4": (None, None), "RCF916:9": (None, None), "UAA_858:9": (None, None)}.items():
            self.assertEqual(listed.numbers({"id": code}), want, code)

    def test_a_known_issue_is_exact_and_one_between_two_known_ones_is_a_range(self):
        for code, want in {"11TT80_1060:3": "Dec. 9, 2026", "1A174_1052:4": "Oct. 2026", "1A172_1047:4": "Sept.\u2013Oct. 2026",
                           "1A070_848:15": "2024", "1A150_1008:2": "2025\u20132026", "1A166_1036:2": "2026", "1A009_740:12": "2022 or earlier"}.items():
            rows, _ = build([ad(code)] + new_ads(1182, 1064), DEC23)
            low, high = rows[code]["listed"]
            self.assertEqual(listed.label(listed.day(low), listed.day(high)), want, code)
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
        self.old = [ad("1A070_848:15"), ad("p2r4", "No code on this one")]     # one of 2024, in the list since we look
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
        self.assertEqual((rows["1A182_1064:9"]["listed_since"], rows["1A182_1064:9"]["new_this_week"]), ("Dec. 9, 2026 or earlier", False))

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

    def test_a_date_that_does_not_read_is_taken_from_the_issue(self):
        odd, saved = build(self.rows16 + new_ads(1182, 1064), "Wednesday, Dec.23rd 2026", self.dec16)
        good, _ = build(self.rows16 + new_ads(1182, 1064), DEC23, self.dec16)
        self.assertEqual((odd, saved["listed_on"]), (good, "2026-12-23"))
        after, _ = build(self.rows16 + new_ads(1183, 1066), DEC30, saved)            # and the next list still knows the ads
        self.assertEqual({i for i, x in after.items() if x["new_this_week"]}, {f"1A183_1066:{n}" for n in (1, 2, 3)})
        rows, saved = build([ad("p1r1"), ad("p1r2")], None)                          # no date and no code: nothing is said
        self.assertTrue(all("listed_since" not in x and "new_this_week" not in x for x in rows.values()))
        self.assertNotIn("listed_on", saved)

    def test_an_odd_previous_file_is_no_trouble(self):
        for odd in (None, {}, [], {"listings": [3, None], "list_date": DEC16}, {"listings": None, "issue_dates": None}):
            rows, _ = build(new_ads(1182, 1064), DEC23, odd)
            self.assertTrue(rows["1A182_1064:1"]["new_this_week"], odd)


class ComingBack(unittest.TestCase):
    """The paper gives an advertiser who comes back the old code back. Dec. 9, 2026: "1AA009_740:12" (a code of 2022) had not
    been in the lists of Aug. 26 to Dec. 2, nor in the paper of Jan. 18, 2023. "Listed since 2022 or earlier" was untrue."""
    NOV18, NOV25, DEC2, DEC9 = (f"Wednesday, {d}, 2026" for d in ("Nov. 18", "Nov. 25", "Dec. 2", "Dec. 9"))

    def weeks(self, *lists):
        saved, out = None, []
        for (issue, date), rows in zip(((1177, self.NOV18), (1178, self.NOV25), (1179, self.DEC2), (1180, self.DEC9), (1181, DEC16)), lists):
            marked, saved = build(rows + new_ads(issue, 1055 + 2 * (issue - 1177)), date, saved)
            out.append(marked)
        return out

    def said(self, x):
        return listed.since(x), x["new_this_week"]

    def test_an_old_ad_that_was_missing_is_back_since_the_list_it_came_back_in(self):
        old = ad("1AA009_740:12")
        nov18, _, _, dec9, dec16 = self.weeks([], [], [], [old], [dict(old, id="1AA180_1061:9")])       # renewed the week after
        self.assertEqual(self.said(dec9[old["id"]]), ("Back in the list since Dec. 9, 2026", False))
        self.assertEqual(self.said(dec16["1AA180_1061:9"]), ("Back in the list since Dec. 9, 2026", False))
        # away one week more, and back again: the date is that of the newest return
        *_, dec9, dec16 = self.weeks([old], [], [old], [], [old])
        self.assertEqual(self.said(dec16[old["id"]]), ("Back in the list since Dec. 16, 2026", False))

    def test_an_old_code_that_was_there_when_the_record_began_claims_no_more_than_that(self):
        old, recent = ad("1A070_848:15"), ad("1A172_1047:4")
        *_, dec16 = self.weeks(*[[old, recent]] * 5)
        self.assertEqual(self.said(dec16[old["id"]]), ("Listed since Nov. 18, 2026 or earlier", False))
        self.assertEqual(self.said(dec16[recent["id"]]), ("Listed since Sept.\u2013Oct. 2026", False))          # a few weeks: the code's own word

    def test_after_a_long_gap_between_two_lists_nobody_is_called_back(self):
        old, kept = ad("1A070_848:15"), ad("1A076_862:5")
        _, aug = build([kept] + new_ads(1168, 1040), "Wednesday, Aug. 26, 2026")
        rows, _ = build([old, kept] + new_ads(1177, 1055), self.NOV18, aug)
        for x in (old, kept):                                                        # what ran in the weeks between is not known
            self.assertEqual(self.said(rows[x["id"]]), ("Listed since Nov. 18, 2026 or earlier", False))

    def test_a_code_with_no_issue_is_dated_by_its_batch(self):
        # Nov. 25, 2026: "RCF916:9" had lost its issue; batch 916 is of 2025, so the ad came back and was not new
        _, rows, *_ = self.weeks([], [ad("RCF916:9"), ad("UAA_1058:22")])
        self.assertEqual(self.said(rows["RCF916:9"]), ("Back in the list since Nov. 25, 2026", False))
        self.assertEqual(self.said(rows["UAA_1058:22"]), ("Listed since Nov. 25, 2026", True))

    def test_an_ad_whose_code_the_parser_now_reads_right_is_the_same_ad(self):
        _, saved = build([ad("U1179_1059:52", "Old words")] + new_ads(1181, 1062), DEC16)
        rows, _ = build([dict(ad("U1179_1059:5", "New words"), id_was=["U1179_1059:52"])] + new_ads(1182, 1064), DEC23, saved)
        self.assertEqual(self.said(rows["U1179_1059:5"]), ("Listed since Dec. 2, 2026", False))

    def test_an_old_id_is_enough_to_know_an_ad_again(self):
        # neither its words nor its number are the same: only the code it had before says that it is the ad of last week
        _, saved = build([ad("U1179_1059:52", "Old words", "732-555-0111")] + new_ads(1181, 1062), DEC16)
        rows, _ = build([dict(ad("U1182_1064:5", "New words", "732-555-0122"), id_was=["U1179_1059:52"])] + new_ads(1182, 1064), DEC23, saved)
        self.assertEqual(self.said(rows["U1182_1064:5"]), ("Listed since Dec. 2, 2026", False))

    def test_the_old_id_is_asked_before_the_code_without_its_letters(self):
        first, second = dict(ad("1A179_1059:52"), n=1), dict(ad("1HH179_1059:52"), n=2)      # two homes under one code
        self.assertEqual(listed.match([dict(ad("1HH179_1059:5"), id_was=["1HH179_1059:52"])], [first, second])[0]["n"], 2)

    def test_an_ad_of_the_list_before_is_not_new_whatever_its_code_says(self):
        # a listings.json from before the dates were kept, and a code that already carries this week's issue
        rows, _ = build(new_ads(1182, 1064), DEC23, {"list_date": DEC16, "listings": new_ads(1182, 1064)[:1]})
        self.assertFalse(rows["1A182_1064:1"]["new_this_week"])
        self.assertTrue(rows["1A182_1064:2"]["new_this_week"])

    def test_a_newer_list_is_not_the_list_before(self):
        _, newer = build(new_ads(1182, 1064), DEC30)
        rows, _ = build(new_ads(1182, 1064), DEC23, newer)
        self.assertEqual({(x["seen"], x["new_this_week"]) for x in rows.values()}, {("2026-12-23", True)})

    def test_a_date_that_does_not_read_is_a_week_after_the_last_known_issue(self):
        _, remember = build(new_ads(1183, 1066), "Dec.30, 2026")                      # no space: not a day
        self.assertEqual(remember["listed_on"], "2026-12-30")
        _, remember = build(new_ads(1190, 1080), "Dec.30, 2026")                      # eight weeks on: nobody knows
        self.assertNotIn("listed_on", remember)


class SearchPages(unittest.TestCase):
    def test_the_date_is_on_the_search_pages(self):
        info = {"isNew": False, "tags": [], "area": "Ridge"}
        x = dict(ad("1A182_1064:1"), listed_since="Dec. 23, 2026")
        self.assertIn("Listed since Dec. 23, 2026", pages.listing_html(x, info))
        self.assertIn("Back in the list since Dec. 23, 2026", pages.listing_html(dict(x, back=True), info))
        self.assertNotIn("since", pages.listing_html(ad("1A182_1064:1"), info))


if __name__ == "__main__":
    unittest.main()
