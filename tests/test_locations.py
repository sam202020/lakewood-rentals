"""Tests for the location naming rules in parse.py (PLACE_NAMES / ABBREVIATIONS).

Run:  python3 -m unittest discover -s tests -v
"""
import json
import pathlib
import re
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import geo  # noqa: E402
import parse as P  # noqa: E402
sys.path.insert(0, str(ROOT / "tests"))
import week_data  # noqa: E402


def loc(raw):
    return P.clean_loc(raw)[0]


class PlaceNames(unittest.TestCase):
    def check(self, expected, *variants):
        for raw in variants:
            with self.subTest(raw=raw):
                self.assertEqual(loc(raw), expected)

    def test_club_at_jackson_21(self):
        self.check("Club at Jackson 21",
                   "ClubatJackson21", "Clubat Jackson 21", "Club at Jackson21",
                   "Club at Jackson 21", "club at jackson 21")

    def test_mackenzie_area_toms_river(self):
        self.check("Mackenzie Area Toms River",
                   "MackenzieareaTR", "Mackenzie area T.R.", "MackenzieareaToms River",
                   "Mackenzie Area Toms R.", "Mackenzie Area Toms River")

    def test_lakewood_commons_area(self):
        self.check("Lakewood Commons Area",
                   "Lkwd.Comm.Area", "Lkwd. Comm. Area", "Lkwd.Commons Area")

    def test_lakewood_commons_without_area(self):
        self.check("Lakewood Commons", "Lkwd.Comm.")

    def test_lakewood_area_is_left_alone(self):
        self.check("Lakewood Area", "Lakewood Area", "Lakewoodarea")

    def test_westgate(self):
        self.check("Westgate", "Westgt.", "Westgt", "West Gate", "Westgate")

    def test_heart_of_ridge(self):
        self.check("Heart of Ridge", "Heartof Ridge", "Heart of Ridge", "HeartofRidge")

    def test_bent_hook_toms_river(self):
        self.check("Bent Hook, Toms River", "BentHook.T.R.", "Bent Hook T.R.", "Bent Hook, Toms River", "Bent Hook")

    def test_belz_shlav_aleph(self):
        self.check("Belz Shlav Aleph", "Belzshlavalef", "Belz Shlav Alef", "Belz Shlav Aleph")

    def test_westgate_glued_to_previous_word(self):
        self.check("Lutzk near Westgate", "LutzknearWestgt.", "Lutzk near Westgt.")


class Abbreviations(unittest.TestCase):
    def test_toms_river(self):
        self.assertEqual(loc("Whitewater Ct./T.R."), "Whitewater Ct. / Toms River")
        self.assertEqual(loc("Saratoga/TR"), "Saratoga / Toms River")
        self.assertEqual(loc("Crest Hill, Toms R."), "Crest Hill, Toms River")

    def test_jackson(self):
        self.assertEqual(loc("Dunhill Rd, Jksn."), "Dunhill Rd, Jackson")

    def test_lakewood(self):
        self.assertEqual(loc("Ivy Hill Rd.Lkwd."), "Ivy Hill Rd. Lakewood")

    def test_england_central_county(self):
        self.assertEqual(loc("New Engl.Village"), "New England Village")
        self.assertEqual(loc("New Engl. Village"), "New England Village")
        self.assertEqual(loc("St.Nicholas/Centrl."), "St. Nicholas / Central")
        self.assertEqual(loc("Centrl. Ave."), "Central Ave.")
        self.assertEqual(loc("W.Cnty.Ln."), "W. County Ln.")
        self.assertEqual(loc("W.Cnty. Ln. / Hope"), "W. County Ln. / Hope")
        self.assertEqual(loc("Cnty Line"), "County Line")

    def test_pine_lake_park_manchester(self):
        for raw in ("PLP / Manchester", "PLP/Manchester", "PLPManchester", "PLP, Manchester",
                    "PLP Manch.", "Pine Lake Park, Manchester", "Pine Lake Park / Manchester"):
            with self.subTest(raw=raw):
                self.assertEqual(loc(raw), "Pine Lake Park, Manchester")

    def test_plp_alone_and_manch(self):
        self.assertEqual(loc("PLP"), "Pine Lake Park, Manchester")
        self.assertEqual(loc("Pine Lake Park"), "Pine Lake Park, Manchester")
        self.assertEqual(loc("PineLakePark"), "Pine Lake Park, Manchester")
        self.assertEqual(loc("Holly Oaks, Manch."), "Holly Oaks, Manchester")
        self.assertEqual(loc("Manchester"), "Manchester")

    def test_directional_initials(self):
        self.assertEqual(loc("County Ln/NApple"), "County Ln / N. Apple")
        self.assertEqual(loc("SBrook"), "S. Brook")
        self.assertEqual(loc("N.Oakland/Ocean"), "N. Oakland / Ocean")

    def test_directional_rule_leaves_other_words_alone(self):
        for name in ("NJ", "Newark", "Northgate", "East End", "West Park", "Sunset"):
            self.assertEqual(loc(name), name)

    def test_full_words_are_untouched(self):
        for name in ("England", "Central", "County Line", "Central Lakewood", "New England Village"):
            self.assertEqual(loc(name), name)

    def test_tr_is_case_sensitive(self):
        # ordinary words must never be rewritten
        self.assertEqual(loc("Trinity"), "Trinity")
        self.assertEqual(loc("Forest tr"), "Forest tr")


