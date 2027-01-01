"""Tests for the street data (tools/build_streets.py) and how it is merged into the page (geo.streets_for_page)."""
import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

import build_streets as B  # noqa: E402
import geo  # noqa: E402


class Simplify(unittest.TestCase):
    def test_a_straight_street_keeps_only_its_ends(self):
        pts = [(40.0 + i * 0.001, -74.2) for i in range(10)]
        self.assertEqual(B.simplify(pts), [pts[0], pts[-1]])

    def test_a_corner_is_kept(self):
        pts = [(40.000, -74.200), (40.000, -74.199), (40.000, -74.198), (40.001, -74.198), (40.002, -74.198)]
        out = B.simplify(pts)
        self.assertIn((40.000, -74.198), out)
        self.assertEqual((out[0], out[-1]), (pts[0], pts[-1]))

    def test_short_lines_are_untouched(self):
        self.assertEqual(B.simplify([(1, 1), (2, 2)]), [(1, 1), (2, 2)])


class Encoding(unittest.TestCase):
    def test_round_trip(self):
        pts = [(40.0900, -74.2000), (40.0912, -74.1985), (40.0930, -74.1990)]
        back = B.decode(B.encode(pts))
        for (a, b), (c, d) in zip(pts, back):
            self.assertAlmostEqual(a, c, places=4)
            self.assertAlmostEqual(b, d, places=4)

    def test_steps_are_small_numbers(self):
        flat = B.encode([(40.0900, -74.2000), (40.0912, -74.1985)])
        self.assertEqual(flat[2:], [12, 15])

    def test_pieces_sharing_an_end_are_joined(self):
        a = [(40.09, -74.21), (40.095, -74.21)]
        b = [(40.095, -74.21), (40.10, -74.21)]
        joined = B.join_paths([a, b])
        self.assertEqual(joined, [[(40.09, -74.21), (40.095, -74.21), (40.10, -74.21)]])

    def test_pieces_in_the_wrong_direction_are_joined_too(self):
        a = [(40.09, -74.21), (40.095, -74.21)]
        b = [(40.10, -74.21), (40.095, -74.21)]
        self.assertEqual(len(B.join_paths([a, b])[0]), 3)

    def test_unconnected_pieces_stay_separate(self):
        a = [(40.09, -74.21), (40.095, -74.21)]
        b = [(40.20, -74.21), (40.21, -74.21)]
        self.assertEqual(len(B.join_paths([a, b])), 2)


class Borders(unittest.TestCase):
    def test_a_point_in_a_square_and_outside(self):
        ring = [[(40.0, -74.0), (40.0, -73.9), (40.1, -73.9), (40.1, -74.0), (40.0, -74.0)]]
        self.assertTrue(B.inside(40.05, -73.95, ring))
        self.assertFalse(B.inside(40.2, -73.95, ring))
        self.assertFalse(B.inside(40.05, -74.1, ring))

    def test_pieces_of_a_border_are_chained_into_a_ring(self):
        a = [(0, 0), (0, 1), (1, 1)]
        b = [(1, 1), (1, 0), (0, 0)]
        rings = B._chain([a, b])
        self.assertEqual(len(rings), 1)
        self.assertEqual(rings[0][0], rings[0][-1])

    def test_pieces_given_backwards_still_chain(self):
        a = [(0, 0), (0, 1), (1, 1)]
        b = [(0, 0), (1, 0), (1, 1)]
        self.assertEqual(len(B._chain([a, b])), 1)


class ShippedBorders(unittest.TestCase):
    def test_known_places_are_in_the_right_town(self):
        borders = B.load_boundaries()
        if not borders:
            self.skipTest("no town borders")
        B.BOUNDARIES = borders
        for name, (la, ln), town in (("Westgate", (40.0873, -74.2554), "Lakewood"), ("Raintree", (40.0968, -74.1646), "Lakewood"),
                                     ("Pine Lake Park", (40.0032, -74.2565), "Manchester"), ("Jackson 21", (40.1376, -74.3542), "Jackson"),
                                     ("Ramtown", (40.1210, -74.1438), "Howell"), ("Whitewater Ct", (40.0069, -74.2309), "Toms River")):
            self.assertEqual(B.town_of(la, ln), town, name)

    def test_the_border_file_is_small(self):
        if B.BORDERS_FILE.exists():
            self.assertLess(B.BORDERS_FILE.stat().st_size, 150_000)


