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

    def test_the_page_at_the_choson_kallah_address_lists_furnished_one_bedroom_apartments(self):
        # owner, 2026-12-23: the site's own words describe the home, and the page is picked by the home's facts, not by the
        # words Choson / Kallah in an ad. The address it was published at stays.
        entries = self.build(self.data)
        self.assertIn("choson-kallah/", entries)
        text = (self.out / "choson-kallah/index.html").read_text()
        self.assertIn("<title>Furnished one-bedroom apartments in the Lakewood NJ area | ", text)
        self.assertIn("<h1>Furnished one-bedroom apartments in the Lakewood NJ area</h1>", text)
        self.assertIn('<p class="lead">Furnished apartments with one bedroom.</p>', text)
        info = pages.groups_from_node(self.data)["info"]
        want = [x for x in self.data["listings"] if x["type"] == "Apartment" and x["bedrooms_num"] == 1
                and pages.is_furnished(x, info[x["id"]])]
        items = re.findall(r'<li class="item">.*?</li>', text, re.S)
        self.assertGreater(len(want), 10)
        self.assertEqual(len(items), len(want))
        for item in items:
            self.assertRegex(item, r'<p class="facts">[^<·]*[Aa]partment[^<·]* · 1 bed\b')
        said = re.compile(r"chos+[oe]n|kall?ah?\b", re.I)
        self.assertTrue([x for x in want if not said.search(x["comments"])])          # there for what the home is
        self.assertTrue([x for x in self.data["listings"] if said.search(x.get("comments") or "") and x not in want])
        index = (self.out / "neighborhoods/index.html").read_text()
        self.assertIn("<h2>By kind of rental</h2>", index)
        self.assertIn('<a href="/choson-kallah/">Furnished one-bedroom apartments</a>', index)

    def test_the_sites_own_words_on_a_page_never_say_who_a_rental_is_for(self):
        # Whatever the ads say: here every ad names every kind of tenant and says it takes HUD. What is left of a page once
        # the list's own text (an ad's location and description), the shuls' names and the one address published before
        # this rule are taken out is the site's wording: titles, headings, tags, links and fine print.
        data = copy.deepcopy(self.data)
        for x in data["listings"]:
            x["comments"] = ("Choson/Kallah apartment, great for a young couple, newlyweds, a single man, bochurim, boys, "
                             "girls or a family. HUD approved, Section 8 vouchers welcome.")
            x["accepts_hud"] = True
        self.build(data)
        tenant = re.compile(r"chos+[oe]n|chas+an|kall?ah?\b|newlywed|couple|bochur|bachur|\bboys?\b|\bgirls?\b|\b(wo)?m[ae]n\b|"
                            r"\bsingles?\b|\bladies\b|famil(y|ies)|accepts_hud|\bhud\b|section\s*8|voucher", re.I)
        pages_seen = self.html()
        self.assertGreater(len([t for t in pages_seen.values() if '<li class="item">' in t]), 10)
        for name, text in pages_seen.items():
            if '<li class="item">' in text:                                           # an ad's own words are shown as printed
                self.assertIn("Choson/Kallah apartment, great for a young couple, newlyweds, a single man", text, name)
            own = re.sub(r'<p class="text">.*?</p>|<h3>.*?</h3>|<h2>Shuls near .*?</ul>', "", text, flags=re.S)
            own = own.replace("choson-kallah/", "").replace("css2?family=", "")       # and the web font's address
            self.assertNotRegex(own, tenant, name)

    def test_the_fine_print_says_whose_words_the_ads_are_and_names_a_report_address_only_when_one_is_set(self):
        line = "<p>Each ad is the advertiser&rsquo;s own text from Masa U&rsquo;Matan&rsquo;s list, with abbreviations spelled out."
        self.build(dict(self.data, report=""))
        for name, text in self.html().items():
            self.assertIn(line + "</p>", text, name)
            self.assertNotIn("To report an ad", text, name)
            self.assertNotIn("mailto:", text, name)
        self.build(dict(self.data, report="ads@example.com"))
        for name, text in self.html().items():
            self.assertIn(line + ' To report an ad, write to <a href="mailto:ads@example.com">ads@example.com</a>.</p>', text, name)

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
