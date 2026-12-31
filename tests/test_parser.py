"""Parser tests built from real rows of the Nov. 18 2026 Masa U'Matan PDF.

Each case is a listing as pdfplumber actually saw it: a list of (text, x0, top) words, including the
awkward ones - codes with the type letters missing or a junk prefix, the bedroom digit glued onto the
code, 7-digit phone numbers, phone numbers shattered into single characters, a phone glued to the next
word, rows shifted sideways by an ad banner, and a location centred on the row below.

Run:  python3 -m unittest discover -s tests -v
Set RENTAL_PDF=/path/to/MasaRentals.pdf to also check a real PDF end to end.
"""
import os
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import parse as P  # noqa: E402


def words(*spec):
    """spec items: (text, x0, top). x1/bottom are estimated from the text length."""
    out = []
    for text, x0, top in spec:
        out.append({"text": text, "x0": float(x0), "x1": float(x0) + max(3.0, 4.4 * len(text)),
                    "top": float(top), "bottom": float(top) + 6.8})
    return out


def shattered(text, x0, top, step=5.0):
    """A string the PDF drew one character at a time."""
    return [(c, x0 + i * step, top) for i, c in enumerate(text)]


class PhoneNumbers(unittest.TestCase):
    def test_ten_digit(self):
        self.assertEqual(P.find_phones("732-921-8180"), ["732-921-8180"])
        self.assertEqual(P.find_phones("848.488.4232"), ["848-488-4232"])
        self.assertEqual(P.find_phones("7329218180"), ["732-921-8180"])

    def test_seven_digit_local_numbers_get_the_local_area_code(self):
        self.assertEqual(P.find_phones("905-0200"), ["732-905-0200"])
        self.assertEqual(P.find_phones("367-6332"), ["732-367-6332"])

    def test_a_ten_digit_number_is_not_read_as_a_local_number_plus_junk(self):
        self.assertEqual(P.find_phones("732-732-3905"), ["732-732-3905"])

    def test_two_numbers(self):
        self.assertEqual(P.find_phones("718-541-4413/908-463-3393"), ["718-541-4413", "908-463-3393"])

    def test_not_a_phone(self):
        self.assertEqual(P.find_phones("3600"), [])
        self.assertEqual(P.find_phones("Beautiful"), [])


class CodesAndTypes(unittest.TestCase):
    def m(self, code):
        return P.CODE_LOOSE.match(code)

    def test_normal_codes(self):
        for code, letters in (("11HH66_1037:11", "HH"), ("U1HH170_1044:13", "HH"), ("A998_718:3", "A"),
                              ("1A141_995:4", "A"), ("U1RR177_1056:19", "RR"), ("11TT75_1054:20", "TT")):
            self.assertEqual(self.m(code).group("type"), letters, code)

    def test_junk_prefix_before_the_type_letters(self):
        """'CfHH1114_932:15' is the Case Road listing the old parser never saw."""
        self.assertEqual(self.m("CfHH1114_932:15").group("type"), "HH")

    def test_codes_with_no_type_letters(self):
        self.assertEqual(self.m("U1166_1035:19").group("type"), "")
        self.assertEqual(self.m("1170_1044:2").group("type"), "")

    def test_bedroom_digit_glued_onto_the_code(self):
        self.assertEqual(self.m("11TT72_1049:103").group("b"), "103")        # index 10, 3 bedrooms
        self.assertEqual(self.m("1H131_977:154o").group("b"), "154")         # index 15, 4 bedrooms ("4 or 5")

    def test_type_letters_to_type(self):
        self.assertEqual(P.derive_type_letters("HH"), "House")
        self.assertEqual(P.derive_type_letters("TT"), "Townhouse / Attached")
        self.assertEqual(P.derive_type_letters("A"), "Apartment")
        self.assertEqual(P.derive_type_letters("RR"), "Room")
        self.assertEqual(P.derive_type_letters(""), "Other")


