"""The page build.py writes: a complete HTML document, and listing text that cannot become part of it."""
import json
import pathlib
import re
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

import build  # noqa: E402
import geo  # noqa: E402
import week_data  # noqa: E402

HOSTILE = 'Nice apartment </script><img src=x onerror=alert(1)> <!-- <script> /*__SEARCH_CORE__*/'


def payload(page):
    return re.search(r'<script id="payload" type="application/json">(.*?)</script>', page, re.S).group(1)


class Page(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = week_data.week()
        cls.data["listings"][0]["comments"] = HOSTILE
        cls.data["listings"][0]["location"] = "</SCRIPT><b>x"
        cls.page = build.render_page(cls.data)

    def test_advertiser_text_cannot_close_the_data_block_or_add_markup(self):
        block = payload(self.page)
        self.assertNotIn("<", block)                       # no tag of any kind can start inside the data
        back = json.loads(block)
        self.assertEqual(back["listings"][0]["comments"], HOSTILE)      # and the text itself is unchanged
        self.assertEqual(back["count"], self.data["count"])
        self.assertNotIn("<img src=x", self.page)

    def test_a_visitor_can_star_a_listing_and_write_a_note_kept_on_their_own_device(self):
        # owner, 2026-12-09: the chip, the wording ("My note": the table's Notes column is the ad's own text) and the promise
        self.assertIn('id="mineBtn"', self.page)
        self.assertIn(">My notes</span>", self.page)
        self.assertIn("Copy all my notes", self.page)
        self.assertIn("Your notes and stars are saved only on this phone or computer and are never sent anywhere.", self.page)
        script = self.page.split('<script id="payload"', 1)[1]
        self.assertIn('localStorage.setItem("lr-notes"', script)
        self.assertIn("<b>My note:</b>", script)
        self.assertIn('a.hasAttribute("data-nocount")', script)        # a call from a saved, gone listing is never counted
        # one way out, to the notes service, and only through ask(): notes are sent only once the visitor turns that on (owner, 2026-12-24)
        for sent in ("XMLHttpRequest", "sendBeacon", "WebSocket"):
            self.assertNotIn(sent, script)
        self.assertEqual(re.findall(r"\bfetch\(([^,]*),", script), ['DATA.notes.url + "\\/v1\\/" + id'])

    def test_syncing_is_offered_only_with_a_proper_service_address(self):
        def read(text):
            with tempfile.TemporaryDirectory() as d:
                f = pathlib.Path(d) / "notes.json"
                f.write_text(text)
                return build.notes_service(f)
        self.assertEqual(read('{"service": "https://notes.example.com/", "signin": true}'), {"url": "https://notes.example.com", "signin": True})
        self.assertEqual(read('{"service": "https://notes.example.com", "signin": "yes"}')["signin"], False)
        for off in ('{"service": ""}', "{}", "[]", "not json", '{"service": "http://notes.example.com"}', '{"service": "https://x.com/a?b"}', '{"service": "javascript:alert(1)"}'):
            self.assertIsNone(read(off), off)
        self.assertIsNone(build.notes_service("/nowhere/notes.json"))

    def test_the_private_link_leaves_the_address_before_the_visit_counter_loads(self):
        script = self.page.split('<script id="payload"', 1)[1]
        self.assertLess(script.index("if (opened) takeLink();"), script.index("gc.zgo.at"))
        self.assertNotRegex(script, r"countEvent\([^)]*(note|list|sync|share|sign)")

    def test_it_is_a_complete_document_in_standards_mode_with_a_language_an_icon_and_a_heading(self):
        self.assertTrue(self.page.startswith('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">'))
        head, body = self.page.split("</head>", 1)
        self.assertIn('<link rel="icon" href="favicon.svg"', head)
        self.assertIn("<title>Lakewood NJ Area Rentals</title>", head)
        self.assertIn('rel="canonical"', head)
        self.assertIn("<body>", body)
        self.assertEqual(body.count('<h1 class="brand">'), 1)
        self.assertTrue(self.page.rstrip().endswith("</body>\n</html>"))
        self.assertNotIn("__BODY__", self.page)
        self.assertTrue((ROOT / "docs" / "favicon.svg").exists())

    def test_the_lists_hud_column_is_not_published_and_is_no_filter_tag_or_page(self):
        # owner, 2026-12-23: New Jersey protects a tenant's source of lawful income (housing vouchers), so the site's own
        # words and data never say whether an ad takes them. Whatever the parser reads of that column, build.make_data
        # drops it, and the page, listings.json and the pages for search engines are all written from that data. Here
        # every listing of the week carries the field, as the parser gave it until this rule.
        saved = json.loads(week_data.FIXTURE.read_text())
        listings = saved["listings"]
        for x in listings:
            x["accepts_hud"] = True
        places = geo.load_places()
        data = build.make_data(listings, saved["list_date"], places, build.locate(listings, places), saved["neighborhoods_seen"])
        self.assertIn("accepts_hud", build.NOT_PUBLISHED)
        self.assertGreater(len(data["listings"]), 100)
        self.assertFalse([x["id"] for x in data["listings"] if [k for k in x if "hud" in k.lower()]])
        self.assertNotIn("accepts_hud", build.render_page(data))
        self.assertNotIn("accepts_hud", json.dumps({k: v for k, v in data.items() if k != "streets"}))      # listings.json
        self.assertFalse([x["id"] for x in self.data["listings"] if [k for k in x if "hud" in k.lower()]])
        self.assertNotIn("accepts_hud", self.page)
        words = re.compile(r"accepts_hud|\bhud\b|section\s*8|voucher", re.I)
        for name in ("pages.py", "seo.py", "site/template.html", "site/search-core.js", "site/pages.js", "tools/page_groups.js"):
            self.assertNotRegex((ROOT / name).read_text(), words, name)

    def test_the_fine_print_says_whose_words_the_ads_are(self):
        self.assertIn("<p>Each ad is the advertiser&rsquo;s own text from Masa U&rsquo;Matan&rsquo;s list, with abbreviations "
                      "spelled out.", self.page)
        self.assertIn('<span id="reportLine" hidden>', self.page)      # shown by the page only when an address is set
        self.assertRegex(payload(self.page), r'"report":"[^"]*"')


class ReportAddress(unittest.TestCase):
    """data/contact.json: the address the fine print gives for reporting an ad."""

    def address(self, text):
        with tempfile.TemporaryDirectory() as d:
            f = pathlib.Path(d) / "contact.json"
            f.write_text(text)
            return build.report_email(f)

    def test_only_a_plain_address_puts_a_report_line_in_the_fine_print(self):
        self.assertEqual(self.address(json.dumps({"report_email": " ads@lakewoodnjrentals.com "})), "ads@lakewoodnjrentals.com")
        for bad in ("", "ads", "ads@", "@x.com", "a b@x.com", "a@x", 'x"><script>@x.com', "mailto:a@x.com", "a@x.com?subject=1"):
            self.assertEqual(self.address(json.dumps({"report_email": bad})), "", bad)
        self.assertEqual(self.address("not json"), "")
        self.assertEqual(build.report_email(pathlib.Path("/no/such/file")), "")

    def test_the_checked_in_setting_is_valid(self):
        value = json.loads((ROOT / "data" / "contact.json").read_text())["report_email"]
        self.assertEqual(build.report_email(), value.strip())


if __name__ == "__main__":
    unittest.main()
