"""The neighbourhood and topic pages (pages.py), built from the frozen sample week."""
import copy
import pathlib
import re
import shutil
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

import pages  # noqa: E402
import seo  # noqa: E402
import week_data  # noqa: E402


@unittest.skipUnless(shutil.which("node"), "Node is needed to group the listings")
class Pages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = week_data.week()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = pathlib.Path(tmp.name)

    def build(self, data):
        entries, lines = pages.build(data, self.out)
        self.assertFalse([x for x in lines if x.startswith("WARN")], lines)
        return dict(entries)

    def html(self):
        return {str(p.relative_to(self.out)): p.read_text() for p in self.out.rglob("index.html")}

    def test_topic_neighbourhood_and_index_pages_exist_and_are_in_the_sitemap(self):
        entries = self.build(self.data)
        for path in ("55-plus/", "choson-kallah/", "short-term/", "rooms/", "furnished/", "neighborhoods/",
                     "neighborhoods/jackson/"):
            self.assertIn(path, entries)
            self.assertTrue((self.out / path / "index.html").is_file(), path)
        self.assertNotIn("neighborhoods/lakewood/", entries)          # that is the main page
        xml = seo.sitemap(self.data["list_date"], entries.items())
        self.assertIn(f"<loc>{seo.SITE_URL}neighborhoods/jackson/</loc><lastmod>", xml)

    def test_a_neighbourhood_needs_two_listings_for_a_page_and_keeps_it(self):
        entries = self.build(self.data)
        one = [n for n in pages.groups_from_node(self.data)["neighborhoods"]
               if len(n["ids"]) == 1 and n["name"] not in pages.NOT_PAGES and n["name"] not in pages.TOWN_PAGES]
        self.assertTrue(one, "the sample week should have a neighbourhood with a single listing")
        for n in one:
            self.assertNotIn(f"neighborhoods/{pages.slug(n['name'])}/", entries)
        self.assertNotIn("1 listing", (self.out / "neighborhoods/index.html").read_text())
        # a page that was published is kept when it falls to one listing
        once = pages.slug(next(n["name"] for n in pages.groups_from_node(self.data)["neighborhoods"]
                               if len(n["ids"]) >= 2 and n["name"] not in pages.NOT_PAGES | set(pages.TOWN_PAGES)))
        less = copy.deepcopy(self.data)
        keep = {}
        for x in less["listings"]:
            if once in pages.slug(x["location"]) and keep.setdefault(once, x):
                x["location"] = "Somewhere else"
        self.assertIn(f"neighborhoods/{once}/", self.build(less))

    def test_no_phone_number_is_readable_in_a_page(self):
        self.build(self.data)
        office = "732-364-9392"                                       # Masa U'Matan's own, in the fine print
        for name, text in self.html().items():
            self.assertEqual(set(pages.PHONE.findall(text)) - {office}, set(), name)
            self.assertNotIn('href="tel:', text, name)

    def test_advertiser_text_cannot_become_part_of_the_page(self):
        data = copy.deepcopy(self.data)
        for x in data["listings"]:
            x["comments"] = '<img src=x onerror=alert(1)> call 732-555-0101 "now"'
            x["location"] = "<b>" + x["location"]
        self.build(data)
        for name, text in self.html().items():
            self.assertNotIn("<img", text, name)
            self.assertNotIn("<b><", text, name)
            self.assertNotIn("732-555-0101", text, name)

    def test_a_published_neighbourhood_page_stays_when_it_has_no_listings(self):
        first = self.build(self.data)
        gone = copy.deepcopy(self.data)
        gone["listings"] = [x for x in gone["listings"] if "Raintree" not in x["location"]]
        self.assertIn("neighborhoods/raintree/", first)
        self.assertIn("neighborhoods/raintree/", self.build(gone))
        text = (self.out / "neighborhoods/raintree/index.html").read_text()
        self.assertIn("Nothing is listed in Raintree this week", text)
        self.assertIn("Nearby neighborhoods", text)

    def test_a_page_date_moves_only_when_its_listings_change(self):
        first = self.build(self.data)
        later = copy.deepcopy(self.data)
        later["list_date"] = "Wednesday, Jan. 6, 2027"
        self.assertEqual(self.build(later), first)
        changed = next(x for x in later["listings"] if x["type"] == "Room")
        changed["comments"] = "Something new."
        second = self.build(later)
        self.assertEqual(second["rooms/"], "2027-01-06")
        self.assertEqual(second["55-plus/"], first["55-plus/"])

    def test_without_node_the_old_pages_are_kept(self):
        first = self.build(self.data)
        which, shutil.which = shutil.which, lambda name: None
        self.addCleanup(setattr, shutil, "which", which)
        entries, lines = pages.build(self.data, self.out)
        self.assertEqual(dict(entries), first)
        self.assertTrue(lines[0].startswith("WARN"))


class PageScript(unittest.TestCase):
    """site/pages.js repeats a little of the main page: the two must not drift apart."""

    def test_counts_on_the_same_hosts_with_the_same_counter(self):
        js = (ROOT / "site" / "pages.js").read_text()
        core = (ROOT / "site" / "search-core.js").read_text()
        template = (ROOT / "site" / "template.html").read_text()
        hosts = re.search(r"var PUBLIC_HOSTS = (\[.*?\]);", core).group(1)
        self.assertIn(f"var hosts = {hosts};", js)
        for found in re.findall(r'sc\.(?:src|integrity) = "([^"]+)"', template):
            self.assertIn(found, js)
        self.assertEqual(re.findall(r"""["']/[^"'\n]*["']""", js), [])   # a crawler reads these as links
        for name in ("dayOf", "visitKind"):                                # new or returning is worked out the same way
            pattern = re.compile(r"function " + name + r"\(.*?\) \{.*\}", re.M)
            self.assertEqual(pattern.search(js).group(0), pattern.search(core).group(0), name)


if __name__ == "__main__":
    unittest.main()