class StreetTown(unittest.TestCase):
    def setUp(self):
        lk = [(40.0, -74.0), (40.0, -73.9), (40.1, -73.9), (40.1, -74.0), (40.0, -74.0)]          # "Lakewood" square
        jk = [(40.0, -74.1), (40.0, -74.0), (40.1, -74.0), (40.1, -74.1), (40.0, -74.1)]          # "Jackson" next door
        B.BOUNDARIES = {"Lakewood": [lk], "Jackson": [jk]}

    def tearDown(self):
        B.BOUNDARIES = {}

    def test_a_street_mostly_in_jackson_is_jackson_even_if_it_touches_lakewood(self):
        path = [(40.05, -74.05), (40.05, -73.995)]               # 0.2 mi inside Lakewood, 2.8 mi in Jackson
        self.assertEqual(B.street_town([path]), "Jackson")

    def test_a_street_with_half_a_mile_in_lakewood_is_lakewood(self):
        path = [(40.05, -74.2), (40.05, -73.985)]                 # mostly outside both, 1 mi in Lakewood
        self.assertEqual(B.street_town([path]), "Lakewood")

    def test_a_street_wholly_in_lakewood(self):
        self.assertEqual(B.street_town([[(40.02, -73.95), (40.08, -73.95)]]), "Lakewood")


class Naming(unittest.TestCase):
    def test_route_numbers_become_searchable_names(self):
        self.assertEqual(B.route_names({"ref": "NJ 88"}), ["Route 88"])
        self.assertEqual(B.route_names({"ref": "US 9;NJ 70"}), ["Route 9", "Route 70"])
        self.assertEqual(B.route_names({"ref": "CR 526"}), [])
        self.assertEqual(B.route_names({}), [])

    def test_same_name_far_apart_is_two_streets(self):
        lakewood = [(40.09, -74.21), (40.095, -74.21)]
        jackson = [(40.12, -74.36), (40.125, -74.36)]
        groups = B.cluster([lakewood, jackson])
        self.assertEqual(len(groups), 2)

    def test_pieces_of_one_street_stay_together(self):
        a = [(40.090, -74.21), (40.095, -74.21)]
        b = [(40.095, -74.21), (40.100, -74.21)]
        self.assertEqual(len(B.cluster([a, b])), 1)

    def test_town_label(self):
        self.assertEqual(B.town_of(40.0979, -74.2179), "Lakewood")
        self.assertEqual(B.town_of(40.1000, -74.3600), "Jackson")
        self.assertEqual(B.town_of(39.98, -74.20), "Toms River")


def street(name, lat, lng, base=(40.0, -74.4)):
    """A one-line street of two points, in the compact encoding [name, town index, [path]]."""
    la, ln = round((lat - base[0]) / 1e-4), round((lng - base[1]) / 1e-4)
    return [name, 0, [[la, ln, 20, 0]]]                      # first point, then a 20-unit step north


