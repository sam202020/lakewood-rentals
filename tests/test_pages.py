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

    def test_a_page_gets_its_date_back_when_the_lists_date_reads_again(self):
        """A build whose date did not read stored no date for every page whose listings had changed, and those pages
        stayed without one in the sitemap for as long as their listings did not change again."""
        first = self.build(self.data)
        odd = copy.deepcopy(self.data)
        odd["list_date"] = "Wednesday, Jan.6, 2027"                                  # does not read as a day
        next(x for x in odd["listings"] if x["type"] == "Room")["comments"] = "Something new."
        undated = self.build(odd)
        self.assertEqual(undated["rooms/"], "")
        self.assertEqual(undated["55-plus/"], first["55-plus/"])                     # a page that did not change keeps its date
        again = copy.deepcopy(odd)
        again["list_date"] = "Wednesday, Jan. 6, 2027"
        dated = self.build(again)
        self.assertEqual(dated["rooms/"], "2027-01-06")
        self.assertEqual(dated["55-plus/"], first["55-plus/"])
        self.assertEqual([p for p, day in dated.items() if not day], [])

    def marked(self):
        """The sample week with a few listings carrying what the paper says with its type (parse.row_marks)."""
        data = copy.deepcopy(self.data)
        rooms = [x for x in data["listings"] if x["type"] == "Room" and x["phones"]]
        a, b, c = rooms[0], rooms[1], rooms[2]
        a.update(type="Apartment", basement=True, texts=[a["phones"][0]], contact_note="Text only", baths="3", half_baths=2,
                 furnishing="optional", furnished=True, comments="Small newer furnished/unfurnished. Short term.")
        b.update(type="Apartment", basement=False, texts=[b["phones"][0]], contact_note="Prefer text",
                 furnishing="unfurnished", furnished=True, comments="Partly furnished. Short term.")
        c.update(contact_note="Call only", furnishing="unfurnished", furnished=False, comments="Entire place (not furnished). Short term.")
        c.pop("texts", None)
        return data, a, b, c

    def item(self, text, x):
        """The <li> of one listing on a page."""
        for li in re.findall(r'<li class="item">.*?</li>', text, re.S):
            if all(pages.phone_button(p, "x").split('data-p="')[1].split('"')[0] in li for p in x["phones"]):
                return li
        self.fail("no item for " + x["id"])

    def test_basement_texts_notes_and_half_baths_show_on_a_page(self):
        data, a, b, c = self.marked()
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        li = self.item(text, a)
        self.assertIn("Basement apartment · ", li)
        self.assertIn(" · 3 bath · 2 half bath · ", li)
        self.assertIn("<span>Furnished or unfurnished</span>", li)
        self.assertIn('data-how="text">Show number (text only)</button>', li)      # "Text only": never a call link
        self.assertIn('<span class="how">Text only</span>', li)
        li = self.item(text, b)
        self.assertIn("Apartment (not basement) · ", li)
        self.assertIn('data-how="both">Show phone</button>', li)                   # in italics: a call link and a text link
        self.assertIn('<span class="how">Prefer text</span>', li)
        self.assertNotIn("<span>Furnished</span>", li)                             # a dark box: the ad's words say how much
        li = self.item(text, c)
        self.assertNotIn("data-how", li)                                           # "Call only": a call link alone
        self.assertIn('<span class="how">Call only</span>', li)

    def button(self, number):
        """What stands for a number in a page: the hidden form its "Show phone" button carries."""
        return pages.phone_button(number, "x").split('data-p="')[1].split('"')[0]

    def test_a_note_beside_one_of_two_numbers_follows_that_number(self):
        data, a, b, c = self.marked()
        a.update(phones=[a["phones"][0], "848-555-0155"], texts=[a["phones"][0]], contact_note="Extension 102",
                 contact_note_for=a["phones"][0])                       # "364-1850 x102" over a second number
        b.update(phones=[b["phones"][0], "848-555-0166"], contact_note="Prefer text")
        c.update(phones=[c["phones"][0], "848-555-0177"], contact_note="Extension 5", contact_note_for="848-555-0177")
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        li, note = self.item(text, a), '<span class="how">Extension 102</span>'
        self.assertLess(li.index(self.button(a["phones"][0])), li.index(note))
        self.assertLess(li.index(note), li.index(self.button("848-555-0155")))      # not after the second number, as it was
        self.assertEqual(li.count("Extension 102"), 1)
        li, note = self.item(text, b), '<span class="how">Prefer text</span>'       # under both numbers: after them both
        self.assertLess(li.index(self.button("848-555-0166")), li.index(note))
        self.assertEqual(li.count("Prefer text"), 1)
        li = self.item(text, c)
        self.assertLess(li.index(self.button("848-555-0177")), li.index('<span class="how">Extension 5</span>'))
        self.assertTrue(li.endswith('<span class="how">Extension 5</span></p></li>'))

    def test_a_number_inside_a_note_is_behind_a_button_too(self):
        data, a, b, c = self.marked()
        a.update(contact_note="Text only 732-555-0199")                  # the parser takes such digits out; the page does not rely on it
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        self.assertNotIn("732-555-0199", text)
        li = self.item(text, a)
        self.assertIn('<span class="how">Text only <button type="button" class="phone" data-p="' + self.button("732-555-0199") + '"', li)
        self.assertEqual(len(re.findall(r"<button[^>]*>", li)), li.count('data-how="text">Show number (text only)</button>'))

    def test_a_number_in_the_words_of_a_text_only_ad_gets_no_call_link(self):
        data, a, b, c = self.marked()
        a.update(comments="Short term. Or try 732-555-0188.")            # "Text only"
        b.update(comments="Short term. Office 732-555-0177.")            # "Prefer text"
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        buttons = re.findall(r"<button[^>]*>[^<]*</button>", self.item(text, a))
        self.assertEqual(len(buttons), 2)                                # the ad's number, and the one in its words
        for one in buttons:
            self.assertIn('data-how="text">Show number (text only)</button>', one)
        buttons = re.findall(r"<button[^>]*>[^<]*</button>", self.item(text, b))
        self.assertEqual([("data-how" in one, one.endswith(">Show phone</button>")) for one in buttons],
                         [(False, True), (True, True)])                  # in the words: a call link, as before; its own number: both

    def test_a_number_in_the_ads_words_is_answered_as_its_own_button_is(self):
        """ "Call/text 347-578-4191." (Albert area, Dec. 23, 2026): tapped, the button in the words became a call link
        alone, while the same number's own button under the text gave a call link and a text link."""
        data, a, b, c = self.marked()
        b.update(comments="Short term. Text 732-555-0177")                  # not one of the ad's numbers: a call link, as before
        c.pop("contact_note")
        c.update(texts=[c["phones"][0]], comments="Short term. Call/text " + c["phones"][0] + ".")     # the ad's own number
        # its own number in italics, merely named in its words, and once more in the note under it
        a.update(comments="Short term. Office " + a["phones"][0] + ".", contact_note="Evenings " + a["phones"][0])
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        named = re.findall(r"<button[^>]*>[^<]*</button>", self.item(text, a))
        self.assertEqual([('data-how="both">Show phone</button>' in one) for one in named], [True, True, True])
        said = re.search(r'<button type="button" class="phone" data-p="' + re.escape(self.button("732-555-0177")) + r'"[^>]*>[^<]*</button>',
                         self.item(text, b)).group(0)
        self.assertNotIn("data-how", said)
        buttons = re.findall(r"<button[^>]*>[^<]*</button>", self.item(text, c))
        self.assertEqual(len(buttons), 2)                                # in its words, and under them
        for one in buttons:
            self.assertIn('data-how="both">Show phone</button>', one)
        # a number that is not one of the ad's own is a call link as before, whatever the words say of it.
        # "Brand new. WhatsApp: 732-573-8124" (Beaver Crossings, Dec. 16 and 23) too: whether a number given for
        # WhatsApp, or for a text, gets a text link there is the owner's to say (CLAUDE.md, Open items).
        for words in ("Short term. Office 732-555-0177.", "Do not text 732-555-0177.", "Text 732-555-0177", "Call or text 732-555-0177",
                      "Brand new. WhatsApp: 732-555-0177", "Whats App: 732-555-0177"):
            self.assertNotIn("data-how", pages.description(words, "x"), words)
            self.assertNotIn("data-how", pages.description(words, "x", texts=["732-555-0101"]), words)
        # one of the ad's own numbers is answered as its own button is, whatever the words say, and however it is written
        mine = ["732-555-0177"]
        self.assertNotIn("data-how", pages.description("Text 732-555-0177", "x", texts=[]))
        for words in ("Office 732-555-0177", "Call/text (732) 555-0177", "Text 732.555.0177", "Text 555-0177", "Do not text 7325550177"):
            self.assertEqual(pages.description(words, "x", texts=mine).count('data-how="both">Show phone</button>'), 1, words)
        for words in ("Call/text (848) 555-0177", "Text 848 555 0177", "848-555-0177"):       # another area code, written with spaces
            self.assertEqual(pages.description(words, "x", texts=["848-555-0177"]).count('data-how="both">Show phone</button>'), 1, words)
            self.assertNotIn("data-how", pages.description(words, "x", texts=mine), words)
        self.assertIn('data-how="text">Show number (text only)</button>', pages.description("Text 732-555-0177", "x", True, mine))
        # ... and dialled as its own button dials: the button holds the number as the listing stores it. A local number
        # written without its area code ("905-0200", stored as 732-905-0200) became tel:9050200 and sms:9050200.
        import base64

        def held(html):
            return [base64.b64decode(p).decode()[::-1] for p in re.findall(r'data-p="([^"]+)"', html)]
        for words, want in (("Text 555-0177", "732-555-0177"), ("Call/text (732) 555-0177.", "732-555-0177"), ("Text 732.555.0177", "732-555-0177"),
                            ("Office 555-0199.", "732-555-0199"), ("Call 848 555 0177", "848-555-0177"), ("Text 732-555-0177", "732-555-0177")):
            self.assertEqual(held(pages.description(words, "x", texts=mine)), [want], words)
        self.assertEqual(held(pages.description("Text 555-0177", "x", True, mine)), ["732-555-0177"])       # "Text only": its Text link too
        self.assertEqual(held(pages.description("Office 555-0199 or 555-0177.", "x", texts=mine)), ["732-555-0199", "732-555-0177"])
        # figures that are no phone number stay in the words, and the end of one of the ad's own numbers is that number
        for words in ("Split level with $800-1000/mo.", "900-1200 square feet.", "900-1200 sq. ft.", "Suite $900-1100 a week.", "From $800-1000."):
            self.assertEqual(pages.description(words, "x"), words)
        own = ["347-555-0177"]
        for words in ("Call/text 347/555-0177.", "Call 555-0177.", "Call (347) 555-0177.", "Call 347-555-0177."):
            self.assertEqual(held(pages.description(words, "x", phones=own)), own, words)
        self.assertEqual(held(pages.description("Call 011-972-52-555-1234.", "x", phones=own)), ["011-972-52-555-1234"])
        x = {"id": "a", "location": "Ridge", "phones": ["848-555-0155"], "comments": "Call 555-0155."}      # the page tells it whose ad it is
        self.assertEqual(held(pages.listing_html(x, {"isNew": False, "tags": [], "area": "x"})), ["848-555-0155"] * 2)
        self.assertNotIn("732-555-0177", pages.description("Text 732-555-0177", "x", texts=mine))      # and the number is still not in the page

    def test_what_else_the_landlord_pays_is_said_in_full(self):
        data, a, b, c = self.marked()
        a.update(utilities_included=[], landlord_pays_also=["HOA"])      # the We-pay cell says HOA: not Heat
        b.update(utilities_included=["Gas", "Electric"], landlord_pays_also=["HOA"])
        c.update(utilities_included=["Heat"])
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        self.assertIn('<p class="facts">Landlord pays: HOA</p>', self.item(text, a))
        self.assertIn('<p class="facts">Landlord pays: Gas, Electric, HOA</p>', self.item(text, b))
        self.assertIn('<p class="facts">Landlord pays: Heat</p>', self.item(text, c))

    def test_texts_go_by_how_the_ad_asks_not_by_the_italics_alone(self):
        data, a, b, c = self.marked()
        c.update(texts=[c["phones"][0]], contact_note="Call only")       # in italics, but the ad says to call
        b.pop("texts", None)                                             # "Prefer text" on a number that is not in italics
        self.build(data)
        text = (self.out / "short-term/index.html").read_text()
        self.assertNotIn("data-how", self.item(text, c))
        self.assertIn('data-how="both">Show phone</button>', self.item(text, b))

    def test_the_furnished_page_goes_by_the_box_and_the_words(self):
        data, a, b, c = self.marked()
        light = next(x for x in data["listings"] if x["type"] == "House" and "furnish" not in x["comments"].lower())
        light.update(furnishing="furnished", furnished=True)
        self.build(data)
        text = (self.out / "furnished/index.html").read_text()
        buttons = lambda x: pages.phone_button(x["phones"][0], "x").split('data-p="')[1].split('"')[0]
        self.assertIn(buttons(a), text)                    # split box: furnished or unfurnished
        self.assertIn(buttons(b), text)                    # dark box, "Partly furnished"
        self.assertNotIn(buttons(c), text)                 # "(not furnished)"
        self.assertIn(buttons(light), text)                # light box, words silent
        self.assertIn("<span>Furnished</span>", self.item(text, light))

    def test_a_page_date_moves_when_what_the_paper_marks_changes(self):
        first = self.build(self.data)
        later = copy.deepcopy(self.data)
        later["list_date"] = "Wednesday, Jan. 6, 2027"
        room = next(x for x in later["listings"] if x["type"] == "Room")
        room["contact_note"] = "Text only"
        second = self.build(later)
        self.assertEqual(second["rooms/"], "2027-01-06")
        self.assertEqual(second["55-plus/"], first["55-plus/"])
        self.assertEqual(pages.listing_hash([{"id": "a", "location": "x", "basement": False}]) ==
                         pages.listing_hash([{"id": "a", "location": "x"}]), False)
        self.assertEqual(pages.listing_hash([{"id": "a", "location": "x", "texts": [], "den": False, "contact_note": ""}]),
                         pages.listing_hash([{"id": "a", "location": "x"}]))
        # each fact a page shows from the paper's marks moves the date when it changes
        plain = pages.listing_hash([{"id": "a", "location": "x"}])
        for key, value in (("basement", True), ("bedrooms_max", 3), ("den", True), ("half_baths", 2), ("furnishing", "furnished"),
                           ("contact_note", "Text only"), ("texts", ["732-555-0101"]), ("contact_note_for", "732-555-0101"),
                           ("landlord_pays_also", ["HOA"])):
            self.assertNotEqual(pages.listing_hash([{"id": "a", "location": "x", key: value}]), plain, key)
        # ... and a list read before these were known hashes as it always did
        self.assertEqual(pages.listing_hash([{"id": "a", "location": "x", "utilities_included": ["Heat"], "rent": 5}]), plain)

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
