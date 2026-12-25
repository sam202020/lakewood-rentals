# Lakewood NJ Area Rentals - notes for Claude

Static site built from Masa U'Matan's weekly rental PDF. See README.md and ROUTINE.md for the pipeline.
Tests: `npm run test:all` (Node search tests + Python tests). Build: `python3 build.py`.

## Working rules

- `python3 build.py` writes the live files (`docs/`, `listings.json`, `data/neighborhoods_seen.json`). Before building with `--pdf`,
  compare that PDF's date with `list_date` in `listings.json`: an older list silently overwrites newer data. Revert test rebuilds.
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
  ("905-0200") are stored as `732-905-0200`.
- Row count check: `python3 build.py` prints a `NOTE` for every ad banner it leaves out, so a missing listing
  shows up as a missing row, not silence. Nov. 18, 2026 PDF: 244 row bands = 237 listings + 7 ad rows (6 banners + the "FREE" Hachnosas Orchim entry, which the owner says is an ad).
- After changing the parser run it on the real PDF too:
  `RENTAL_PDF=/path/to/MasaRentals.pdf python3 -m unittest discover -s tests`
  (every listing must have a phone, a type and bedrooms; ids unique).
- When the weekly warnings show a new oddity, add the real row as a test in `tests/test_parser.py`.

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

`shuls.json` lists the synagogues / shuls / batei medrash within ~9 miles of Lakewood (229 on 2026-11-26; 18 of them show in the drop-down as their neighborhood), harvested from
Google Maps search results (coordinates are Google's own place points, so they need no extra check). The search box suggests them
by name, with their street and town ("shul · 958 E County Line Rd · Lakewood"), Lakewood first, and sorts by distance to the shul
(the "Within" menu goes down to ¼ mile). Spelling variants (bais/beis/beit, medrash/midrash) are folded together in
`search-core.js` (`SHUL_SPELL`); generic words ("shul", "congregation") are ignored when something specific is typed.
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
  outline call button (not a green block). The selected card shows its whole description.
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
  - Not yet tried on a real phone (published 2026-12-13): a finger scrolling and a pinch inside the pop-up, real double taps and
    the browser's own bars were only emulated in a desktop browser. Ask the owner how it behaves on a phone before changing this
    code again.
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
intersection (3+ letters, a real prefix match, the first dropdown suggestion), the page sorts **every listing nearest-first** from it at once
(nothing is filtered out), shows "Nearest first to X . press Enter to keep it . search the word instead" under the search box, and puts the
spot on the map; Enter or a click keeps it as the "Near" chip. Otherwise the words stay a keyword filter. Rules:
- Words that mean something in a listing (pool, boy, basement, 55+), typos of such words, and the bare words shul / minyan stay keywords (a mistyped
  place name counts as that place, see below). A neighbourhood or shul wins over a street. A street word that fits several equally good streets (forest, birch) stays a keyword **unless** it is in
  `data/preferred_streets.json` (owner-curated: "forest" = Forest Avenue, "birch" = Birch Street, both Lakewood): then that street is first in the
  drop-down and the "near" street at once; the other streets stay below it. Add a word there when the owner names the street people mean.
- **A typo of a place is that place** (owner, 2026-11-24): "foreset" = Forest Avenue (not Sterling Forest: a name's own first word beats a word in the
  middle, and `preferred_streets` also catches typos), "spruse street", "kol aryh", "jak" = Jackson. The note then reads "Did you mean X?". Typos of words
  the listings use (furnishd, basment) stay keywords.
- **A keyword never hides the rest of the list** (owner, 2026-11-24): `LakewoodSearch.searchAll` returns `matches` (every filter passes and the words are
  mentioned) and `others` (every filter passes, the words are not). The page shows "N listings mention 'pool'", the matches, a divider "N other
  listings", then the others (each group in the chosen sort; the map dims the others' pins and fits to every matching pin (the "core of Lakewood" view that ignores far-out towns is only for 60+ pins), but never closer than zoom 14, about 3 miles across, so the surroundings stay in view). If nothing mentions the
  words it says so and shows the whole list. The other filters (type, beds, rent, ...) stay strict.
- **Keyword suggestions** (owner, 2026-11-24: "pool" is not Liverpool): typed words match the start of a word in a name, never the middle. When the word is in the
  listings the drop-down offers it first with its listing count ("pool . keyword . 15 listings") and related words that pick out different listings
  ("heated pool . 3 listings"), then only places that really start with it. A related word with the same listings as one already offered is left out.
- A typo only counts as a place when it is a real misspelling of the name (edit distance), not merely a similar sound (so "zzzzqq" is not Zackery Court).
- "raintree pool" = Raintree (sort) + "pool" (filter); the place can come first or last. A last dropdown row, "Search the listings for the
  word ...", and the "search the word instead" link switch a place word back to a keyword filter.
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
  `application/ld+json` block: schema.org `WebSite` with the name, address, description and list date. **No `ItemList` of listings**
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
- `site/pages.js` repeats the main page's counting rules (`#nocount`, public site only; visits new or returning and call taps, not the
  "picked" choices); `tests/test_pages.py` keeps the hosts, the counter script and the new-or-returning functions in step.
  Search Console and the sitemap: `docs/sitemap.xml` lists every page with its own date (changes only when its listings do).