class MergeIntoPage(unittest.TestCase):
    data = {"base": [40.0, -74.4], "unit": 1e-4, "towns": ["Lakewood"],
            "streets": [street("Clover Street", 40.0905, -74.2003), street("Ocean Avenue", 40.0907, -74.2),
                        street("Route 88", 40.09, -74.2), street("Far Away Road", 40.2, -74.3),
                        street("East 7th Street", 40.0985, -74.1992)]}
    picker = [{"name": "Clover", "lat": 40.0907, "lng": -74.2003}, {"name": "Route 88", "lat": 40.09, "lng": -74.2},
              {"name": "Raintree", "lat": 40.0968, "lng": -74.1646}, {"name": "E 7th Street", "lat": 40.0985, "lng": -74.1992}]

    def flags(self, streets):
        return {s[0]: len(s) > 3 for s in streets["streets"]}

    def test_a_street_named_like_an_owner_neighbourhood_is_flagged_not_dropped(self):
        streets, picker = geo.streets_for_page(self.data, self.picker)
        flags = self.flags(streets)
        self.assertTrue(flags["Clover Street"])                 # kept: "Clover & Ocean" needs its lines
        self.assertIn("Clover", [p["name"] for p in picker])

    def test_abbreviated_directions_count_as_the_same_name(self):
        streets, _ = geo.streets_for_page(self.data, self.picker)
        self.assertTrue(self.flags(streets)["East 7th Street"])   # picker has "E 7th Street"

    def test_a_place_that_is_a_street_itself_claims_only_that_street(self):
        """"Cedar Court" claimed Lakewood's Cedar Street, which was then never offered: "cedar street" led to Manchester."""
        data = dict(self.data, streets=[street("Cedar Street", 40.09, -74.2), street("Cedar Court", 40.0905, -74.2), street("Clover Street", 40.0905, -74.2003)])
        flags = self.flags(geo.streets_for_page(data, self.picker + [{"name": "Cedar Court", "lat": 40.09, "lng": -74.2}])[0])
        self.assertEqual(flags, {"Cedar Street": False, "Cedar Court": True, "Clover Street": True})

    def test_other_streets_are_kept_unflagged(self):
        streets, _ = geo.streets_for_page(self.data, self.picker)
        flags = self.flags(streets)
        self.assertFalse(flags["Ocean Avenue"])
        self.assertFalse(flags["Far Away Road"])
        self.assertEqual(len(streets["streets"]), 5)

    def test_the_route_line_replaces_the_route_point(self):
        _, picker = geo.streets_for_page(self.data, self.picker)
        self.assertNotIn("Route 88", [p["name"] for p in picker])

    def test_same_name_but_far_away_is_a_different_street(self):
        data = dict(self.data, streets=[street("Clover Street", 40.2, -74.3)])
        streets, _ = geo.streets_for_page(data, self.picker)
        self.assertFalse(self.flags(streets)["Clover Street"])

    def test_no_street_file_leaves_the_picker_alone(self):
        self.assertEqual(geo.streets_for_page(None, self.picker), (None, self.picker))
        self.assertEqual(geo.streets_for_page({"streets": []}, self.picker), (None, self.picker))

    def test_directions_are_normalised(self):
        self.assertEqual(geo._base("E 7th Street"), geo._base("East 7th Street"))
        self.assertEqual(geo._base("W. County Line Road"), geo._base("West County Line Road"))


