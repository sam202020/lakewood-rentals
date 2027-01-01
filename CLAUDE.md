# Lakewood NJ Area Rentals - notes for Claude

Static site built from Masa U'Matan's weekly rental PDF. See README.md and ROUTINE.md for the pipeline.
Tests: `npm run test:all` (Node search tests + Python tests). Build: `python3 build.py`.

## Working rules

- `python3 build.py` writes the live files (`docs/`, `listings.json`, `data/neighborhoods_seen.json`). Before building with `--pdf`,
  compare that PDF's date with `list_date` in `listings.json`: an older list overwrites newer data (since 2026-12-23 the build
  prints a `WARN` when it sees that, and still builds). Revert test rebuilds.
- **Commits are made as the owner's GitHub account** (owner, 2026-12-02): this repo's local Git config sets `user.name sam202020` and
  `user.email 25094884+sam202020@users.noreply.github.com` (GitHub's private no-reply address). The Mac's global Git identity belongs to
  someone else (a student), so never commit with it: check `git var GIT_AUTHOR_IDENT` first, and set the two lines again in a fresh
  clone. Earlier commits (Nov. 22 to Dec. 2) carry the student's name; the owner chose to leave them (rewriting a public history means
  a force-push and was not asked for).
- `business/` (domain, hosting, SEO and monetization plans) is local and untracked. The repo is public, so never commit it
  (no `git add -A` in a local session). Fresh clones and the cloud routine do not have it.

## Places and map coordinates: always check Google Maps

Whenever a place is added to or changed in `places.json`, **check it on Google Maps first**.
Never ship a Nominatim/OpenStreetMap first hit unchecked; they were repeatedly wrong
(Raintree in Freehold, Locust Grove near Asbury Park, Route 9/70/88 sharing one point, ...).

- Open `https://www.google.com/maps/search/<name>+Lakewood+NJ` in the built-in browser and read
  the point from the loaded URL (`!3d<lat>!4d<lng>`). For intersections search `A & B`.
- Save it with `"source": "manual"` and a `note` saying where it came from. Manual entries are
  never overwritten by `tools/geocode_places.py`.
- If Google finds nothing or several candidates, ask the owner instead of guessing, and mark
  anything approximate (`APPROXIMATE:` in the note).
- Owner corrections (local knowledge) beat both Google and OSM.
- Sanity-check each point is near Lakewood (`geo.plausible`), and that "Foo" and "Foo St" that
  are the same street have the same coordinates (the drop-down merges them).
- Add or extend a test in `tests/test_geo.py` for anything the owner corrected.

The weekly cloud routine cannot do this (no browser): it only prints `WARN` lines for unknown
names. Resolve those in a local session with the Google Maps check.

## Addresses are never neighbourhoods

A street address ("957 W. County Ln.", "22 Enclave Blvd.") must never appear in the "Near" suggestions or
be treated as a place. `geo.picker_entries` drops anything that `geo.looks_like_address`, and the build prints a
`WARN` for every listing whose location is an address. When one shows up: find the neighbourhood it lies in
(nearest named neighbourhoods on the map, plus any hint in the listing text), **confirm it with the owner**, then
give the address entry that neighbourhood's coordinates and set `"neighborhood": "<place key>"` on it (that silences the
warning and counts the listing under that neighbourhood in the lists). The card still shows the address from the PDF.

## The PDF parser (parse.py)

The PDF is a table of ruled cells. `parse()` finds each listing's row from the drawn cell rectangles
(`row_cells`) and takes every word whose vertical centre lies inside that row (`parse_row`). Do not go back to
guessing listing boundaries from the code text: codes come with the type letters missing or a junk prefix
("CfHH1114_932:15"), the bedroom digit glued on ("..._1049:103"), type letters on a separate line, phone numbers
shattered into single characters or glued to the next word, and ad banners that carry phantom codes.
`_parse_page_by_text` is only a fallback for a page with no cell rectangles.
A code can be printed in pieces (a lone "1", then "096_902:17", with the type letters "HH" on the line below: `1HH096_902:17`; the lone
digit is the code's prefix, not the bedrooms) or twice over itself ("H999966__771144::66" is `H996_714:6`, `_undouble`). A code can also lack its underscore ("RCF916:9", `CODE_BARE`), and a few rows print only the type letter with no code at all (such a row has no
issue number, so it cannot be dated). Typos in the list that the owner asked to correct live in `DESCRIPTION_TYPOS` (narrow, one wording each:
"Internet included. No contact" is "No contract").

Rules (owner, 2026-11-22):
- **Every listing in the PDF has a phone number. A listing without one is always a parser bug**, never a
  property of the listing. `checks.py` warns by name and fails the build under 98%. 7-digit local numbers
  ("905-0200") are stored as `732-905-0200`; an area code may stand in brackets ("(347)578-4191", `PHONE_ANY`).
- Row count check: `python3 build.py` prints a `NOTE` for every ad banner it leaves out, so a missing listing
  shows up as a missing row, not silence. Nov. 18, 2026 PDF: 244 row bands = 237 listings + 7 ad rows (6 banners + the "FREE" Hachnosas Orchim entry, which the owner says is an ad).
- After changing the parser run it on the real PDF too:
  `RENTAL_PDF=/path/to/MasaRentals.pdf python3 -m unittest discover -s tests`
  (every listing must have a phone, a type and bedrooms; ids unique).
- When the weekly warnings show a new oddity, add the real row as a test in `tests/test_parser.py`.

### What the paper says with its type, not its words (`parse.row_marks`, 2026-12-23)

The legend at the top of page 1 gives several facts as type and drawings. Words alone (`extract_words`) show none of them, so
`row_marks(page, cells)` reads the characters' fonts and the page's drawings, one dict per row, and `parse_row(words, page, row, marks)`
uses it. It needs only `page.chars`, `page.rects` and `page.curves`, so tests run it on a stand-in page.
- **A skinny A is a basement apartment, a bold A is an apartment that is not** (`ArialNarrow` against `ArialNarrow-Bold`): `basement`
  true / false, on apartments only. The page says "Basement apartment" / "Apartment (not basement)" ("Basement apt." / "Apartment" in
  the table), the Type filter has **No basement apartments**, and the word "basement" finds a skinny A whose text never says it
  (how a search reads the marks: "Search words", below).
- **The grey box behind the type letter is the furnished mark**: light = furnished, dark = unfurnished, split corner to corner =
  "furnished/unfurnished". Stored as `furnishing` ("furnished" / "unfurnished" / "optional"). **The Furnished filter and the furnished
  page take the box or the ad's words** (`parse.says_furnished`, `LakewoodSearch.saysFurnished`: "Partly furnished" and "Option to be
  furnished" in a dark box count; "(not furnished)" and "unfurnished" do not). The tag is "Furnished" for a light box, "Furnished or
  unfurnished" for a split one, and nothing for a dark one (the ad's words say how much).
- **A phone number in italics can receive texts**: `texts` lists those numbers. Under a number there may be a note ("Prefer
  text", "TEXT ONLY", "No calls", "x102"): `contact_note`, tidied by `tidy_contact_note` ("TXT/WHATSP" is "Text or WhatsApp",
  "x102" is "Extension 102", "PLS TXT" is "Please text", "TXT MSGS ONLY" is "Text messages only", "TXTS ONLY" is "Texts only",
  "NO CALLS THX" is "No calls thanks"; a shorthand's full stop with a word straight after it stood for the space too, so "TXT.NO
  CALLS" is "Text no calls"; add shorthand to `CONTACT_WORDS`). A note is set in the number's own font; an ad's text that runs
  across the Telephone cell is not one, and neither is anything longer than `NOTE_MAX` (40 characters as printed): that is a
  build `WARN` and is left out, never cut short. A phone number written in a note is taken out of it, and so is any other run of
  seven figures or more, but not hours written with dots ("NO CALLS 9.30-11.30", `HOURS_RUN`: without its hours the note said
  the ad takes no calls at all; two such ranges one after the other, "9.30-11.30 2.30-4.30", stay too, since the sixth
  check). **A note on a number's own line belongs to that number** ("364-1850 x102" over a second
  number): `contact_note_for`, stored only when the ad has two or more numbers and the note stands beside exactly one of them. A
  note on a line of its own is about them all.