class OneListing(unittest.TestCase):
    def row(self, *spec):
        return P.parse_row(words(*spec), 1, 0)

    def test_case_road_is_its_own_listing_with_its_own_rent_and_phone(self):
        x = self.row(
            ("CfHH1114_932:15", 84, 153.3), ("7", 100, 153.3), ("5", 119, 153.3),
            ("4", 225, 153.3), ("9", 230, 153.3), ("0", 234, 153.3), ("0", 239, 153.3),
            *shattered("73", 325, 153.3, 5), ("2", 335, 153.3), ("-", 340, 153.3), ("9", 343, 153.3), ("2", 348, 153.3),
            ("1", 353, 153.3), ("-", 358, 153.3), ("8", 361, 153.3), ("1", 366, 153.3), ("8", 371, 153.3), ("0", 376, 153.3),
            ("Beautifullargehome.", 424, 153.3),
            ("CaseRoadarea", 142, 161.3),
            ("N", 228, 161.3), ("E", 232, 161.3), ("G", 235, 161.3), (".", 239, 161.3),
            *shattered("Prefertext", 331, 161.3, 4.7),
            ("Prefersmallerfamily.", 425, 161.3))
        self.assertEqual(x["type"], "House")
        self.assertEqual((x["bedrooms"], x["baths"]), ("7", "5"))
        self.assertEqual(x["location"], "Case Road Area")
        self.assertEqual(x["rent"], 4900)
        self.assertTrue(x["negotiable"])
        self.assertEqual(x["phones"], ["732-921-8180"])
        self.assertIn("Beautiful large home", x["comments"])

    def test_the_jackson_21_listing_below_it_is_a_different_listing(self):
        x = self.row(
            ("11TT73_1051:9", 85, 170.2), ("4", 100, 170.2), ("3½", 114, 170.2), ("3600", 223, 170.2),
            ("2", 325, 170.2), ("48", 330, 170.2), ("-", 340, 170.2), ("4", 343, 170.2), ("1", 348, 170.2),
            ("6-", 353, 170.2), ("6", 361, 170.2), ("7", 366, 170.2), ("92", 371, 170.2),
            ("Brand", 387, 170.2), ("new", 409, 170.2), ("Crofton", 424, 170.2), ("model.", 451, 170.2),
            ("Jackson21", 152, 177.4), ("Backs", 389, 177.4), ("up", 410, 177.4), ("to", 420, 177.4),
            ("woods.", 428, 177.4), ("Available", 453, 177.4), ("immediately.", 484, 177.4))
        self.assertEqual(x["location"], "Jackson 21")
        self.assertEqual(x["rent"], 3600)
        self.assertEqual(x["phones"], ["248-416-6792"])
        self.assertNotIn("Case", x["location"])

    def test_code_and_data_on_two_lines_with_the_type_letters_apart(self):
        """Monmouth Views: the code (no letters) sits 7pt above the 'TT 4 3½ ...' line."""
        x = self.row(
            ("U1166_1035:19", 84, 544.1), ("Brand", 393, 544.1), ("new,", 415, 544.1),
            ("TT", 86, 551.1), ("4", 100, 551.1), ("3½", 114, 551.1), ("(cid:2)", 229, 551.1),
            ("718-218-3309", 322, 551.1), ("unit,", 410, 551.1),
            ("MonmouthViews", 138, 557.7), ("Scenic", 425, 557.7))
        self.assertEqual(x["id"], "U1166_1035:19")
        self.assertEqual(x["type"], "Townhouse / Attached")
        self.assertEqual((x["bedrooms"], x["baths"]), ("4", "3½"))
        self.assertEqual(x["location"], "Monmouth Views")
        self.assertEqual(x["phones"], ["718-218-3309"])
        self.assertEqual(x["rent_display"], "Call to discuss")

    def test_row_with_no_code_at_all_still_becomes_a_listing(self):
        x = self.row(("H", 86, 219.3), ("5", 100, 219.3), ("3", 119, 219.3), ("5000", 223, 219.3),
                     ("917-620-3820", 322, 219.3), ("Furn./unfurn,", 389, 219.3),
                     ("TomsRiver", 152, 222.8), ("suite,", 396, 227.3))
        self.assertEqual(x["type"], "House")
        self.assertEqual((x["bedrooms"], x["baths"], x["rent"]), ("5", "3", 5000))
        self.assertEqual(x["location"], "Toms River")
        self.assertEqual(x["phones"], ["917-620-3820"])
        self.assertTrue(x["id"])                                     # a made-up id, never blank

    def test_bent_hook_location(self):
        x = self.row(("1170_1044:2", 85, 544.1), ("3000", 388, 544.1),
                     ("HH", 85, 551.1), ("6", 100, 551.1), ("4", 119, 551.1), ("3600", 223, 551.1),
                     ("416-676-4965", 322, 551.1), ("eat-in", 388, 551.1), ("BentHook.T.R.", 141, 558.2))
        self.assertEqual(x["location"], "Bent Hook, Toms River")
        self.assertEqual(x["phones"], ["416-676-4965"])
        self.assertEqual(x["type"], "House")

    def test_seven_digit_local_phone(self):
        x = self.row(("11HH66_1037:11", 84, 284.5), ("5", 100, 284.5), ("4", 119, 284.5), ("TomsRiver", 152, 284.5),
                     ("(cid:2)", 229, 284.5), ("905-0200", 333, 284.5), ("Large", 412, 284.5))
        self.assertEqual(x["phones"], ["732-905-0200"])

    def test_a_free_listing_is_an_ad_and_is_left_out(self):
        """Owner: the 'FREE' Hachnosas Orchim entry is an ad, not a rental."""
        self.assertIsNone(self.row(
            ("A998_718:3", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Raintree", 158, 300.7),
            ("FREE732-814-4648", 221, 300.7), ("Hachnosas", 316, 300.7), ("Orchim", 358, 300.7),
            ("Eishel", 388, 300.7), ("Elisheva", 412, 300.7), ("apartment.", 445, 300.7)))

    def test_phone_written_in_the_rent_area_is_still_found(self):
        x = self.row(("1A1_9:3", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Raintree", 158, 300.7),
                     ("3200", 225, 300.7), ("732-814-4648", 221, 308.0), ("Nice", 388, 300.7))
        self.assertEqual(x["phones"], ["732-814-4648"])
        self.assertEqual(x["rent"], 3200)

    def test_two_phone_lines_each_shattered(self):
        x = self.row(("11A54_1013:17", 84, 623.8), ("1", 100, 623.8), ("1", 119, 623.8), ("(cid:2)", 229, 623.8),
                     ("GEWH", 254, 623.8),
                     ("9", 335, 623.8), ("0", 340, 623.8), ("5", 345, 623.8), ("-1", 350, 623.8), ("0", 358, 623.8),
                     ("3", 363, 623.8), ("0", 368, 623.8), ("Temporary", 391, 623.8),
                     ("Ridge/NegbaSt.", 141, 631.0),
                     ("73", 326, 631.0), ("2", 336, 631.0), ("-7", 341, 631.0), ("3", 349, 631.0), ("2", 354, 631.0),
                     ("-3", 359, 631.0), ("9", 366, 631.0), ("05", 371, 631.0), ("Choson/Kalla.", 387, 631.0))
        self.assertEqual(x["phones"], ["732-905-1030", "732-732-3905"])
        self.assertEqual(x["location"], "Ridge / Negba St.")

    def test_phone_glued_to_the_first_word_of_the_comment(self):
        x = self.row(("11HH74_1053:18", 84, 509.4), ("5", 100, 509.4), ("2½", 114, 509.3),
                     ("(cid:2)", 229, 512.6), ("HarmonyHillsJksn", 134, 514.4),
                     ("646-379-04871-family", 322, 511.5), ("1-family", 385, 511.7), ("beautiful", 413, 511.7))
        self.assertEqual(x["phones"], ["646-379-0487"])

    def test_bedroom_digit_glued_onto_the_code(self):
        x = self.row(("11TT72_1049:103", 84, 364.4), ("3½", 114, 364.4), ("Jackson21", 152, 364.4),
                     ("3300", 223, 364.4), ("917-862-9504", 322, 364.4), ("Two", 390, 364.4))
        self.assertEqual(x["id"], "11TT72_1049:10")
        self.assertEqual((x["bedrooms"], x["baths"]), ("3", "3½"))

    def test_fairways_two_plus_den(self):
        x = self.row(("U1HH162_1028:192+", 84, 446.6), ("2", 119, 446.6), ("Fairways", 157, 446.6),
                     ("732-428-9614", 322, 446.6), ("55+community.", 392, 446.6), ("DEN", 98, 454.1))
        self.assertEqual((x["bedrooms"], x["baths"]), ("2", "2"))
        self.assertEqual(x["phones"], ["732-428-9614"])

    def test_the_reserve_row_with_an_ad_banner_instead_of_the_usual_cells(self):
        x = self.row(("1H131_977:154o", 85, 188.1), ("r", 107, 187.7), ("5", 105, 192.2), ("4", 114, 185.3),
                     ("TheReserve,Jackson", 124, 190.4), ("216-903-0365", 222, 187.8),
                     ("Spacious", 315, 188.6), ("furnished", 342, 188.6), ("home.", 374, 188.6),
                     ("Great", 319, 195.8), ("for", 338, 195.8), ("family", 349, 195.8))
        self.assertEqual(x["location"], "The Reserve, Jackson")
        self.assertEqual(x["phones"], ["216-903-0365"])
        self.assertEqual(x["bedrooms"], "4")
        self.assertIsNone(x["rent"])                                 # the phone must not be read as a rent
        self.assertIn("Spacious furnished home", x["comments"])

    def test_row_shifted_sideways_by_a_banner(self):
        x = self.row(("3", 133, 655.1), ("4", 117, 655.2), ("1A168_1040:0", 102, 655.2),
                     ("443-386-2101", 248, 657.3), ("Weekend", 313, 657.5), ("Hotel:Fresh", 349, 657.5),
                     ("ChestnutAcres", 149, 660.2), ("towels,", 393, 657.5))
        self.assertEqual(x["type"], "Apartment")
        self.assertEqual((x["bedrooms"], x["baths"]), ("4", "3"))
        self.assertEqual(x["location"], "Chestnut Acres")
        self.assertEqual(x["phones"], ["443-386-2101"])

    def test_weekly_rate_is_not_shown_as_monthly(self):
        x = self.row(("1A154_1016:9", 84, 177.4), ("1", 100, 177.4), ("1", 119, 177.4), ("Arlingtonarea", 146, 177.4),
                     ("600", 224, 177.4), *shattered("week", 228, 185.0), ("732-555-0101", 322, 177.4))
        self.assertIsNone(x["rent"])
        self.assertEqual(x["rent_display"], "$600/week")
        self.assertEqual(x["rent_period"], "week")

    def test_rent_digits_the_pdf_drew_separately_are_rejoined(self):
        x = self.row(("1HH1_1:1", 84, 10), ("3", 100, 10), ("2", 119, 10), ("Raintree", 158, 10),
                     ("3", 225, 10), ("2", 230, 10), ("0", 234, 10), ("0", 239, 10),
                     ("732-555-0101", 322, 10))
        self.assertEqual(x["rent"], 3200)

    def test_a_listing_with_two_phones_stacked_keeps_both(self):
        x = self.row(("U1TT175_1054:7", 84, 436.3), ("3", 100, 436.3), ("1½", 114, 436.3), ("RoseCt.", 158, 436.3),
                     ("718-541-4413", 322, 436.3), ("908-463-3393", 322, 443.0))
        self.assertEqual(x["phones"], ["718-541-4413", "908-463-3393"])

    def test_ad_banner_is_not_a_listing(self):
        self.assertIsNone(self.row(("1149_1005:0", 85, 267.9), ("BRAND", 167, 267.9), ("NEW", 193, 267.9),
                                   ("GUEST", 211, 267.9), ("SUITE", 234, 267.9), ("CALL", 357, 275.1),
                                   ("732-267-3594", 406, 275.1)))

    def test_header_row_is_not_a_listing(self):
        self.assertIsNone(self.row(("Type", 83, 125.7), ("BR", 100, 125.7), ("Location", 152, 125.7),
                                   ("Telephone", 329, 125.7)))


class FakePage:
    """Just enough of a pdfplumber page for _parse_page_by_cells / row_cells."""

    def __init__(self, ws, rects):
        self._ws, self.rects = ws, rects

    def extract_words(self, keep_blank_chars=False, use_text_flow=False):
        return list(self._ws)


def rect(x0, x1, top, bottom):
    return {"x0": x0, "x1": x1, "top": top, "bottom": bottom, "height": bottom - top}


class RowsFromCells(unittest.TestCase):
    def cells(self, tops, with_loc=True):
        out = []
        for t in tops:
            for a, b in ((83, 97), (97, 112), (112, 133)) + (((133, 220),) if with_loc else ()):
                out.append(rect(a, b, t, t + 16.2))
        return out

    def test_row_bands_come_from_the_left_hand_cells(self):
        page = FakePage([], self.cells([100, 116.2, 132.4]))
        self.assertEqual(P.row_cells(page), [(100.0, 116.2), (116.2, 132.4), (132.4, 148.6)])

    def test_a_banner_that_hides_the_location_cell_still_gives_a_band(self):
        page = FakePage([], self.cells([100], with_loc=False))
        self.assertEqual(P.row_cells(page), [(100.0, 116.2)])

    def test_no_cells_means_no_bands(self):
        self.assertEqual(P.row_cells(FakePage([], [])), [])

    def test_two_neighbours_stay_two_listings(self):
        """The Case Road / Jackson 21 bug: rows are separated by the table cells, not by guessing."""
        ws = words(("HH1_1:1", 84, 102), ("7", 100, 102), ("5", 119, 102), ("CaseRoadarea", 142, 108),
                   ("4900", 223, 102), ("732-921-8180", 322, 102),
                   ("11TT73_1051:9", 85, 118), ("4", 100, 118), ("3½", 114, 118), ("Jackson21", 152, 124),
                   ("3600", 223, 118), ("248-416-6792", 322, 118))
        page = FakePage(ws, self.cells([100, 116.2]))
        got = P._parse_page_by_cells(page, P.row_cells(page), 1)
        self.assertEqual([x["location"] for x in got], ["Case Road Area", "Jackson 21"])
        self.assertEqual([x["phones"] for x in got], [["732-921-8180"], ["248-416-6792"]])
        self.assertEqual([x["rent"] for x in got], [4900, 3600])


class RunningTextWithItsNumber(unittest.TestCase):
    """An ad set across the cells (no rent, HUD or Telephone cell) is running text, and the PDF gives a whole line of it
    as one word with the phone number inside: "Privateentry.Daily/weekly/monthly.Call/text347-578-4191." (Dec. 23, 2026,
    page 7, Albert area). Until 2026-12-23 that word was taken for the number alone and its text was dropped."""

    def row(self, *spec):
        return P.parse_row(words(*spec))

    def test_the_real_row_keeps_its_second_line(self):
        x = listing_of("ad_text_with_its_number")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Linen & towels. Parking. Private entry. "
                                        "Daily/weekly/monthly. Call/text 347-578-4191.")
        self.assertEqual(x["phones"], ["347-578-4191"])
        self.assertEqual(x["texts"], ["347-578-4191"])          # the ad's own words: "Call/text"
        self.assertEqual((x["id"], x["type"], x["basement"], x["furnishing"]), ("1A100_907:0", "Apartment", True, "furnished"))
        self.assertEqual((x["bedrooms"], x["baths"], x["location"]), ("1", "1", "Albert Area"))
        self.assertNotIn("contact_note", x)

    def test_a_number_the_ad_does_not_say_to_text_gets_no_text_link(self):
        x = self.row(("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7),
                     ("Niceroom.Parking.", 264, 300.7), ("Privateentry.Call347-578-4191anytime.", 264, 307.5))
        self.assertEqual(x["comments"], "Nice room. Parking. Private entry. Call 347-578-4191 anytime.")
        self.assertEqual(x["phones"], ["347-578-4191"])
        self.assertNotIn("texts", x)

    def test_a_number_the_ad_says_not_to_text_gets_no_text_link(self):
        """ "No calls/text 347-..." refuses both; "No calls. Text 347-..." asks for the text."""
        start = (("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7), ("Niceroom.Parking.", 264, 300.7))
        for line in ("Privateentry.Nocalls/text347-578-4191.", "Privateentry.Nocallsortext347-578-4191.", "Privateentry.No/text347-578-4191.",
                     "Privateentry.Don't/text347-578-4191.", "Privateentry.NO-TEXT:347-578-4191."):
            x = self.row(*start, (line, 264, 307.5))
            self.assertEqual(x["phones"], ["347-578-4191"], line)
            self.assertNotIn("texts", x, line)
        for line in ("Privateentry.Nocalls.Text347-578-4191.", "Privateentry.Nocalls,text347-578-4191.", "Privateentry.Call/text347-578-4191."):
            self.assertEqual(self.row(*start, (line, 264, 307.5))["texts"], ["347-578-4191"], line)

    def test_call_or_text_run_together_is_read_and_stays_in_the_text(self):
        """ "Callortext347-..." has no mark before "text" to read it by, and the sentence was cut from the description as
        a display ad's "CALL OR TEXT" that had bled in. The words are read back from the description as it is printed."""
        start = (("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7), ("Niceroom.Parking.", 264, 300.7))
        for line, says in (("Privateentry.Callortext347-578-4191.", "Private entry. Call or text 347-578-4191."),
                           ("Privateentry.Pleasetext347-578-4191.", "Private entry. Please text 347-578-4191."),
                           ("Privateentry.Text/call347-578-4191.", "Private entry. Text/call 347-578-4191."),
                           ("Privateentry.Textorcall347-578-4191.", "Private entry. Text or call 347-578-4191."),
                           ("Privateentry.Call/txt347-578-4191.", "Private entry. Call/txt 347-578-4191."),
                           ("Pets:no.Text347-578-4191.", "Pets: no. Text 347-578-4191."),
                           ("Smoking?No.Text347-578-4191.", "Smoking? No. Text 347-578-4191.")):
            x = self.row(*start, (line, 264, 307.5))
            self.assertEqual((x["phones"], x.get("texts")), (["347-578-4191"], ["347-578-4191"]), line)
            self.assertEqual(x["comments"], "Nice room. Parking. " + says, line)
        # a refusal run together is still a refusal, whether or not its words come apart
        for line in ("Privateentry.Donottext347-578-4191.", "Privateentry.Nevertext347-578-4191.", "Privateentry.Pleasedonottext347-578-4191.",
                     "Privateentry.Notext347-578-4191.", "Privateentry.Nocallsortext347-578-4191.", "Privateentry.NoWhatsApp347-578-4191.",
                     "Privateentry.WhatsApp347-578-4191."):               # for WhatsApp: not (yet) a number to text, see said_to_text
            x = self.row(*start, (line, 264, 307.5))
            self.assertEqual(x["phones"], ["347-578-4191"], line)
            self.assertNotIn("texts", x, line)
        # the words stand on the line before the number's
        x = self.row(*start, ("Privateentry.Callor", 264, 307.5), ("text347-578-4191.", 264, 314.3))
        self.assertEqual(x.get("texts"), ["347-578-4191"])
        x = self.row(*start, ("Privateentry.Donot", 264, 307.5), ("text347-578-4191.", 264, 314.3))
        self.assertNotIn("texts", x)                              # "Do not" / "text 347-...": read line by line this was a number to text

    def test_an_ads_own_call_or_text_is_not_a_display_ad_that_bled_in(self):
        self.assertEqual(P.clean_comment("Nice room. Call or text after 5. Parking."), "Nice room. Call or text after 5. Parking.")
        self.assertEqual(P.clean_comment("Nice room. call or text."), "Nice room. call or text.")
        # the banner prints it in capitals, and that is still cut
        self.assertEqual(P.clean_comment("KITCHENETTE. PRIVATE ENTRANCE. LINEN, TOWELS, ETC. CALL OR TEXT: 732-267-3594"),
                         "KITCHENETTE. PRIVATE ENTRANCE. LINEN, TOWELS, ETC.")
        self.assertEqual(P.clean_comment("Nice room. Visit us@washingtonsquareapt.com"), "Nice room.")
        self.assertEqual(P.clean_comment("Nice room. luxury living at Washington Square"), "Nice room.")

    def test_a_seven_digit_number_in_running_text(self):
        x = self.row(("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7),
                     ("Privateentry.Text905-0200.", 264, 307.5))
        self.assertEqual(x["comments"], "Private entry. Text 905-0200.")
        self.assertEqual((x["phones"], x["texts"]), (["732-905-0200"], ["732-905-0200"]))

    def test_a_telephone_cells_number_with_the_first_word_glued_on_adds_nothing(self):
        """The usual row: the number opens the word, and the glued word is already in the comments."""
        x = self.row(("11HH74_1053:18", 84, 509.4), ("5", 100, 509.4), ("2½", 114, 509.3), ("HarmonyHillsJksn", 134, 514.4),
                     ("646-379-04871-family", 322, 511.5), ("1-family", 385, 511.7), ("beautiful", 413, 511.7))
        self.assertEqual(x["comments"], "1-family beautiful")
        self.assertNotIn("texts", x)
        x = self.row(("11HH74_1053:18", 84, 509.4), ("5", 100, 509.4), ("2", 114, 509.3), ("Jackson", 134, 514.4),
                     ("347-414-0343Textonlyplease", 322, 511.5), ("Textonlyplease.", 385, 511.7), ("Andrewmodel.", 440, 511.7))
        self.assertEqual((x["phones"], x["comments"]), (["347-414-0343"], "Text only please. Andrew model."))
        self.assertNotIn("texts", x)

    def test_the_rent_cells_word_before_a_number_is_not_the_ads_text(self):
        """"FREE732-814-4648" starts in the rent cell: FREE is the rent, and the entry is an ad (owner)."""
        self.assertIsNone(self.row(
            ("A998_718:3", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Raintree", 158, 300.7),
            ("FREE732-814-4648", 221, 300.7), ("Hachnosas", 316, 300.7), ("Orchim", 358, 300.7), ("Eishel", 388, 300.7)))
        x = self.row(("1A1_9:3", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Raintree", 158, 300.7),
                     ("NEG732-814-4648", 221, 300.7), ("Nice", 388, 300.7), ("place.", 410, 300.7))
        self.assertEqual((x["phones"], x["comments"]), (["732-814-4648"], "Nice place."))


@unittest.skipUnless(os.environ.get("RENTAL_PDF"), "set RENTAL_PDF to check a real PDF")
class RealPdf(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.date, cls.rows = P.parse(os.environ["RENTAL_PDF"])

    def test_every_listing_has_a_phone_a_type_and_bedrooms(self):
        self.assertGreater(len(self.rows), 200)
        for x in self.rows:
            self.assertTrue(x["phones"], x["id"])
            self.assertNotEqual(x["type"], "Other", x["id"])
            self.assertTrue(x["bedrooms"], x["id"])

    def test_ids_are_unique(self):
        ids = [x["id"] for x in self.rows]
        self.assertEqual(len(ids), len(set(ids)))

    def test_the_fonts_and_drawings_were_read(self):
        apartments = [x for x in self.rows if x["type"] == "Apartment"]
        self.assertGreaterEqual(sum("basement" in x for x in apartments), 0.9 * len(apartments))      # skinny A or bold A
        self.assertGreaterEqual(sum(bool(x.get("furnishing")) for x in self.rows), 0.9 * len(self.rows))
        self.assertGreater(sum(bool(x.get("texts")) for x in self.rows), 0.3 * len(self.rows))        # numbers in italics
        self.assertTrue(any(x.get("contact_note") for x in self.rows))
        ids = {x["id"] for x in self.rows}
        for x in self.rows:
            self.assertLessEqual(set(x.get("texts", [])), set(x["phones"]), x["id"])
            self.assertLessEqual(len(x.get("contact_note", "")), P.NOTE_MAX, x["id"])
            self.assertFalse([k for k in x if "hud" in k.lower()], x["id"])                           # the HUD column is not read
            self.assertFalse(set(x.get("id_was", [])) & ids, x["id"])                                 # an old id is nobody else's id
            if x.get("bedrooms_max"):
                self.assertGreater(x["bedrooms_max"], x["bedrooms_num"], x["id"])


class TypeFromDescription(unittest.TestCase):
    """Owner 2026-11-26: a listing whose code was not read but that opens "Private room" is a room."""

    def test_only_a_description_that_opens_with_room_counts(self):
        for text in ["Private room. Fully furnished house working/learning guys.", "Furnished room in a house.", "Rooms available."]:
            self.assertEqual(P.type_from_description(text), "Room", text)
        for text in ["Beautiful apartment with a private room for guests.", "3 bedrooms, large dining room.", ""]:
            self.assertEqual(P.type_from_description(text), "Other", text)


class CodeWithoutUnderscore(unittest.TestCase):
    """Nov. 25 list: "RCF916:9" (Ridge Area) has the R but no underscore, so it came out with no code and no type."""

    def test_real_row(self):
        x = P.parse_row(words(("RCF916:9", 85.4, 315), ("1", 100.3, 315), ("1", 119.0, 315), ("Ridgearea", 153.2, 320),
                              ("$850", 224, 320), ("347-545-2245", 325, 320), ("Privateroom.", 390, 318)), 8, 11)
        self.assertEqual(x["id"], "RCF916:9")
        self.assertEqual(x["type"], "Room")
        self.assertEqual((x["bedrooms"], x["baths"]), ("1", "1"))


class Dec2Rows(unittest.TestCase):
    """Dec. 2, 2026 list: a code printed in pieces, and a code printed twice over itself."""

    def test_glen_avenue_code_in_pieces(self):
        """"1" and "096_902:17" on the first line, the type letters "HH" below: 5 bedrooms, 1½ baths, a House."""
        x = P.parse_row(words(("1", 84.9, 576.5), ("096_902:17", 85.9, 576.5), ("Entire", 403.9, 579.0),
                              ("house", 428.6, 579.0), ("HH", 85.4, 582.2), ("5", 100.3, 582.0), ("1½", 113.7, 582.1),
                              ("347-743-9103", 322.3, 584.3), ("(cid:2)", 228.6, 585.4), ("GlenAvenue", 148.0, 587.6)), 4, 27)
        self.assertEqual(x["id"], "1HH096_902:17")
        self.assertEqual(x["type"], "House")
        self.assertEqual((x["bedrooms"], x["baths"]), ("5", "1½"))
        self.assertEqual(x["location"], "Glen Avenue")

    def test_type_letters_read_before_a_code_without_letters_are_kept(self):
        x = P.parse_row(words(("HH", 85.0, 582.2), ("1096_902:17", 85.9, 576.5), ("5", 100.3, 582.0), ("2", 113.7, 582.1),
                              ("347-743-9103", 322.3, 584.3), ("Ridge", 148.0, 587.6)), 4, 1)
        self.assertEqual(x["type"], "House")

    def test_a_code_printed_twice_over_itself(self):
        x = P.parse_row(words(("H999966__771144::66", 85.4, 153.0), ("3", 98.6, 153.0), ("2", 119.0, 152.9),
                              ("646-251-2759", 322.3, 155.1), ("Fully-furnished", 386.9, 155.3), ("ranch,", 436.4, 155.3),
                              ("Brookwood,Jksn.", 137.2, 158.0)), 8, 1)
        self.assertEqual(x["id"], "H996_714:6")
        self.assertEqual(x["type"], "House")
        self.assertEqual((x["bedrooms"], x["baths"]), ("3", "2"))

    def test_ordinary_codes_are_not_undoubled(self):
        for code in ("11TT75_1054:14", "1HH154_1016:8", "U1166_1035:19", "11HH79_1058:17", "1A076_862:5"):
            self.assertEqual(P._undouble(code), code)


class OwnerTypoCorrections(unittest.TestCase):
    def test_no_contract(self):
        self.assertTrue(P.clean_comment("whole house at a better rate. Internet included. No contact.").endswith("Internet included. No contract."))
        self.assertIn("No contact after 9", P.clean_comment("Nice room. No contact after 9 PM."))


class BrookwoodSpelledOut(unittest.TestCase):
    """Owner 2026-11-26: write Brookwood out; "outside Brookwood" belongs to Brookwood."""

    def test_location_is_spelled_out(self):
        for raw, want in [("Outside Brookwd 1", "Brookwood 1"), ("Brookwd 3", "Brookwood 3"), ("Brookwood 4 Jackson", "Brookwood 4 Jackson"),
                          ("Clearsteam", "Clearstream"), ("Clearstream Rd.", "Clearstream Rd."),       # a misprint in the PDF
                          ("Kennedy/Squankm", "Kennedy / Squankum"), ("Squankum/Monm.", "Squankum / Monmouth"),
                          ("Monmouth Views", "Monmouth Views"), ("Saratogaoffthe70", "Saratoga off the 70"),
                          # Dec. 16, 2026 list ("Kenn." is Kennedy: owner)
                          ("Squankum/Kenn.", "Squankum / Kennedy"), ("W.Kennedy", "W. Kennedy"), ("Harmony Fm./Jackson", "Harmony Farms / Jackson"),
                          ("Harmony Farms Jk", "Harmony Farms Jackson"), ("Shady Ln.off Miller", "Shady Ln. off Miller"),
                          # Dec. 23, 2026 list
                          ("Central/New Cent.", "Central / New Central"), ("Carlton/Central Av.", "Carlton / Central Ave."),
                          ("Robin Estate Jcksn.", "Robin Estate Jackson"), ("Cent.", "Cent.")]:
            self.assertEqual(P.clean_loc(raw)[0], want, raw)


# ---- what the fonts and the drawings say (parse.row_marks), on real rows of the Dec. 16, 2026 list ----
PDF_ROWS = __import__("json").loads((ROOT / "tests" / "fixtures" / "pdf_rows.json").read_text(encoding="utf-8"))["rows"]


class PdfPage:
    """A stand-in for a pdfplumber page holding rows of tests/fixtures/pdf_rows.json (made by tools/pdf_row_fixture.py
    from the real PDF): their words, their characters with fonts, and the page's drawings. The rows are stacked one
    under the other from y = 100, each as high as it was, so rows of different pages can share a page."""

    def __init__(self, *names):
        self.cells, self.chars, self.rects, self.curves, self._words = [], [], [], [], []
        top = 100.0
        for name in names:
            row = PDF_ROWS[name]
            dy = top - row["band"][0]
            self.cells.append((top, row["band"][1] + dy))
            for text, x0, x1, t, b in row["words"]:
                self._words.append({"text": text, "x0": x0, "x1": x1, "top": t + dy, "bottom": b + dy})
            for text, font, size, x0, x1, t, b in row["chars"]:
                self.chars.append({"text": text, "fontname": font, "size": size, "x0": x0, "x1": x1, "top": t + dy, "bottom": b + dy})
            for x0, x1, t, b, fill, colour in row["rects"]:
                self.rects.append({"x0": x0, "x1": x1, "top": t + dy, "bottom": b + dy, "fill": fill, "non_stroking_color": colour})
            for x0, x1, t, b, fill, colour, pts in row["curves"]:
                self.curves.append({"x0": x0, "x1": x1, "top": t + dy, "bottom": b + dy, "fill": fill, "non_stroking_color": colour,
                                    "pts": [(x, y + dy) for x, y in pts]})
            top = self.cells[-1][1] + 4

    def extract_words(self, keep_blank_chars=False, use_text_flow=False):
        return list(self._words)


def listings_of(*names):
    """The rows as the parser makes them into listings, by the same path as a real page; and what it warned about."""
    del P.ODD[:]
    del P.SKIPPED[:]
    page = PdfPage(*names)
    return P._parse_page_by_cells(page, page.cells, 1), list(P.ODD)


def listing_of(name):
    got, odd = listings_of(name)
    assert len(got) == 1 and not odd, (name, got, odd)
    return got[0]


class WhatTheFontsSay(unittest.TestCase):
    """The paper prints these facts as type and drawings, not as words (its legend is at the top of page 1). Each row
    was looked at in the PDF itself; the values here are what the page shows."""

    def test_a_skinny_a_is_a_basement_apartment_and_a_bold_a_is_not(self):
        self.assertIs(listing_of("two_or_three")["basement"], True)
        self.assertIs(listing_of("split_box")["basement"], True)
        self.assertIs(listing_of("bold_a_light_box")["basement"], False)
        for name in ("plain_house", "extension", "room_light_box"):             # only an apartment is one or the other
            self.assertNotIn("basement", listing_of(name), name)

    def test_the_grey_box_behind_the_type_letter_is_the_furnished_mark(self):
        want = {"plain_house": ("unfurnished", False), "bold_a_light_box": ("furnished", True),
                "split_box": ("optional", True),                                # half light, half dark: "furnished/unfurnished"
                "room_light_box": ("furnished", True),                          # its words never say furnished: the box does
                "option_to_be_furnished": ("unfurnished", True),                # a dark box, but the ad says it can be
                "not_furnished_code_in_pieces": ("unfurnished", False)}         # "(not furnished)" is not furnished
        for name, (box, furnished) in want.items():
            x = listing_of(name)
            self.assertEqual((x["furnishing"], x["furnished"]), (box, furnished), name)

    def test_a_number_in_italics_takes_texts(self):
        x = listing_of("plain_house")
        self.assertEqual(x["texts"], x["phones"])
        x = listing_of("four_plus")
        self.assertEqual(x["texts"], ["323-500-3755", "323-997-0970"])
        x = listing_of("extension")                                             # two numbers, only the first in italics
        self.assertEqual((x["phones"], x["texts"]), (["732-364-1850", "732-272-5214"], ["732-364-1850"]))
        for name in ("no_italics_no_note", "call_only", "room_light_box", "baths_two_and_two_halves"):
            self.assertNotIn("texts", listing_of(name), name)

    def test_the_note_printed_under_the_number(self):
        want = {"plain_house": "Call or text", "two_or_three": "Text only", "no_calls": "No calls", "call_only": "Call only",
                "text_or_whatsapp": "Text or WhatsApp", "extension": "Extension 102", "split_box": "Prefer text",
                "room_light_box": "No text"}
        for name, note in want.items():
            x = listing_of(name)
            self.assertEqual(x["contact_note"], note, name)
            self.assertTrue(x["phones"], name)                                  # the note never costs the listing its number
            for field in ("comments", "location"):                              # and is not read as part of the ad or the place
                self.assertNotIn(note.split()[0].lower() + " " + note.split()[-1].lower(), x[field].lower(), name)
        for name in ("no_italics_no_note", "four_plus", "two_over_three"):
            self.assertNotIn("contact_note", listing_of(name), name)

    def test_only_the_note_is_the_note(self):
        x = listing_of("description_in_the_phone_cell")         # an ad's text set across the Telephone cell is not a note
        self.assertNotIn("contact_note", x)
        self.assertTrue(x["comments"].startswith("Fully private upgraded Choson/Kallah suite"))
        self.assertEqual((x["phones"], x["texts"], x["basement"], x["furnishing"]), (["216-903-0365"], ["216-903-0365"], True, "furnished"))
        x = listing_of("stray_letter_by_the_note")              # a stray "l" of the description beside "Prefer text"
        self.assertEqual(x["contact_note"], "Prefer text")

    def test_a_code_read_without_its_type_letters_takes_the_type_from_the_big_letter(self):
        page = PdfPage("room_light_box")
        marks = P.row_marks(page, page.cells)[0]
        self.assertEqual((marks["letter"], marks["code"]), ("R", "1172_1049:4"))
        ws = [dict(w, text="1172_1049:4") if w["text"] == "1R172_1049:4" else w for w in page.extract_words()]
        self.assertNotEqual(ws, page.extract_words())
        self.assertEqual(P.parse_row(ws, 2, 0)["type"], "Other")                # the words alone cannot say
        self.assertEqual(P.parse_row(ws, 2, 0, marks)["type"], "Room")

    def test_a_bedrooms_cell_that_is_more_than_one_figure(self):
        x = listing_of("two_or_three")                          # "2 or 3" in small type, which ran into the code and the baths
        self.assertEqual((x["bedrooms"], x["bedrooms_num"], x["bedrooms_max"], x["baths"]), ("2–3", 2, 3, "2½"))
        x = listing_of("two_over_three")                        # a 2 over a 3: was 2 bedrooms, 3 baths
        self.assertEqual((x["bedrooms"], x["bedrooms_num"], x["bedrooms_max"], x["baths"]), ("2–3", 2, 3, "1½"))
        x = listing_of("four_or_five")                          # was 4 bedrooms, 5 baths
        self.assertEqual((x["bedrooms"], x["bedrooms_num"], x["bedrooms_max"], x["baths"]), ("4–5", 4, 5, "4"))
        x = listing_of("four_plus")
        self.assertEqual((x["bedrooms"], x["bedrooms_num"], x["baths"]), ("4+", 4, "2"))
        self.assertNotIn("bedrooms_max", x)
        x = listing_of("two_plus_den")
        self.assertEqual((x["bedrooms"], x["bedrooms_num"], x["baths"], x["den"]), ("2+", 2, "2", True))
        x = listing_of("plain_house")
        self.assertEqual((x["bedrooms"], x["bedrooms_num"], x["baths"]), ("3", 3, "1½"))
        for key in ("bedrooms_max", "den", "half_baths", "id_was"):
            self.assertNotIn(key, x)

    def test_the_code_keeps_its_own_last_number_and_remembers_the_id_it_had(self):
        x = listing_of("two_or_three")                          # "..._1059:5" then the small "2" of "2 or 3": was read ":52"
        self.assertEqual((x["id"], x["id_was"]), ("U1AA179_1059:5", ["U1AA179_1059:52"]))
        for name, code in (("two_over_three", "U1AA179_1059:9"), ("four_or_five", "1H131_977:15"), ("plain_house", "11HH69_1041:16"),
                           ("not_furnished_code_in_pieces", "1HH096_902:17"), ("two_plus_den", "U1HH162_1028:19")):
            x = listing_of(name)
            self.assertEqual(x["id"], code)                     # every other ad keeps the id it has always had
            self.assertNotIn("id_was", x, name)

    def test_without_the_fonts_a_row_is_still_a_listing(self):
        page = PdfPage("two_or_three")
        x = P.parse_row(page.extract_words(), 6, 0)
        self.assertEqual((x["type"], x["phones"], x["location"]), ("Apartment", ["732-687-6033"], "Raintree / Alamitos"))
        for key in ("basement", "texts", "contact_note", "furnishing", "id_was"):
            self.assertNotIn(key, x)

    def test_a_bath_count_drawn_as_shapes(self):
        # "3 2/2" is 3 baths and 2 half baths; the paper draws the fraction, and sometimes the 3 as well, as shapes
        for name, full in (("baths_all_drawn", "3"), ("baths_fraction_drawn", "3"), ("baths_two_and_two_halves", "2")):
            x = listing_of(name)
            self.assertEqual((x["baths"], x["half_baths"], x["bedrooms"]), (full, 2, "5"), name)

    def test_a_drawing_nobody_has_named_is_a_warning_never_a_guess(self):
        row = PDF_ROWS["baths_fraction_drawn"]
        kept = [list(c) for c in row["curves"]]
        try:
            small = next(c for c in row["curves"] if len(c[6]) == 22)           # a small 2 of the fraction: bend one corner
            small[6] = [[x + (0.6 if n == 5 else 0), y] for n, (x, y) in enumerate(small[6])]
            got, odd = listings_of("baths_fraction_drawn")
        finally:
            row["curves"] = kept
        self.assertEqual((got[0]["baths"], got[0].get("half_baths")), ("3", None))      # the typed 3, and no half baths made up
        self.assertEqual(len(odd), 1)
        self.assertIn("the baths cell is drawn in shapes", odd[0][1])
        self.assertIn("U11TT73_1050:16", odd[0][1])                                     # the warning names the ad

    def test_an_ad_banner_with_a_drawing_is_left_out_without_a_warning(self):
        got, odd = listings_of("banner_with_a_drawing")
        self.assertEqual((got, odd), ([], []))
        self.assertEqual(len(P.SKIPPED), 1)

    def test_rows_on_one_page_each_keep_their_own_marks(self):
        names = ["bold_a_light_box", "banner_with_a_drawing", "two_or_three", "baths_all_drawn", "call_only", "split_box"]
        together, odd = listings_of(*names)
        self.assertEqual(odd, [])
        alone = [listing_of(n) for n in names if n != "banner_with_a_drawing"]
        strip = lambda x: {k: v for k, v in x.items() if k != "id" or not v.startswith("p1r")}
        self.assertEqual([strip(x) for x in together], [strip(x) for x in alone])

    def test_no_listing_says_anything_about_hud(self):
        # the "Can accept HUD?" column is deliberately not read (the old flag was wrong for most rows): no field at all
        for name in PDF_ROWS:
            for x in listings_of(name)[0]:
                self.assertFalse([k for k in x if "hud" in k.lower()], name)
        week = __import__("json").loads((ROOT / "tests" / "fixtures" / "week.json").read_text(encoding="utf-8"))
        self.assertFalse([k for x in week["listings"] for k in x if "hud" in k.lower()])

    def test_a_page_whose_fonts_cannot_be_read_still_gives_its_listings(self):
        del P.ODD[:]
        ws = words(("11TT73_1051:9", 85, 118), ("4", 100, 118), ("3½", 114, 118), ("Jackson21", 152, 124),
                   ("3600", 223, 118), ("248-416-6792", 322, 118))
        got = P._parse_page_by_cells(FakePage(ws, []), [(116.2, 132.4)], 3)     # FakePage has no characters at all
        self.assertEqual([(x["location"], x["phones"]) for x in got], [("Jackson 21", ["248-416-6792"])])
        self.assertEqual(len(P.ODD), 1)
        self.assertEqual(P.ODD[0][0], 3)
        self.assertIn("fonts could not be read", P.ODD[0][1])


class CharLines(unittest.TestCase):
    def ch(self, text, x0, font="BHJCED+ArialNarrow-Bold", size=8.9, top=100.0):
        return {"text": text, "x0": x0, "x1": x0 + 4.0, "top": top, "fontname": font, "size": size}

    def test_letters_that_touch_are_one_piece_and_a_space_splits_them(self):
        line = [self.ch("N", 322), self.ch("o", 326), self.ch("t", 332.5), self.ch("x", 336.5)]      # a gap of 2.5: a space
        self.assertEqual([[t["text"] for t in ln] for ln in P._char_lines(line)], [["No", "tx"]])

    def test_another_font_is_another_piece_even_with_no_space(self):
        line = [self.ch("t", 322), self.ch("x", 326), self.ch("l", 330, font="BHJCDA+ArialNarrow")]
        got = P._char_lines(line)[0]
        self.assertEqual([(t["text"], t["family"]) for t in got], [("tx", "arialnarrowbold"), ("l", "arialnarrow")])

    def test_italics_are_the_same_family_and_a_piece_is_italic_only_if_all_of_it_is(self):
        it = "BHJCGF+ArialNarrow-BoldItalic"
        whole = P._char_lines([self.ch("7", 322, font=it), self.ch("3", 326, font=it)])[0]
        mixed = P._char_lines([self.ch("7", 322, font=it), self.ch("3", 326)])[0]
        self.assertEqual([(t["text"], t["italic"]) for t in whole], [("73", True)])
        self.assertEqual([(t["text"], t["italic"]) for t in mixed], [("73", False)])

    def test_lines_are_kept_apart(self):
        got = P._char_lines([self.ch("b", 322, top=108.0), self.ch("a", 322, top=100.0)])
        self.assertEqual([[t["text"] for t in ln] for ln in got], [["a"], ["b"]])


class ContactNotes(unittest.TestCase):
    def test_every_note_of_the_dec_16_and_dec_23_lists(self):
        for raw, want in (("Call or text", "Call or text"), ("Prefer text", "Prefer text"), ("TXT/WHATSP", "Text or WhatsApp"),
                          ("TXT/WHTSAP", "Text or WhatsApp"), ("Text/Voicemail", "Text or voicemail"), ("TEXT ONLY", "Text only"),
                          ("Text ONLY", "Text only"), ("No text", "No text"), ("x102", "Extension 102"), ("No calls", "No calls"),
                          ("Extension 1", "Extension 1"), ("EXTENSION 0", "Extension 0"), ("CALL ONLY", "Call only"),
                          ("WA/TXT", "WhatsApp or text"), ("Call~Leave ms", "Call, leave message"),
                          ("TXT, LV. MSG", "Text, leave message")):
            self.assertEqual(P.tidy_contact_note(raw), want, raw)

    def test_spacing_and_empty(self):
        self.assertEqual(P.tidy_contact_note("  Prefer   text. "), "Prefer text")
        self.assertEqual(P.tidy_contact_note("Extension1"), "Extension 1")
        self.assertEqual(P.tidy_contact_note("ext. 12"), "Extension 12")
        self.assertEqual(P.tidy_contact_note(""), "")
        self.assertEqual(P.tidy_contact_note(None), "")


class BedroomsCell(unittest.TestCase):
    def test_what_the_cell_can_hold(self):
        R = P.read_bedrooms
        self.assertEqual(R(["3"]), ("3", 3, None, False))
        self.assertEqual(R(["10"]), ("10", 10, None, False))
        self.assertEqual(R(["3", "+"]), ("3+", 3, None, False))
        self.assertEqual(R(["3+"]), ("3+", 3, None, False))
        self.assertEqual(R(["2", "or", "3"]), ("2–3", 2, 3, False))
        self.assertEqual(R(["2", "3"]), ("2–3", 2, 3, False))                  # stacked: a 2 over a 3
        self.assertEqual(R(["4", "OR", "5"]), ("4–5", 4, 5, False))
        self.assertEqual(R(["2+", "DEN"]), ("2+", 2, None, True))
        self.assertEqual(R(["2", "+", "den"]), ("2+", 2, None, True))

    def test_what_it_will_not_guess(self):
        for cell in (["3", "2"], ["3", "or", "3"], ["studio"], ["3", "bd", "x"], ["123"], []):
            self.assertIsNone(P.read_bedrooms(cell), cell)


class TrueCode(unittest.TestCase):
    def test_only_a_glued_one_digit_index_is_put_right(self):
        self.assertEqual(P.true_code("U1AA179_1059:52", "U1179_1059:5"), "U1AA179_1059:5")
        self.assertEqual(P.true_code("1A113_932:15", "1113_932:1"), "1A113_932:1")

    def test_everything_else_keeps_its_code(self):
        for code, printed in (("U1AA179_1059:9", "U1179_1059:9"), ("11HH69_1041:16", "1169_1041:16"),
                              ("1HH096_902:17", ""), ("1HH096_902:17", None), ("", "U1179_1059:5"), ("p3r7", "1113_932:1"),
                              ("1A113_932:15", "1113_933:1"),                    # another batch: not the same ad's code
                              ("1A113_932:15", "1113_932:5"),                    # not a figure glued on the end
                              ("1A113_932:1", "1113_932:15")):                   # never made longer
            self.assertEqual(P.true_code(code, printed), code, (code, printed))


class SaysFurnished(unittest.TestCase):
    def test_wholly_partly_or_as_an_option(self):
        for text in ("Furnished ground floor Choson/Kallah apartment.", "Partly furnished. Huge backyard.",
                     "Option to be furnished.", "Small newer furnished/unfurnished. Full kitchen.", "Partially l furnished. Sunroom.",
                     "Fully-furnished ranch", "Unfurnished, can be furnished.", "With new furnishings."):
            self.assertTrue(P.says_furnished(text), text)

    def test_not_furnished(self):
        for text in ("Entire house (not furnished), New bathroom & kitchen", "Unfurnished basement.", "Non-furnished room.",
                     "Un-furnished.", "No furniture.", "", None):
            self.assertFalse(P.says_furnished(text), text)


class DrawnBaths(unittest.TestCase):
    """read_drawn_baths on shapes built from the saved outlines (data/drawn_digits.json), put where the paper puts them."""

    def shape(self, outline, x0, top, w, h, **more):
        return dict({"x0": x0, "x1": x0 + w, "top": top, "bottom": top + h, "fill": True,
                     "pts": [(x0 + px * w, top + py * h) for px, py in outline]}, **more)

    def fraction(self, over="2", under="2", dx=0.0, dy=0.0):
        d = P.drawn_digits()
        return [self.shape(d["slash"], 123.3 + dx, 319.1 + dy, 6.4, 11.6),
                self.shape(d["small"][over], 121.6 + dx, 319.1 + dy, 3.8, 5.7),
                self.shape(d["small"][under], 127.7 + dx, 324.9 + dy, 3.8, 5.7)]

    def big(self, digit):
        return self.shape(P.drawn_digits()["big"][digit], 114.2, 319.3, 6.1, 11.3)

    def test_the_saved_outlines(self):
        d = P.drawn_digits()
        self.assertEqual((sorted(d["big"]), sorted(d["small"]), len(d["slash"])), (["2", "3"], ["2"], 5))

    def test_a_figure_and_two_halves(self):
        self.assertEqual(P.read_drawn_baths([self.big("3")] + self.fraction()), ("3", 2))
        self.assertEqual(P.read_drawn_baths([self.big("2")] + self.fraction()), ("2", 2))
        self.assertEqual(P.read_drawn_baths(self.fraction(), "3"), ("3", 2))              # the 3 typed, the fraction drawn
        self.assertEqual(P.read_drawn_baths(self.fraction(dx=1.5, dy=40.0), "4"), ("4", 2))       # the same drawing, pasted elsewhere
        self.assertEqual(P.read_drawn_baths(self.fraction() + self.fraction(), "3"), None)        # two slashes: not one fraction
        twice = self.fraction()
        self.assertEqual(P.read_drawn_baths(twice + [dict(twice[2])], "3"), ("3", 2))             # a figure drawn twice over itself

    def test_a_drawn_figure_alone(self):
        self.assertEqual(P.read_drawn_baths([self.big("3")]), ("3", 0))

    def test_never_a_guess(self):
        d = P.drawn_digits()
        frac = self.fraction()
        self.assertIsNone(P.read_drawn_baths(frac))                                       # halves, but no figure before them
        self.assertIsNone(P.read_drawn_baths(frac, "3½"))                                 # a typed half as well: not a form we know
        self.assertIsNone(P.read_drawn_baths([self.big("3")] + frac, "3"))                # typed and drawn figures both
        self.assertIsNone(P.read_drawn_baths([self.big("3"), self.big("2")] + frac))      # two different figures
        self.assertIsNone(P.read_drawn_baths(frac[:2], "3"))                              # a figure over the slash, none under it
        both_under = [frac[0], dict(frac[2]), frac[2]]
        self.assertIsNone(P.read_drawn_baths(both_under, "3"))                            # nothing over the slash
        blob = self.shape([(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)], 121.6, 319.1, 3.8, 5.7)      # a square is not a 2
        self.assertIsNone(P.read_drawn_baths([frac[0], blob, frac[2]], "3"))
        bent = dict(frac[1], pts=[(x + (0.5 if n == 4 else 0), y) for n, (x, y) in enumerate(frac[1]["pts"])])
        self.assertIsNone(P.read_drawn_baths([frac[0], bent, frac[2]], "3"))              # the right number of points, another shape
        self.assertEqual(len(d["small"]["2"]), 22)


class ReviewOfDec23(unittest.TestCase):
    """What an independent review of the fonts-and-drawings change found (2026-12-23). Each real row was looked at in the
    PDF itself; the made-up variants change one thing in a real row."""

    def changed(self, name, change):
        """The listing of a real row with its characters changed by `change(chars)` (a new list), and the warnings."""
        row, kept = PDF_ROWS[name], PDF_ROWS[name]["chars"]
        try:
            row["chars"] = change([list(c) for c in kept])
            return listings_of(name)
        finally:
            row["chars"] = kept

    # ---- the We-pay cell ----
    def test_hoa_in_the_we_pay_cell_is_not_heat(self):
        x = listing_of("stray_letter_by_the_note")              # the Fairways house: the cell prints the word HOA
        self.assertEqual((x["landlord_pays"], x["utilities_included"], x["landlord_pays_also"]), ("", [], ["HOA"]))
        for name in ("two_over_three", "bold_a_light_box", "room_light_box"):       # the legend's four letters, as before
            x = listing_of(name)
            self.assertEqual((x["landlord_pays"], x["utilities_included"]), ("GEWH", ["Gas", "Electric", "Water", "Heat"]), name)
            self.assertNotIn("landlord_pays_also", x, name)

    def test_the_we_pay_cell_is_letters_only_when_it_holds_nothing_else(self):
        for raw, want in (("GEWH", ("GEWH", [], "")), ("W", ("W", [], "")), ("E", ("E", [], "")), ("G/E", ("GE", [], "")),
                          ("GGEEWWHH", ("GEWH", [], "")),                     # printed twice over itself
                          ("HOA", ("", ["HOA"], "")), ("", ("", [], "")),
                          ("WIFI", ("", [], "WIFI")), ("CABLE", ("", [], "CABLE")),       # a word nobody has named: not W, not E
                          ("216-903-0365", ("", [], "")), ("Parking.", ("", [], ""))):    # another cell's text running across
            self.assertEqual(P.read_wepay(raw), want, raw)

    def test_a_word_nobody_has_named_is_a_warning_and_is_not_shown(self):
        row, kept = PDF_ROWS["stray_letter_by_the_note"], PDF_ROWS["stray_letter_by_the_note"]["words"]
        try:
            row["words"] = [["CABLE"] + list(w[1:]) if w[0] == "HOA" else w for w in kept]
            got, odd = listings_of("stray_letter_by_the_note")
        finally:
            row["words"] = kept
        self.assertEqual((got[0]["landlord_pays"], got[0]["utilities_included"]), ("", []))
        self.assertNotIn("landlord_pays_also", got[0])
        self.assertEqual(len(odd), 1)
        self.assertIn("We-pay cell says 'CABLE'", odd[0][1])
        self.assertIn("11HH79_1058:18", odd[0][1])

    # ---- "St. area" ----
    def test_area_after_a_full_stop_keeps_its_space(self):
        for raw, want in (("SpruceSt.area", "Spruce St. Area"), ("GlenAve.area", "Glen Ave. Area"), ("JamesSt.area", "James St. Area"),
                          ("WilliamsSt.area", "Williams St. Area"), ("ColumbusSo.area", "Columbus So. Area"),
                          ("Ridgearea", "Ridge Area"), ("Glen Area", "Glen Area")):
            self.assertEqual(P.clean_loc(raw)[0], want, raw)
        x = listing_of("street_area")                           # Dec. 23, 2026, page 7: the paper prints "Williams St. area"
        self.assertEqual(x["location"], "Williams St. Area")
        self.assertTrue(x["comments"].endswith("Long-term discount available."), x["comments"])

    # ---- the note and the number it was printed with ----
    def test_a_note_on_a_numbers_own_line_belongs_to_that_number(self):
        x = listing_of("extension")                             # "364-1850 x102" in italics over "732-272-5214"
        self.assertEqual((x["phones"], x["texts"], x["contact_note"], x["contact_note_for"]),
                         (["732-364-1850", "732-272-5214"], ["732-364-1850"], "Extension 102", "732-364-1850"))
        for name in ("two_or_three", "plain_house", "stray_letter_by_the_note", "street_area"):   # one number: nothing to tell apart
            self.assertNotIn("contact_note_for", listing_of(name), name)

    def test_a_note_under_two_numbers_is_about_them_both(self):
        def under(chars):                                       # the same "x102", moved to a line of its own under the numbers
            out = []
            for c in chars:
                if c[5] < 270 and c[3] > 360 and c[2] > 5:      # x, 1, 0, 2 after the first number
                    c = c[:3] + [c[3] - 40, c[4] - 40, c[5] + 15, c[6] + 15]
                out.append(c)
            return out
        got, odd = self.changed("extension", under)
        self.assertEqual((got[0]["phones"], got[0]["contact_note"], odd), (["732-364-1850", "732-272-5214"], "Extension 102", []))
        self.assertNotIn("contact_note_for", got[0])

    def with_rows_changed(self, name, words=None, chars=None):
        """The listing of a real row with its words and / or its characters changed (each a function of the list)."""
        row, kept = PDF_ROWS[name], (PDF_ROWS[name]["words"], PDF_ROWS[name]["chars"])
        try:
            if words:
                row["words"] = words([list(w) for w in kept[0]])
            if chars:
                row["chars"] = chars([list(c) for c in kept[1]])
            return listings_of(name)
        finally:
            row["words"], row["chars"] = kept

    def test_a_note_on_a_line_with_two_numbers_is_about_them_both(self):
        def one_line(chars):                                    # "364-1850 905-0200 x102" on the first line, in small type
            first = [c for c in chars if c[3] > 321 and c[2] > 5 and c[5] < 270]
            out, x0 = [c for c in chars if c not in first], 322.0
            for piece in ("364-1850", "905-0200", "x102"):
                for ch in piece:
                    out.append([ch, first[0][1], first[0][2], x0, x0 + 1.5, first[0][5], first[0][6]])
                    x0 += 1.5
                x0 += 2.5
            return out
        page_marks = None
        row, kept = PDF_ROWS["extension"], PDF_ROWS["extension"]["chars"]
        try:
            row["chars"] = one_line([list(c) for c in kept])
            page = PdfPage("extension")
            page_marks = P.row_marks(page, page.cells)[0]
            got, odd = listings_of("extension")
        finally:
            row["chars"] = kept
        self.assertEqual((page_marks["note"], page_marks["note_for"]), ("Extension 102", ""))
        self.assertLessEqual({"732-272-5214", "732-364-1850", "732-905-0200"}, set(page_marks["italic"]))
        self.assertEqual((got[0]["contact_note"], odd), ("Extension 102", []))
        self.assertNotIn("contact_note_for", got[0])

    def test_a_note_beside_the_only_number_needs_no_number_named(self):
        second = lambda item, top: item[top] > 270 and item[top - 2] > 321      # the second number's line in the Telephone cell
        got, odd = self.with_rows_changed("extension", words=lambda ws: [w for w in ws if not second(w, 3)],
                                          chars=lambda cs: [c for c in cs if not second(c, 5)])
        self.assertEqual((got[0]["phones"], got[0]["texts"], got[0]["contact_note"], odd),
                         (["732-364-1850"], ["732-364-1850"], "Extension 102", []))
        self.assertNotIn("contact_note_for", got[0])            # one number: the note is its own, nothing to tell apart

    def test_a_note_is_never_tied_to_a_number_the_listing_does_not_have(self):
        def other_number(words):                                # the words read "364-1851": the fonts still say "364-1850 x102"
            last = max((w for w in words if w[0] == "0" and w[3] < 270 and w[1] > 350 and w[1] < 360), key=lambda w: w[1])
            return [["1"] + w[1:] if w is last else w for w in words]
        got, odd = self.with_rows_changed("extension", words=other_number)
        self.assertEqual((got[0]["phones"], got[0]["contact_note"]), (["732-364-1851", "732-272-5214"], "Extension 102"))
        self.assertNotIn("contact_note_for", got[0])

    def test_a_number_spelled_with_spaces_does_not_stay_in_the_note(self):
        page = PdfPage("two_or_three")
        note_top = max(c["top"] for c in page.chars if c["x0"] > 321 and c["size"] > 5)
        font = next(c["fontname"] for c in page.chars if c["top"] == note_top and c["x0"] > 321)
        page.chars = [c for c in page.chars if not (c["top"] == note_top and c["x0"] > 321)]
        x0 = 322.0
        for piece in ("Text", "848", "555", "9999"):
            for ch in piece:
                page.chars.append({"text": ch, "fontname": font, "size": 7.0, "x0": x0, "x1": x0 + 3.0, "top": note_top, "bottom": note_top + 7})
                x0 += 3.0
            x0 += 2.5
        self.assertEqual(P.row_marks(page, page.cells)[0]["note"], "Text")

    def note_printed(self, *pieces, step=2.0):
        """The note row_marks reads when these pieces stand under the number, in the number's own font."""
        page = PdfPage("two_or_three")
        note_top = max(c["top"] for c in page.chars if c["x0"] > 321 and c["size"] > 5)
        font = next(c["fontname"] for c in page.chars if c["top"] == note_top and c["x0"] > 321)
        page.chars = [c for c in page.chars if not (c["top"] == note_top and c["x0"] > 321)]
        x0 = 322.0
        for piece in pieces:
            for ch in piece:
                page.chars.append({"text": ch, "fontname": font, "size": 7.0, "x0": x0, "x1": x0 + step, "top": note_top, "bottom": note_top + 7})
                x0 += step
            x0 += step
        self.assertLess(x0, 387, pieces)                        # still inside the Telephone cell
        return P.row_marks(page, page.cells)[0]["note"]

    def test_hours_written_with_dots_stay_in_the_note(self):
        """ "NO CALLS 9.30-11.30" lost its hours to the rule for a number spelled another way (seven figures or more
        with dots between), and the page then said the ad takes no calls at all."""
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30-11.30"), "No calls 9.30-11.30")
        self.assertEqual(self.note_printed("NO", "CALLS", "12.30-1.30"), "No calls 12.30-1.30")
        self.assertEqual(self.note_printed("TEXT", "ONLY", "10.30-12.30"), "Text only 10.30-12.30")
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30", "-", "11.30"), "No calls 9.30 - 11.30")
        self.assertEqual(self.note_printed("CALL", "8.30-10.30PM"), "Call 8.30-10.30pm")
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30-11.30."), "No calls 9.30-11.30")         # with the sentence's stop
        # two ranges, one after the other: with only a space between them the hours were lost, and the note said "No calls"
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30-11.30", "2.30-4.30", step=1.5), "No calls 9.30-11.30 2.30-4.30")
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30-11.30", "12.30-1.30", "6.30-8.30", step=1.2), "No calls 9.30-11.30 12.30-1.30 6.30-8.30")
        self.assertEqual(self.note_printed("NO", "CALLS", "10-12", "2-4.30", step=1.5), "No calls 10-12 2-4.30")      # whole hours
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30-11.30", "2", step=1.5), "No calls 9.30-11.30 2")      # half of the next range
        self.assertEqual(self.note_printed("NO", "CALLS", "9.30-11.30", "848", "555", "9999", step=1.5), "No calls")   # hours, then a number: both go
        # a number spelled another way is still no note
        self.assertEqual(self.note_printed("Text", "848", "555", "9999"), "Text")
        self.assertEqual(self.note_printed("Text", "848.555", "9999"), "Text")
        self.assertEqual(self.note_printed("Text", "84.85.55.99.99"), "Text")
        self.assertEqual(self.note_printed("Text", "8485559999"), "Text")

    def test_a_note_too_long_to_be_one_is_a_warning_not_a_silent_loss(self):
        page = PdfPage("two_or_three")
        note_top = max(c["top"] for c in page.chars if c["x0"] > 321 and c["size"] > 5)
        font = next(c["fontname"] for c in page.chars if c["top"] == note_top and c["x0"] > 321)
        page.chars = [c for c in page.chars if not (c["top"] == note_top and c["x0"] > 321)]
        long_note, x0 = "TEXT ONLY NO CALLS ON SHABBOS OR YOM TOV PLS", 322.0
        for word in long_note.split():
            for ch in word:
                page.chars.append({"text": ch, "fontname": font, "size": 5.0, "x0": x0, "x1": x0 + 1.2, "top": note_top, "bottom": note_top + 5})
                x0 += 1.2
            x0 += 1.0
        self.assertLess(x0, 385)                                # still inside the Telephone cell
        marks = P.row_marks(page, page.cells)[0]
        self.assertEqual((marks["note"], marks["note_long"]), ("", long_note))
        del P.ODD[:]
        got = P._parse_page_by_cells(page, page.cells, 6)
        self.assertNotIn("contact_note", got[0])
        self.assertEqual(got[0]["phones"], ["732-687-6033"])
        self.assertEqual(len(P.ODD), 1)
        self.assertIn("too long to be one", P.ODD[0][1])
        self.assertIn("U1AA179_1059:5", P.ODD[0][1])
        self.assertEqual(P.NOTE_MAX, 40)
        self.assertEqual(len("Text or WhatsApp, leave message or voicemail"), 44)      # spelled out it is longer: the limit is on the print
        short = "TXT/WA, LV MSG/VM"
        self.assertLessEqual(len(short), P.NOTE_MAX)

    def test_the_limit_is_on_the_note_as_printed(self):
        page = PdfPage("two_or_three")
        note_top = max(c["top"] for c in page.chars if c["x0"] > 321 and c["size"] > 5)
        font = next(c["fontname"] for c in page.chars if c["top"] == note_top and c["x0"] > 321)
        page.chars = [c for c in page.chars if not (c["top"] == note_top and c["x0"] > 321)]
        x0 = 322.0
        for word in "TXT/WA, LV MSG/VM".split():
            for ch in word:
                page.chars.append({"text": ch, "fontname": font, "size": 6.0, "x0": x0, "x1": x0 + 2.4, "top": note_top, "bottom": note_top + 6})
                x0 += 2.4
            x0 += 2.0
        self.assertEqual(P.row_marks(page, page.cells)[0]["note"], "Text or WhatsApp, leave message or voicemail")

    def test_shorthand_the_lists_have_not_printed_yet(self):
        for raw, want in (("Call 24/7", "Call 24/7"), ("W/A ONLY", "WhatsApp only"), ("W/A or TXT", "WhatsApp or text"),
                          ("Call b/w 9-5", "Call b/w 9-5"), ("LV MS", "Leave message"), ("Lv. ms.", "Leave message"),
                          ("TXT. ONLY", "Text only"), ("TXT MSGS ONLY", "Text messages only"), ("PLS TXT", "Please text"),
                          ("Txt pls.", "Text please"), ("No calls plz", "No calls please"), ("SMS ONLY", "SMS only"),
                          ("Prefer sms", "Prefer SMS"), ("WHATS APP ONLY", "WhatsApp only"), ("Call/txt.", "Call or text"),
                          ("Pls call", "Please call"), ("Leave msgs", "Leave messages"),
                          ("TXTS ONLY", "Texts only"), ("Only txts", "Only texts"), ("TXTING ONLY", "Texting only"),
                          ("PLS DON'T CALL - ONLY TXTS", "Please don't call - only texts"),
                          # a shorthand's full stop with no space after it stood for the space too
                          ("TXT.CANNOT CALL", "Text cannot call"), ("NO TXT.CALL, LEAVE MESSAGE", "No text call, leave message"),
                          ("LV MSG.CALL BACK", "Leave message call back"), ("PLS.TXT", "Please text"), ("PREF.TXT", "Prefer text"),
                          ("LV.MSG", "Leave message"), ("TXTS.ONLY", "Texts only"), ("LV MS.CALL", "Leave message call"),
                          ("PLZ.CALL", "Please call"), ("MSGS.OK", "Messages ok"), ("MSSG.OK", "Message ok"), ("MESG.OK", "Message ok"),
                          ("TXTING.ONLY", "Texting only"), ("MSSGS.OK", "Messages ok"),
                          ("NO CALLS THX", "No calls thanks"), ("NO CALLS TKS", "No calls thanks"), ("NO CALLS THANX", "No calls thanks"),
                          ("No calls thnx.", "No calls thanks"), ("NO CALLS TY", "No calls thank you"), ("THX.TXT ONLY", "Thanks text only"),
                          ("Call 10 a.m.-8 p.m.", "Call 10 a.m.-8 p.m")):
            self.assertEqual(P.tidy_contact_note(raw), want, raw)
        for raw in ("Plus", "Pulse", "Smst", "Txtr", "Tyler", "Thxgiving"):     # only the shorthand itself, as a word
            self.assertEqual(P.tidy_contact_note(raw), raw, raw)
        self.assertNotIn("essage", P.tidy_contact_note("MS. COHEN"))            # "Ms." alone is not "message"

    # ---- phone numbers ----
    def test_an_area_code_in_brackets(self):
        self.assertEqual(P.find_phones("(347)578-4191"), ["347-578-4191"])
        self.assertEqual(P.find_phones("(732)905-0200x12"), ["732-905-0200"])
        self.assertEqual(P.find_phones("(side)905-0200"), ["732-905-0200"])     # brackets round a word: still a local number
        row, kept = PDF_ROWS["ad_text_with_its_number"], PDF_ROWS["ad_text_with_its_number"]["words"]
        try:
            row["words"] = [[w[0].replace("347-578-4191", "(347)578-4191")] + list(w[1:]) for w in kept]
            got, odd = listings_of("ad_text_with_its_number")
        finally:
            row["words"] = kept
        self.assertEqual((got[0]["phones"], got[0]["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))

    # ---- the baths cell ----
    def test_a_location_that_starts_inside_the_baths_cell_is_not_bath_text(self):
        for name, baths in (("four_or_five", "4"), ("description_in_the_phone_cell", "1")):      # the two Reserve ads
            page = PdfPage(name)
            self.assertEqual(P.row_marks(page, page.cells)[0]["baths"], baths, name)
            self.assertEqual(listing_of(name)["baths"], baths, name)
        self.assertEqual(listing_of("four_or_five")["bedrooms"], "4–5")

    def test_a_short_first_word_of_the_location_inside_the_baths_cell_is_not_bath_text(self):
        def north(chars):                                       # "N." where "The" began: it ends inside the baths cell
            out = [c for c in chars if not (c[0] in "The" and 124 <= c[3] < 142 and c[2] > 10 and "Southern" in c[1])]
            font = next(c for c in chars if c[0] == "T" and "Southern" in c[1])
            return out + [["N", font[1], font[2], 124.2, 128.6, font[5], font[6]], [".", font[1], font[2], 128.6, 130.4, font[5], font[6]]]
        row, kept = PDF_ROWS["four_or_five"], PDF_ROWS["four_or_five"]["chars"]
        try:
            row["chars"] = north([list(c) for c in kept])
            self.assertEqual(len(row["chars"]), len(kept) - 1)
            page = PdfPage("four_or_five")
            marks = P.row_marks(page, page.cells)[0]
        finally:
            row["chars"] = kept
        self.assertEqual((marks["baths"], marks["bedrooms"]), ("4", ["4", "or", "5"]))

    def test_an_outlines_file_of_the_wrong_shape_costs_the_drawn_counts_only(self):
        kept = dict(P.drawn_digits())
        usual = listing_of("two_or_three")
        try:
            for bad in ({"big": [], "small": 5, "slash": 7}, {"big": {"3": [1, 2]}, "small": {"2": "x"}, "slash": [[0, 0]]}):
                P._DRAWN.clear()
                P._DRAWN.update(bad)
                got, odd = listings_of("baths_fraction_drawn", "two_or_three")
                self.assertEqual([x["id"] for x in got], ["U11TT73_1050:16", "U1AA179_1059:5"])
                self.assertEqual(got[1], usual, bad)                                # the other row keeps every mark
                self.assertEqual((usual["basement"], usual["texts"], usual["contact_note"]), (True, ["732-687-6033"], "Text only"))
                self.assertEqual((got[0]["furnishing"], got[0]["texts"]), ("unfurnished", ["732-232-8916"]), bad)   # so does the drawn row
                self.assertNotIn("half_baths", got[0], bad)
                self.assertEqual(len(odd), 1, bad)
                self.assertIn("the baths cell is drawn in shapes", odd[0][1])
        finally:
            P._DRAWN.clear()
            P._DRAWN.update(kept)

    # ---- the bedrooms cell's warning ----
    def test_a_bedrooms_cell_that_cannot_be_read_is_a_warning_that_names_the_ad(self):
        def ampersand(chars):                                   # "2 or 3" printed as "2 & 3"
            out = []
            for c in chars:
                if c[2] == 6.0 and 97 <= c[3] < 112:
                    if c[0] == "r":
                        continue
                    c = ["&"] + c[1:]
                out.append(c)
            return out
        got, odd = self.changed("two_or_three", ampersand)
        self.assertEqual(len(odd), 1)
        self.assertIn("the bedrooms cell reads '2 & 3'", odd[0][1])
        self.assertIn("U1AA179_1059:5", odd[0][1])
        self.assertNotIn("bedrooms_max", got[0])                # nothing made up from a cell it could not read

    # ---- spaces the list drops in a description ----
    def test_whatsapp_stays_one_word(self):
        # the rule that puts a space before a capital glued to a small letter ("serious!Need") cut it in two (U1TT176_1055:1)
        for raw, want in (("Brand new. WhatsApp: 732-573-8124", "WhatsApp: 732-573-8124"), ("Call or WhatsApp.Nice", "Call or WhatsApp. Nice"),
                          ("Text/WhatsApp only", "WhatsApp only"), ("WhatsApp", "WhatsApp")):
            self.assertIn(want, P.clean_comment(raw), raw)
            self.assertNotIn("Whats App", P.clean_comment(raw), raw)
        self.assertEqual(P.clean_comment("Message on whatsApp only."), "Message on whatsApp only.")          # a small w too
        self.assertEqual(P.clean_comment("See Whats Apple tree"), "See Whats Apple tree")

    def test_a_number_the_ads_own_words_say_to_text_is_read_back_from_its_text(self):
        """build.drop_alike_marks keeps these when the italics cannot be believed (parse.said_to_text)."""
        mine = ["347-578-4191", "732-905-0200"]
        self.assertEqual(P.said_to_text("Private entry. Daily/weekly/monthly. Call/text 347-578-4191.", mine), ["347-578-4191"])
        for says in ("Text 347-578-4191", "TEXT: (347)578-4191", "Call or text (347) 578-4191.", "call/text 347.578.4191", "Text 347 578-4191"):
            self.assertEqual(P.said_to_text(says, mine), ["347-578-4191"], says)
        self.assertEqual(P.said_to_text("Text 905-0200 or call 347-578-4191", mine), ["732-905-0200"])       # a local number is 732
        self.assertEqual(P.said_to_text("Text 905-0200. Text 347-578-4191.", mine), mine)
        for says in ("Call 347-578-4191", "Context 347-578-4191", "Text me at 347-578-4191", "No text. Call 347-578-4191",
                     "Text 347-578-41915", "Text 999-578-4191", "", None):
            self.assertEqual(P.said_to_text(says, mine), [], says)
        self.assertEqual(P.said_to_text("Text 347-578-4191", []), [])
        # a number the words say NOT to text is not one of them
        for says in ("Do not text 347-578-4191.", "No text 347-578-4191, call only", "Please don't text 347-578-4191",
                     "Please don\u2019t text 347-578-4191", "Dont text 347-578-4191", "Never text (347)578-4191",
                     "Cannot text 347-578-4191", "Can't text 347-578-4191", "NO TEXT: 347-578-4191",
                     "No calls or text 347-578-4191", "Do not call or text 347-578-4191", "No calls/text 347-578-4191",
                     "No phone calls or text 347-578-4191", "Never call or text 347-578-4191", "No calls nor text 347-578-4191",
                     "Won't text 347-578-4191", "Doesn't text 347-578-4191",
                     # every apostrophe a phone or a typesetter writes, and the other ways an ad refuses beside the text
                     "Don\u2018t text 347-578-4191", "Don`t text 347-578-4191", "Don\u00b4t text 347-578-4191", "Unable to text 347-578-4191",
                     "No WhatsApp or text 347-578-4191", "No calls, emails or text 347-578-4191", "No voice calls or text 347-578-4191",
                     "No calls, WhatsApp, or text 347-578-4191", "No email/text 347-578-4191", "No sms or text 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), [], says)
        # ... but a comma alone parts two things: what is refused, and the text asked for
        for says in ("No calls, text 347-578-4191", "No calls, no emails, text 347-578-4191", "No emails. Text 347-578-4191",
                     "No WhatsApp, text 347-578-4191", "Unable to call, text 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), ["347-578-4191"], says)
        # ... and only that number: the refusal is the word straight before "text"
        self.assertEqual(P.said_to_text("Do not text 905-0200. Text 347-578-4191.", mine), ["347-578-4191"])
        # a sentence that ends in "no" is over: "Pets: no. Text 347-..." says to text
        for says in ("Pets: no. Text 347-578-4191", "Smoking? No. Text 347-578-4191.", "Furnished or not. Text 347-578-4191.", "Not now! Text 347-578-4191",
                     # ... and so is a clause: "If not, text 347-..." asks for the text
                     "If not, text 347-578-4191", "Call 905-0200. If not, text 347-578-4191", "Pets no, text 347-578-4191", "No, text 347-578-4191",
                     "Smoking: never; text 347-578-4191",
                     # the other order, the other spelling, and the other ways to write to a number
                     "Text or call 347-578-4191", "Text/call 347-578-4191", "TEXT & CALL: 347-578-4191", "Call/txt 347-578-4191", "Txt 347-578-4191",
                     "SMS 347-578-4191", "Call or sms 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), ["347-578-4191"], says)
        for says in ("No text or call 347-578-4191", "No txt 347-578-4191", "Donot text 347-578-4191", "No calls or SMS 347-578-4191",
                     "Text. Call 347-578-4191", "Text only. Office 347-578-4191",
                     # a number given for WhatsApp: whether that makes it one to text is the owner's to say (CLAUDE.md, Open items)
                     "WhatsApp: 347-578-4191", "Whats App 347-578-4191", "Call or WhatsApp 347-578-4191", "No WhatsApp 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), [], says)
        for says in ("No calls, text 347-578-4191", "No answer? Text 347-578-4191", "If not home text 347-578-4191",
                     "Basement apartment text 347-578-4191", "Piano text 347-578-4191", "Cannot call, text 347-578-4191",
                     "No calls. Text 347-578-4191", "No calls - text 347-578-4191", "No calls please text 347-578-4191",
                     "Casino calls or text 347-578-4191", "Not home? Text 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), ["347-578-4191"], says)
        self.assertIn("serious! Need", P.clean_comment("Only serious!Need income."))       # the rule itself still stands

    def test_spaces_the_list_drops_after_a_mark_or_a_month(self):
        for raw, want in (("Tilll June. Only serious!Need income credentials.", "Only serious! Need income credentials."),
                          ("large yard, near shuls!Short/long term.", "near shuls! Short/long term."),
                          ("Huge private property, near R’Lubin’s shul.", "near R’ Lubin’s shul."),
                          ("right near R’Jacobovits’s Shul.", "right near R’ Jacobovits’s Shul."),
                          ("for short term. Available January1.", "Available January 1."),
                          ("Nice layout. Available October1.", "Available October 1."),
                          ("Great, 55+.2 floors. Living room", "Great, 55+. 2 floors. Living room")):
            self.assertIn(want, P.clean_comment(raw), raw)
        for same in ("Available June 15th.", "1st floor, 10x12 deck.", "Call 732-905-0200.", "R'S", "$1,800/mo"):
            self.assertEqual(P.clean_comment(same), same)


# ---- an ad set across the cells, with other words in it (the sixth check of 2026-12-23) ----
# How wide the plain face of that ad draws each character, in ems (measured on the Dec. 23, 2026 PDF's own characters;
# a character the ad never printed gets 0.6), and the gap it leaves for a space, in points.
AD_FACE = {"&": .801, "-": .4, ".": .32, ",": .32, "/": .6, "C": .74, "D": .801, "F": .641, "L": .6, "P": .619, "a": .58, "d": .619,
           "e": .52, "g": .539, "h": .66, "i": .301, "k": .619, "l": .301, "m": .939, "n": .66, "o": .561, "r": .439, "s": .52,
           "t": .381, "u": .68, "v": .52, "w": .779, "x": .561, "y": .539}
AD_FACE.update({d: .619 for d in "0123456789"})
AD_SPACE, AD_CENTRE, AD_TOP, AD_LEADING, AD_SIZE = 2.02, 370.28, 398.67, 7.25, 7.0


def set_across(*lines):
    """The real "Albert area" row of Dec. 23, 2026 (fixture ad_text_with_its_number: its code, cells, boxes and location)
    with its ad text set again in other words. Each line is centred where the real lines are, a character as wide as
    the real face draws it, and arrives as the PDF gives it: one word with no spaces, and its characters one by one
    for parse.row_marks. A third line and more make the row taller, as the paper's rows are. Returns (listings, odd)."""
    import copy
    real = PDF_ROWS["ad_text_with_its_number"]
    row = copy.deepcopy(real)
    grow = AD_LEADING * max(0, len(lines) - 2)
    row["words"] = [w for w in row["words"] if w[1] < 240]
    row["chars"] = [c for c in row["chars"] if "Brooklyn" not in c[1]]
    row["band"] = [real["band"][0], real["band"][1] + grow]
    for shapes in (row["rects"], row["curves"]):
        for o in shapes:
            if o[3] > real["band"][1] - 1:
                o[3] += grow
    for k, line in enumerate(lines):
        top = AD_TOP + AD_LEADING * k
        wide = sum(AD_SPACE if ch == " " else AD_FACE.get(ch, .6) * AD_SIZE for ch in line)
        x = start = AD_CENTRE - wide / 2
        for ch in line:
            if ch == " ":
                x += AD_SPACE
                continue
            w = AD_FACE.get(ch, .6) * AD_SIZE
            row["chars"].append([ch, "DNEBLK+BrooklynPlain", AD_SIZE, round(x, 2), round(x + w, 2), top, top + AD_SIZE])
            x += w
        row["words"].append([line.replace(" ", ""), round(start, 2), round(start + wide, 2), top, top + AD_SIZE])
    PDF_ROWS["_set_across"] = row
    try:
        return listings_of("_set_across")
    finally:
        del PDF_ROWS["_set_across"]


class AnAdSetAcrossTheCells(unittest.TestCase):
    """The one real ad of this kind (Dec. 23, 2026, page 7) ends its second line with its number. The same ad worded
    another way lost a line, its Text link or its number, or got a note made of its own words."""

    REST = "Private entry. Daily/weekly/monthly. Call/text 347-578-4191."

    def one(self, *lines):
        got, odd = set_across(*lines)
        self.assertEqual(len(got), 1, lines)
        self.assertEqual((got[0]["id"], got[0]["type"], got[0]["bedrooms"], got[0]["baths"], got[0]["location"]),
                         ("1A100_907:0", "Apartment", "1", "1", "Albert Area"), lines)
        return got[0], odd

    def test_the_stand_in_gives_the_real_row_as_the_fixture_does(self):
        x, odd = self.one("Luxurious temporary suite. Furnished. Linen & towels. Parking.", self.REST)
        self.assertEqual(x, listing_of("ad_text_with_its_number"))
        self.assertEqual(odd, [])

    def test_a_line_with_a_figure_in_it_stays(self):
        for first in ("Luxurious 2 bedroom suite. Furnished. Linen & towels.", "Luxurious temporary suite. $100 a night. Parking.",
                      "Luxurious temporary suite near Route 9. Furnished.", "Luxurious temporary suite. Sleeps 4. Linen & towels.",
                      "Luxurious temporary suite. $100/night, $500/week, $1500/month."):      # seven figures: no phone number
            x, odd = self.one(first, self.REST)
            said = x["comments"].replace(" ", "")
            self.assertTrue(said.startswith(first.replace(" ", "")), (first, x["comments"]))
            self.assertTrue(x["comments"].endswith(self.REST), (first, x["comments"]))
            self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []), first)
            self.assertNotIn("contact_note", x, first)
        x, _ = self.one("Luxurious 2 bedroom suite. Furnished. Linen & towels.", self.REST)
        self.assertEqual(x["comments"], "Luxurious 2 bedroom suite. Furnished. Linen & towels. " + self.REST)
        x, _ = self.one("Luxurious temporary suite. Furnished.", "Private entry. Call/text 347-578-4191.", "Available January 1. Parking.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. Call/text 347-578-4191. Available January 1. Parking.")

    def test_the_text_link_does_not_hang_on_where_the_description_is_cut(self):
        """The description is cut at a display ad's words (an e-mail address, "Luxury living"); what the ad says of its own
        number is read from its words before that cut."""
        x, _ = self.one("Luxurious temporary suite. Email suite@example.com for pictures.", self.REST)
        self.assertEqual((x["comments"], x["phones"], x["texts"]), ("Luxurious temporary suite. Email", ["347-578-4191"], ["347-578-4191"]))
        x, _ = self.one("Luxurious temporary suite. Furnished. Parking. Private entry.", "Email suite@example.com or call/text 347-578-4191.")
        self.assertEqual((x["phones"], x["texts"]), (["347-578-4191"], ["347-578-4191"]))
        x, _ = self.one("Luxury living in a temporary suite. Furnished. Parking.", self.REST)
        self.assertEqual((x["phones"], x["texts"]), (["347-578-4191"], ["347-578-4191"]))
        x, _ = self.one("Luxurious temporary suite. Email suite@example.com for pictures.", "Private entry. Do not text 347-578-4191.")
        self.assertNotIn("texts", x)

    def test_a_dash_parts_what_is_refused_from_the_text_asked_for(self):
        mine = ["347-578-4191"]
        for says in ("No WhatsApp - call or text 347-578-4191", "No WhatsApp \u2013 call or text 347-578-4191", "No WhatsApp \u2014 call/text 347-578-4191",
                     "No WhatsApp; call or text 347-578-4191", "No WhatsApp: call/text 347-578-4191", "(No WhatsApp) Call/text 347-578-4191",
                     "No emails - call or text 347-578-4191", "No SMS - call or text 347-578-4191", "No calls - WhatsApp or text 347-578-4191",
                     "No WhatsApp - text 347-578-4191", "No WhatsApp. Call/text 347-578-4191", "No WhatsApp please - call or text 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), mine, says)
        for says in ("No WhatsApp, call or text 347-578-4191", "No calls, emails or text 347-578-4191", "No calls - or text 347-578-4191",
                     "No calls or text 347-578-4191", "No calls/text 347-578-4191", "No calls & text 347-578-4191", "No WhatsApp or text 347-578-4191"):
            self.assertEqual(P.said_to_text(says, mine), [], says)          # a list of what is refused
        for second in ("No WhatsApp - call/text 347-578-4191.", "(No WhatsApp) Call/text 347-578-4191.", "No WhatsApp; call/text 347-578-4191."):
            x, _ = self.one("Private entry. Daily/weekly/monthly.", second)
            self.assertEqual((x["phones"], x["texts"]), (mine, mine), second)

    def test_a_number_that_opens_a_line(self):
        """With no Telephone cell in the row, a number that opens a line is the ad's own, and so are the words after it."""
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Call/text", "347-578-4191. Available immediately. Parking.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. Call/text 347-578-4191. Available immediately. Parking.")
        self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))
        self.assertNotIn("contact_note", x)
        # the line's words arrive run together, and a word the word list does not know stays so ("Nopets."): nothing is lost
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Call/text", "347-578-4191. Available immediately. No pets.")
        self.assertEqual(x["comments"].replace(" ", ""), "Luxurioustemporarysuite.Furnished.Privateentry.Call/text347-578-4191.Availableimmediately.Nopets.")
        self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Call or text", "347-578-4191 after 6 pm only.")
        self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))
        self.assertIn("Call or text 347-578-4191 after", x["comments"])
        self.assertNotIn("contact_note", x)
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Call/text", "347-578-4191.")
        self.assertEqual((x["comments"], x["texts"], odd), ("Luxurious temporary suite. Furnished. Private entry. Call/text 347-578-4191.", ["347-578-4191"], []))
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Do not text", "347-578-4191. Call only.")
        self.assertEqual((x["phones"], x.get("texts"), odd), (["347-578-4191"], None, []))
        # a row whose Telephone cell is drawn: a word that opens with the number is that cell's, as it always was
        y = listing_of("two_or_three")
        self.assertEqual((y["phones"], y["contact_note"]), (["732-687-6033"], "Text only"))

    def test_a_line_that_opens_with_one_number_and_holds_another(self):
        """Read as running text up to its second number, the first was glued to the next word and was never asked about:
        "Call/text" over "347-578-4191 or call 732-905-0200." gave the ad no number to text."""
        both = ["347-578-4191", "732-905-0200"]
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Call/text", "347-578-4191 or call 732-905-0200.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. Call/text 347-578-4191 or call 732-905-0200.")
        self.assertEqual((x["phones"], x["texts"], odd), (both, ["347-578-4191"], []))
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Text", "347-578-4191. Call 732-905-0200.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. Text 347-578-4191. Call 732-905-0200.")
        self.assertEqual((x["phones"], x["texts"], odd), (both, ["347-578-4191"], []))
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry. Call", "732-905-0200 or text 347-578-4191.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. Call 732-905-0200 or text 347-578-4191.")
        self.assertEqual((x["phones"], x["texts"], odd), (both[::-1], ["347-578-4191"], []))
        x, odd = self.one("Luxurious temporary suite. Furnished. Private entry.", "347-578-4191 or 732-905-0200.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. 347-578-4191 or 732-905-0200.")
        self.assertEqual((x["phones"], x.get("texts"), odd), (both, None, []))
        self.assertNotIn("contact_note", x)

    def test_a_second_number_on_a_line(self):
        x, odd = self.one("Luxurious temporary suite. Furnished.", "Call 732-905-0200 or text 347-578-4191.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Call 732-905-0200 or text 347-578-4191.")
        self.assertEqual((x["phones"], x["texts"], odd), (["732-905-0200", "347-578-4191"], ["347-578-4191"], []))
        self.assertNotIn("contact_note", x)
        x, _ = self.one("Luxurious temporary suite. Furnished. Private entry.", "Call 732-905-0200. Text 347-578-4191.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Private entry. Call 732-905-0200. Text 347-578-4191.")
        self.assertEqual((x["phones"], x["texts"]), (["732-905-0200", "347-578-4191"], ["347-578-4191"]))
        x, _ = self.one("Luxurious temporary suite. Furnished.", "Call/text 347-578-4191 or 732-905-0200.")
        self.assertEqual((x["phones"], x["texts"]), (["347-578-4191", "732-905-0200"], ["347-578-4191"]))       # the first is the one named
        x, _ = self.one("Luxurious temporary suite. Furnished.", "Text 347-578-4191 or call 732-905-0200.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Text 347-578-4191 or call 732-905-0200.")
        self.assertEqual((x["phones"], x["texts"]), (["347-578-4191", "732-905-0200"], ["347-578-4191"]))
        x, _ = self.one("Luxurious temporary suite. Furnished.", "Text 347-578-4191 or call 732-905-0200 anytime.")
        self.assertEqual(x["comments"], "Luxurious temporary suite. Furnished. Text 347-578-4191 or call 732-905-0200 anytime.")
        # a longer run of figures at the head of a line is no phone number
        x, odd = self.one("Luxurious temporary suite. Call/text 347-578-4191.", "123-45678 is its permit number.")
        self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))
        self.assertEqual(x["comments"].replace(" ", ""), "Luxurioustemporarysuite.Call/text347-578-4191.123-45678isitspermitnumber.")
        # the same number on two lines is one number
        x, odd = self.one("Luxurious temporary suite. Call 347-578-4191 anytime.", "Private entry. Text 347-578-4191 for pictures.")
        self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))

    def test_no_word_of_the_ad_is_lost_and_no_number_misread(self):
        """What the seventh check found: a line that reached its number after "or" or "at", a number that ran into the
        next figure, one broken at a line's end (732 was put before its last seven figures: a stranger's number), a last
        line of a figure or two, and a weekly price taken for the ad's first number."""
        flat = lambda s: s.replace(" ", "")
        mine, both = ["347-578-4191"], ["732-905-0200", "347-578-4191"]
        head = "Luxurious temporary suite. Furnished."
        for lines, phones, texts in (
                ((head + " Call 732-905-0200", "or 347-578-4191. Private entry. Parking."), both, None),
                ((head + " Call/text 347-578-4191", "or 732-905-0200 after 6 pm. No pets."), both[::-1], mine),
                ((head + " Call Moshe", "at 347-578-4191. Private entry. Parking."), mine, None),
                ((head + " Parking.", "Private entry. Call/text 347 578 4191."), mine, mine),
                ((head + " Private entry.", "Call/text 347-578-4191 24/7."), mine, mine),
                ((head + " Private entry.", "Call 347-578-4191 9am-9pm. Parking."), mine, None),
                ((head + " Private entry.", "Call/text 347-578-4191 7 days a week."), mine, mine),
                ((head + " Private entry. Call/text", "347-578-4191 24/7. No pets."), mine, mine),
                ((head + " Private entry. Call/text", "(347)578-4191. No pets."), mine, mine),
                ((head + " Private entry. Call/text", "347.578.4191. No pets."), mine, mine),
                (("Luxurious temporary suite. Quiet block. Kitchenette. Call (347)", "578-4191. Ground floor."), mine, None),
                ((head + " Call/text 347-", "578-4191. No pets."), mine, mine),
                ((head + " Call/text 347-578-", "4191. No pets."), mine, mine),
                ((head + " Central air. Call/text 347-578-4191", "24/7."), mine, mine),
                ((head + " Call 347-578-4191 ext.", "12."), mine, None),
                (("Luxurious temporary suite. $900-1100/week.", "Private entry. Call/text 347-578-4191."), mine, mine),
                (("Luxurious temporary suite. $900-1100 cash.", "Private entry. Call/text 347-578-4191."), mine, mine),
                (("Luxurious temporary suite. $800-1000 a week.", "Private entry. Call/text 347-578-4191."), mine, mine),
                (("Luxurious temporary suite. 900-1200 sq. ft.", "Private entry. Call/text 347-578-4191."), mine, mine)):
            x, odd = self.one(*lines)
            self.assertEqual((x["phones"], x.get("texts"), odd), (phones, texts, []), lines)
            self.assertNotIn("contact_note", x, lines)
            says = flat(" ".join(lines)).replace("347578", "347-578") if "347 578" not in lines[1] else None
            if says and "sq." not in says:
                self.assertEqual(flat(x["comments"]), says, lines)
        x, _ = self.one(head + " Private entry.", "Call/text 347-578-4191 24/7.")
        self.assertIn("text 347-578-4191 24/7.", x["comments"])

    def test_a_word_with_a_figure_is_text_only_where_no_telephone_cell_is_drawn(self):
        """Three answers of row_marks' phone_cell: drawn (a word with a figure there is a cell's own, as it always was),
        not drawn (the ad's running text), and not known (a row read without its fonts: running text if a line of it
        holds the number)."""
        row = words(("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7),
                    ("Sleeps4.", 330, 300.7), ("Privateentry.Call347-578-4191anytime.", 264, 307.5))
        for drawn, says in ((True, "Private entry. Call 347-578-4191 anytime."), (False, "Sleeps4. Private entry. Call 347-578-4191 anytime."),
                            (None, "Sleeps4. Private entry. Call 347-578-4191 anytime.")):
            x = P.parse_row([dict(w) for w in row], 1, 0, {} if drawn is None else {"phone_cell": drawn})
            self.assertEqual((x["comments"], x["phones"]), (says, ["347-578-4191"]), drawn)
        # not known, and no line of text holds a number: the word with the figure is a cell's own
        row = words(("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7),
                    ("Sleeps4.", 330, 300.7), ("732-905-0200", 322, 307.5), ("Niceroom.", 390, 300.7))
        self.assertEqual(P.parse_row(row)["comments"], "Nice room.")

    def test_a_telephone_cells_number_with_a_word_glued_on_is_never_text(self):
        """"646-379-04871-family": the cell's number ran into the description's first word, which the comments column
        gives again by itself. In a row read without its fonts, where a line of text holds another number, that word is
        still the cell's."""
        x = P.parse_row(words(("11HH74_1053:18", 84, 509.4), ("5", 100, 509.4), ("2", 114, 509.3), ("Jackson", 134, 514.4),
                              ("646-379-04871-family", 322, 511.5), ("1-family", 385, 511.7), ("beautiful.", 413, 511.7),
                              ("Officecall732-905-0200.", 300, 518.5)))
        self.assertEqual(x["phones"], ["646-379-0487", "732-905-0200"])
        self.assertNotIn("646", x["comments"])
        self.assertIn("1-family beautiful.", x["comments"])
        self.assertIn("call 732-905-0200.", x["comments"])

    def test_its_own_words_are_never_a_note_under_the_number(self):
        """A note is set in the number's font inside the Telephone cell. This row has no Telephone cell: what lies in
        that strip is the ad's running text, whatever its font."""
        for lines in (("Suite. Furnished. Parking.", "Text 347-578-4191. No calls."),
                      ("Temporary suite. Furnished.", "Call/text 347-578-4191. Private entry."),
                      ("Furnished suite. Private entry.", "Call 347-578-4191. No texts."),
                      ("Luxurious temporary suite. Furnished. Linen & towels.", "Call 347-578-4191 after 6 pm. Private entry."),
                      ("Luxurious temporary suite. Furnished. Parking.", "Call/text 347-578-4191. Private entry. Daily/weekly/monthly.")):
            x, odd = self.one(*lines)
            self.assertNotIn("contact_note", x, lines)
            self.assertNotIn("contact_note_for", x, lines)
            self.assertEqual((x["phones"], odd), (["347-578-4191"], []), lines)
        x, _ = self.one("Suite. Furnished. Parking.", "Text 347-578-4191. Private entry.")
        self.assertEqual((x["comments"], x["texts"]), ("Suite. Furnished. Parking. Text 347-578-4191. Private entry.", ["347-578-4191"]))
        x, _ = self.one("Suite. Furnished. Parking.", "Text 347-578-4191. No calls.")
        self.assertEqual((x["comments"].replace(" ", ""), x["texts"]), ("Suite.Furnished.Parking.Text347-578-4191.Nocalls.", ["347-578-4191"]))

    def test_row_marks_says_whether_the_telephone_cell_is_drawn(self):
        page = PdfPage("ad_text_with_its_number", "two_or_three", "description_in_the_phone_cell", "extension")
        self.assertEqual([m["phone_cell"] for m in P.row_marks(page, page.cells)], [False, True, False, True])

    def test_a_telephone_column_drawn_somewhere_else_makes_no_row_an_ad_across_the_cells(self):
        """Were the Telephone column to move, no row would show its cell where it is looked for. Each row would then be
        taken for running text: its note dropped, its number written into its description. On a page where most rows
        show no cell nothing is concluded: the page is read as it was before that cell was looked at, with a warning."""
        names = ("two_or_three", "extension", "no_calls", "call_only", "text_or_whatsapp", "plain_house", "street_area",
                 "stray_letter_by_the_note", "ad_text_with_its_number")

        def read(moved):
            del P.ODD[:]
            del P.SKIPPED[:]
            page = PdfPage(*names)
            for o in page.rects:
                if moved and abs(o["x0"] - 321.5) < 1 and abs(o["x1"] - 385.2) < 1:
                    o["x0"], o["x1"] = o["x0"] + 6, o["x1"] + 6
            marks = [m["phone_cell"] for m in P.row_marks(page, page.cells)]
            return P._parse_page_by_cells(page, page.cells, 1), marks, list(P.ODD)

        got, marks, odd = read(False)
        self.assertEqual((marks, odd), ([True] * 8 + [False], []))
        self.assertEqual([x.get("contact_note") for x in got][:5], ["Text only", "Extension 102", "No calls", "Call only", "Text or WhatsApp"])
        moved, marks, odd = read(True)
        self.assertEqual(marks, [None] * 9)
        self.assertEqual(moved, got)                                            # every note, number and description as before
        self.assertEqual(len(odd), 1)
        self.assertIn("no Telephone cell", odd[0][1])
        # on a short page (2 to 7 rows) it takes one drawn cell to believe the rest, and none at all concludes nothing
        page = PdfPage(*names[:7])
        for o in page.rects:
            if abs(o["x0"] - 321.5) < 1 and abs(o["x1"] - 385.2) < 1:
                o["x0"], o["x1"] = o["x0"] + 6, o["x1"] + 6
        del P.ODD[:]
        self.assertEqual([m["phone_cell"] for m in P.row_marks(page, page.cells)], [None] * 7)
        self.assertEqual([x.get("contact_note") for x in P._parse_page_by_cells(page, page.cells, 1)][:3], ["Text only", "Extension 102", "No calls"])
        self.assertIn("no Telephone cell", P.ODD[0][1])
        # a page of one row (the stand-in pages of the tests above) is believed
        page = PdfPage("ad_text_with_its_number")
        self.assertEqual([m["phone_cell"] for m in P.row_marks(page, page.cells)], [False])

    def test_a_long_ad_keeps_its_text_link_when_its_number_is_past_the_cut(self):
        lines = ("Luxurious temporary suite in a quiet private house. Furnished.", "Linen and towels are supplied. Parking in the driveway.",
                 "Separate thermostat. Washer and dryer. Kitchenette. Wifi included.", "Close to shuls, shopping and the bus. Available now.",
                 "Suitable for a couple or a single. Private entrance. Central air.", "References required. Security deposit. Minimum stay three nights.",
                 "Daily, weekly or monthly rates. Late check-out on request.", "Call/text 347-578-4191 or leave a message.")
        self.assertGreater(len(" ".join(lines)), 420)
        x, odd = self.one(*lines)
        self.assertNotIn("347-578-4191", x["comments"])                         # the description is cut for its length
        self.assertLessEqual(len(x["comments"]), 421)
        self.assertEqual((x["phones"], x["texts"], odd), (["347-578-4191"], ["347-578-4191"], []))

    def test_a_web_address_that_begins_with_www_is_a_display_ads(self):
        self.assertEqual(P.clean_comment("Nice room. Parking. www.example.com"), "Nice room. Parking.")
        self.assertEqual(P.clean_comment("Nice room. www.washingtonsquareapt.com Luxury apartments"), "Nice room.")
        self.assertEqual(P.clean_comment("Nice room. Parking. https://example.com/rooms"), "Nice room. Parking.")
        self.assertEqual(P.clean_comment("Nice room. Parking. Call or text 732-905-0200."), "Nice room. Parking. Call or text 732-905-0200.")


class EveryWordOfTheParsersLists(unittest.TestCase):
    """The members of the parser's word lists that no test named: the sixth check dropped each with every test passing."""
    START = (("1A1_9:0", 85, 300.7), ("1", 100, 300.7), ("1", 119, 300.7), ("Albertarea", 150, 300.7))

    def test_every_apostrophe_and_every_joiner_of_a_refusal(self):
        for said in ("Don\u02bct text 347-578-4191", "Don\u2032t text 347-578-4191", "Don\u2018t text 347-578-4191", "Don\u00b4t text 347-578-4191",
                     "Don`t text 347-578-4191", "No calls & text 347-578-4191", "No calls nor text 347-578-4191", "No calls and text 347-578-4191"):
            self.assertEqual(P.said_to_text(said, ["347-578-4191"]), [], said)
        for said in ("Text and call 347-578-4191", "Text & call 347-578-4191", "SMS 347-578-4191"):
            self.assertEqual(P.said_to_text(said, ["347-578-4191"]), ["347-578-4191"], said)
        x = P.parse_row(words(*self.START, ("Privateentry.Don\u02bct", 264, 300.7), ("text347-578-4191.", 264, 307.5)))
        self.assertNotIn("texts", x)

    def test_every_thank_you_shorthand(self):
        for printed in ("NO CALLS TNX", "NO CALLS THKS", "NO CALLS THNKS", "NO CALLS TNX.", "NO CALLS THKS."):
            self.assertEqual(P.tidy_contact_note(printed), "No calls thanks", printed)
        # each with its full stop standing for the space too
        for short in ("THX", "THNX", "THANX", "TNX", "TKS", "THKS", "THNKS"):
            self.assertEqual(P.tidy_contact_note(short + ".TXT ONLY"), "Thanks text only", short)
        self.assertEqual(P.tidy_contact_note("NO CALLS TY.TXT ONLY"), "No calls thank you text only")
        self.assertEqual(P.tidy_contact_note("TXT.24/7"), "Text 24/7")         # a figure straight after the stop

    def test_a_number_after_a_notes_hours_is_still_no_part_of_the_note(self):
        page = PdfPage("two_or_three")
        note_top = max(c["top"] for c in page.chars if c["x0"] > 321 and c["size"] > 5)
        font = next(c["fontname"] for c in page.chars if c["top"] == note_top and c["x0"] > 321)
        page.chars = [c for c in page.chars if not (c["top"] == note_top and c["x0"] > 321)]
        x0 = 322.0
        for piece in ("NO", "CALLS", "9.30-11.30", "848", "555", "9999"):
            for ch in piece:
                page.chars.append({"text": ch, "fontname": font, "size": 7.0, "x0": x0, "x1": x0 + 1.8, "top": note_top, "bottom": note_top + 7})
                x0 += 1.8
            x0 += 1.8
        self.assertLess(x0, 387)
        self.assertNotIn("9999", P.row_marks(page, page.cells)[0]["note"])

    def test_a_telephone_cells_number_that_the_words_say_to_text_is_not_one_by_those_words(self):
        """Today a Text link comes from italics, a note, or an ad set across the cells (CLAUDE.md, Open items)."""
        x = P.parse_row(words(("11HH74_1053:18", 84, 509.4), ("5", 100, 509.4), ("2", 114, 509.3), ("Jackson", 134, 514.4), ("347-414-0343", 322, 511.5),
                              ("Andrewmodel.Text", 385, 511.7), ("347-414-0343", 450, 511.7), ("after6.", 500, 511.7)))
        self.assertEqual(x["phones"], ["347-414-0343"])
        self.assertNotIn("texts", x)


class Dec30Rows(unittest.TestCase):
    """Rows of the Dec. 30, 2026 list that were published wrong for a day; what they say was read in the PDF itself."""

    def test_a_rent_a_week_is_not_shown_as_a_months(self):
        x = listing_of("rent_a_week")                                   # printed "500/wk"
        self.assertEqual((x["rent"], x["rent_display"], x["rent_period"]), (None, "$500/week", "week"))
        self.assertNotIn("rent_week", x)

    def test_an_ad_with_a_weekly_and_a_monthly_rent_keeps_both(self):
        x = listing_of("rent_week_and_month")                           # "700/wk" over "1750/Mo"
        self.assertEqual((x["rent"], x["rent_display"], x["rent_period"], x["rent_week"]), (1750, "$1,750/mo", "month", 700))

    def test_how_a_rent_cell_is_read(self):
        for cell, want in (("3500NEG.", (3500, None)), ("500/wk", (None, 500)), ("600week", (None, 600)), ("450perweekNEG.", (None, 450)),
                           ("1750/Mo700/wk", (1750, 700)), ("700/week1,750/month", (1750, 700)), ("1300/mo", (1300, None)),
                           ("(cid:2)", (None, None)), ("", (None, None)), ("Flexible", (None, None))):
            month, week, odd = P.read_rent(cell)
            self.assertEqual(((month, week), odd), (want, []), cell)

    def test_a_rent_printed_as_the_unfurnished_price_says_so(self):
        x = listing_of("rent_unfurnished")                              # "3900" over "Unfurnished", box split corner to corner
        self.assertEqual((x["rent"], x["furnishing"], x["rent_for"]), (3900, "optional", "unfurnished"))
        self.assertNotIn("rent_for", listing_of("rent_week_and_month"))
        for cell, want in (("3900Unfurnished", True), ("3900UNFURNISHED", True), ("500/wkUnfurnished", True), ("3900", False),
                           ("Unfurnished", False), ("4500Furnished", False), ("4500Furnished3900Unfurnished", False)):
            self.assertEqual(P.rent_is_unfurnished(cell), want, cell)

    def test_a_rent_cell_with_words_nobody_has_looked_at_is_reported(self):
        self.assertEqual(P.read_rent("150/night")[2], ["night"])
        page = PdfPage("rent_a_week")
        next(w for w in page._words if w["text"] == "/wk")["text"] = "/night"
        del P.ODD[:]
        self.assertEqual(len(P._parse_page_by_cells(page, page.cells, 1)), 1)
        self.assertEqual(len(P.ODD), 1)
        self.assertIn("500/night", P.ODD[0][1])

    def test_an_ad_set_twice_in_the_same_spot_is_read_once(self):
        self.assertEqual(listing_of("set_twice")["comments"], "Newly renovated, 2000 square feet right near R\u2019 Jacobovits\u2019s Shul.")

    def test_a_word_printed_twice_in_two_places_stays(self):
        self.assertEqual(len(P._printed_once(words(("very", 400, 10), ("very", 420, 10), ("very", 400, 17)))), 3)

    def test_whole_words_are_not_broken(self):
        for raw, want in (("Beautiful new upgraded townhouse.", "Beautiful new upgraded townhouse."), ("Westgate upstairs unit.", "Westgate upstairs unit."),
                          ("Finished basement. 4 shuls nearby.", "Finished basement. 4 shuls nearby."), ("Finished attic. (Lakewood)", "Finished attic. (Lakewood)"),
                          ("Beautiful condition ,built in sukkah porch.", "Beautiful condition, built in sukkah porch.")):
            self.assertEqual(P.clean_comment(raw), want)

    def test_locations(self):
        for raw, want in (("BelzShl.2/VinePk.", "Belz Shlav Beis / Vine Park"), ("OakleyHillsJacksn", "Oakley Hills, Jackson")):
            self.assertEqual(P.clean_loc(raw)[0], want)


if __name__ == "__main__":
    unittest.main()