class ShippedStreets(unittest.TestCase):
    path = ROOT / "streets.json"

    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(cls.path.read_text()) if cls.path.exists() else None

    def setUp(self):
        if self.data is None:
            self.skipTest("streets.json not built yet")

    def names(self):
        return {s[0] for s in self.data["streets"]}

    def test_well_known_streets_are_present(self):
        for n in ("Ocean Avenue", "Clifton Avenue", "Madison Avenue", "Cedar Bridge Avenue", "Route 88", "Route 9", "Route 70",
                  "Ridge Avenue", "Clover Street", "Nowlan Place", "Princeton Avenue", "Lexington Avenue", "Squankum Road",
                  "New Hampshire Avenue", "Vermont Avenue", "Massachusetts Avenue", "James Street", "Chestnut Street"):
            self.assertIn(n, self.names(), n)

    def test_every_street_has_a_town_and_at_least_one_line(self):
        for s in self.data["streets"]:
            self.assertTrue(0 <= s[1] < len(self.data["towns"]) and s[2] and
                            all(len(p) >= 4 and len(p) % 2 == 0 for p in s[2]), s[0])

    def test_streets_match_google_maps(self):
        """Spot-check (2026-11-22): the point Google Maps gives for each street lies on our line for it."""
        google = {"Cedar Bridge Avenue": (40.07096, -74.1724738), "Madison Avenue": (40.0982642, -74.217881),
                  "Clifton Avenue": (40.0989751, -74.2159162), "Squankum Road": (40.1051805, -74.2052555),
                  "New Hampshire Avenue": (40.0567628, -74.1956492), "Vermont Avenue": (40.0648696, -74.2067403)}
        for name, (lat, lng) in google.items():
            near = min(geo.miles_to_street(self.data, s, lat, lng) for s in self.data["streets"] if s[0] == name)
            self.assertLess(near, 0.05, name)

    def test_laurel_avenue_is_where_415_laurel_ave_is(self):
        lat, lng = 40.0899592, -74.1991014            # Google Maps: 415 Laurel Ave, Lakewood
        near = min(geo.miles_to_street(self.data, s, lat, lng) for s in self.data["streets"] if s[0] == "Laurel Avenue")
        self.assertLess(near, 0.1)

    def test_a_street_in_two_towns_is_two_entries_and_one_town_has_one(self):
        keys = [(s[0], s[1]) for s in self.data["streets"]]
        self.assertEqual(len(keys), len(set(keys)))        # the same name in the same town is one street

    def test_the_file_is_small_enough_to_ship_in_the_page(self):
        self.assertLess(self.path.stat().st_size, 200_000)

    def test_every_street_outside_lakewood_is_near_a_neighbourhood_the_site_covers(self):
        """Owner (2026-11-22): in the surrounding towns only the Jewish neighbourhoods; all of Lakewood."""
        B.BOUNDARIES = B.load_boundaries()
        pins = B.neighbourhood_pins(ROOT / "places.json")
        self.assertGreater(len(pins), 20)
        names = self.data["towns"]
        for s in self.data["streets"]:
            if names[s[1]] == "Lakewood":
                continue
            pts = geo._street_points(self.data, s)
            near = min(geo.haversine_miles(la, ln, pla, pln) for la, ln in pts for pla, pln in pins)
            self.assertLess(near, B.NEAR_MILES + 0.15, f"{s[0]} ({names[s[1]]})")

    def test_bartley_road_is_in_jackson(self):
        """Owner (2026-11-22): Bartley Road was listed as Lakewood; it is in Jackson (Google Maps: Jackson Township)."""
        towns = {self.data["towns"][s[1]] for s in self.data["streets"] if s[0] == "Bartley Road"}
        self.assertEqual(towns, {"Jackson"})

    def test_a_border_street_is_labelled_by_where_most_of_it_is(self):
        by = {}
        for s in self.data["streets"]:
            by.setdefault(s[0], set()).add(self.data["towns"][s[1]])
        self.assertNotIn("Lakewood", by.get("East Veterans Highway", set()))      # runs along Jackson's side of the line
        self.assertNotIn("Lakewood", by.get("South New Prospect Road", set()))
        for name in ("Vermont Avenue", "Route 88", "Route 9", "Route 70", "Clifton Avenue", "Madison Avenue"):
            self.assertIn("Lakewood", by.get(name, set()), name)

    def test_lakewood_is_covered_in_full(self):
        lw = [s for s in self.data["streets"] if self.data["towns"][s[1]] == "Lakewood"]
        self.assertGreater(len(lw), 900)
        self.assertLess(len(self.data["streets"]), 3500)       # not every street of every neighbouring town

    def test_the_streets_of_a_far_town_are_not_in_the_file(self):
        # Brick and the rest of Toms River were dropped: only a handful of streets by the border remain
        counts = {}
        for s in self.data["streets"]:
            counts[self.data["towns"][s[1]]] = counts.get(self.data["towns"][s[1]], 0) + 1
        self.assertLess(counts.get("Brick", 0), 40)
        self.assertLess(counts.get("Toms River", 0), 400)

    def test_streets_lie_inside_the_mapped_box(self):
        for s in self.data["streets"]:
            for lat, lng in geo._street_points(self.data, s):
                # a street that crosses the edge of the downloaded box keeps its whole shape (a few hundredths of a degree)
                self.assertTrue(B.SOUTH - 0.06 <= lat <= B.NORTH + 0.06 and B.WEST - 0.06 <= lng <= B.EAST + 0.06, s[0])


if __name__ == "__main__":
    unittest.main()