- **The page reaches an ad the way it asks** (`LakewoodSearch.contactOf`): a Text link beside the call link of an italic number;
  a Text link and **no call link** for "Text only" / "No calls"; no Text link for "Call only" / "No text"; and where the ad asks
  for a text ("Prefer text", "Text or WhatsApp") the phone's one round button texts. Text links are `sms:` links with
  `data-text`. It reads other wordings too ("Texts only", "Texting only", "Text-only", "Text messages only", "WhatsApp messages
  only", "SMS only", "WhatsApp only", "Only by text", "Don't call" with any apostrophe or none, "Never call", "Can't take
  calls", "Won't answer calls", "No voice calls", "No telephone calls", "Calls only", "No texting", "No text messages", "Cannot
  receive texts", "Please text", "Texting preferred", "Preferably text", "Prefered text", "Prefer WhatsApp", "Best to text", and
  a note that opens with the word: "Texts or WhatsApp", "Text if interested", "Text don't phone"); "Call or text only" keeps
  both links. **A text for when the call fails is a call first** (`CALL_FIRST`): "Text if no answer", "If no answer please
  text", "Text only if no answer", "Text if n/a", "Text when no reply" and "Text if busy" lead with the call, whoever does not
  answer ("Text if I'm busy", "Text if nobody answers", "Text if it goes to voicemail", "Text if missed"). **Not where the
  call is what the note falls back on** (`callIsFallback`, after the sixth check): "Text first - call if no reply" and "Prefer
  text. If no reply call" ask for a text and lead with it. Where both ways are named, "no reply" and "no response" are taken
  as said of the text and "no answer" as said of the call: "Call if no reply, prefer text" leads with Text, "Call if no answer
  please text" and "Text if no answer, call" with the call. Nor where the reply is the text's own, with its hours ("Text only.
  No reply on Shabbos"), or where nothing fails ("Please text if not urgent"; `NOTHING_FAILS`). **A note that opens with the
  way and says that way fails asks for no text** (`WAY_FAILS`): "Texts don't work", "Texts do not work", "Texting disabled", "Texts go to
  spam" and "Texts will be ignored" have no Text link, italics or not; "WhatsApp not working" keeps an italic number's Text link (a
  plain text may still arrive), and "Text off hours" says when.
  **A refusal is read with the words that follow it, up to the next way the note names** (`refusals`, 2026-12-23, after the
  fourth check): "No calls text after 6" is "No calls" and then a text after 6, with a full stop, a dash or nothing between.
  Punctuation ends nothing: the paper's line ends lose their full stops, and "No calls (after 9)" is about the hour. Those
  words give one of three answers:
  - *nothing more* (nothing at all, or words that say neither when nor of whom, `FILLER`: "No calls please", "No calls
    thanks", "No texts will be answered", "No text (landline)"): the refusal is outright. A refused call has no call link, a
    refused text no Text link.
  - *when, or of whom* (`WHEN`: "No calls after 9", "No texts on Shabbos", "No calls Fri", "No calls from agents", "No calls at
    work", "No calls in the a.m."; any figure too, but not a phone number's, an extension's or "24/7", `plain`): that link
    stays, with the note beside it.
  - *words nobody listed* ("No calls agents", "No calls mid-day"): a refused call keeps its link (in doubt the ad can still
    be called, and the note stands beside the link); a refused text loses its link (a text to a number that takes none is
    lost unheard, and the call link is still there). Round 3 had it the other way round, outright unless a listed when-word
    followed, and "No calls on Shabbas" and "No calls at work" lost their call link.

  **What leads up to the next way is that way's own, not the refusal's** (`LEAD_IN`, after the fifth check): "No calls - leave
  text", "No calls, send a text", "No calls. You can text", "No calls use WhatsApp" and "No calls - prefer text" are "No calls"
  and a text asked for: no call link, and a Text link on every number. Read as the refusal's own, "leave", "send" and "you can"
  were words nobody listed, and an ad that says "No calls" kept its call link and led with it. A thank-you in the shorthands
  seen so far ("NO CALLS THX", "TY", "TNX"), "message me", "write" and "me" say nothing more either.
  **The hours may stand in front of the refusal** ("After 9pm no calls", "Shabbos no calls", "Call 9-5. After 5 no calls"): the
  link stays, as for "No calls after 9" (they are read from the refusal's own sentence; a full stop ends the one before). So it
  does with of whom in front ("Agents no calls", "Brokers: no calls", `WHO`). With a way named beside the hours ("Text after 6
  no calls"), whose hours they are is not known: a doubt like any other, so the call link stays (and the ad leads with Text).
  The full stop of a short day or hour ends nothing ("No calls Fri. or Sat.", "Shabb.", "a.m."), and "PM me" is no hour.
  Words in front that say neither when nor of whom change nothing (`NO_WHEN`, after the sixth check): "No brokers, no calls"
  (they are refused themselves), "I am deaf - no calls", "Text if interested - no calls", "Text when ready - no calls" and
  "Text 1st - no calls" have no call link. A call offered in front ("Call if urgent, otherwise no calls") is a doubt, and so
  is a refusal that is only sometimes one ("May not answer calls", `HEDGED`): the call link stays.
  **A refusal said the other way round is a refusal** (`NOT_TAKEN`): "Calls not answered", "Calls unanswered", "Text, not calls"
  have no call link, "Text not accepted" no Text link. **Only where it is a statement about that way** (`saidOfAll`, after the
  sixth check): not a question ("Calls not answered? Text" is a call first), not what happens if ("Call if text not
  answered"), and for a call only where no doubt is left. "Blocked calls not answered" is said of those calls, so a word
  nobody listed straight before "calls" keeps the call link (`SAID_OF_ALL` lists what may stand there: the note's start, a
  mark, a figure, "only", "text", "please" and the like, as in "Text only calls not answered"), and one call that is not
  answered is a call that fails ("Call not answered - text"), not a refusal. A text is refused by any such statement: a text
  that may be refused is not offered. **Two ways joined are refused together**: "Texts and calls not answered", "Texts/calls
  not accepted" and "Both texts and calls not answered" keep the call link and have no Text link, as "No calls or texts"
  does, and with a when both links stay ("Texts and calls not answered on Shabbos"). Read as the second way alone, the first
  was a way the note asks for, and such an ad had a Text link and no call link. Only where texts in the plural or SMS are among
  them (`TWO_WAYS`), joined by "and", "or", "&", "+" or a slash, however many there are, and nothing straight before asks for
  them (`ASKED_FOR`: only, just, prefer, please; seventh check): "Text and calls not answered", "Only texts and calls not
  answered" and "Only texts, calls not answered" ask for a text. **What to do if a call fails is no refusal** (`ON_CONDITION`):
  "Text if I don't answer calls" keeps both links and leads with the call, and "Text if interested - no calls" is no calls. **A
  message is left with a call** (`LEAVE_WORD`): "Leave message calls not answered" keeps the call link. **A text that is not
  returned is not offered**; **a call that is not returned can still be made**: "Calls not returned", "Can't return
  calls" and "Won't return calls" keep the call link ("return" is not among the words that refuse). **"Will call back" is the
  advertiser's own call** (`CALL_BACK`), not a way the note offers: "Text only, will call back" is text only.

  "Or", "and", "nor", "&" and a slash join what is refused, however many ways (`CHAIN`: "No calls/texts/WhatsApp" keeps the call
  link like "No calls or texts"), and the words after are said of all of it ("No calls or texts after 9" keeps both links; "No
  text or WhatsApp", which is what the shorthand "NO TXT/WHATSP" becomes, has no Text link). **A second way that is asked for is
  not refused with the first**: "No calls or text only", "No calls or text preferred" (the paper's "NO CALLS/TEXT PREFERRED"),
  "No calls or text me" and "No calls or text ok" refuse the call and ask for the text. A comma parts two refusals ("No calls,
  no texts after 9" has no call link), and parts a refusal from what the ad asks for ("No calls, texts or WhatsApp" has no call
  link and a Text link). Said twice, the firmer one counts. A note that refuses both and names no other way to write ("No calls
  or texts", "No calls, no texts") keeps the call link and has no Text link: an ad is never left with no link at all. "No calls
  or texts, WhatsApp only" and "No calls or WhatsApp" are ads to write to: a Text link and no call link. A way the note refuses
  is not a way it names: "Calls only, no WhatsApp" is call only.
  **"Only" with a when is said of those hours** ("Text only after 9", "Before 10 text only": the call link stays and the ad
  still leads with Text; "Only call after 7" keeps an italic number's Text link). The when must be the note's own, not a
  refusal's ("Text only. No calls after 9" is text only). **A Text link the note asks for and no italics give goes to the number
  the note stands beside**, else to the first number. `contactOf` answers a listing of any shape (no numbers, a note that is no
  text, lists that are none) as an ad without that fact, and never throws. `checks.KNOWN_NOTES` lists the wordings the paper has
  printed so far: a note worded any other way is a build `WARN`, so that someone looks at which links it gets (then add the
  wording there). **A note beside one number is drawn with that number** (`contactOf(x).noteFor`): straight after its links in
  the cards, the table, a phone's opened row, the pop-ups, the kept copy of a visitor's note and the search pages; any other
  note comes after all the numbers. How to reach the ad stays one answer for the whole ad: "Text only" beside one of two numbers
  means no call link on either. **The note is not searched** (its "no" and "prefer" made "no basement" and "prefer single" find
  the wrong ads, and "Extension 55" a 55+ listing).
  **A tap on a Text link is counted as a "Text tap"**, apart from the call taps (owner, 2026-12-31; see "Visit, call-tap and map-open
  counts"). Every Text link carries what the call link beside it does: `data-area`, or `data-nocount` on a "No longer listed" ad.
- **The bedrooms cell can hold more than one figure**: "2 or 3" and a 2 over a 3 are `bedrooms` "2–3" (`bedrooms_num` 2,
  `bedrooms_max` 3), "3+" is "3+", "2+ DEN" is "2+" with `den`. In small type these ran into the code and the baths: "U1179_1059:5" +
  "2" + "or" was read as code `...:52` with 3 bedrooms, and a stacked "2 / 3" as 2 bedrooms, 3 baths. A range passes the bedrooms
  filter up to its top; in the Bd sort "3+" comes just after 3 and "2–3" between 2 and 3.
- **The ad's code is also printed whole in type of about 1.4 points** under the type letter, without the letters ("U1179_1059:5").
  `true_code` uses it only to put right a one-digit index that a bedroom figure was glued to. The id it had before is kept in `id_was`,
  and `markNotes` moves a visitor's note from the old id to the new one, once, for the same ad (`sameAd`). Nothing else about ids changed.
- **Some bath counts are drawn, not typed**: "3 2/2" is read as 3 baths and 2 half baths (a small 2 over a small 2; the paper's
  legend does not explain the small fraction and the owner has not confirmed this reading: see Open items), and the fraction, sometimes
  the 3 too, is a filled shape with no text. `read_drawn_baths` matches such shapes point for point against the outlines saved in
  `data/drawn_digits.json` (a big 2 and 3, a small 2, the slash) and gives `baths` "3" + `half_baths` 2. The cards and pop-ups
  say "3 ba 2 half ba", the table "3 ²⁄₂", the search pages "3 bath · 2 half bath"; "3 + 2 half" (`bathsLabel`) is what the kept
  copy of a visitor's note says. **It never guesses**: a shape it does not know in a listing's baths cell is a build `WARN` naming the ad.
  Add the new outline to `data/drawn_digits.json` from that row (the WARN's page; `page.curves`, points scaled to the shape's own box).
- **An ad set across the cells is running text** (Dec. 23, 2026, "Albert area": Type, BR and Baths cells, then one ad text where
  the rent, HUD and Telephone cells would be). The PDF gives a whole line of it as one word with the number inside
  ("Privateentry.Daily/weekly/monthly.Call/text347-578-4191."); that word used to be taken for the number alone and its text was
  dropped. `RUNNING_NUMBER`: three letters or more before the number, starting right of the rent cell, is the ad's text; it
  stays in the description with the number where the ad put it, and a number the ad says to text is in `texts`. Which number
  that is, is read from the ad's words whole and with their spaces back, not from the PDF's glued word and not from the
  finished description (`said_to_text(clean_comment(words, cut=False), running)`: on the run-together line "Callortext347-..."
  has nothing to tell "text" by, "Do not" may stand on the line above, and the description may be cut before the number, at an
  e-mail address or for its length). "Call/text ...", "Call or text ...", "Text or call ...", "Call/txt ..." and "SMS ..." say
  to text, unless the words straight before refuse it (`NOT_TO_TEXT`: "Do not text ...", "No calls/text ...", "No WhatsApp or
  text ...", "No calls, emails or text ...", "Unable to text ...", "Don't" with any apostrophe or none). A sentence or a clause
  that ends in the refusing word is over ("Pets: no. Text 347-..." and "If not, text 347-..." say to text), "No calls, text
  347-..." refuses the call alone, and a dash, a semicolon, a colon or a bracket parts what is refused from what is asked for
  ("No WhatsApp - call/text 347-..." says to text; with a comma there it may be a list of what is refused, and is read as
  one). **A number given for WhatsApp ("WhatsApp: 732-...") is not read as one to text**: that would be a new rule, and the
  owner's to make (Open items).
  **Whether a row is set across the cells is read from the page's drawing** (`row_marks`: `phone_cell`, after the sixth
  check). A row's Telephone cell is a ruled rectangle of its own (`PHONE_CELL_X`); a row set across the cells has none. Where
  the cell is drawn, a word that opens with the number is the Telephone cell's, with the description's first word glued on
  (already in the comments), and a word with a figure in it there is the debris of a shattered number, as before. Where it is
  not drawn, what stands right of the rent cell is the ad's own words, all of them, and **its numbers are read from that whole text** (`TEXT_NUMBER`, seventh check; before
  it they were read line by line, and a line was lost where the number followed "or" or "at"): each is one of the ad's
  numbers and is set off with a space, also where the next word is a figure ("347-578-4191 24/7." arrives as
  "...419124/7."), and one broken at a line's end is joined first (`BROKEN_NUMBER`: "Call (347)" over "578-4191." was stored
  as 732-578-4191, a stranger's number). Seven figures after a "$" or before "/week", "sq" and the like are a price or a
  size. Nothing in such a row is a note under the number. Where most rows of a page of 8 rows or more show no Telephone cell,
  or no row of a page of 2 to 7, the column is drawn somewhere else and nothing is concluded (`phone_cell` is None, and
  the build prints a `WARN` through `parse.ODD`): every row is read as it was before this rule. Dec. 16: 9 of 246 row bands
  have no Telephone cell (the seven ad rows the build leaves out, and the two Reserve rows of code `1131_977:15`, which are
  set in cells of their own with the number where the rent would be); Dec. 23: 5 of 228 (two banners, the two Reserve rows
  and the Albert-area ad). Both lists parse to the same listings as before the rule, byte for byte.
  Such a row is listed like any other (it offers a rental); whether the owner counts it as an ad,
  like the "FREE" entry, was not asked. **Where a neighbouring display ad bled into a description, the text is cut at the
  banner's words** (`clean_comment`: a web or e-mail address, "Visit us", "Luxury Living", and "CALL OR TEXT" in the banner's
  capitals only: cut at those words in any case, an ad's own "Call or text 347-..." lost that sentence and all after it). An
  address that begins with "www." is cut too where its full stops got their spaces back ("www. name. com").
- **The rent cell** (`read_rent`, 2026-12-31): a rent can be printed by the week, "500/wk" (published as $500 a month on Dec. 30: only the
  word "week" was known). With both rents ("700/wk" over "1750/Mo") `rent` is the month's and `rent_week` the week's, shown as the tag
  "Or $700 a week". A word in the cell beside a figure that is not in `RENT_WORDS` is a build `WARN`: a unit nobody knew must not pass
  in silence again. "Flexible" is known and not shown.
  "Unfurnished" under the one rent (Lakewood Commons, $3,900, offered both ways) is `rent_for`, shown as the tag "Rent is for unfurnished"
  unless the ad is unfurnished only (owner, 2026-12-31). With two figures in the cell nothing is said.
- **An ad can be printed twice in the same spot** ("Newly Newly renovated, renovated,"): `_printed_once` reads each word of the
  description once per place.
- **The We-pay cell holds the legend's letters, or now and then a word** (`read_wepay`). G, E, W, H count only when the cell holds
  nothing else. "HOA" (the Fairways house, Dec. 16 and 23) was read letter by letter as H, so the page said the landlord pays the
  heat. A word that `WEPAY_ALSO` names is stored in `landlord_pays_also` (["HOA"]) and shown after the utilities: "HOA included"
  on a card, "Landlord pays: HOA" on the search pages, and the word "hoa" finds it (`LakewoodSearch.paysList`). The Landlord
  pays filter has the four utilities only. Any other word there is a build `WARN` and is not shown: if the landlord does pay it,
  add it to `WEPAY_ALSO`.
- **The "Can accept HUD?" column is deliberately not read** (2026-12-23). The old `accepts_hud` flag was wrong for most rows and was
  taken out of the parser, the data and the fixture; the page never showed it. Whether to show the paper's HUD mark at all is the
  owner's decision and a lawyer's question first: never add a HUD tag, filter or field without the owner asking. A test fails on any
  key or word "hud" in the page's data and code.
- `parse.ODD` collects what a cell would not give up (an unreadable bedrooms cell, an unknown drawing, a page whose fonts could not be
  read at all: the listings still parse, without these facts); `build.py` prints each as a `WARN`. `checks.check(..., marks=True)`
  (the build) warns when most apartments have no `basement`, most listings no `furnishing`, few numbers are in italics or there is
  no note at all: the PDF's fonts or colours changed, and the page would otherwise just quietly show less. It also warns when a
  mark was read but is **the same on every row** (`checks.alike_marks`, 20 rows or more: every apartment a basement or none of
  them, no dark box at all or dark boxes only, more than 97 ads in 100 with a number in italics, where the real lists have about 85): a
  bold face whose name no longer says bold does that, and each row still has
  its mark. **The build leaves such a mark out of the page** (`build.drop_alike_marks`: no `basement`; or no `furnishing`, with
  `furnished` from the ad's own words alone; or no `texts`, except a number the ad's own words say to text, "Call/text
  347-578-4191", `parse.said_to_text`) and prints a second `WARN` saying so: the weekly routine publishes
  whatever builds, and a page that says less is better than one that calls every apartment a basement. The Type filter's
  **No basement apartments** box is offered only when the list carries the mark, and it also leaves out an apartment the paper
  marks neither way (13 apartments in 14 are basements, so an unread one is not shown as "not a basement").
- **Tests from real rows:** `tests/fixtures/pdf_rows.json` holds 28 real rows as the parser meets them (22 of the Dec. 16, 2026
  list, two of Dec. 23, four of Dec. 30: words, characters with fonts, drawings); `tests/test_parser.py` puts them on a stand-in page (`PdfPage`)
  and runs the real parser. Add a row with `python3 tools/pdf_row_fixture.py MasaRentals.pdf name=page,id` (`--list PAGE` shows
  a page's rows), then assert what the PDF shows: look at the row in the PDF itself, do not copy the parser's answer (The
  Reserve's suite turned out to be a skinny A).
- Checked 2026-12-23 against four independent readings of the Dec. 16 and Dec. 23 PDFs (type, box, bedrooms, basement, phones,
  italics, codes, notes: all 239 and 226 rows agree; baths: all but the drawn ones, which the readers found). A review of the
  whole change the same day found 35 things, all in how the page used what was read (HOA, the note's number, the search, the New
  tag) or in spacing; what was fixed is in the tests named `ReviewOfDec23` and in this file, what was left is under Open items.
  A second, independent check of the fixed change found 19 more; confirmed were the New tag on renewed ads, a `listings.json` of
  the wrong shape stopping the build, an all-alike mark going out with only a warning, "WhatsApp" printed as "Whats App" in a
  description (`clean_comment` now keeps it one word), note wordings read wrongly, and three ways of typing a search ("walk
  out", a word with its full stop, "not a basement"). A third check, of those fixes, found 15, 7 of them confirmed and none
  visible on the Dec. 16 or Dec. 23 list: "No text" followed by other words kept its Text link, an ad that prints "walk out" in
  two words was no longer found by it, letters of other alphabets were cut from typed words, an ad whose numbers are no list
  stopped the build, an all-alike italics mark took with it a number the ad's words say to text, and two statements in this file
  were wrong. With them went what its checkers noted in passing: typing "constructor" stopped the search, the same day's list
  under another wording of its date was taken for the list before, a second home under a listed ad's code was called listed
  before, and an ad whose issue number did not read lost its New tag. All are fixed and described in this file. A fourth check,
  of those fixes, found 12, all confirmed, all small. Ten showed on no row of the Dec. 16 or Dec. 23 list: note wordings read
  wrongly (a when-word nobody had listed lost the call link; "Text only, no calls or WhatsApp"; a line end without its full
  stop; wordings such as "Texting only" and "Pls text"), a number the words say not to text read back as one to text, a typed
  word with an unseen character or an emoji at its end, a `--previous` file the build could not use losing what `listings.json`
  remembered, and two statements in this file. The other two were older than the whole change and on the published page for
  anyone who typed them: a search word typed with a full stop was read as a place ("house." as School House Court, "forest." as
  Forest Park), and an everyday word of the ads as a misspelt street ("rent" as Rena Lane, "march" as Marc Drive). All are fixed
  and described in this file. The fixes were then compared with the rules before them on every saved build of the lists of Nov.
  25 to Dec. 23 (42 files, 9,929 rows): the same links, New tags and lists, and the same listings found for every word of the
  ads typed alone, with or without a mark after it. A fifth check, of those fixes, found 30 (how a note is read 12, the build
  and the parser 9, typed words 4, this file and the tests 5; three things were found twice); its second readers confirmed 26
  and called 4 no defect. Several were things the fourth round's own fixes had broken: "No calls" followed by the words that
  lead into the text it asks for ("No calls - leave text") kept its call link; "Text if interested" no longer led with Text;
  "TXT." was glued to the word after it; a sentence that ends in "no" refused the "Text 347-..." after it; the shul "mordy
  shteibel", typed as an ad spells it, was a word search; and one pasted word with a thousand signs in it stopped the search for
  seconds. The rest were older or new ground: hours in front of a refusal, a refusal said the other way round, the same list
  under a date that does not read taken for the list before, a `listings.json` that cannot be read, text no file can hold,
  sitemap dates lost for good, an emoji as a phone sends it, and tests that never ran the page's own reading of the search box.
  On a real list two things showed: "mordy shteibel", and the Albert-area ad's own number on three search pages (a call link in
  its words, a call and a text link under them). Of the four called no defect, two are what a rule costs ("eat end", "texts":
  see "Typing a place") and are left; `contactOf` was made to take any shape anyway; and of the search pages' numbers only the
  Albert-area ad's two answers were made one: a number an ad gives for WhatsApp stays a call link (a new rule would be the
  owner's). Two things added beyond the findings were taken back when the second readers questioned them (a stem for the ads'
  words, a Text link on the search pages for any number the words say to text). All 26 are fixed and described in this file.
  Compared again on the 42 saved builds: the same links, New tags and lists; the same listings for each of 8,389 words of the
  ads; the same reading for 26,158 typed forms (each word, with a full stop, in the plural and in the singular); and of 4,165
  typings of the places' and shuls' names (535 names, typed whole and word by word: the streets were not among them, and no
  name was typed a letter at a time), only the bare "shtiebel" and "shtibel" read differently. The 465 rows of Dec. 16 and
  Dec. 23 are reached exactly as before. 323 of 327 single faults put into the changed code made a test fail (that round's own
  sample, which was not kept with the code).
  A sixth check, of those fixes, found 24 (how a note is read 6; the parser, the search pages and the build 9; typed words
  3; this file and the tests 6; one thing was found twice). Its second readers confirmed all 24, two of them of middle weight
  and the rest small, and none shows on the Dec. 16 or Dec. 23 list. Nine were things the fifth round's own fixes had broken:
  a note that turns away only some calls ("Blocked calls not answered") lost its call link; "Calls not returned" and "May not
  answer calls" were read as a flat "No calls"; words in front of "No calls" that hold "if", "when" or "brokers" kept the call
  link ("No brokers, no calls"); a note that asks for a text and falls back on the call led with the call ("Text first - call
  if no reply"); "Texts don't work - call" was read as asking for a text; "Text if I'm busy" led with Text; the Text link of
  an ad set across the cells was lost where its description was cut before the number; "No WhatsApp - call/text 347-..." was
  read as a refusal to text; and half-typed, "shtei" no longer began Gerrer Shteibel. The rest were older or new ground: how
  an ad set across the cells is read (a line with a figure in it dropped whole, a line that opens with the number, a second
  number on a line, a note made of pieces of the ad's own words), a seven-figure number in an ad's words dialled without its
  area code on the search pages, half a character in a line the build prints, two statements in this file, tests that no
  single fault could fail, and two faults of the search box that were on the published page: Enter kept the drop-down's first
  row and not the place the line names ("shonny court" kept Shannon Court in Howell, "raintree pool" kept nothing), and a
  street typed with its suffix was its neighbourhood and the search word "road" ("pawnee road" put the Pawnee listings after
  every ad that says "road"). All are fixed and described in this file; the statement that a build which cannot write leaves
  every file as it was is put right in its own place (it holds for text that cannot be written, not for a full disk).
  Compared with the fifth round's code: the same links, New tags and lists on the 42 saved builds, the same listings for each
  of 8,389 words, and the same reading for 26,158 typed forms; both PDFs parse to the same 239 and 226 listings, byte for
  byte, and their 465 rows are reached as before. **Every name the page knows was then typed a letter at a time** (Dec. 23:
  3,030 names and other spellings of places, shuls and streets, 26,014 texts): the drop-down's first row is the same for
  every one, and 128 read differently, all of them meant: 120 are a neighbourhood's own street, which
  went from the neighbourhood and a search word ("albert av") to the neighbourhood alone; 6 are a half-typed shtiebel, now
  the shul and no longer "Did you mean"; and "belz shtib" / "belz shtibe" are the shul, no longer Belz Shlav Beis and a word.
  **The single faults are now kept with the code** (`tools/faults.json`, run by `tools/faults.py`): 868 faults at the time, which were
  the fifth round's, the sixth check's own sample (160 faults; those that still fit the code), and new ones for what this
  round changed, among them one for every word of the lists it added, each written for the code as it stands.
  Ten more that were tried change nothing that a visitor or the paper can make happen, and are not in the list: "write" and
  "please" stand in two of the note reader's lists; "will not" is read by its "not"; two guards of `ownStreet` that no
  street's name reaches; the keyword rows' counts are keyed by a number; only a previewed place carries its item; and two
  changes to which of an ad's numbers its words are asked about, which need a number written out and another glued in.
  **Writing the word-by-word tests found four more things**, each fixed with its test: "Texts and calls not answered" had a
  Text link and no call link (the fifth round's `NOT_TAKEN` read the second way alone; two ways joined are now refused
  together, see above); "Texts do not work" led with Text (only "don't" was read); in an ad set across the cells a line that
  opens with one number and holds another gave the ad no Text link ("Call/text" over "347-... or call
  732-...": the first number was never asked about); and two hour ranges in a note lost the hours ("No calls 9.30-11.30 2.30-4.30" read "No calls"). Four words came
  out of the lists because they change nothing ("will not" and "can not" in `NOT_TAKEN`, "it's" in `NOTHING_FAILS`, "we are"
  in `NO_WHEN`). The 1,110,287 note wordings the checks had collected were then read with the code before and after these
  changes: none reads differently (no check had written a pair or a written-out "do not"; the wordings of the new tests do).
  A seventh check, of those fixes, found 33, 30 of them low and none on the Dec. 16 or Dec. 23 list, and all were worked through
  on 2026-12-24 together with the other session's "Listed since": notes that say what to do if a call fails, ways that fail
  with a second line under them, more ways refused together; an ad set across the cells read as one text; prices and sizes on
  the search pages that became 732 numbers; "clifton ave", "west kennedy", "cedar street" and "basement squankum rd"; pasted
  texts; the two files named above; and wrong statements in this file. Compared with the code before it: both PDFs parse to
  the same 239 and 226 listings byte for byte, and on the 42 saved builds (9,929 rows) the links, lists, New tags by code and
  the listings found for 8,389 words are the same. The list of single faults is now 950 (run in
  parts, file by file); each makes a test fail. Another 13 or so that change nothing are not in it.

## Streets ("sort by nearest this street")

`streets.json` holds every named street in Lakewood Township, plus (owner: only the Jewish neighborhoods of the
surrounding towns) the streets within 0.9 mile of each place in `places.json` that lies outside Lakewood, as simplified lines (OpenStreetMap, ODbL; the
page credits "OpenStreetMap contributors"). `build.py` embeds it in the page; the search box suggests any street,
sorts by distance to the street's whole line, and offers intersections ("clover & ocean").
- Rebuild (streets rarely change; the weekly routine does not do this): `python3 tools/build_streets.py --fetch`
  (about 25 minutes, one polite request per map tile; also fetches town borders and the state routes) or `--cache DIR`
  to rebuild from saved tiles. After adding a place outside Lakewood to `places.json`, rebuild so its streets are covered.
- Town labels come from the real borders in `data/town_borders.json`; suggestions list Lakewood's streets first.
- Owner-defined neighborhoods win: a street with the same name as one (Clover Street / "Clover") is kept in the
  data, flagged, so intersections work, but it is not suggested as a second entry.
- It was spot-checked against Google Maps on 2026-11-22 (six streets within 0.003 mi; tests record it). These are
  street lines only; the places listings are pinned to still come from `places.json` (Google-checked).

## "Jackson" / "Toms River" alone = the Jewish area there (owner, 2026-11-24)

A listing that names only a town is not pinned at the township centre (Jackson's is far west of where the community is). `geo.town_centers`
averages the listings that name a place inside that town (or, with fewer than 3, the named places in `places.json`), and `geo.apply_town_centers`
moves the town-only listings there (Jackson, Toms River, Howell, Manchester, Brick; not Lakewood). The "Jackson", "Howell"... entries in the
"Near" drop-down use the same point, and the dashed circle is as wide as that area (`geo_area_miles`, 0.5 to 1.5 mi). It is recomputed every
build, so it follows the week's listings. Verify the result against Google Maps when it looks off.

## Heritage Point (Howell)

"Howell / Heritage Pt." is pinned at Google Maps' Heritage Dr, Howell 07731 (place `heritage pt`, shown as "Heritage Point", also "Heritage Drive"). The owner is
not sure whether the neighbourhood is called Heritage Point or Heritage Drive; Google has no "Heritage Point". Streets around it were added to `streets.json`.

## Wilson Avenue (by Yesodei Court): a street no map shows (found 2026-12-16)

"Wilson / Yesodei Ct." (Dec. 9 and Dec. 16, 2026 lists) is **Wilson Avenue**, a Lakewood Township street that Google Maps, OpenStreetMap
and the state road data do not have. It is a 50-ft right-of-way on the Township tax map (sheet 110.01) and in the Township street list,
running north-south one block (about 230 ft) west of Yesodei Court, between Lakewood Commons (Coles Way) and the Yesodei Court blocks; it
was woods until 2025. The ad is one of the 18 new townhouses between the two streets: Planning Board file SD 2605, "Yesodei Court &
Wilson Avenue" (Block 821 Lot 1, approved Jan. 7, 2025; the applicant's cover letter is headed "Wilson Ave / Yesodei Ct"); the tax lists
address 17 of the 18 homes 101-152 Wilson Avenue. The owner did not know the name: it was found in the Township's public records
(lakewoodnj.gov: Planning Board approvals list, minutes of Jan. 7, 2025, the planning folder for SD 2605) and saved on the owner's say-so.
- `places.json` has two entries: `wilson avenue` ("Wilson Avenue", also "Wilson" and "Wilson Ave"), a point on the street beside the new
  homes, and `wilson yesodei ct` ("Wilson Avenue & Yesodei Court"), the middle of the 18 homes, which is where the ad is pinned. The card
  reads "Wilson Avenue & Yesodei Court, Lakewood" and the ad is in the Street list under both streets. The pair is never a suggestion of
  its own (`geo.picker_entries` drops a corner that sits on a place named after one of its streets).
- **Both points are APPROXIMATE**, worked out from the state parcel outline and the approved plan, because Google has nothing to check them
  against (2026-12-16: no Wilson Avenue in Lakewood, woods in its satellite picture; the nearest address it knows, 136 Yesodei Ct, is
  0.02 mi from the pin). Which of the 18 homes is advertised is not known. When Google Maps shows the street, take both points from it.
- It is not in `streets.json`, so the saved place (not hidden) is what typing "wilson" finds. Once OpenStreetMap has the street and
  `streets.json` is rebuilt, set `"hide": true` on `wilson avenue` like every street the street data has; a test in `tests/test_geo.py`
  (`WilsonAvenue`) fails at that point to say so.
- A house number ("125 Wilson Ave.") is an address: see "Addresses are never neighbourhoods" (`"neighborhood": "wilson avenue"`, after
  asking the owner).
- Not the Wilson of another town (the nearest, Wilson Drive in Howell, is 3.7 miles away), and not the short unnamed street that crosses
  Yesodei Court, which is a private drive.

## Titles: a listing with a street is "Street, Town" (owner, 2026-12-02)

`geo.standard_location` (called from `build.locate`) rewrites the location a card shows whenever the listing has a street, in its
location or its description. The PDF's own text stays in the hidden field `location_printed`; **the pin, the neighbourhood and
street lists and `neighborhoods_seen.json` all use the printed text**, so they do not depend on the title.
- Format: street(s), then neighbourhoods as printed, then the town. "Medina Rd." is "Medina Road, Lakewood"; "Ridge Area" is
  "Ridge Avenue Area, Lakewood" (the word Area stays); a printed "Whitewater Ct. / Toms River" is "Whitewater Court, Toms River".
- **Two streets are an intersection, written "A & B"**: "Central / Monterey" is "Central Avenue & Monterey Circle, Lakewood". A saved
  intersection entry in `places.json` ("Sunset & James") supplies its own name ("Ridge / Bergen" is "Between Ridge Avenue & Bergen Avenue").
- Street plus neighbourhood: "3rd Avenue, Pine Lake Park, Manchester".
- **What is a street:** a saved place whose name has a street word or number ("Medina Road", "10th Street", "Route 88"), or whose
  entry has `"street": "<full name>"` for names saved without the suffix: Squankum Road, Monterey Circle, Hope Chapel Road, Leonard
  Street, Miller Road, Saint Nicholas Avenue, East End Avenue, Shonny Court, Saint Katherine Place, Prospect Street. A name with
  neither is a neighbourhood and stays as printed (Arlington, Clifton, Harfield, Topaz, Locust, Oak Glen, Brook Hill, and Ramtown,
  which is a town). Add `"street"` only when the owner says a name is a street.
- Addresses ("415 Laurel Ave.") and listings with no street stay as printed.
- **Streets in the description:** a street that says where the home is (not after avoid / near / off / behind / far from: "Avoid
  Route 9." changes nothing) is added to the title and to the listing's `areas`, so the lists count it under that street. A town-only
  ad (`geo.locate_by_description`) also gets its pin from a *saved* street in that town (`"skip_center": true` on such an entry keeps it
  from moving where a plain "Toms River" / "Jackson" listing is pinned); a description street not saved yet is a build `WARN`:
  check it on Google Maps, add it, rebuild.

## Not every listing location is a neighbourhood

A vague phrase in a listing ("Prime Jackson Area", "Lakewood Area") is not a neighbourhood. It may get a guessed pin in
`places.json` so its listing still sorts by distance, but set `"hide": true` on that entry so it is never offered in the
"Near" suggestions (`geo.picker_entries` skips hidden entries; listings still resolve to the pin). When the owner says
where it belongs, add `"neighborhood": "<place key>"` and its listings are counted there in the lists.
- **"Prime Jackson" is Jackson** (owner, 2026-11-26): listed under Jackson and placed exactly like a plain "Jackson"
  listing, at the middle of Jackson's Jewish area (`"town_center": "Jackson"` on its entry). Never shown by that name.
- **NPGS** (owner, 2026-11-26) means the little neighbourhood behind the NPGS store ("NPGS - Jackson" on Google Maps,
  2080 W County Line Rd), near Brookwood 1.
- **"Fairways" is the neighbourhood** (owner, 2026-11-26), typed and in the lists, not the street Fairways Boulevard
  (`"aka"` on the `fairways` place).
- **55+** (owner, 2026-11-26): the lists have one row, "55+ Communities" (called "55+ Communities (Fairways / Enclave)" until
  2026-12-16, when the owner put Horizons in it too), pinned midway between the Fairways and the Enclave. The Fairways, the Enclave,
  the Enclave address, Horizons (Horizons at Woodlake Greens, by Joe Parker Rd) and a vague "55+Community" are counted in it
  (`data/neighborhood_also.json`). It is `"list_only": true`: never a typed suggestion, where "55+" offers the 55+ filter.
- Description words that slip into a location ("KITCHENETTE. PRIVATE") are never places: no `places.json` entry
  (`geo.looks_like_description`; the geocoding tool skips them).

## The Neighborhood and Street lists (owner, 2026-11-26)

`LakewoodSearch.listGroups` feeds the search box's "Neighborhoods" and "Streets" browse lists and the Table view's side
list (neighbourhoods only). It takes **every** `/`- or comma-separated name in each listing's location (`namedPlaces`; a town
written after a name does not count) plus its `areas`, matches each to a place with the search (`placeForName`), and
merges names that mean the same place. "Ridge / Negba St." is listed under Ridge and under Negba Street.
- **The lists show only places with a current listing** (owner, 2026-11-26). Never show "0 listings" rows.
- **Typing still finds every saved place**, listing or not, and sorts nearest-first from it (owner, 2026-11-26).
- **A listing counted under a place is "right here" for it** (owner, 2026-12-09). `markListed` gives each listing `_at` (the rows it is
  listed under), `originMiles` makes its distance 0 for that place wherever its pin is, so picking a row (or typing the place) puts
  the row's own listings first, and the card says how it relates (`placeLabel`): **"On Ridge Avenue"** when the listing is on the
  street (a street named, or a corner of streets; a corner row says "At"), **"Ridge Avenue area"** when it says Area or is "Between
  A & B", and **"In Brook Hill"** for a neighbourhood. A street always uses its own name (the "Ridge" neighbourhood row still says
  "On Ridge Avenue"). A listing that is only physically near, within 0.15 mi, still says "Right here". The pin does not move.
- **Every listing must be in at least one of the two lists.** A name that matches nothing is silently dropped, so
  `build.py` prints a `WARN` naming such listings (`tools/check_lists.js`, needs Node). Fix them with a place, another
  spelling or one of the rules here.
- A name ending in Street, Road, Court, ... goes in the Street list. **Streets people also mean as an area go in both**
  (`data/area_streets.json`: Medina Road, and Ridge shown as "Ridge"). Add one only when the owner names it.
- **Abbreviations** (`placeTokens`): Rd, Ct, Ln, Rt are read as Road, Court, Lane, Route, and "County Ln" as County
  Line, both when typed and when matching list names.
- **Another spelling is the place**: a `places.json` entry's `"aka"` is used both by the search and to put listings on
  the map. "Heart of Ridge" is Ridge (the middle of Ridge, Ridge Ave at Nowlan Pl) and "Wyndham 2" is Wyndham; neither
  gets its own entry in the lists.
- "Laurel" is Laurel Avenue and "Manetta" is Manetta Avenue (`data/preferred_streets.json`, see "Typing a place").
- **"Brook" is Brook Road and "Monmouth" is Monmouth Avenue** (owner, 2026-12-09), not Brook Hill or Monmouth Views, which are always
  written out ("Squankum / Monmouth" is the corner of Squankum Rd and Monmouth Ave). They are `"aka"` on those entries; when two places match
  a typed word equally well, the one with the shorter matching spelling comes first (`suggestPlaces`). Do not give one building the
  spelling of another: Beis Shalom had "BMG" as a spelling, which would now put it ahead of the BMG campus.

## Every place is saved permanently (owner, 2026-11-26)

Being left out of the lists is about display only. **Never delete a place because no listing names it now.**
- Neighbourhoods live in `places.json`; every real name any list has used belongs there (checked on Google Maps), with
  other spellings as `"aka"`. Delete only what the owner calls wrong or junk.
- Streets live in `streets.json` (OpenStreetMap lines). A `places.json` entry for a street that `streets.json` already
  has is `"hide": true`: it pins listings, while the search offers the street's whole line.
- Shuls live in `shuls.json`.
- The weekly routine cannot add places. `build.py` records every name a list uses in `data/neighborhoods_seen.json`
  (a backup record, not shown) and warns about names missing from `places.json`: add them in a local session.

### The nine old names from the Aug. 26 list (settled with the owner, 2026-12-09)

All are saved in `places.json` (none is in a current list). **Cov.:Downing** is Downing Street in Coventry; **Daniella Way** is Danella Way,
Howell, in **Monmouth Ridings** (both saved); **Satmar** (as in "Rockwell / Satmar") is the Satmar Lakewood shul, 20 Marble Way, by The
Rockwell (shown as "Satmar", area & shul); **Monmouth Manor** is in Howell, pinned APPROXIMATE at Google's "Views at Monmouth Manor";
**Gardens at Locust** is Locust Grove; **Brookhill** is Brook Hill (two words); a bare **Belz** is Belz Shlav Beis, the Belz section nearest
Vine Park, so "Vine Park / Belz" is pinned between the two (typing "belz" now offers Shlav Beis first); **"Ford / Kent area"** is the corner of
Ford Road and Kent Road in Howell (the "Ford" part still reads as Ford Avenue in the lists); **Sunset Grove** is at Sunset & James, with the
shopping across the street (NPGS - South Lake, Google Maps; NPGS - Jackson is the other store, see above).

## Search words (site/search-core.js)

- `CONCEPTS` are groups of words that mean the same in these listings (boy = bochur = bachur = guys = men ...). Add a
  line to teach the search a new group; words match as whole words, and typos/spellings (6+ letters) are forgiven.
- **A word of its own is never read as a typo of another** (2026-12-23). `enrich` counts how many listings use each word
  (`x._vocab`). A word that 3 or more listings use (`USED_BY`), one of the search's own words, or one of `OWN_WORDS` is spelled
  right (`ownWord`); two such words match each other only as forms of one word (`sameWordForm`: "months" / "month",
  "upgraded" / "upgrades"). "Finished" was two letters from "furnished": "finished basement" found 62 listings for the 14 that
  say it, and the keyword "furnished" 18 homes that only say "finished". A word that one or two listings use may be an
  advertiser's slip ("seperate", "basment") and is matched both ways as before, and so is a typed word no listing uses.
  `OWN_WORDS` holds the words that must not depend on a week's count: finished, unfinished, unfurnished, and three everyday
  words the search read by their sound as its own ("family" as female, which found the ads that say "girl"; "minimum" as
  minyan, 19 ads that say "shul"; "required" as retired). Add a word there when a real word is seen to find another's ads.
  Still so: "minute" finds "month" in a week when fewer than three listings say "minute".
- **"un-" turns a word round** (`saysPiece`): a typed word found only as the tail of a word that starts with "un" is not
  found ("unfinished basement" does not say "finished basement", "unfurnished" not "furnished"; "sunroom" still says "room").
- **What the paper marks with its type is searched apart from the ad's own words** (`x._marks`: "basement" for a skinny A,
  "furnished" for a light or split box, "den"). A mark is found by its word from the word's beginning ("basem"), never by a
  piece of it ("shed" is not in the furnished mark). A typed word straight after finished, unfinished, full, partial, walkout,
  no, not, non or without (`MARKS_ASIDE`), or after one of those and "a", "an" or "the" ("not a basement"), is answered by the
  ad's own words only: "finished basement" and "full basement" are about a house's own basement, and "no basement" asks for
  the opposite of the mark. Dec. 23 list: "basement" 107 (30 before the marks were read), "finished basement" 14, "no basement" 1.
- **Punctuation typed with a word is not part of the word** (`queryTerms`, used by the search, by the page's "Also matching
  related words" line and by the drop-down's keyword rows): the words are split at spaces and at a comma or semicolon between
  words, and what stands at a word's two ends is taken off, so "basement." and "furnished, basement" are those words. What is
  inside a word stays ("55+", "w/d", "walk-out", "$2,000"). With its full stop a word was looked for letter for letter and
  missed the word groups and the paper's marks ("basement." 20 listings for 107, "basement apt." none). Punctuation typed alone
  is looked for as typed. **What is taken off is whatever is no letter and no figure, of any alphabet** (`edgesOff`, with
  `EDGE_BEFORE` and `EDGE_AFTER`: a full stop, a bracket, a full-width comma, an emoji, a degree sign; a "$" stays in front and
  a "+" behind), never a letter: a word in Hebrew letters or with an accent is looked for as typed (it was cut away: "pool שול"
  was searched as "pool", and the page said the listings mention it). A browser from before 2018 does not know "a letter of any
  alphabet" (`\p{L}`): there the rule falls back on the marks English is written with, so the page still works. **What cannot be
  seen is taken out wherever it stands** (`UNSEEN`: a soft hyphen, zero-width spaces, the direction marks a phone puts round a
  copied number, and what a phone sends with a picture: the selector that says "draw this as a picture" and a keycap's frame;
  with them "pool ❤️" found nothing and "house ❤️" was School House Court). **The end of a word is found in one pass**
  (`edgesOff`): the first pattern for it tried again from every sign, so one pasted word with a thousand signs between two
  letters took about three seconds a search. Still slow: 200 typed words take the place reading about two seconds.
- **A walkout is a basement, a basement is not a walkout**: an ad that says "walkout" / "walk-out" is found by "basement",
  and typing "walkout" finds only the ads that say it (as one of the basement group's words it found every basement). Two
  words are the same word, typed (`normalizeQuery`: "walk out basement") and printed (`searched`: an ad that says "walk out
  basement" is found by "walkout" and by "walk out"), but never "walk out of". An ad that names where its door leads ("walk
  out to the deck", onto, on, into) says "walkout" and is not counted as a basement for it (`WALK_OUT_SURE`).
- **"hoa"** (also "homeowners") is a word group of its own: without it the three letters were read as a place, Howard Drive.
- **No typed or printed word is looked up in a plain object.** The search's word tables (`WORD_CONCEPTS`, `VOCAB`, `SAID`,
  the cache `termConceptCache`, `stems`, `loose`), the lists' table of printed names (`placeGroups`) and the page's keyword
  rows (`keywordRows`) are made with `Object.create(null)`, and the tables that are plain objects (`PLACE_ABBR`, `SHUL_SPELL`,
  `SHUL_GENERIC`, `OWN_WORDS`, the owner's `preferred` street words) are asked with `hasOwnProperty` or for their own value:
  typing "constructor" stopped the search, an ad that printed the word would have stopped the whole page, and the word was
  never offered as a keyword row.
- The note under a phone number is not searched (see "What the paper says with its type").
- **55+ is a search term and a one-tap filter** (plus one row in the neighbourhood list, see above): "55+", "55 plus", "over 55", "senior", "active adult"
  all normalise to `55+` (`normalizeQuery`); the "55+" chip in the search bar sets `S.age55`; typing a 55+ word offers
  "55+ communities" as a topic suggestion. A listing counts as 55+ if it says so or is in the Fairways / Enclave.

## Abbreviations in descriptions (abbrev.py)

Masa U'Matan charges by the word, so descriptions are shorthand ("Av. imm.", "furn. apt.", "lg. bkyd.", "WD", "SS appliances").
`abbrev.expand` spells them out in `parse.clean_comment` (one left-to-right pass: it drops the abbreviation's own full stop
mid-sentence, keeps it at a sentence end, and follows the original's capitals). Abbreviations with two meanings look at the
neighbouring words (Sep. 1 / Sep. kitchen, 10 min. walk / 3 mo. min., Inc. wifi / incl.). Add a new abbreviation as a rule
in `RULES` plus a test in `tests/test_abbrev.py`; check the real descriptions after a change (the weekly build warns on
odd long words, but not on abbreviations nobody has added yet).

## Shuls ("near this shul")

`shuls.json` lists the synagogues / shuls / batei medrash within ~9 miles of Lakewood (229 on 2026-11-26; 18 of them show in the
drop-down as their neighborhood), harvested from Google Maps search results (coordinates are Google's own place points, so they
need no extra check). The search box suggests them by name, with their street and town ("shul · 958 E County Line Rd ·
Lakewood"), Lakewood first, and sorts by distance to the shul (the "Within" menu goes down to ¼ mile). Spelling variants
(bais/beis/beit, medrash/midrash) are folded together in `search-core.js` (`SHUL_SPELL`), and so are the spellings of
"shtiebel" (`SHTIEBEL`: shteibel, shtibel, shtiebl ...); generic words ("shul", "congregation") are ignored when something
specific is typed. Any spelling of "shtiebel" typed whole offers all four shtiebels (2026-12-23; typed alone it reads as the
first of them, Gerrer Shteibel), and "mordy shteibel", which is how an ad spells it, is Mordy's Shtiebel. **Half-typed, a
spelling is still the beginning of the name as that shul writes it** (2026-12-24, sixth check): `rankShuls` ranks a name
with every spelling made one and as it is written, and takes the better (and, half a step behind, with a half-typed spelling
of any kind read as the word: "belz shtei" is Belz Shtibel), so "shtei" is Gerrer Shteibel and "belz
shtib" is Belz Shtibel. With every spelling made one first, "shtei" began no name at all: the line said "Did you mean Gerrer
Shteibel?" for a beginning typed right, and Enter kept Shetland Drive.
- Names are shown as people say them: "Congregation"/"Cong." is dropped (`geo.spoken_shul_name`), nobody says it.
- A shul that is also a neighbourhood shows **once**, as the neighbourhood ("Kol Shimshon", "Lutzk", "Westgate", ...): `geo.merge_shuls`
  folds a shul into the same-named neighbourhood within 0.3 mi (words every shul name has - Bais Medrash, Shul, of - are ignored) or the
  `"area": "<picker name>"` field in shuls.json. The neighbourhood keeps its pin and gains the shul's name as another spelling; the drop-down
  says "area & shul". A street is never merged (Spruce Street Shul stays a shul).
- BMG buildings are shuls too (owner: public places used as a shul, and people say them as an area): five entries added by hand, all
  findable by typing "BMG"; the old `bais shalom` and `yeshiva` (BMG) places are the same places and are merged in.
- Kollels stay in the list (owner, 2026-11-22: keep): Google files them under synagogue and each has a beis medrash.
- Left out on purpose: yeshiva / Beth Medrash Govoha school buildings, churches and messianic "synagogues", halls, shops.
  A `"hide": true` entry is dropped by `geo.load_shuls`; `"aka": [...]` adds other spellings.
- To refresh: run the Google Maps searches ("synagogue", "shul", "beis medrash", "minyan") over a grid of map tiles in the built-in
  browser (a search shows ~120 results, so use zoom-16 tiles; read each result's `!3d<lat>!4d<lng>`), merge by name+point.
  Not done by the weekly routine.
- There is deliberately no "closest shul" tag on each listing: pins are neighbourhood-level, and in Lakewood nearly every
  listing is within a few blocks of a dozen shuls, so the tag would say nothing. Search "near <shul>" instead.

## The layout and the map (computer: option A + Table, 2026-11-22; phone: option P1, 2026-12-01)

Design canvas with the options: https://claude.ai/artifact/Aj253LKTFAR3uJnCsaatTq (First version, Current, Options A/B/C, phone).
- **Computer:** one slim sticky top bar: "Lakewood NJ Area Rentals", the search box, 55+, filter drop-downs (Type, Bedrooms, Max rent,
  Landlord pays, More), a **Price listed** pill and no "Source" button (owner removed it, 2026-11-22). The unofficial-site notice, links, OpenStreetMap credit, Masa U'Matan's phone number and the
  light/dark switch are a small fine-print block at the end of the cards / table (`#fineprint`); there is no masthead or footer.
  A **Table | Map** switch (owner, 2026-12-09: "Cards" did not tell visitors the map was there); the page **opens on the Table** (owner, 2026-12-01, computers and phones). Map shows the map on the left (sticky) and cards on the right (the code still calls this mode `cards`; if the map script is blocked the button reads "Cards" and no map pane or phone Map button is shown). The map is built only when first shown (built while hidden, its pictures never load). Table = dense rows (where, type, bd, ba,
  rent, notes, call) with a neighbourhood list with counts on the left; clicking a row opens its full text and a "Show on map" button.
- **Cards:** big bd/ba numbers, the rent or "Ask for price" (about half of listings give no rent), neighbourhood + type, a quiet
  outline call button (not a green block). The selected card shows its whole description. Since 2026-12-23 the call button of a
  number that takes texts is a pair, number | Text (`.callpair`), with the ad's note beside it ("Prefer text"); see "What the paper
  says with its type" for the rules (`contactLinks`, `firstContact`, `contactNote` in the template). In a map pop-up a Text link has
  the call links' class `mpop__call`, so the double-tap guards (`mpop--wait`, `mpop--moved`) hold for it too.
- **Map pins:** a rent pill ("$1.8k") for a priced listing, a hollow dot when no rent is listed, a number where several listings share a spot
  (popup lists them); zoomed out, pills shrink to dots. Always labelled "pins are approximate"; the dashed circle (`uncertaintyMiles`:
  neighbourhood 0.15 mi, two places averaged = half their spread + 0.1, town only = 1 mi) shows how unsure the selected spot is.
- **Phone (design P1, owner 2026-12-01; replaced the full-screen map with a bottom sheet):** the header (name and list date, search, location,
  chips Beds / Rent / Type / 55+ / More) sticks, with the name line scrolling away. A bar fixed at the bottom switches **List | Table | Map**, and a phone **opens on the
  Table** too. The **List** is compact rows with a large call button.
  Tapping a row in either opens the full text, every number and "Show on map". The phone Table has Where (type and notes underneath), Bd, Ba, Rent and a
  call button, no sideways scrolling, sortable headers. The map is built only when first opened; the phone's Back button closes it. A chip
  opens just its filter group and then shows the choice ("3+ bd"); keep the five chips on one line.
- **A pop-up on the phone's map shows the listing** (owner, 2026-12-13: tapping a listing in the pop-up of a spot that 2+ listings share did
  nothing; P1 had left the phone's map with no card beside it). On a phone a pin's pop-up carries what the card would: a call button for
  every number, baths, what the rent includes, the ad's whole text and "My note". In a shared spot's list a tapped row opens in place the
  same way (numbers, text, then the note), a second tap closes it, and the map does not fly. A computer's pop-ups are
  unchanged (short: the card beside the map has the text), except that picking another row at the same spot no longer flies the map
  again. Keep these when touching that code (`popupHtml`, `pickInPopup`, `drawPopup`, `showOpenRow`, `settlePopup`, `popupOnArrival`,
  `refitPopup`, `popupOptions`):
  - **One click listener on `#map` hears every `[data-pick]` row.** Never bind the buttons when a pop-up opens: `openPopup()` on a pop-up
    that is already open only draws it again (new HTML, no `popupopen`), so listeners on the old buttons die. That was the dead second tap.
  - **The pick runs after the click is over** (`setTimeout` 0). Drawn again during the click, the tapped button is off the page when
    Leaflet looks at the click, so Leaflet reads it as a tap on the map and closes the pop-up.
  - **The tapped row stays under the finger.** A pop-up grows upwards from its pin, so an opened row would jump up by the height of its
    details and leave them where the finger is. `drawPopup(p, held)` scrolls the list back, or moves the map at once
    (`settlePopup`, with Leaflet's own `autoPan` off for that one draw), by as much as the row shifted, as far as the pop-up still fits.
    In a list that scrolls, a tapped row is not moved to show the end of its text either, while its numbers show and under them
    as much of the ad as a row is high (48 px; `showOpenRow(box, tapped)`; a line cut off by the box's edge says there is more):
    moved up, it leaves its call button where the finger is. With less of the ad in view the whole listing is shown, which is
    what the tap was for (tried without the 48 px: on a short map the number showed and none of the text). A listing the page
    opens itself ("Show on map") is brought into view whole. On a short map (a small phone with the browser's bars) most
    opened rows do move: the box has room for the row, its number and a few lines only when the row is at its top.
  - **Before that draw the map is stopped with `MAP._stop()`, never `MAP.stop()`.** A map still gliding would undo the move. `stop()`
    also zooms a map that rests between two zoom levels to the nearest one, a quarter second later and around the old centre; a
    flight cut short by a finger leaves the map so. Seen in a browser: the tapped row slid 131 px and the pop-up ended half off the
    map. `_stop()` is what Leaflet's own drag calls (private: read it again in a new Leaflet).
  - **A double tap is one pick and never a call:** a second pick within 0.4 s is ignored, and for 0.4 s after a pick the pop-up takes no
    taps (`.mpop--wait`), because where the row cannot be held a call button can land under the finger. Where the row did move
    (more than 4 px), its numbers alone take no tap for 0.8 s (`.mpop--moved`, for a slow double tap); rows answer after 0.4 s.
    Do not lengthen either: a visitor who means to call must not meet a dead button. `pause()` sets both.
  - **After a flight the pop-up opens on the map's `moveend`, not after a fixed wait.** A flight can outlast any fixed wait (slow phone,
    map pictures loading), and a pop-up drawn in mid-flight ends up in the wrong place. A `moveend` earlier than the flight's own length
    (`FLY`, less 50 ms: Leaflet's clock starts first) is some other move: the screen changed size, or a double tap's zoom took the
    flight's place, and Leaflet ends a replaced flight without a word. The pop-up then comes a quarter second after the flight was due.
    A flight cut short by a finger says nothing at all, so a long stop (2.5 s; none where the browser cannot fly, which jumps) still
    brings the pop-up. Only the latest wait counts. It ends when the pop-up is drawn, when the visitor opens another pin's pop-up or
    picks a row meanwhile (theirs stays), and on leaving the phone's map.
  - **The pop-up must fit the part of the map that is free:** right of the zoom buttons and above the legend, one width, and no taller
    than that room, scrolling inside itself (Leaflet's `maxHeight`). `popupOptions` measures the room (the legend grows when the map
    pictures are blocked; the map's height changes with the browser's bars) and is asked again at every draw, inside the function that
    gives the pop-up its text, which Leaflet runs before it measures. Do not size it from `vh` in the style sheet (tried: wrong where
    the browser's bars show). `drawPopup` puts back the scroll position and the keyboard's place, which a redraw loses. The pop-up is
    white in light and dark: use fixed colours in it, not the theme's. **On a phone an open pop-up is drawn again when that room
    changes** (`refitPopup`: the map changed size, as when a phone is turned, or the legend grew): measured for the upright screen
    it stood with its name and numbers above the map's edge once the phone lay on its side. Not on a computer, where the pop-up
    has one size and a redraw would only pull the map back to it. The scrolling box has `touch-action: pan-y`: in
    Safari a box that scrolls forgets that the map allows no pinch, and a pinch on it zoomed the whole page.
  - **The numbers come first in an opened listing**, straight under its name, then what the ad says, then the note. A small phone leaves
    the pop-up about 150 px: with the numbers after the text the call button was below what shows in 59 of 63 listings at 320 x 500.
    Do not key the order to the screen's height (tried): that only stands in for the room the pop-up really has.
  - Known limits, left alone: a phone on its side has room for little more than the opened row and its number (the 150 px box lies
    over the legend); on the smallest phones (320 x 500) the 150 px box shows the opened row and its number, and the ad's text
    only after scrolling in 10 of 146 rows (a second number is cut by 15 px in 3); a row tapped within a quarter second of a zoom
    (the + button, a double tap on the map) is not held (read from Leaflet's source, where the zoom's end puts the map back; not
    tried in a browser).
  - On a real phone: the owner confirmed on an Android phone (2026-12-14) that a tapped row opens, that a pinch on the map zooms
    the map and a pinch on the pop-up does nothing, and that one finger scrolls a long list inside it. **Still untried: Safari on
    an iPhone** (the `pan-y` rule was written for it), real double taps, and, since 2026-12-23, a tap on a Text link in a pop-up
    (emulated in a desktop browser only: 375x812, 360x600, 320x500). On a 320-px phone a number and its Text link share one line
    only without the handset drawn before the number (the `max-width: 359px` rule); a number is never broken in two.
- **Never a map per card** (tried, too zoomed in). Selecting a card moves the map to its neighbourhood in its surroundings (at least ~1.5 mi).
- **Shuls are markers on the map** (owner, 2026-11-23): all of `shuls.json` (payload field `shulpins`, including shuls merged into a neighbourhood in the
  drop-down) as small star markers from zoom 14, names from zoom 16; tapping one offers "Rentals within ½ mile" (sets the Near chip and the radius). They are
  our own data, so they do not depend on the basemap showing landmarks. Legend says "✡ shul".
- Basemap: standard OpenStreetMap tiles. CARTO's free Voyager/Dark Matter tiles were tried and now stamp "API KEY REQUIRED" on the map (needs an account key);
  Google/Mapbox/MapTiler/Stadia also need a key. A keyed provider (e.g. MapTiler or Stadia free tier) is the way to a Google-like look later.
- Leaflet 1.9.4 (script from cdnjs with SRI; `site/leaflet.css` inlined by build.py because artifact pages may only load stylesheets from
  Google Fonts) + OpenStreetMap tiles. The private Artifact page blocks tile images, so there the map falls back to streets.json lines +
  neighbourhood names (`streetFallback`); the public GitHub Pages site gets the real map. Google Maps cannot show many pins without an
  API key and billing, and cannot be embedded inside an artifact.
- The page script uses `L` for the listings, so Leaflet is read as `LF` (set right after the script tag). Don't rename.
- If the map script is blocked the list takes the full width (`nomap`).

## Typing a place IS a location search (owner, 2026-11-24)

`LakewoodSearch.placeIntent(text, picker, streets, shuls, preferred)` decides what the typed words mean. If they name a neighbourhood, shul, street or
intersection (3+ letters, a real prefix match), the page sorts **every listing nearest-first** from it at once
(nothing is filtered out), shows "Nearest first to X . press Enter to keep it . search the word instead" under the search box, and puts the
spot on the map; Enter or a click keeps it as the "Near" chip. Otherwise the words stay a keyword filter. Rules:
- **Enter keeps the place the line names** (2026-12-24, sixth check; the preview carries its item, `S.origin.item`). It is
  usually the drop-down's first row, but not always, and Enter used to take that row: "shonny court" is Shonny in the line
  and Shannon Court (Howell) in the first row, "beis aharno" is "Did you mean Beis Aharon?" over a first row of Ohel Ahron,
  and for a place with a word ("raintree pool") the drop-down has no row at all, so Enter kept nothing. Now the place is
  kept and the words typed beside it stay in the box as the search ("pool"). A row the visitor walked to with the arrow keys
  still wins, and with no place in the line Enter does what it did (an exact name, or the best suggestion when no listing
  mentions what was typed).
- **A neighbourhood's own street typed with its suffix is that neighbourhood, with no search word left over** (`ownStreetPlace`,
  2026-12-24, sixth and seventh check): "pawnee road", "pawnee rd", "squankum rd", "clover street". The street data flags such a street as
  the neighbourhood (`dup`: it is not offered a second time), so what follows the neighbourhood's name is the rest of the
  street's name. It was read as Pawnee and the search word "road": the list was headed by the ads that say "road", and
  "squankum rd" said that no listing mentions "rd". Only for what a visitor types, only for a street of exactly as many
  words as were typed (also half-typed: "pawnee ro"), and a word that is no part of the street's name is still a search
  word ("pawnee pool", "pawnee court"). A search word may stand before it ("basement squankum rd"), a direction may be a letter
  or a word ("w kennedy blvd", "west kennedy"), and it is asked before a street that merely begins so ("clifton ave" was
  Clifton Avenue South). Which street is a place's own is decided at every build by `geo.streets_for_page`; a place that is a
  street itself claims only that street (Cedar Court claimed Lakewood's Cedar Street, and "cedar street" led to Manchester).
- A text of more than 12 words is a word search, never a place (`MOST_WORDS`): a pasted ad held the page for seconds at every key.
- Words that mean something in a listing (pool, boy, basement, 55+), typos of such words, and the bare words shul / minyan stay keywords (a mistyped
  place name counts as that place, see below). A neighbourhood or shul wins over a street. A street word that fits several equally good streets (forest, birch) stays a keyword **unless** it is in
  `data/preferred_streets.json` (owner-curated: "forest" = Forest Avenue, "birch" = Birch Street, both Lakewood): then that street is first in the
  drop-down and the "near" street at once; the other streets stay below it. Add a word there when the owner names the street people mean.
- **A typo of a place is that place** (owner, 2026-11-24): "foreset" = Forest Avenue (not Sterling Forest: a name's own first word beats a word in the
  middle, and `preferred_streets` also catches typos), "spruse street", "kol aryh", "jak" = Jackson. The note then reads "Did you mean X?". Typos of words
  the listings use (furnishd, basment) stay keywords.
- **A word the ads say is a search word, not a misspelt place** (2026-12-23): "rent" was read as Rena Lane misspelt ("Did you
  mean Rena Lane?"), "march" as Marc Drive, "big" as BMG, "new near" as Ner Dovid. Typed words that one ad's own text says, all
  of them (`SAID`, `saidTogether`: the ads' descriptions, not their locations), are a keyword search. One word that no ad says
  is enough for a place ("spruse street"), and so are words that no one ad says together (the search would find nothing for
  them). This holds for what a visitor types only: a place as an ad prints it is read by its spelling alone, as before
  (`placeForName` passes `printed`), so the lists do not change with it. On the lists of Nov. 25 to Dec. 23 it changes 32 words
  typed alone, each in the weeks an ad says it (24 of them on Dec. 23), nearly all everyday words (rent, price, lot, big, best,
  open, after, march, july, pesach, sink, tiles, towels ...; the others are "crofton" and "santino", two house models, "lubin"
  from "R' Lubin's shul", "chassidim" and "etc"), and "etz chaim" (an ad says "Etz Chaim shul"; it was guessed to be Yeshivas
  Eitz Chaim). In a week when no ad says the word, it is read as before ("open" is "Did you mean Owen Court?" on Dec. 23). **A
  name the ads spell their own way belongs in the place's `aka`**: "Bais Sholom" (two ads, Dec. 2026) is saved on Beis Shalom,
  or "sholom" would be the two ads' word and no longer the place. A shul word's spellings are one word (`SHUL_SPELL`,
  `SHTIEBEL`, see "Shuls"): "mordy shteibel", as an ad spells it, is Mordy's Shtiebel.
  **What the rule costs** (fifth check, left as it is): a slip in a place name of two words that happens to be one ad's words is
  a word search, as "new near" is ("eat end" for East End: two ads say "End unit ... Eat-in kitchen"; "after court" for Aster
  Court; "long buy" for Long Bay Road). Counted on Dec. 23 by the check's second reader: of 3,022 names typed with a one-letter
  slip, 11 typings are all one ad's words, two of them of more than one word. And **the word must be the one an ad prints**:
  another form of it that no ad prints is still read as a misspelt place ("texts" as Texas Drive, "moves" as Moses Milch Drive,
  "tiles" as Times Square Boulevard in a week when the ads only say "tiled"), though the search finds listings for it. Counting
  an ad's word by its stem was tried and taken back the same day: "jacksons", "howells", "westgates", "glens" and "hopes" would
  then be the ads' words too and no longer "Did you mean Jackson?" (51 of 1,210 words and plurals of the Dec. 23 list). Which of
  the two is the owner's to choose (Open items).
- **A mark typed with a place is not part of its name** (`typedPlace`, 2026-12-23): "house." (a phone writes a full stop for two
  spaces) was read as School House Court, "forest." as Forest Park in place of the owner's Forest Avenue, "yeshiva." as Beis Shalom.
  The words are read as `queryTerms` reads them, except that a sign that joins two streets stays ("clover & ocean", "clover / ocean").
  Again for typed text only.
- **A keyword never hides the rest of the list** (owner, 2026-11-24): `LakewoodSearch.searchAll` returns `matches` (every filter passes and the words are
  mentioned) and `others` (every filter passes, the words are not). The page shows "N listings mention 'pool'", the matches, a divider "N other
  listings", then the others (each group in the chosen sort; the map dims the others' pins and fits to every matching pin (the "core of Lakewood" view that ignores far-out towns is only for 60+ pins), but never closer than zoom 14, about 3 miles across, so the surroundings stay in view). If nothing mentions the
  words it says so and shows the whole list. The other filters (type, beds, rent, ...) stay strict.
- **Keyword suggestions** (owner, 2026-11-24: "pool" is not Liverpool): typed words match the start of a word in a name, never the middle. When the word is in the
  listings the drop-down offers it first with its listing count ("pool . keyword . 15 listings") and related words that pick out different listings
  ("heated pool . 3 listings"), then only places that really start with it. A related word with the same listings as one already offered is left out.
- A typo only counts as a place when it is a real misspelling of the name (edit distance), not merely a similar sound (so "zzzzqq" is not Zackery Court).
- "raintree pool" = Raintree (sort) + "pool" (filter); the place can come first or last, and Enter keeps Raintree and leaves "pool" in the
  box. A last dropdown row, "Search the listings for the word ...", and the "search the word instead" link switch a place word back to a
  keyword filter.
- Once a "Near" chip is set, typing is a keyword filter again.
- **"yeshiva" on its own is "BMG"** (owner, 2026-11-24): the same drop-down and the same near-BMG sort (`WORD_FOR_PLACE` in search-core.js).
- **BMG** alone = the campus between 6th and 7th St (place "BMG", first in the list). The other buildings go by their own names: Beis Aharon
  (10th St), Beis Shalom (9th St), Forest Beis Medrash (Forest Ave), Princeton Beis Medrash (Google Maps: "BMG Bais Shmuel", Princeton Ave & 7th St; also found as Bais Shmuel).

## Search box must say it finds shuls

The placeholder reads "Neighborhood, street, shul or keyword..." ("Area, street, shul or word..." on a phone). The empty focused box lists the kinds of search
(Neighborhood, Street or intersection, Shul, Keyword; no "A", and no Chabad in the examples because nobody searches it). **Clicking one opens the list
to choose from**, not an example typed for you: neighborhoods with listings (merged by the place they resolve to, so Hearthstn. and Hearthstone are one),
streets and intersections with listings, all shuls (Lakewood first), or common words with their listing counts. Typing just "shul"/"synagogue"/"minyan"
shows "Type a shul's name". Keep this when the search box changes.

## Custom domain: keep `docs/CNAME`

The public site is **https://lakewoodnjrentals.com** (owner registered it; set in the repo's Pages settings 2026-11-26). GitHub Pages
reads the domain from `docs/CNAME`; never delete, move or rewrite that file (`build.py` writes `docs/index.html`, `docs/sitemap.xml` and
`docs/robots.txt`; tests in `tests/test_checks.py` check that `CNAME` survives a build). DNS is at Cloudflare: four `A` records to GitHub Pages (185.199.108-111.153) and `www` CNAME to
`sam202020.github.io`, all "DNS only". The old `sam202020.github.io/lakewood-rentals` address redirects to the domain.

## Search engines and link previews (seo.py)

`build.py` puts `seo.head_tags()` (description with the listing count and list date, canonical, Open Graph and Twitter preview) at
`<!--__SEO__-->` in the template and writes `docs/sitemap.xml` (lastmod = the rental list's date) and `docs/robots.txt`. The preview
picture `docs/og.png` is committed; redraw it with `python3 tools/build_og_image.py` (on a Mac) after changing its words. The domain is
`seo.SITE_URL`, which a test ties to `docs/CNAME`. Next steps (neighbourhood and topic pages) are in
`business/domain-hosting-seo-plan.md` §5.3.

Added 2026-12-08 (the rest of plan §5.2):
- `seo.head_tags()` also writes two `theme-color` tags (the top bar's colour, light and dark; the theme switch repaints them) and one
  `application/ld+json` block: schema.org `WebSite` with the name, address, description and list date, and since 2026-12-27
  `alternateName` ("Lakewood NJ Rentals", then the domain; owner): Google's results showed the bare domain as the site name. **No `ItemList` of listings**
  (Google has no rental result to feed; revisit with the §5.3 pages).
- `build.py` writes `docs/404.html` from `seo.not_found_page()`: self-contained, `noindex`, absolute links back to `/`.
- **No quoted string in the page's script may start with a slash.** Google's crawler read the rent suffixes as links and tried
  `/wk` and `/mo` (Search Console "Not found (404)", Dec. 2026), so they are `LakewoodSearch.PER_WEEK` / `PER_MONTH`, written with the
  slash escaped; `tests/test_seo.py` fails on any new one, comments included.
- **Speed (PageSpeed Insights, phone, 2026-12-08: performance 90, accessibility / best practices / SEO 100).** It flagged two things holding
  up the first paint, both changed: the Leaflet `<script>` moved from the head to the end of the body, just before the payload (it must
  stay before the page script, which reads it as `LF`), and the Google Fonts stylesheet loads with `media="print" onload` (text shows in
  the system font first). After: performance 100, first paint 2.5 s -> 1.4 s, largest paint 3.2 s -> 1.4 s, layout shift 0 -> 0.007 (the
  font swap; fine under 0.1). Not done: loading Leaflet only when the map is opened (needs the map start-up made asynchronous).
- Search Console is verified (DNS record) and the sitemap was submitted 2026-11-26; Bing Webmaster Tools is set up (owner, 2026-12-08).
  Next look at Search Console: 2026-12-22 (reminder set), to decide on the §5.3 pages. Read it in the owner's Chrome (Claude in Chrome);
  the built-in browser is not signed in to Google.

## Neighbourhood, town and topic pages (pages.py; owner approved, published 2026-12-15)

**Published on the owner's say-so (2026-12-15) without an answer from Masa U'Matan.** The owner emailed them on 2026-12-10 (a follow-up is
pending) and chose to publish anyway: more visits give the owner more standing in that talk. If Masa U'Matan objects, remove the pages
(`neighborhoods/`, `55-plus/`, `choson-kallah/`, `short-term/`, `rooms/`, `furnished/`, `pages-state.json`, and the lines in `build.py`).

`build.py` calls `pages.build`, which writes plain HTML pages into `docs/` for search engines: `neighborhoods/<name>/` (grouped
by the page's own `listGroups`, through `tools/page_groups.js`, needs Node), a page per town other than Lakewood (every listing
pinned inside its borders), `55-plus/`, `choson-kallah/`, `short-term/`, `rooms/`, `furnished/`, and the `neighborhoods/` index.
- No page per listing or per shul. **A neighbourhood gets a page only once it has 2+ listings** (`MIN_AREA_LISTINGS`, owner 2026-12-15:
  a one-listing page is thin); a published page is **never removed**: with no listings it says so and links to the nearest areas.
  Each neighbourhood page lists the shuls within half a mile (owner chose to keep them, 2026-12-15, though the Google Maps terms question
  under Open items is still undecided). `docs/pages-state.json` remembers the pages and their sitemap dates (it is in `docs/` so the weekly
  routine's `git add docs` keeps it); do not delete it.
- Phone numbers are never readable in the HTML: a "Show phone" button (`site/pages.js`) puts them there, including numbers
  written inside a description. All listing text goes through `html.escape`.
- `site/pages.js` repeats the main page's counting rules (`#nocount`, public site only; visits new or returning, call and text taps, not the
  "picked" choices); `tests/test_pages.py` keeps the hosts, the counter script and the new-or-returning functions in step.
  Search Console and the sitemap: `docs/sitemap.xml` lists every page with its own date (changes only when its listings do).
- Look at them without downloading the PDF: `python3 pages.py --out preview`, then serve that folder.
- Not done from plan 5.3: plain-HTML listings on the main page, shareable filter links.
- The pages say what the main page says (2026-12-23): "Basement apartment", half baths, the furnished tag, the note under the
  number, and the furnished page uses the page's own rule (`x._furnished`; "(not furnished)" is out on both now). "Show phone"
  on a number that takes texts (`data-how="both"`) shows a Text link beside the call link; on a "Text only" ad
  (`data-how="text"`, "Show number (text only)") a Text link alone. A note beside one number stands straight after that number's
  button. A number written inside a note is behind a button like one inside a description (`description(text, area, no_call,
  texts)`), and on a "Text only" ad those too show a Text link and no call link. **A number written in the ad's words is
  answered as its own button is** (compared as the listing stores it, so "(347) 578-4191" and "905-0200" are known again): the
  button after "Call/text" in the Albert-area ad became a call link alone, while the same number's own button under the text
  gave both. **Its button holds the number as the listing stores it too** (sixth check): "905-0200" in an ad's words dialled
  and texted 905-0200 without the 732, while its own button dialled 732-905-0200. Once opened, such a button shows the
  stored form ("347-578-4191" where the ad printed "(347) 578-4191"). A number in the words that is not one of the ad's own is a call link, as it always was (also one given for
  WhatsApp: Open items). "Landlord pays" lists HOA after the utilities. `listing_hash` includes these facts (`contact_note_for`
  and `landlord_pays_also` too), so a page's sitemap date moves when they change. A page left without a sitemap date (built in a
  week whose list date did not read as a day) gets one back when the date reads again.

## The site's own words never say who a rental is for (owner, 2026-12-23)

About one ad in eight names a kind of tenant ("for single man", "Choson/Kallah apt.", "girls"; 30 of 239 on the Dec. 16 list). Those are
the advertisers' words and are shown as printed. **What the site writes itself (a page title, a heading, a tag, a suggested keyword, a
filter) describes the home or the lease, never who the tenant should be.**

Why: housing-ad law reaches whoever publishes an ad that states a preference (federal Fair Housing Act, 42 U.S.C. 3604(c): religion,
sex, familial status and others; New Jersey's Law Against Discrimination, N.J.S.A. 10:5-12(g)(3), has more grounds, among them marital
status and source of lawful income, and the Division on Civil Rights' rule N.J.A.C. 13:9-1.1 names "any person, including any newspaper
or publication"). A website is generally shielded for what its advertisers wrote (47 U.S.C. 230) but not for wording and categories it
adds itself (Fair Housing Council v. Roommates.com, 9th Cir. 2008; that court's rulings do not bind New Jersey's courts). **This is
research (2026-12-22 and 23), not legal advice, and no lawyer has looked at it.** A New Jersey lawyer is the one to settle what the
site may say; the owner chose the changes below without one.

- The page at `choson-kallah/` is **"Furnished one-bedroom apartments"**: furnished apartments with one bedroom, picked by those facts
  (`pages.TOPICS`), not by words in the ad. It was "Choson / Kallah apartments" from 2026-12-15 to 2026-12-23. The address stays (a
  published page is never removed). The index heading is "By kind of rental" (was "By need").
- No tag says it: `TAGRULES` in `search-core.js` has no rule about the tenant (the "Choson / Kallah" tag is gone; a card already shows
  "1 bd" and "Furnished").
- The empty search box does not offer "choson" or "kallah" (`KEYWORDS` in the template). **Typing them still finds the ads.** The first
  three `CONCEPTS` groups (single men, women, newlyweds) stay: they only widen a visitor's own typed search, and the "Also matching
  related words" line and the "related" suggestions answer what the visitor typed.
- The 55+ page, chip and list row stay: a 55+ community is a kind of housing both laws provide for, not a preference the site adds.
- **The list's HUD column is never published** (owner's choice, 2026-12-23). Whatever the parser reads of it, `build.make_data` drops
  every field named in `build.NOT_PUBLISHED` (`accepts_hud`), so it is in neither the page's data, `listings.json` nor any page.
  Never a filter, a tag, a sort or a page (in 2020 a listing service working with New Jersey's Division on Civil Rights took out
  the checkboxes that said whether an owner accepted Section 8 vouchers). An ad's own text ("HUD approved") stays as printed.
- Fine print, on the main page and at the foot of the pages: "Each ad is the advertiser's own text from Masa U'Matan's list, with
  abbreviations spelled out." A second sentence, "To report an ad, write to (address)", shows only when `data/contact.json` has a
  `report_email` (`build.report_email`, the same way the counter's code works). **The address is `report@lakewoodnjrentals.com`**
  (owner, 2026-12-30): made for the site, set up at Cloudflare, and it forwards to the owner, who tested it on 2026-12-23. It is
  published, so never put a private address there, and change it only when the owner names another. Not built: a way to
  take a reported ad off the site before the next list (a skip-list the build would read).
- Before adding a tag, a topic page, a suggested keyword or a filter, ask whether it describes the home or the tenant. Tests:
  `tests/search.test.js` (under "the site's own words never say who a rental is for"), `tests/test_pages.py`, `tests/test_page.py`.

## Owner neighbourhood calls (2026-11-26)

- **Chestnut** and **Locust** are streets, but people mean them as neighbourhoods ("near Chestnut"): each is its own neighbourhood entry,
  never grouped under Chestnut Acres or Locust Grove.
- "Near Chateau" is **Chateau Park**. "Club at Jackson 21" / "Club 21 Jackson" are **Jackson 21**.
- **Oak Meadows**: 19 Hilton Dr and its cul-de-sac, off Oak St near Route 9 and Oak & Vine. **The Vineyards**: Jackson, near 75 Tuscany Dr.
- A place entry's `label` overrides its `name` in the drop-down: remove it when renaming.
- **Albert Run** is at and around 1 Radiant Hill; people also call it **Sims**. Both are neighbourhoods, essentially one area. A listing in
  either is listed under Albert Run, Sims **and** Albert: owner rule in `data/neighborhood_also.json` (`geo.listing_areas` puts `areas` on the
  listing; `originMiles` treats such a listing as "right here" for any of them; the lists count it under each).
- **One grouping for the neighbourhood lists** (owner, 2026-11-26): see "The Neighborhood and Street lists". Never group the Table view's side
  list (biggest first) by the PDF's raw wording again; clicking a name there sorts by that neighbourhood, the same as picking it in the search box.

- **Owner calls, 2026-12-02:** "Brookwood" on its own is Brookwood 1. "Flair" (Jackson) is pinned at the Bais Medrash of Flair (Google Maps, 4 Winchester Dr,
  near Flair Ridge) and shows as "area & shul". "Harmony" is Harmony Road, Jackson, pinned where that road comes closest to the other Jackson listings (its
  south end), not Harmony Farms or Harmony Hills; typing "harmony" now sorts by it.

## Table view: column headers sort (owner, 2026-11-26)

Where, Type, Bd, Ba and Rent headers are buttons (`nextColumnSort`): the first click sorts the way people usually want (A-Z, most bedrooms/baths,
cheapest rent), the second reverses, the third returns to the normal order (nearest first when a "Near" place is set). **Type** has four kinds, so each
click stacks the next one on top (Apartment, House, Room, Townhouse; the rest follow alphabetically, wrapping; "Other" last), and a fifth returns to
normal; the header shows which type is on top. A listing without the value
(no rent, no bath count) stays last in either direction. Notes and Call are not sortable. The Sort menu offers the same modes and stays in step.

## Names in the neighbourhood list

Only real places: description words that slip into a location ("KITCHENETTE. PRIVATE") are never kept (`geo.looks_like_description`), and a variant
such as "Outside Brookwd 1" counts under its neighbourhood (Brookwood 1, through its `aka` in places.json) - never as "outside ..." of its own.

## Default order is newest first (owner, 2026-11-26), and nearest first within a week (owner, 2026-12-31)

**The order now** (`newestThenNearest`): this week's new ads, then list by list (`x._week`, the issue in the code; `weekOf` for a code
whose issue does not read), and within one list **nearest first**: to the picked place or the visitor's location if there is one, else to
the middle of Lakewood (`LAKEWOOD_CENTER`, the map's own middle). Ads with no pin come last in their list. Not by rent: 9 of the 25
new ads of Dec. 30 give one. With a place picked, the Sort menu calls it "New, then nearest" (short: a phone cuts off more).
`newestFirst` (batch, then list order) is still what settles ties, here and in every other sort.
- **The visitor's own location** is asked for only when they want it: the target button by the search box, or **"Nearest to me"** in the Sort
  menu (it was a greyed-out "Distance (pick a neighborhood first)"). Both sort by distance alone. It is never saved, sent or
  counted. More than 25 miles from Lakewood (`FAR_AWAY`) it is not used, and the page says so. Refused, the order stays.

How the codes tell an ad's age:

An ad's code has two numbers that say when it was placed (`11TT81_1061:7`). **The digits before the underscore, letters left out
(1181), are the issue of the paper**, up by exactly one with every list. **The number before the colon (1061) is the batch it was
entered in** (`issueNumber`, a name from before this was understood): about twenty ads each, so a week's new ads sit in one to three
batches. Both stay while the ad runs. `newestFirst` is newest batch first, list order within a batch, ads without a code last; ties in every other sort are newest first too (in nearest-first, listings at the same spot that name the picked
place come before the others, then newest).
- **Known:** an ad's id carries its type letters as printed, and the paper sometimes redraws them (`1A176_1056:1` became
  `1AA176_1056:1` when its box changed on Dec. 23). The id changes, so a visitor's note on that ad is left under "No longer listed".
  Keying ids on the tiny printed code (which has no letters) would fix it but changes every id, and that code is not always
  one ad's alone (`1131_977:15` stands on two rows of the Dec. 16 and Dec. 23 lists, `1142_996:15` on two of Dec. 16): see
  "Visitor stars and notes" first.

## "Listed since" and "New this week" (listed.py; owner, 2026-12-24)

Every ad says since when it is listed: "Listed since Dec. 9, 2026" or "Back in the list since Dec. 9, 2026" (cards, an opened table
row, a phone's map pop-up, the search pages; `listed.since`, `LakewoodSearch.listedSince`). `listed.mark` sets `listed` ([first, last]
possible day of the ad's first list), `seen` (the first list of the unbroken run it is in now), `back`, `listed_since` (the words)
and `new_this_week` on each ad.
- **"New this week" = first listed in this list.** An ad of last week's issue that was not in last week's list was entered late and is
  new now. Two sessions wrote a rule on the same day and this is the one kept: the other ("carries the newest issue number and was
  not in the list before") gave the same answer except for late entries, one on each of Dec. 2, Dec. 9 and Dec. 23. Before both, only
  the highest batch was tagged: 13 ads on Dec. 23, where 28 are new. `newBatches` and the issue test in `enrich` answer from the codes
  alone, only for data without `new_this_week`.
- **An advertiser who comes back gets the OLD code back.** `1AA002_726:6` (first placed in 2022) stood in none of the lists of Aug. 26
  and Nov. 18 to Dec. 2, 2026, came back on Dec. 9 and was renewed on Dec. 16; for a day the page said "Listed since 2022 or earlier".
  So the code's date is not shown for an ad known to have been away: missing from the list before, with an old code, it is **"Back in
  the list since ..."** the list it came back in, and an old ad (its code more than 12 weeks older, `STALE`) that was already there
  when our saved lists begin says **"Listed since Nov. 18, 2026 or earlier"**. An ad that comes back is not new (the owner has not
  been asked whether it should be). About 4 to 8 ads a week go and come back. The saved lists before Nov. 18, 2026 are one of Aug. 26.
- **The date comes from the issue number.** `data/issue_dates.json` holds the issues whose date was read from a real list (Dec. 2022 to
  Dec. 2026); the build remembers later ones by itself in `listings.json` (`issue_dates`), so the weekly routine needs no change.
  The paper skips some weeks (3 between Aug. 26 and Nov. 18, 2026; about nine a year), so an issue between two known ones is a
  **range, never a guess**: "Sept.–Oct. 2026". An old PDF makes its weeks exact: add its newest issue (the highest one three ads
  share) and its date to that file.
- **A renewed ad has a new code and keeps its first date and its run.** The build looks for each ad in the `listings.json` it replaces:
  by its code or `id_was`, by code without the type letters (the paper redraws them), or by its phone, place and words (`ad_print`).
  **A code without its letters vouches for one row** (`match`): on Dec. 2 the paper twice set a second home under the code of an ad
  already listed. Where the remembered date and the code disagree, the remembered one stays, and an ad that was in the list before is
  never new. The marks of the Dec. 23 list were made by replaying the seven lists saved in git.
- A code whose issue and batch do not fit each other was misread (`10RR64_1032:16`): neither is believed, and the ad is dated by the
  list it first stood in. A code that lost its issue ("RCF916:9") is dated by its batch: that ad was tagged new on Nov. 25 and was old.
- **The same list built again keeps every answer** (`listed_on` in `listings.json` is the day of the list). Two lists more than three
  weeks apart are not neighbours (`UNBROKEN`): what came back in between is not known, and nothing is called back.
- **What the build says and survives:** a list older than the one in `listings.json` is a `WARN` and takes nothing from it; so are a
  `listings.json` that is no JSON, cannot be read or holds no list, and a list date that does not read as a day ("Dec.23, 2026": its
  day is then put by its issue number, and the sitemap carries no date until it reads again). **Text that no file can hold** (half a
  character, a lone surrogate, which a JSON file can carry) is mended in the ads (`build.mend_text`, a `WARN` names them), in every
  line the build prints (`say`), in the names of `neighborhoods_seen.json` (`names_seen`) and in `docs/pages-state.json`
  (`pages.load_state`). Every file's text is made ready before the first file is opened. **A `neighborhoods_seen.json` that is there
  and holds no list of names is a `WARN` and is left alone** (`names_seen`): it was taken for an empty record, and 98 of 266 old names
  were lost without a word. Put it back from git and build again. **A build that cannot write** (a full disk, a file it may not
  write) can still leave one of `neighborhoods_seen.json`, `listings.json` and the page cut off or ahead of the others: they are
  written one after the other, and the search pages after them. The next build says so; put the files back from git first.

## Numbers glued into a description

The PDF sometimes drops the spaces around a number ("short term, minimum2months"). `segment.split_around_digits` (called from
`parse.clean_comment`) puts them back only when the letters beside the number are a word in the word list, so "1st", "13th", "3BR",
"10x12", prices and codes are untouched. A word it misses (not in `data/words_core.txt`) stays glued: add the word there.

## Location spelling

`parse.tidy_location` spells out abbreviations in location names; "Brookwd" is "Brookwood", "Sqnkm." is "Squankum" and "Outside Brookwood 1" is
"Brookwood 1" (owner). It also corrects a misprint the owner named: "Clearsteam" is "Clearstream" (2026-12-09; the place is
`clearstream` in places.json with the misprint as an `aka`, so older data and anyone typing it still find it). The PDF glues "off" to the name before it: "Danieloff Marc Dr." is "Daniel off Marc Dr." (the rule needs 5+ letters first, so
Cutoff or Kickoff are left alone). `geo.normalize` drops "off", so "Daniel off Marc Dr." is found by its `aka` on Daniel Drive.

## Visit, call-tap and map-open counts (owner approved, 2026-11-26)

Counting is **on** (since 2026-11-26): site code `lakewoodnjrentals`, dashboard <https://lakewoodnjrentals.goatcounter.com>.
Cookie-free GoatCounter. The site code (the `xxxx` of `xxxx.goatcounter.com`) goes in `data/analytics.json`; empty = nothing is counted and the
page says nothing about counting. `build.py` puts it in the page (`counter`). Rules (tests in `tests/search.test.js`, `tests/test_counter.py`):
- Counted only on `lakewoodnjrentals.com` (`countsHere`): local copies, test browsers and the private Artifact page never count. A new
  domain must be added to `PUBLIC_HOSTS` in `search-core.js`.
- **The owner does not want to be counted:** a device that opens the site with `#nocount` stores GoatCounter's `skipgc` flag and is never counted
  (`#count` undoes it; private windows and cleared browser data forget it). Never test the live site in a way that counts.
- Events: one "Call tap" per tap on a call link (cards, table, map pop-ups), filed as `call: <area>` (`callArea`). Never send a phone number, a
  street address, names or search text. A tap is not a completed call.
- **Text taps** (owner, 2026-12-31): one "Text tap" per tap on a Text link, filed as `text: <area>`, by the same rules. About a quarter
  of the ads lead with Text on a phone. Text links came on 2026-12-23 and their taps were not counted until this went live, so call taps
  read low in between; to compare with earlier weeks, add the two.
- **Map opens** (owner, 2026-12-08): one "Map opened" event per visit, the first time the map is built (`ensureMap`), filed as `map: phone`
  (a tap on Map) or `map: computer` (choosing Map: the cards with the map beside them). Purpose: the share of visits that use the map decides
  whether Leaflet should load with the page (now), in the background after the list, or only on tap. Compare with visits after a few
  weeks; if it is low on phones, load on tap. Sent through `countEvent`, which waits for the counter script and sends nothing else.
- **Choices and returning visitors** (owner, 2026-12-11): "picked neighborhood: X", "picked bedrooms: 3+", "picked type: House",
  and one "visitor: new" or "visitor: returning" per page load. A neighborhood counts only when picked (a list, a suggestion or
  Enter) and is the saved place name, never typed text; streets, shuls and keywords are not counted. Returning means first seen on
  an earlier day (`localStorage["lr-first"]`, never sent), so everyone reads as new on their first visit after this went live.
- `count.v5.js` is pinned with an integrity hash; if GoatCounter changes the file the browser refuses it and counting stops silently.

## Visitor stars and notes (owner, 2026-12-09)

A visitor can star a listing and write a note on it. Owner's choices: a note on **each listing**, saved **on the visitor's own
device only** (no sign-in, no server), a listing that leaves the list keeps its note under **"No longer listed"**, plus a
**"My notes" filter**, the note shown in the list, **"Copy all my notes"** and a **star** with no text.

- **Nothing about stars or notes leaves the browser unless the visitor turns on syncing, sharing or signing in** (next section). No
  counter event for any of it, and a call tapped on a "No longer listed" entry is not counted (`data-nocount`). `tests/test_page.py`
  checks that the page has one `fetch` only, to the notes service.
- The visitor's text is always **"My note"**: the table's "Notes" column is the ad's own text.
- Stored as one item, `localStorage["lr-notes"]` = `{v: 1, items: {<key>: {note, star, t, seen}}}`. The pure functions are in
  `site/search-core.js` (`noteKey`, `parseNotes`, `noteFor`, `setNote`, `markNotes`, `goneNotes`, `notesText`); the page only
  reads, writes and draws. **Keep reading the `v: 1` shape for ever**: a changed shape must still read what visitors have saved.
- **Key = the listing's `id`** (the PDF's ad code, the same every week while the ad runs). An ad with no readable code has a
  made-up id that changes weekly, so its key is first phone + printed location. Changing how `parse.py` makes ids would orphan
  every visitor's notes: do not, without a plan to carry them over.
- `seen` is a small copy of the listing (location, type, bedrooms, baths, rent, phones, list date), refreshed on each visit
  while the listing is listed. "No longer listed" is drawn from it. Since 2026-12-23 it also holds, only when the ad has them,
  `contact` (the note under the number), `contactFor` (the one number that note is beside) and `texts`, so a "Text only" ad that
  left the list still gets no call link (`seenContact`); an entry saved before that reads as a plain call. A code reused by a
  different ad (no phone and no printed location in common with `seen`) does not get the old note.
- Typing saves without redrawing the list (`paintNote` repaints only that listing's pieces): a redraw takes the keyboard away.
- The "My notes" chip is in the results bar and shows only once something is saved. "Reset all filters" switches it off and
  never deletes anything. Deleting a gone note takes two taps (`confirm()` does not work everywhere).
- Phone table rows are too tight for a star button: they show a star mark, and the Save button is in the opened row.
- Not built: editing a gone listing's note, starred-first sorting.

## Notes on other devices, sharing, and signing in (owner, 2026-12-24)

**Links and sharing are on** (owner, 2026-12-24): the service runs at `notes.lakewoodnjrentals.com` in the owner's Cloudflare account, address in
`data/notes.json` (empty = the page offers none of it). **Email sign-in is on too** (`"signin": true`; owner, 2026-12-27): the codes
go out through Resend (free plan, 100 emails a day) from `signin@lakewoodnjrentals.com`, with four DNS records at Cloudflare (`send`, `rsend`,
`resend._domainkey`, `_dmarc`: keep them) and two secrets only the owner has. **Never change `ACCOUNT_KEY`**: signing in would no longer open
saved notes. Steps: `notes-service/README.md`. A change to `notes-service/` is live only after `wrangler deploy`, not with the site. Owner's choices: a **private link** with no account is the main way, with a
reminder to send it to oneself after the first star or note; **email sign-in is optional**, never required, so that someone who forgot the
link can still get in and so the owner knows who comes; other emails need their **own box, unticked**.

- `site/notes-sync.js` keeps, combines and exchanges (no page parts in it); the template draws; `notes-service/` stores.
- **The service must never be able to read a note of someone who has not signed in.** The key is after `#` in the link and is taken out of the address before
  the visit counter loads. For a signed-in visitor the service keeps the key, and the sign-in box says so: keep that sentence true.
- `lr-notes` keeps its shape. `lr-sync` holds the rest: what was last exchanged, name, shared lists. `lr-account` is the sign-in.
- **Only a deletion made on purpose is passed on** (`forget`). A note that is just missing here comes back.
- Two edits of one note keep both texts. The note being typed in is never changed under the visitor's hands (`typing`).
- **A shared list has one record per person and listing**, so people never overwrite each other; the owner's own notes stay private unless ticked
  ("Show in ...") or the list takes all. Three keys, one way: owner, may add, may read.
- "My notes" shows even with nothing saved once the service is on: it is how a new computer gets to the sign-in.
- What others share is untrusted: `tidy` lets only known shapes through, and it is drawn with `esc()`.
- `tidy` also carries `contact`, `contactFor` and `texts`, so a "Text only" ad that left the list gets no call link on another device. **A note
  that moves to its ad's right code (`id_was`) is `forget`-ed under the old one** (`noteMoved`), or it would come back from the online copy.
- Tried on the live service: syncing (2026-12-24), between the owner's phone and computer (2026-12-25), a sign-in from start to end with Resend's
  test inbox, and a code to a real Gmail inbox, not spam (2026-12-27). Not tried yet: Safari on an iPhone.

## The built page and the tests (launch review, 2026-11-26)

- `build.render_page` writes a full HTML document (doctype, `lang`, favicon `docs/favicon.svg`, `h1.brand`, hidden but present on phones). The
  template is split at `<!--__BODY__-->`; keep that mark.
- **Advertiser text is untrusted.** `build.embed_json` writes every `<` in the data as `\u003c` so a description cannot close the data block.
  Never embed data another way, and keep using `esc()` for anything put into `innerHTML` (`tests/test_page.py`).
- **Some tests run the page itself** (2026-12-13, after the dead taps in the phone's map pop-up, which were in no function's result).
  `openPage(phone, listings, saved, how)` in `tests/search.test.js` runs the template's whole page script in Node against stand-ins for the
  browser and for Leaflet, and the tests then tap pins, rows and call links as a visitor does. Use it for anything that lies in how
  listeners, timers and the map meet. Time is the stand-in's own and passes only when a test lets it (`wait`, a tap's `gap`), so a
  test can look at the page in the middle of a flight, and counts how often a pop-up was drawn (`popup().drawn`). The stand-in follows
  six rules of Leaflet 1.9.4, written out above it; it stops when the template loads another Leaflet, until those rules are read again
  in the new one, and when the page moves the map in a way it does not model. It has no layout: sizes, panning, scrolling and touch
  are checked in a browser (phone sizes 375x812, 360x600 and 320x500, and a computer). After a change to that code, break it on
  purpose and see that a test fails (43 such changes were tried on 2026-12-13, and the page as it was before the fix; each failed a test).
- **The search box is typed into as a browser does it** (2026-12-23): `typeSearch` in `tests/search.test.js` runs the page's own
  `q.oninput` (which reads the place, `applyIntent`) before the drop-down's listener, and `under()` gives the line under the
  box. Until then no test ran that path, and both published-page defects of the fourth check ("house." read as a street, "rent"
  as a misspelt one) could have come back with every test passing. Since 2026-12-24 the tests press keys in the box too
  (`pressKey("Enter")`, `near()`, `clearNear()`): what Enter keeps was in no function's result either.
- **The faults that were tried are kept with the code** (2026-12-24): `tools/faults.json` holds single faults (a word dropped
  from a list the note reader matches by, a condition turned round, a guard taken out), each with its file, the line as it
  stands and the line broken, and `python3 tools/faults.py` puts each into a copy of the repo and runs that file's tests there
  (`--file parse.py`, `--name shtiebel`, `--list`, `--jobs 6`, `--every-test`; all of them take roughly a quarter of an hour with six
  copies at once on the owner's Mac, one file's faults far less). The tests of how an ad asks to be reached are
  tried first (`QUICK`), then all of the file's. A fault that every test passes is a rule no test holds: write the test. A
  fault whose line was changed "no longer applies": write it again for the new line, or take it out. **The lists added since the
  sixth round, the when-words and the kinds of callers are tested word by word** (the tests named "how an ad asks to be reached: every word of ..." in
  `tests/search.test.js`; `EveryWordOfTheParsersLists` in `tests/test_parser.py`); some words of the older lists (`FILLER`, `LEAD_IN`, `CALL_BACK`) are
  held by no test. When a word is added to such a list, add a wording
  with it to that test and a fault that drops it.
- **Tests must not depend on this week's list** (it broke the weekly refresh once). Use `week_data.week()` (Python) or `pagePayload()` (Node), which
  build from `tests/fixtures/week.json`. Data quality of the live list belongs in `checks.py` (warn, or abort the build).

## Open items (as of 2026-11-26)

Ask the owner before acting on any of these.
- **Weekly routine:** now runs Wednesdays at 5:00 and 9:00 AM New York time (changed 2026-12-02: the PDF was late). The Dec. 2
  list was published by a manual session. Check the first reports under the new schedule (Dec. 9): the 5:00 run may say "no new
  list yet" and the 9:00 run publish, or the reverse; see ROUTINE.md.
- **Dec. 2 list:** only "Pine Lake Park, Manchester / Toms River" still warns; it is how the PDF writes it ("PLP/TomsRiver"), so it stays.
- **Google Maps data:** the launch review flagged that Google's terms may not allow collecting the shul list this way, shown on a
  non-Google map. Choices: rebuild from OpenStreetMap plus owner corrections (recommended), ask a lawyer, or accept the risk.
  Undecided; ask before harvesting shuls again.
- **Dec. 9 list (worked through 2026-12-09, each place checked on Google Maps):** saved Chestnut Estates, Presidential Estates,
  Regent Place and the corners Kennedy & Squankum, Squankum & Monmouth, Princeton & E. 9th, Vermont & Locust, Woodbine & Locust;
  misprints "Squankm", "Monm." and "Saratogaoffthe 70" are corrected in `parse.tidy_location`. "Woods" is the area of The Woods
  Shul, 1 Stonewall Ct (owner, 2026-12-09), saved as "The Woods". "Wilson" in "Wilson / Yesodei Ct." was unknown then (no map
  has a Wilson street in Lakewood and the owner did not know it); it is Wilson Avenue, found 2026-12-16: see "Wilson Avenue (by
  Yesodei Court)".
  **Owner confirmed (2026-12-09):** "Chesterfield" is Chesterfield Court, "Cov.:Governors" is Governors Road in Coventry ("Cov.:" before a
  street means Coventry), and "Glen Area" is Glen Avenue.
- **Dec. 16 list (worked through 2026-12-16, each place checked on Google Maps):** saved Robin Estates and Whispering Grove
  (Jackson), Walden Woods (Toms River), Cedarwood Hills, Davids Court, Horizons and the corner Route 9 & Cross Street
  (`"list_only"`: offered as a place it took over the typed "rt 9", which must stay the whole road). **Owner confirmed
  (2026-12-16):** "490 Brewer Bridge" (490 Brewers Bridge Rd, Jackson) is in Flair; "Horizons" is Horizons at Woodlake Greens
  and counts as 55+; "Kenn." is Kennedy ("Squankum / Kenn." is the Squankum & E Kennedy corner). Spelled out in
  `parse.tidy_location`: "Kenn.", "Harmony Fm.", "Harmony Farms Jk" and "Ln.off". "Wilson" was found the same day (Wilson
  Avenue, see its section). `streets.json` was rebuilt the same day for the new places outside Lakewood (2,519 -> 2,700
  streets).
- **Dec. 23 list (worked through 2026-12-23, each place checked on Google Maps):** saved Hampshire Heights (pinned at its shul, 7 Hunter
  Dr), Grande Harmony (Jackson, 502 Harmony Rd), Stratford Place ("Cov.:Stratford"), Martin Luther King Drive ("MLK Area"), Payne
  Avenue, Tasha Lane (Howell), Bedford Road (Jackson) and the corners Carlton & Central and Laurel & Ocean (the same corner as Laurel &
  Route 88). Spelled out in `parse.tidy_location`: "New Cent.", "Av.", "Jcksn."; other spellings added for Spruce Street, Laurel
  Avenue, Massachusetts Avenue and Robin Estates. "A near B" is listed under A ("Lutzk near Westgate", `placeForName`), as it is
  pinned. A description street that is one side of the title's corner is not added to the title again. **Village Park** (owner, 2026-12-23) is Cabinfield
  Circle, off Brook Road southwest of County Line Road; Google Maps has no place of that name, so the neighbourhood is pinned at
  Google's Cabinfield Cir. "Wilson" is Wilson Avenue, by Yesodei Court (see its section). **Not settled:** "Off Massachusetts" with "Payne
  Avenue (the Loop)" in the description is pinned at the middle of Massachusetts Avenue, 1.2 mi south of Payne Avenue (the pin uses
  the printed location only).
- **Dec. 30 list (worked through 2026-12-31, all 220 rows read against the PDF, each place checked on Google Maps):** saved Royal Grove
  and Melissa Lee Drive (Jackson) and the corners Pearl & Laurel, Princeton & 8th, Park & E. 7th and County Line & Hope Chapel (the only
  place those two roads meet, so "W. County Ln. / Hope" is the same corner). Spelled out in `parse.py`: "Belz Shl. 2" is Belz Shlav Beis,
  "Vine Pk." is Vine Park. **"Oakley Hills" (Jackson)** is Claridge Drive, Dunbarton Road and Ashford Road, east of Harmony Farms: Google
  Maps does not have the name, neighborhoods.com outlines it as "Oakley Hill" (owner, 2026-12-31). The run had published two rents wrong with no warning
  (see "The rent cell").
- **A corner the street data cannot find:** OpenStreetMap names the block of 9th Street at Princeton plain "9th Street", so "Princeton & E.9th"
  matches no crossing. Its `places.json` entry is `"list_only": true` with the printed text as `aka`: it puts the listing in the Street list
  and is never a typed suggestion (the same flag the 55+ row uses).
- **Masa U'Matan:** talk to them before promoting the site or taking money.
- **From the parser work of 2026-12-23, for the owner to decide:** whether
  an ad that comes back after weeks away should be tagged new (it says "Back in the list since ..." and is not tagged); whether to show the paper's HUD mark (a lawyer's
  question first); whether ids should stop following the redrawn type letters (it would move every visitor's notes); whether the
  "Albert area" row set across the cells is an ad to leave out, like the "FREE" entry; whether the small drawn "²⁄₂" after a
  bath count means two half baths, as the page now says (two ads on Dec. 23); whether typing "unfurnished" should also find the
  homes whose box is dark (157 on Dec. 23; today it finds only the ads that say the word, since a dark box gets no tag either);
  whether a number an ad gives for WhatsApp in its words ("Brand new. WhatsApp: 732-...", Beaver Crossings, Dec. 16 and 23), or
  says to text there, should get a Text link (today a Text link comes from italics, from a note that asks for a text, or from an
  ad set across the cells that says "Call/text"); and whether another form of a word the ads say ("texts", "moves") should count
  as the ads' word when a place's name is close to it (it would also make "jacksons" a word search: see "Typing a place").
- **Seen in the review of 2026-12-23 and left alone** (older than that change, or a wording no list has printed yet): words in
  the rent cell are dropped ("1000 If 3 months" shows as $1,000/mo, "Flexible" as no rent); "Choson/Kallahap." stays glued (the
  search still reads it); the furnished box is told light from dark by fixed grey limits and the order the shapes are painted in
  is ignored (a wholesale change is caught by the all-alike warning, a single covered box is not); a number from abroad
  ("011-972-...") is read as a local number from its last seven digits; a name in a note under a number is lower-cased by the
  tidy-up ("Ask for moshe", a wording the build warns about the first time it is printed); a misprint in an ad's own text stays
  as printed ("Partially l furnished", Dec. 16 and 23: the stray letter is in the PDF's own text, and only the owner adds to
  `DESCRIPTION_TYPOS`); typing "no basement" does not offer the No basement apartments filter (it finds the one ad that says
  so); typing "3 br" is read as the place Brookwood 3 (both words begin words of its name), so the list is sorted by distance
  from it instead of being searched for three bedrooms. From the fourth check, also left alone (none seen on a real list): a
  note's second sentence and its day names stay in lower case ("Text only. no calls", "No calls on shabbos"); "Text only" beside
  one of two numbers takes the call link from the other number too (one answer for the whole ad); "Serious calls only" is read
  as calls only; three codes misread upward in the same way would take the New tag from a whole week without a warning, a week
  whose new ads fill more than seven batches loses the tag on the outer ones (the window is 3 batches either side of the middle
  one), and one new ad whose batch number misreads loses its tag silently; after a week with fewer than three new ads the next
  week prints the "listed before" `WARN` for those one or two ads; the print that knows an ad again leaves out type, bedrooms
  and rent, so a second home advertised with the same number, place and words would count as listed before; a figure that the
  cells hold and the text does not ("$2,000", "3+", "2.5 bath") finds nothing, since the search reads the descriptions and the
  filters do the rest; a phone number typed without its hyphens, with dots, with a leading 1, or with brackets and no space
  after them ("7329050200", "732.905.0200", "1-732-905-0200", "(732)905-0200") finds nothing, and "+1 (732) 905-0200" only an ad
  whose text has a "1", while "(732) 905-0200", "732 905 0200" and "905-0200" do find the number's ads; "walk-out to the deck"
  with a hyphen or in one word is still found by "basement", "5 minute walk out to Route 9" is found by "walkout", "walk out of
  basement to yard" is not, and the word "out" does not find an ad that prints "walk out". From the fifth check, also left alone
  (none seen on a real list): "No calls/text anytime" keeps the call link and has no Text link (the slash is read as joining two
  refusals; the ad more likely means "text at any time"); hours written with no mark inside them ("No calls 930-1130") are taken
  for a phone number's figures, so that note has no call link; a when nobody listed
  after "only" ("Text only daytime") is text only; and what the typed-word rule costs ("eat end", "texts": see "Typing a
  place"). ("Text not received? Call" had no Text link then; since the sixth check a question is no refusal, and it has both
  links and leads with Text.) From the sixth check, also left alone (none seen on a real list). *Notes under a number:* a
  word nobody listed in front of a flat refusal is passed over, so "Mid-day no calls" and "Landlords no calls" have no call
  link, though "No calls mid-day" keeps it, and "If possible no calls" has none either; "No calls/text pls" and "No
  calls/text first" are read as refusing both, like "anytime" above; "Texts ok too" leads with Text, and "Send text" does
  not; "Not a text number" and "Work # no texts" keep an italic number's Text link; "Picture texts not received" (also
  "Group", "Long") takes an italic number's Text link away; "Text if no answer, call" stays a call first; "Unable to return
  calls - text" gives a number not in italics no Text link; "Text if the line was not answered" leads with Text ("is not
  answered" leads with the call); "TEXT PREF." is tidied to "Text prefer"; a number written with dots in a note ("Text
  1.800.555.1234") leaves "Text 1"; "Neither texts nor calls answered" is not read as a refusal, and "Texts, calls not
  answered" (a comma) is read as asking for a text. "Text if they don't answer calls"
  (he, she, someone, owner) keeps both links and leads with Text; "Texts ignored after 9" has no Text link. *An ad set across the cells:* words the PDF glues stay glued where the word list does not
  know them ("Nopets.", "Sleeps4.", "$100anight."), and a glued "text" is not read there; "No emails, call/text 347-..."
  (with a comma) gives no Text link; "Text only 347-...", "Text or WhatsApp 347-..." and "Text preferred: 347-..." in the
  ad's words are not read as saying to text; a row taller than 60 points is not taken for a row (`row_cells`). *Typed words:* a third word after a
  neighbourhood's own street is two search words ("pawnee road pool" is Pawnee and "road pool"); "east 7th street" is 7th Street and "east", and "monterey court" is Monterey and "court" (both as on the published page); "kha" offers no shul named Khal ... (the whole word "khal" does), and the plural "shtieblach"
  offers nothing. **"lakewood avenue" and "howell lane" are read as the towns** (for the owner to decide): `geo.streets_for_page`
  flags Lakewood Avenue and Howell Lane as the own street of the places "Lakewood" and "Howell", as it flags Clover Street
  for Clover (Howell Lane only in a week when the middle of Howell's listings lies within 0.6 mile of it: not on Dec. 16), so they are never offered as streets; typed whole they were the town and the search word "avenue" on the
  published page, and are the town alone since the sixth check. A town's name should probably not claim a street: that
  needs `geo.streets_for_page` to leave the town names out (no rebuild of `streets.json`). And one thing older than all of it, for the owner to decide: **a bare everyday word that begins a place's name is
  read as that place**, by the rule of 2026-11-24 (Dec. 23: "private" sorts by Private Way, "short" by Short Hills Boulevard,
  "new" by New Prospect, "for" by Forest Park; the line under the box says so and offers "search the word instead"). Only the
  misspelt-place reading was changed here; two words ("short term", "private entrance") were always a word search.
- **UI options** (P1 phone built 2026-12-01; the D1 desktop option is not built):
  <https://claude.ai/artifact/CEpEJsSekG2xFySqZbkjq9>
- **Red Oak and White Oak** (owner, 2026-12-09): two developments off Ridge Avenue by Gefen Drive and Shemen Court, names people give them.
  **Not Red Oak Drive** (that is in Raintree). Nobody knows yet which development is which, so both names are pinned between the two streets
  (0.16 mi apart), marked APPROXIMATE; "Red Oak / Ridge" is that one pin. Fix the two pins when someone says which is which.
- **Pins to confirm:** "Tamarind Park" pinned at Tamarind Rd. ("Cov.:Princeton" read as Coventry is settled: the owner confirmed "Cov.:" means
  Coventry, 2026-12-09.)
- **Owner to-dos:** check the WhatsApp link preview; open the site with
  `#nocount` on each own device; answer the monetization plan's questions.
- **Later:** neighborhood tags on listings (reminder 2026-12-07), paid map provider (domain plan checklist 11), neighborhood and topic
  pages for search engines (domain plan §5.3).