class OffAndSquankum(unittest.TestCase):
    """Dec. 2, 2026 list: the PDF glues "off" to the name before it."""

    def test_glued_off_is_split(self):
        self.assertEqual(loc("Danieloff Marc Dr."), "Daniel off Marc Dr.")
        self.assertEqual(loc("Appolooff Sqnkm."), "Appolo off Squankum")

    def test_names_that_end_in_off_are_left_alone(self):
        for name in ("Cutoff Road", "Kickoff Lane", "Playoff Court", "Daniel off Marc Dr."):
            self.assertEqual(loc(name), name)

    def test_these_places_are_found(self):
        places = geo.load_places()
        for text in ("Daniel off Marc Dr.", "Appolo off Squankum", "9th & Monmouth", "Columbus So.Area", "Jackson, Flair",
                     "Miller / Attaya", "Raintree / Alamitos", "East End Avenue"):
            g = geo.resolve(P.tidy_location(text), places)
            self.assertEqual(g["unknown"], [], text)
            self.assertIsNotNone(g["lat"], text)


class General(unittest.TestCase):
    def test_idempotent(self):
        for raw in ["ClubatJackson21", "MackenzieareaTR", "Lkwd.Comm.Area", "LutzknearWestgt.",
                    "Whitewater Ct./T.R.", "Ridgearea", "St.Katherine/Hope"]:
            with self.subTest(raw=raw):
                once = loc(raw)
                self.assertEqual(loc(once), once)

    def test_ordinary_locations_unchanged(self):
        for name in ["Raintree", "Brook Hill", "Toms River", "Jackson 21", "Henry Street",
                     "Oak & Vine", "13th & Princeton"]:
            with self.subTest(name=name):
                self.assertEqual(loc(name), name)

    def test_area_suffix_is_capitalised_and_spaced(self):
        self.assertEqual(loc("Ridgearea"), "Ridge Area")
        self.assertEqual(loc("14thStreetarea"), "14th Street Area")

    def test_phone_numbers_are_split_out_of_locations(self):
        text, phones = P.clean_loc("Regency Call or310-299-6214")
        self.assertEqual(text, "Regency")
        self.assertEqual(phones, ["310-299-6214"])


class ShippedData(unittest.TestCase):
    """A real week of listings (the frozen sample) must come out without raw abbreviations. This week's own list is
    checked by checks.py during the build, which warns instead of blocking the next refresh."""

    @classmethod
    def setUpClass(cls):
        cls.listings = week_data.week()["listings"]

    def test_no_unexpanded_abbreviations(self):
        bad = re.compile(r"\bWestgt\b|\bPLP\b|\bManch\b|\bEngl\b|\bCentrl\b|\bCnty\b|\bLkwd\b|\bJksn\b|\bT\.?R\.?\b|\bClubat\b|\bToms R\.?$")
        offenders = [(x["id"], x["location"]) for x in self.listings if bad.search(x["location"])]
        self.assertEqual(offenders, [])

    def test_every_listing_has_a_location(self):
        self.assertEqual([x["id"] for x in self.listings if not x["location"]], [])

    def test_the_named_places_are_never_forgotten(self):
        """A neighbourhood a past build has seen stays in data/neighborhoods_seen.json even on a
        week whose PDF has no listing there, so the Neighborhoods index/browse list never drops it."""
        seen = set(geo.load_neighborhoods_seen())
        for expected in ("Club at Jackson 21", "Mackenzie Area Toms River",
                         "Lakewood Commons", "Westgate", "Pine Lake Park"):
            with self.subTest(expected=expected):
                self.assertIn(expected, seen)


class SiteTitle(unittest.TestCase):
    def test_page_says_lakewood_nj_area(self):
        page = (ROOT / "docs" / "index.html").read_text()
        self.assertIn("<title>Lakewood NJ Area Rentals</title>", page)
        self.assertIn('<h1 class="brand">Lakewood NJ Area Rentals</h1>', page)
        self.assertNotIn("Lakewood &amp; Jackson", page)


if __name__ == "__main__":
    unittest.main()