- Look at them without downloading the PDF: `python3 pages.py --out preview`, then serve that folder.
- Not done from plan 5.3: plain-HTML listings on the main page, shareable filter links. Known: the main page counts a house
  marked "(not furnished)" as furnished (`x._furnished`); the furnished page leaves it out.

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

## Default order is newest first (owner, 2026-11-26)

An ad's code has two numbers that say when it was placed (`11TT81_1061:7`). **The digits before the underscore, letters left out
(1181), are the issue of the paper**, up by exactly one with every list. **The number before the colon (1061) is the batch it was
entered in** (`issueNumber`, a name from before this was understood): about twenty ads each, so a week's new ads sit in one to three
batches. Both stay while the ad runs. The default order is newest batch first, list order within a batch, ads without a code last
(`newestFirst`); ties in every other sort are newest first too (in nearest-first, listings at the same spot that name the picked
place come before the others, then newest).

## "Listed since" and "New this week" (listed.py; owner, 2026-12-24)

Every ad says when it was first listed: "Listed since Dec. 9, 2026" (cards, an opened table row, a phone's map pop-up, the search
pages). `listed.mark` sets `listed` ([first, last] possible day), `listed_since` (the words) and `new_this_week` on each ad.
- **The date comes from the issue number.** `data/issue_dates.json` holds the issues whose date was read from a real list (Dec. 2022 to
  Dec. 2026); the build remembers later ones by itself in `listings.json` (`issue_dates`), so the weekly routine needs no change.
  The paper skips some weeks (3 between Aug. 26 and Nov. 18, 2026; about nine a year), so an issue between two known ones is a
  **range, never a guess**: "Sept.–Oct. 2026", "2025", "2022 or earlier". An old PDF makes its weeks exact: add its newest issue
  (the highest one three ads share) and its date to that file.
- **A renewed ad has a new code and keeps its first date.** The build looks for each ad in the `listings.json` it replaces: by code, by
  code without the type letters (the paper redraws them), or by its phone, place and words (`ad_print`). Where the remembered date and the
  code disagree, the remembered one stays. The marks of the Dec. 23 list were made by replaying the seven lists saved in git.
- **"New this week" = first listed in this list.** An ad of last week's issue that was not in last week's list was entered late and
  is new now. Until 2026-12-24 only the highest batch was tagged: 13 ads on Dec. 23, where 28 were new. `newBatches` in
  search-core.js answers from the codes alone, only for data without `new_this_week`.
- A code whose issue and batch do not fit each other was misread (`10RR64_1032:16`): neither is believed, and the ad is dated by the
  list it first stood in.
- An older ad that comes back after weeks away keeps its old code, so it is not new and shows its old date.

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
  while the listing is listed. "No longer listed" is drawn from it. A code reused by a different ad (no phone and no printed
  location in common with `seen`) does not get the old note.
- Typing saves without redrawing the list (`paintNote` repaints only that listing's pieces): a redraw takes the keyboard away.
- The "My notes" chip is in the results bar and shows only once something is saved. "Reset all filters" switches it off and
  never deletes anything. Deleting a gone note takes two taps (`confirm()` does not work everywhere).
- Phone table rows are too tight for a star button: they show a star mark, and the Save button is in the opened row.
- Not built: editing a gone listing's note, starred-first sorting.

## Notes on other devices, sharing, and signing in (owner, 2026-12-24)

**Links and sharing are on** (owner, 2026-12-24): the service runs at `notes.lakewoodnjrentals.com` in the owner's Cloudflare account, address in
`data/notes.json` (empty = the page offers none of it). **Email sign-in is built but off** (`"signin": false`) until an email service and two
secrets are set up. Steps: `notes-service/README.md`. A change to `notes-service/` is live only after `wrangler deploy`, not with the site. Owner's choices: a **private link** with no account is the main way, with a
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
- Syncing was tried on the live service (2026-12-24). Not tried yet: real emails, real phones, Safari.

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
- **Dec. 9 list (worked through 2026-12-09, each place checked on Google Maps):** saved Chestnut Estates, Presidential Estates, Regent Place and
  the corners Kennedy & Squankum, Squankum & Monmouth, Princeton & E. 9th, Vermont & Locust, Woodbine & Locust; misprints "Squankm", "Monm." and
  "Saratogaoffthe 70" are corrected in `parse.tidy_location`. "Woods" is the area of The Woods Shul, 1 Stonewall Ct (owner, 2026-12-09), saved as "The Woods". **Still unknown:** "Wilson" in
  "Wilson / Yesodei Ct." (no Wilson street in Lakewood and the owner does not know it; the listing is pinned at Yesodei Court).
  **Owner confirmed (2026-12-09):** "Chesterfield" is Chesterfield Court, "Cov.:Governors" is Governors Road in Coventry ("Cov.:" before a
  street means Coventry), and "Glen Area" is Glen Avenue.
- **Dec. 16 list (worked through 2026-12-16, each place checked on Google Maps):** saved Robin Estates and Whispering Grove (Jackson),
  Walden Woods (Toms River), Cedarwood Hills, Davids Court, Horizons and the corner Route 9 & Cross Street (`"list_only"`: offered as
  a place it took over the typed "rt 9", which must stay the whole road). **Owner confirmed (2026-12-16):** "490 Brewer Bridge"
  (490 Brewers Bridge Rd, Jackson) is in Flair; "Horizons" is Horizons at Woodlake Greens and counts as 55+; "Kenn." is Kennedy
  ("Squankum / Kenn." is the Squankum & E Kennedy corner). Spelled out in `parse.tidy_location`: "Kenn.", "Harmony Fm.",
  "Harmony Farms Jk" and "Ln.off". "Wilson" is still unknown. `streets.json` was rebuilt the same day for the new places outside
  Lakewood (2,519 -> 2,700 streets).
- **Dec. 23 list (worked through 2026-12-23, each place checked on Google Maps):** saved Hampshire Heights (pinned at its shul, 7 Hunter
  Dr), Grande Harmony (Jackson, 502 Harmony Rd), Stratford Place ("Cov.:Stratford"), Martin Luther King Drive ("MLK Area"), Payne
  Avenue, Tasha Lane (Howell), Bedford Road (Jackson) and the corners Carlton & Central and Laurel & Ocean (the same corner as Laurel &
  Route 88). Spelled out in `parse.tidy_location`: "New Cent.", "Av.", "Jcksn."; other spellings added for Spruce Street, Laurel
  Avenue, Massachusetts Avenue and Robin Estates. "A near B" is listed under A ("Lutzk near Westgate", `placeForName`), as it is
  pinned. A description street that is one side of the title's corner is not added to the title again. **Village Park** (owner, 2026-12-23) is Cabinfield
  Circle, off Brook Road southwest of County Line Road; Google Maps has no place of that name, so the neighbourhood is pinned at
  Google's Cabinfield Cir. "Wilson" was placed in another session
  (Wilson Avenue, by Yesodei Court), not yet committed when this was written. **Not settled:** "Off Massachusetts" with "Payne
  Avenue (the Loop)" in the description is pinned at the middle of Massachusetts Avenue, 1.2 mi south of Payne Avenue (the pin uses
  the printed location only).
- **A corner the street data cannot find:** OpenStreetMap names the block of 9th Street at Princeton plain "9th Street", so "Princeton & E.9th"
  matches no crossing. Its `places.json` entry is `"list_only": true` with the printed text as `aka`: it puts the listing in the Street list
  and is never a typed suggestion (the same flag the 55+ row uses).
- **Masa U'Matan:** talk to them before promoting the site or taking money.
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
