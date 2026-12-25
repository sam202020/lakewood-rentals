// Tests for the page's search/filter logic.  Run:  node --test tests/
// No dependencies: uses Node's built-in test runner (Node 18+).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const S = require("../site/search-core.js");
const ROOT = path.join(__dirname, "..");

// Real listings come from a frozen week (tests/fixtures/week.json), built with the current code: never from listings.json
// or docs/index.html, which change every Wednesday and would make the weekly refresh block itself.
const WEEK = require("node:child_process").execFileSync("python3", [path.join(__dirname, "week_data.py")], { encoding: "utf8", maxBuffer: 50e6 });
const pagePayload = () => JSON.parse(WEEK);

// ---- fixtures ---------------------------------------------------------------
function L(over) {
  return Object.assign({
    type: "Apartment", bedrooms: "2", bedrooms_num: 2, baths: "1", location: "Albert Area",
    rent: 1800, rent_display: "$1,800/mo", utilities_included: [], phones: ["732-555-0101"],
    furnished: false, comments: "Nice apartment."
  }, over);
}
function fixture() {
  return S.enrich([
    L({ id: "a", location: "Raintree", type: "House", bedrooms_num: 4, bedrooms: "4", baths: "2½",
        rent: 3500, comments: "Colonial with backyard. Available immediately.", phones: ["917-731-1537"] }),
    L({ id: "b", location: "Mackenzie Area Toms River", type: "House", bedrooms_num: 5, bedrooms: "5",
        rent: null, rent_display: "Call to discuss", comments: "Great basement. Pool." }),
    L({ id: "c", location: "Club at Jackson 21", type: "Townhouse / Attached", bedrooms_num: 4, bedrooms: "4",
        rent: 3350, comments: "Andrew model. 2-car garage." }),
    L({ id: "d", location: "Arlington", type: "Apartment", bedrooms_num: 1, bedrooms: "1", rent: 1300,
        utilities_included: ["Gas", "Electric", "Water", "Heat"], furnished: true,
        comments: "Furnished Choson/Kallah apt. Short term or long term." }),
    L({ id: "e", location: "Westgate", type: "Room", bedrooms_num: 1, bedrooms: "1", rent: 600,
        utilities_included: ["Water"], comments: "Private room for working men." }),
    L({ id: "f", location: "Ridge Area", rent: 2200, bedrooms_num: null, bedrooms: "",
        comments: "Studio, furnished, weekly rental." })
  ]);
}
function ids(rows) { return rows.map((r) => r.id).join(""); }
function run(over) { return S.search(fixture(), Object.assign(S.defaultState(), over)); }

// ---- derived fields ---------------------------------------------------------
test("bathNum parses whole and fractional baths", () => {
  assert.equal(S.bathNum("2"), 2);
  assert.equal(S.bathNum("2½"), 2.5);
  assert.equal(S.bathNum("3¼"), 3.25);
  assert.equal(S.bathNum("1¾"), 1.75);
  assert.equal(S.bathNum(""), null);
  assert.equal(S.bathNum(undefined), null);
});

test("enrich adds derived fields and keeps list order index", () => {
  const rows = fixture();
  assert.deepEqual(rows.map((r) => r._i), [0, 1, 2, 3, 4, 5]);
  assert.equal(rows[0]._baths, 2.5);
  assert.match(rows[0]._text, /raintree/);
  assert.match(rows[0]._text, /917-731-1537/); // phone numbers are searchable
  assert.equal(rows[3]._furnished, true);
  assert.equal(rows[5]._furnished, true);      // inferred from the comment text
  assert.equal(rows[0]._furnished, false);
});

test("short-term detection covers the wording used in the list", () => {
  const rows = fixture();
  assert.equal(rows[3]._short, true);   // "Short term"
  assert.equal(rows[5]._short, true);   // "weekly"
  assert.equal(rows[0]._short, false);
  const more = S.enrich([
    L({ comments: "Short/long term available." }),
    L({ comments: "$150/night." }),
    L({ comments: "short-term rental" }),
    L({ comments: "Long term only." })
  ]);
  assert.deepEqual(more.map((r) => r._short), [true, true, true, false]);
});

test("tags are derived from comments", () => {
  const tags = (r) => r._tags.map((t) => t[0]);
  const rows = fixture();
  assert.deepEqual(tags(rows[0]), ["Available now", "Backyard"]);
  assert.ok(tags(rows[1]).includes("Pool"));
  assert.ok(tags(rows[1]).includes("Basement"));
  assert.ok(tags(rows[3]).includes("Choson / Kallah"));
  assert.ok(tags(rows[3]).includes("Short-term OK"));
  assert.ok(tags(rows[3]).includes("Long-term"));
});

// ---- default state ----------------------------------------------------------
test("default state matches every listing", () => {
  assert.equal(ids(run({})), "abcdef");
});

test("defaultState returns independent objects (no shared Sets)", () => {
  const a = S.defaultState(), b = S.defaultState();
  a.types.add("House");
  assert.equal(b.types.size, 0);
});

// ---- text search ------------------------------------------------------------
test("search matches location, case-insensitively", () => {
  assert.equal(ids(run({ q: "raintree" })), "a");
  assert.equal(ids(run({ q: "RAINTREE" })), "a");
  assert.equal(ids(run({ q: "Toms River" })), "b");
});

test("search matches the multi-word locations from the PDF", () => {
  assert.equal(ids(run({ q: "club at jackson 21" })), "c");
  assert.equal(ids(run({ q: "mackenzie area toms river" })), "b");
});

test("search matches comments and phone numbers", () => {
  assert.equal(ids(run({ q: "garage" })), "c");
  assert.equal(ids(run({ q: "917-731-1537" })), "a");
});

test("search matches the listing type text", () => {
  assert.equal(ids(run({ q: "townhouse" })), "c");
});

test("multiple search terms must all match (AND), in any order", () => {
  assert.equal(ids(run({ q: "jackson garage" })), "c");
  assert.equal(ids(run({ q: "garage jackson" })), "c");
  assert.equal(ids(run({ q: "jackson basement" })), "");
});

test("blank and whitespace-only queries match everything", () => {
  assert.equal(ids(run({ q: "" })), "abcdef");
  assert.equal(ids(run({ q: "   " })), "abcdef");
});

test("surrounding and repeated whitespace is ignored", () => {
  assert.equal(ids(run({ q: "  toms    river  " })), "b");
});

test("a query with no hits returns nothing", () => {
  assert.equal(ids(run({ q: "zzzzz" })), "");
});

test("search is not tripped up by regex characters", () => {
  assert.doesNotThrow(() => run({ q: "(.*" }));
  assert.equal(ids(run({ q: "(.*" })), "");
});

// ---- type -------------------------------------------------------------------
test("type filter: single and multiple types", () => {
  assert.equal(ids(run({ types: new Set(["House"]) })), "ab");
  assert.equal(ids(run({ types: new Set(["House", "Room"]) })), "abe");
  assert.equal(ids(run({ types: new Set(["Townhouse / Attached"]) })), "c");
});

// ---- bedrooms ---------------------------------------------------------------
test("bedrooms filter is a minimum", () => {
  assert.equal(ids(run({ beds: 4 })), "abc");
  assert.equal(ids(run({ beds: 5 })), "b");
  assert.equal(ids(run({ beds: 1 })), "abcde"); // f has no bedroom count
});

test("listings with no bedroom count are excluded by any bedroom minimum", () => {
  assert.ok(!ids(run({ beds: 1 })).includes("f"));
  assert.ok(ids(run({ beds: 0 })).includes("f"));
});

// ---- rent -------------------------------------------------------------------
test("max-rent filter keeps listings at or under the cap", () => {
  const r = run({ rent: 1800 });
  assert.ok(r.every((x) => x.rent == null || x.rent <= 1800));
  assert.equal(ids(run({ rent: 1300, inclCall: false })), "de"); // exactly 1300 is included
});

test("'call to discuss' listings are shown or hidden by the checkbox", () => {
  assert.ok(ids(run({ rent: 1000, inclCall: true })).includes("b"));
  assert.ok(!ids(run({ rent: 1000, inclCall: false })).includes("b"));
});

test("the slider's top position means no cap", () => {
  assert.equal(ids(run({ rent: S.NO_RENT_CAP })), "abcdef");
  assert.equal(ids(run({ rent: S.NO_RENT_CAP, inclCall: false })), "acdef");
});

// ---- utilities / furnished / short-term ------------------------------------
test("landlord-pays filter requires every selected utility", () => {
  assert.equal(ids(run({ utils: new Set(["Heat"]) })), "d");
  assert.equal(ids(run({ utils: new Set(["Water"]) })), "de");
  assert.equal(ids(run({ utils: new Set(["Water", "Heat"]) })), "d");
  assert.equal(ids(run({ utils: new Set(["Gas", "Heat", "Water", "Electric"]) })), "d");
});

test("furnished-only filter", () => {
  assert.equal(ids(run({ furnished: true })), "df");
});

test("short-term filter", () => {
  assert.equal(ids(run({ shortterm: true })), "df");
});

// ---- combined ---------------------------------------------------------------
test("filters combine with AND", () => {
  assert.equal(ids(run({ types: new Set(["House"]), beds: 4, rent: 3500, inclCall: false })), "a");
  assert.equal(ids(run({ q: "area", types: new Set(["House"]) })), "b");
  assert.equal(ids(run({ furnished: true, utils: new Set(["Gas"]), q: "arlington" })), "d");
  assert.equal(ids(run({ furnished: true, rent: 1500, inclCall: false })), "d");
});

test("over-constrained filters return an empty list, not an error", () => {
  assert.deepEqual(run({ types: new Set(["Room"]), beds: 5 }), []);
});

// ---- sorting ----------------------------------------------------------------
test("default sort keeps the list order", () => {
  assert.equal(ids(run({ sort: "default" })), "abcdef");
});

test("price low-to-high puts listings with no rent last", () => {
  const r = run({ sort: "price-asc" });
  assert.deepEqual(r.map((x) => x.rent), [600, 1300, 2200, 3350, 3500, null]);
});

test("price high-to-low also puts listings with no rent last", () => {
  const r = run({ sort: "price-desc" });
  assert.deepEqual(r.map((x) => x.rent), [3500, 3350, 2200, 1300, 600, null]);
});

test("bedrooms sort is descending and stable for ties", () => {
  const r = run({ sort: "beds-desc" });
  assert.deepEqual(r.map((x) => x.id), ["b", "a", "c", "d", "e", "f"]);
});

test("location sort is alphabetical", () => {
  const r = run({ sort: "loc" }).map((x) => x.location);
  assert.deepEqual(r, [...r].sort((p, q) => p.localeCompare(q)));
});

test("sorting applies after filtering", () => {
  const r = run({ types: new Set(["House"]), sort: "price-desc" });
  assert.deepEqual(r.map((x) => x.id), ["a", "b"]);
});

test("searching does not mutate or reorder the source list", () => {
  const rows = fixture();
  const before = rows.map((x) => x.id).join("");
  S.search(rows, Object.assign(S.defaultState(), { sort: "price-desc", q: "a" }));
  assert.equal(rows.map((x) => x.id).join(""), before);
});

// ---- real data --------------------------------------------------------------
const data = pagePayload();

test("real listings: sane volume and the default view shows all of them", () => {
  assert.ok(data.listings.length >= 60);
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  assert.equal(S.search(rows, S.defaultState()).length, rows.length);
});

test("real listings: every listing is findable by its own location", () => {
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  for (const r of rows) {
    if (!r.location) continue;
    const hits = S.search(rows, Object.assign(S.defaultState(), { q: r.location }));
    assert.ok(hits.includes(r), `listing ${r.id} not found by "${r.location}"`);
  }
});

test("real listings: every listing with a phone is findable by it", () => {
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  for (const r of rows) {
    if (!r.phones.length) continue;
    const hits = S.search(rows, Object.assign(S.defaultState(), { q: r.phones[0] }));
    assert.ok(hits.includes(r), `listing ${r.id} not found by ${r.phones[0]}`);
  }
});

test("real listings: filters only ever narrow the results", () => {
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  const all = S.search(rows, S.defaultState()).length;
  for (const over of [{ beds: 3 }, { rent: 2000 }, { furnished: true }, { shortterm: true },
                      { types: new Set(["House"]) }, { utils: new Set(["Heat"]) }, { q: "jackson" }]) {
    const n = S.search(rows, Object.assign(S.defaultState(), over)).length;
    assert.ok(n <= all, JSON.stringify(over));
  }
});

// ---- the shipped page -------------------------------------------------------
const pagePath = path.join(ROOT, "docs", "index.html");
test("built page embeds the search core and the listing data", { skip: !fs.existsSync(pagePath) }, () => {
  const html = fs.readFileSync(pagePath, "utf8");
  assert.ok(html.includes("var LakewoodSearch"), "search core not inlined into the page");
  assert.ok(!html.includes("/*__SEARCH_CORE__*/"), "core placeholder left in page");
  assert.ok(!html.includes("/*__DATA__*/"), "data placeholder left in page");

  const m = html.match(/<script id="payload" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(m, "payload script missing");
  const payload = JSON.parse(m[1]);
  assert.equal(payload.count, payload.listings.length);

  // Run the exact core code that ships in the page, against the shipped data.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]);
  const core = scripts.find((x) => x.includes("var LakewoodSearch"));
  assert.ok(core, "inline core script not found");
  const ctx = {};
  vm.runInNewContext(core + "\nthis.LS = LakewoodSearch;", ctx);
  const rows = ctx.LS.enrich(payload.listings);
  assert.equal(ctx.LS.search(rows, ctx.LS.defaultState()).length, payload.listings.length);
  const st = ctx.LS.defaultState();
  st.q = "toms river";
  assert.ok(ctx.LS.search(rows, st).length > 0);
});

// ---- distance ---------------------------------------------------------------
test("distanceMiles: known distances and symmetry", () => {
  assert.equal(S.distanceMiles(40.0979, -74.2179, 40.0979, -74.2179), 0);
  // Lakewood -> Toms River centre is roughly 12-13 miles
  const d = S.distanceMiles(40.0979, -74.2179, 39.9537, -74.1979);
  assert.ok(d > 9 && d < 12, String(d));
  assert.ok(Math.abs(d - S.distanceMiles(39.9537, -74.1979, 40.0979, -74.2179)) < 1e-9);
});

function geoFixture() {
  return S.enrich([
    L({ id: "near", lat: 40.0800, lng: -74.2100 }),
    L({ id: "far", lat: 40.1400, lng: -74.2200 }),
    L({ id: "mid", lat: 40.1000, lng: -74.2200 }),
    L({ id: "nowhere" }),                       // no coordinates
  ]);
}
const ORIGIN = { lat: 40.0790, lng: -74.2090 };
function runGeo(over) { return S.search(geoFixture(), Object.assign(S.defaultState(), { origin: ORIGIN }, over)); }

test("distance sort: nearest first, unplaced listings last", () => {
  assert.equal(ids(runGeo({ sort: "distance" })), "nearmidfarnowhere");
});

test("distance is attached to each listing when an origin is set", () => {
  const rows = runGeo({ sort: "distance" });
  assert.ok(rows[0]._dist < 0.3);
  assert.ok(rows[0]._dist < rows[1]._dist && rows[1]._dist < rows[2]._dist);
  assert.equal(rows[3]._dist, null);
});

test("no origin: distance sort falls back to list order", () => {
  const rows = S.search(geoFixture(), Object.assign(S.defaultState(), { sort: "distance" }));
  assert.equal(ids(rows), "nearfarmidnowhere");
  assert.ok(rows.every((r) => r._dist === null));
});

test("within-miles filter keeps only placed listings inside the radius", () => {
  assert.equal(ids(runGeo({ maxMiles: 2, sort: "distance" })), "nearmid");
  assert.equal(ids(runGeo({ maxMiles: 0.1 })), "near");
  assert.equal(ids(runGeo({ maxMiles: 50, sort: "distance" })), "nearmidfar"); // unplaced never pass a limit
});

test("maxMiles is ignored when there is no origin", () => {
  const rows = S.search(geoFixture(), Object.assign(S.defaultState(), { maxMiles: 1 }));
  assert.equal(rows.length, 4);
});

test("distance combines with other filters", () => {
  const rows = S.enrich([
    L({ id: "a", lat: 40.0800, lng: -74.2100, type: "House" }),
    L({ id: "b", lat: 40.0801, lng: -74.2101, type: "Room" }),
  ]);
  const st = Object.assign(S.defaultState(), { origin: ORIGIN, maxMiles: 2, sort: "distance", types: new Set(["Room"]) });
  assert.equal(ids(S.search(rows, st)), "b");
});

test("real listings: with Lakewood as origin, placed listings sort by distance", () => {
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  const placed = rows.filter((r) => typeof r.lat === "number");
  if (!placed.length) return; // places.json not built yet
  const out = S.search(rows, Object.assign(S.defaultState(), { origin: { lat: 40.0979, lng: -74.2179 }, sort: "distance" }));
  const ds = out.map((r) => r._dist).filter((d) => d !== null);
  assert.deepEqual(ds, [...ds].sort((a, b) => a - b));
  assert.equal(out.length, rows.length);
});


// ---- neighborhood suggestions (combined search box) ---------------------------------------
const PICK = [
  { name: "13th Street" }, { name: "14th Street" }, { name: "7th Street" }, { name: "E 7th Street" },
  { name: "Raintree" }, { name: "Ridge Avenue" }, { name: "Ridge Avenue & Negba Street" },
  { name: "Route 88" }, { name: "Sterling Forest" }, { name: "Sterling Place" },
  { name: "The Club at Jackson Twenty-One" }, { name: "Westgate" },
];
const names = (a) => a.map((p) => p.name);

test("suggestPlaces: nothing for blank input", () => {
  assert.deepEqual(S.suggestPlaces(PICK, ""), []);
  assert.deepEqual(S.suggestPlaces(PICK, "   "), []);
  assert.deepEqual(S.suggestPlaces(PICK, "&&"), []);
});

test("suggestPlaces: names that start with the text come first, shorter before longer", () => {
  assert.deepEqual(names(S.suggestPlaces(PICK, "ridge")), ["Ridge Avenue", "Ridge Avenue & Negba Street"]);
  assert.deepEqual(names(S.suggestPlaces(PICK, "ster")), ["Sterling Place", "Sterling Forest"]);
});

test("suggestPlaces: is case-insensitive and ignores punctuation", () => {
  assert.deepEqual(names(S.suggestPlaces(PICK, "RAIN")), ["Raintree"]);
  assert.deepEqual(names(S.suggestPlaces(PICK, "club, at jackson")), ["The Club at Jackson Twenty-One"]);
  assert.deepEqual(names(S.suggestPlaces(PICK, "route 88")), ["Route 88"]);
});

test("suggestPlaces: typed words can each start a different word of the name", () => {
  assert.deepEqual(names(S.suggestPlaces(PICK, "13 st")), ["13th Street"]);
  assert.deepEqual(names(S.suggestPlaces(PICK, "e 7")), ["E 7th Street"]);
  assert.deepEqual(names(S.suggestPlaces(PICK, "club jackson")), ["The Club at Jackson Twenty-One"]);
});

test("suggestPlaces: finds the text in the middle of a name, after prefix matches", () => {
  const r = names(S.suggestPlaces(PICK, "7th"));
  assert.deepEqual(r.slice(0, 1), ["7th Street"]);
  assert.ok(r.includes("E 7th Street"));
});

test("suggestPlaces: respects the limit and returns nothing when nothing matches", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ name: "Park " + i }));
  assert.equal(S.suggestPlaces(many, "park", 8).length, 8);
  assert.equal(S.suggestPlaces(many, "park").length, 8);
  assert.deepEqual(S.suggestPlaces(PICK, "zzzz"), []);
  assert.deepEqual(S.suggestPlaces(null, "a"), []);
});

test("activeFilterCount: counts switched-on filter groups, not search or distance", () => {
  const st = S.defaultState();
  assert.equal(S.activeFilterCount(st), 0);
  st.q = "raintree"; st.origin = { lat: 1, lng: 2 }; st.maxMiles = 3; st.sort = "price-asc";
  assert.equal(S.activeFilterCount(st), 0);
  st.types.add("House"); st.types.add("Room"); st.beds = 3; st.rent = 3000;
  st.inclCall = false; st.utils.add("Gas"); st.furnished = true; st.shortterm = true;
  assert.equal(S.activeFilterCount(st), 7);
});

test("real picker: typing a few letters of any suggested place finds that place first or near first", () => {
  const picker = data.picker || [];
  if (!picker.length) return;
  for (const p of picker.filter((x) => !x.list_only)) {           // list-only rows (55+) are not typed suggestions
    const typed = p.name.slice(0, Math.min(p.name.length, 6));
    assert.ok(names(S.suggestPlaces(picker, typed, 50)).includes(p.name), p.name);
  }
});

// ---- page wiring for the combined search box and the phone filter sheet --------------------
const templateHtml = fs.readFileSync(path.join(ROOT, "site", "template.html"), "utf8");

test("template: one search box that is an accessible combobox, with the Near chip inside it", () => {
  assert.match(templateHtml, /<input[^>]*id="q"[^>]*role="combobox"/);
  assert.match(templateHtml, /aria-controls="sugg"/);
  assert.match(templateHtml, /id="sugg"[^>]*role="listbox"/);
  assert.match(templateHtml, /id="nearChip"/);
  assert.match(templateHtml, /id="nearClear"[^>]*aria-label=/);
  assert.doesNotMatch(templateHtml, /id="nearInput"/);          // the second box is gone
  assert.doesNotMatch(templateHtml, /<datalist/);               // native datalist replaced by our list
});

test("template: removing the neighborhood needs no Enter (Backspace and the chip's x)", () => {
  assert.match(templateHtml, /e\.key === "Backspace" && !q\.value && S\.origin/);
  assert.match(templateHtml, /getElementById\("nearClear"\)\.onclick/);
  assert.doesNotMatch(templateHtml, /addEventListener\("change", placeFromInput\)/);
});

test("template: phone layout has a search bar outside the filters, and a filters sheet", () => {
  assert.ok(templateHtml.indexOf('id="searchbar"') < templateHtml.indexOf('class="wrap"'));
  const filtersAside = templateHtml.slice(templateHtml.indexOf('<aside class="filters"'), templateHtml.indexOf("</aside>"));
  assert.doesNotMatch(filtersAside, /id="q"/);                   // search is not hidden inside the filters
  assert.match(templateHtml, /id="filtersToggle"/);
  assert.match(templateHtml, /id="filtersDone"/);
  assert.match(templateHtml, /\[hidden\] \{ display: none !important; \}/);   // flex rules must not defeat `hidden`
});

test("template: on a phone the visitor can switch between List, Table and Map", () => {
  const bar = templateHtml.slice(templateHtml.indexOf('<nav class="viewbar"'), templateHtml.indexOf("</nav>", templateHtml.indexOf('<nav class="viewbar"')));
  for (const view of ["cards", "table", "map"]) assert.match(bar, new RegExp(`data-view="${view}"`));
  assert.match(templateHtml, /var asTable = MODE === "table";/);            // the table is not switched off on a narrow screen
  assert.doesNotMatch(templateHtml, /\.split__list \.tablewrap \{ display: none; \}/);
  assert.doesNotMatch(templateHtml, /id="sheetHandle"/);                    // the old bottom sheet is gone
});

test("template: phones and computers both open on the Table, and the map is built only when it can be seen", () => {
  assert.match(templateHtml, /var MODE = "table"/);
  assert.match(templateHtml, /id="results" data-mode="table"/);
  assert.match(templateHtml, /data-mode="table" aria-pressed="true"/);
  assert.match(templateHtml, /data-view="table" aria-pressed="true"/);
  assert.match(templateHtml, /if \(m === "cards" && !isPhone\(\)\) ensureMap\(\);/);
  assert.match(templateHtml, /if \(!MAPPED\) initMap\(\);/);                  // nothing else builds the map at load
});

test("the computer's switch reads Table | Map, and Cards only when there is no map", () => {
  assert.match(templateHtml, /data-mode="table" aria-pressed="true">Table<\/button>\s*<button type="button" data-mode="cards" aria-pressed="false">Map<\/button>/);
  assert.match(templateHtml, /if \(!MAPPED\) \{\s*modeToggle\.querySelector\('\[data-mode="cards"\]'\)\.textContent = "Cards";/);
});

test("template: phone rows, table call buttons and map pop-ups all file a call tap", () => {
  for (const cls of ["prow__call", "tcall", "call", "mpop__call"])
    assert.ok(templateHtml.includes(`<a class="${cls}" href="' + telHref(`), cls);
  assert.match(templateHtml, /class="prow__call" href="' \+ telHref\(first\) \+ '"' \+ areaAttr\(x\)/);
  assert.match(templateHtml, /class="tcall" href="' \+ telHref\(first\) \+ '"' \+ areaAttr\(x\)/);
  assert.match(templateHtml, /class="mpop__call" href="' \+ telHref\(p\) \+ '"' \+ areaAttr\(x\)/);
});

// ---- the map's pop-ups (owner, 2026-12-13: on a phone, tapping a listing in a spot that several share showed nothing) ----
// popupHtml is the page's own function: it is cut out of the template, with the small helpers it uses, and run here.
function pagePopup(phone) {
  const helpers = templateHtml.slice(templateHtml.indexOf("function esc(s)"), templateHtml.indexOf("function card(x)"));
  const at = templateHtml.indexOf("function popupHtml(g, selId)");
  const ctx = { LakewoodSearch: S, isPhone: () => phone };
  vm.runInNewContext(helpers + "\n" + templateHtml.slice(at, templateHtml.indexOf("\n  }\n", at) + 5) + "\nthis.popupHtml = popupHtml;", ctx);
  return ctx.popupHtml;
}
const count = (text, piece) => text.split(piece).length - 1;

test("map pop-up on a phone: a listing picked in a shared spot opens in its row, with its text and every number", () => {
  const pop = pagePopup(true);
  const a = L({ id: "A1_1:1", location: "Ridge Avenue, Lakewood", type: "House", bedrooms: "4", baths: "2½", rent: null,
                rent_display: "Call to discuss", utilities_included: ["Heat", "Water"], phones: ["732-555-0101", "848-555-0102"],
                comments: 'New kitchen. <img src=x onerror="alert(1)">', _note: "Called <b>Mon</b>" });
  const b = L({ id: "B2_2:2", location: "Ridge Area", baths: "", phones: ["732-555-0103"] });
  const g = { lat: 40.09, lng: -74.21, rows: [a, b] };

  const shut = pop(g, null);
  assert.match(shut, /<b>2 listings in this area<\/b>/);
  assert.equal(count(shut, 'aria-expanded="false"'), 2);                 // each row says it can be opened
  assert.doesNotMatch(shut, /mpop__more|tel:/);                           // and nothing is open yet

  const open = pop(g, "A1_1:1");
  // the picked row is marked open and its details come straight after it, before the next row
  assert.match(open, /class="mpop__row on" data-pick="A1_1:1" aria-expanded="true">[^<]*<\/button><div class="mpop__more">/);
  assert.equal(count(open, 'class="mpop__more"'), 1);
  const more = open.slice(open.indexOf('<div class="mpop__more">'), open.indexOf("<button", open.indexOf('<div class="mpop__more">')));
  assert.match(more, /2½ ba · Heat, Water included/);
  assert.match(more, /New kitchen\. &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);     // the ad's own text, escaped
  assert.match(more, /<b>My note:<\/b> Called &lt;b&gt;Mon&lt;\/b&gt;/);                     // the visitor's note, escaped
  assert.doesNotMatch(open, /<img|<b>Mon/);
  // every number is a call link, filed under the area like the cards' buttons (never the number itself)
  assert.match(more, /<a class="mpop__call" href="tel:\+17325550101" data-area="Ridge Avenue, Lakewood">/);
  assert.match(more, /<a class="mpop__call" href="tel:\+18485550102" data-area="Ridge Avenue, Lakewood">/);
  assert.doesNotMatch(open, /tel:\+17325550103/);                         // the other listing stays shut
  // the numbers come first, straight under the listing's name, so they show however little room the map leaves the pop-up
  // (at 320 x 500, with the numbers after the text, the number was below what shows in 59 of 63 listings); the visitor's note is last
  assert.match(more, /^<div class="mpop__more"><a class="mpop__call" href="tel:\+17325550101"/);
  assert.ok(more.lastIndexOf("mpop__call") < more.indexOf("mpop__facts") && more.indexOf("mpop__facts") < more.indexOf("mpop__desc"));
  assert.ok(more.indexOf("mpop__desc") < more.indexOf("mpop__note"));

  const other = pop(g, "B2_2:2");
  assert.match(other, /data-pick="A1_1:1" aria-expanded="false"/);
  assert.match(other, /data-pick="B2_2:2" aria-expanded="true"/);
  assert.match(other, /tel:\+17325550103/);
  assert.doesNotMatch(other, /mpop__facts|tel:\+17325550101/);            // no baths and nothing included: no empty line
  // a listing whose number the list did not give says so, as its card does, instead of showing nothing to call
  const mute = pop({ lat: 40.09, lng: -74.21, rows: [L({ id: "C3_3:3", phones: [] }), b] }, "C3_3:3");
  assert.match(mute, /<div class="mpop__more"><div class="mpop__facts">No phone listed \u2014 see PDF<\/div>/);       // where the numbers would be
  assert.doesNotMatch(mute, /tel:/);
});

test("map pop-up: a single listing shows everything on a phone; a computer keeps the short pop-up beside the card", () => {
  const x = L({ id: "A1_1:1", location: "Ridge Avenue, Lakewood", baths: "2", rent: null, rent_display: "Call to discuss",
                phones: ["732-555-0101", "848-555-0102"], comments: "Near the lake." });
  const one = { lat: 40.09, lng: -74.21, rows: [x] }, two = { lat: 40.09, lng: -74.21, rows: [x, L({ id: "B2_2:2" })] };

  const phone = pagePopup(true)(one, null);
  assert.match(phone, /<b>Ridge Avenue, Lakewood<\/b><br>Apartment · 2 bd · Call to discuss<div class="mpop__more"><a class="mpop__call" href="tel:\+17325550101"/);
  assert.match(phone, /<\/a><div class="mpop__facts">2 ba<\/div><div class="mpop__desc">Near the lake\.<\/div><\/div><small>/);     // both numbers, then what the ad says
  assert.equal(count(phone, 'class="mpop__call"'), 2);
  assert.match(phone, /<small>Approximate area<\/small><\/div>$/);

  // a computer shows the card beside the map, so its pop-ups are as they were: the first number, and a plain list to pick from
  const desk = pagePopup(false);
  assert.equal(desk(one, null), '<div class="mpop"><b>Ridge Avenue, Lakewood</b><br>Apartment · 2 bd · Call to discuss<br>' +
    '<a class="mpop__call" href="tel:+17325550101" data-area="Ridge Avenue, Lakewood">732-555-0101</a><small>Approximate area</small></div>');
  const list = desk(two, "A1_1:1");
  assert.match(list, /<button type="button" class="mpop__row on" data-pick="A1_1:1">/);
  assert.doesNotMatch(list, /aria-expanded|mpop__more|tel:/);
});

function pageSettle(popRect) {
  const at = templateHtml.indexOf("function settlePopup(pop, down)"), moves = [];
  const ctx = {
    MAP: { getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, top: 159, right: 375, bottom: 812 }) }), panBy: (by, how) => moves.push([by, how]) },
    LF: { point: (a) => ({ x: a[0], y: a[1] }) },
    getComputedStyle: () => ({ marginBottom: "20px" }),                   // the pointer under a pop-up, which Leaflet counts too
  };
  vm.runInNewContext(templateHtml.slice(at, templateHtml.indexOf("\n  }\n", at) + 5) + "\nthis.settlePopup = settlePopup;", ctx);
  const pop = { getElement: () => ({ getBoundingClientRect: () => popRect }), options: { autoPanPaddingTopLeft: [62, 8], autoPanPaddingBottomRight: [8, 140] } };
  return (down) => { moves.length = 0; ctx.settlePopup(pop, down); return moves.length ? JSON.parse(JSON.stringify(moves[0])) : null; };
}

test("map pop-up on a phone: the tapped row is kept under the finger as far as the pop-up still fits the free part of the map", () => {
  // a pop-up grows upwards from its pin, so an opened row jumps up by the height of its details: the map moves down by as much
  const mid = pageSettle({ left: 62, right: 367, top: 282, bottom: 574 });           // 78 px free below it (652 is the lowest it may reach)
  assert.equal(mid(0), null);                                                         // in place already: the map stays still
  assert.deepEqual(mid(60), [[0, -60], { animate: false }]);                          // at once, never a glide: the row must not be seen to leave
  assert.deepEqual(mid(102), [[0, -78], { animate: false }]);                         // no further than the legend allows
  // closing it again shrinks the pop-up and drops the row: the map moves back up
  assert.deepEqual(pageSettle({ left: 62, right: 367, top: 384, bottom: 574 })(-102), [[0, 102], { animate: false }]);
  // and with nothing to hold it does what Leaflet does for a pop-up that is out of place: left and top win
  assert.deepEqual(pageSettle({ left: 20, right: 325, top: 300, bottom: 500 })(0), [[-42, 0], { animate: false }]);     // out from under the zoom buttons
  assert.deepEqual(pageSettle({ left: 100, right: 405, top: 300, bottom: 500 })(0), [[38, 0], { animate: false }]);     // back from the right edge
  assert.deepEqual(pageSettle({ left: 62, right: 367, top: 100, bottom: 640 })(0), [[0, -67], { animate: false }]);     // its top is never cut off
  assert.deepEqual(pageSettle({ left: 62, right: 367, top: 300, bottom: 700 })(0), [[0, 48], { animate: false }]);      // up from behind the legend (its pointer counts)
  assert.deepEqual(pageSettle({ left: 62, right: 367, top: 170, bottom: 500 })(-40), [[0, 3], { animate: false }]);     // moved up only as far as its top allows
  assert.deepEqual(pageSettle({ left: 62, right: 367, top: 170, bottom: 640 })(40), [[0, -12], { animate: false }]);    // and down only as far as the legend allows
});

// showOpenRow is the page's own function too. A made-up scrolling box: the opened row's top, the heights of its numbers and
// of the rest of its details, all measured from the top of what the box shows. Says how far the list was scrolled.
function pageShowRow(boxHigh, rowTop, numbers, rest, tapped) {
  const at = templateHtml.indexOf("function showOpenRow(box, tapped)"), ctx = {};
  vm.runInNewContext(templateHtml.slice(at, templateHtml.indexOf("\n  }\n", at) + 5) + "\nthis.showOpenRow = showOpenRow;", ctx);
  const box = { scrollTop: 0, getBoundingClientRect: () => ({ top: 200, bottom: 200 + boxHigh }) };
  const rect = (top, high) => ({ getBoundingClientRect: () => ({ top: 200 + top - box.scrollTop, bottom: 200 + top + high - box.scrollTop }) });
  const call = rect(rowTop + 50, numbers), none = rect(rowTop + 50, 20);          // a row is 50 high; with no number a line says so
  const more = Object.assign(rect(rowTop + 50, (numbers || 20) + rest), { className: "mpop__more", firstElementChild: none, querySelectorAll: () => (numbers ? [call] : []) });
  box.querySelector = () => Object.assign(rect(rowTop, 50), { nextElementSibling: more });
  ctx.showOpenRow(box, tapped);
  return box.scrollTop;
}

test("map pop-up on a phone: a tapped row stays where it is while its numbers and a few lines of the ad show; otherwise the whole listing is brought into view", () => {
  // a 244px box (a 360 x 600 phone), a row 50 high, a number 48 high, 100 more of baths and text
  assert.equal(pageShowRow(244, 60, 48, 100, true), 0);                          // numbers and 86px of the ad show: the row is not moved
  assert.equal(pageShowRow(244, 98, 48, 100, true), 0);                          // 48px of the ad, as much as a row is high: just enough
  assert.equal(pageShowRow(244, 100, 48, 100, true), 54);                        // less: the whole listing is shown, the row going up with it
  assert.equal(pageShowRow(244, 146, 48, 100, true), 100);                       // the number alone would show: not what the tap was for
  assert.equal(pageShowRow(244, 194, 48, 100, true), 148);                       // the last row in the box
  assert.equal(pageShowRow(150, 100, 48, 100, true), 100);                       // a small box: as far as the row can go (never off the top)
  assert.equal(pageShowRow(244, 60, 96, 100, true), 60);                         // two numbers: they and the ad do not both fit under a row so low
  assert.equal(pageShowRow(244, 40, 96, 100, true), 0);
  assert.equal(pageShowRow(244, 146, 48, 30, true), 30);                         // a short ad shows whole or the row moves
  assert.equal(pageShowRow(244, 116, 48, 30, true), 0);
  assert.equal(pageShowRow(244, 120, 0, 100, true), 0);                          // no number: the line that says so counts as one
  assert.equal(pageShowRow(244, 130, 0, 100, true), 56);
  // nobody's finger is on the row when the pop-up opens with a listing open ("Show on map"): the whole listing is shown
  assert.equal(pageShowRow(244, 98, 48, 100, false), 52);
  assert.equal(pageShowRow(244, 60, 48, 100, false), 14);
  assert.equal(pageShowRow(244, 20, 48, 100, false), 0);
});

test("template: a tapped row is held in place, and for a moment after a pick the pop-up takes no taps", () => {
  const draw = templateHtml.slice(templateHtml.indexOf("function drawPopup(p, held)"), templateHtml.indexOf("function forgetArrival()"));
  // Leaflet's own move is switched off for that redraw only (settlePopup does it, with the row in mind), then on again
  assert.match(draw, /if \(hold\) \{ forgetArrival\(\); MAP\._stop\(\); was = row\.getBoundingClientRect\(\)\.top; pop\.options\.autoPan = false; \}/);
  assert.doesNotMatch(templateHtml, /MAP\.stop\(\)/);                           // stop() zooms a map that rests between two levels, taking the row with it
  assert.match(draw, /p\.m\.openPopup\(\);\s*pop\.options\.autoPan = true;/);
  assert.match(draw, /if \(row\) box\.scrollTop \+= row\.getBoundingClientRect\(\)\.top - was;\s*showOpenRow\(box, !!row\);/);      // a long list scrolls back first
  assert.match(templateHtml, /MAP\.on\("popupopen", function \(e\) \{\s*showOpenRow\(popupBox\(e\.popup\)\);/);      // opened by the page: all of the listing
  assert.match(draw, /settlePopup\(pop, row \? was - row\.getBoundingClientRect\(\)\.top : 0\);/);
  // where there is no room to hold the row, its call button lands under the finger: a second tap there must not dial
  assert.match(draw, /pause\(box, "mpop--wait", 400\);\s*if \(!row \|\| Math\.abs\(row\.getBoundingClientRect\(\)\.top - was\) > 4\) pause\(box, "mpop--moved", 800\);/);
  assert.match(templateHtml, /#map \.mpop--wait \{ pointer-events: none; \}/);
  assert.match(templateHtml, /#map \.mpop--moved a\.mpop__call \{ pointer-events: none; \}/);
});

test("template: a pop-up the map flies to opens when the flight is over, not after a fixed wait", () => {
  const wait = templateHtml.slice(templateHtml.indexOf("function forgetArrival()"), templateHtml.indexOf("function popupOptions()"));
  assert.match(wait, /MAP\.on\("moveend", arrived\);/);
  assert.match(wait, /var p = pinFor\(selectedId\);\s*if \(p\) drawPopup\(p\);/);   // whatever is selected by then, never a pin that has gone
  assert.doesNotMatch(templateHtml, /openPopup\(\); \}, 650\)/);
  // the flight's own length is one number, used by the flight and by the wait for it. 50 ms early still counts as landed:
  // Leaflet's clock starts inside flyToBounds, a little before the page reads its own. (When it comes: the "page:" tests below.)
  assert.match(wait, /landing = Date\.now\(\) \+ FLY \* 1000 - 50;/);
  assert.match(templateHtml, /MAP\.flyToBounds\(view, \{[^}]*duration: FLY \}\);/);
  // a map that cannot fly has jumped there before anyone listened: no wait for it
  assert.match(wait, /setTimeout\(function \(\) \{ arrived\(\); \}, LF\.Browser\.any3d \? 2500 : 0\);/);
  // and nothing opens on a map the visitor has left
  assert.match(templateHtml, /function closeMap\(\) \{\s*if \(!onMap\(\)\) return;\s*forgetArrival\(\);/);
});

// popupOptions is the page's own function as well: given a made-up map and legend it says how much room a pop-up gets.
function pageRoom(phone, pane, note) {
  const at = templateHtml.indexOf("function popupOptions()");
  const ctx = { isPhone: () => phone, mapPane: { getBoundingClientRect: () => pane, querySelector: () => ({ getBoundingClientRect: () => note }) } };
  vm.runInNewContext(templateHtml.slice(at, templateHtml.indexOf("\n  }\n", at) + 5) + "\nthis.popupOptions = popupOptions;", ctx);
  return JSON.parse(JSON.stringify(ctx.popupOptions()));
}

test("map pop-up on a phone: it gets the room the map really has, right of the zoom buttons and above the legend", () => {
  const box = (top, bottom, width) => ({ top, bottom, width, height: bottom - top });
  // a computer has the card beside the map: its pop-ups are as they always were
  assert.deepEqual(pageRoom(false, box(60, 760, 600), box(700, 730, 300)), { maxWidth: 280, autoPanPadding: [30, 30] });
  // a 375 x 812 phone: the map is 653 high, the legend's top is 134 above its lower edge
  assert.deepEqual(pageRoom(true, box(159, 812, 375), box(678, 708, 289)),
    { minWidth: 258, maxWidth: 258, maxHeight: 455, autoPanPaddingTopLeft: [62, 8], autoPanPaddingBottomRight: [8, 140] });
  // 8 above it + 455 of text + 48 of frame and pointer + 140 below = the map's 653, less 2 to spare: it always fits, so a long list scrolls
  assert.equal(8 + 455 + 48 + 140, 653 - 2);
  // the legend is three lines when the map pictures are blocked: the pop-up stays above it and gets that much less
  assert.deepEqual(pageRoom(true, box(159, 812, 375), box(642, 708, 355)),
    { minWidth: 258, maxWidth: 258, maxHeight: 419, autoPanPaddingTopLeft: [62, 8], autoPanPaddingBottomRight: [8, 176] });
  // a small phone: never under 150 high (a row and its numbers), and as wide as fits beside the zoom buttons
  const small = pageRoom(true, box(158, 500, 320), box(366, 396, 289));
  assert.equal(small.maxHeight, 150); assert.equal(small.maxWidth, 203); assert.equal(small.minWidth, 203);
  // a wide phone or a narrow window: no wider than a computer's pop-up
  assert.equal(pageRoom(true, box(150, 900, 700), box(766, 796, 289)).maxWidth, 280);
  // asked while the map is not on screen (nothing to measure): sane numbers, never a negative width
  assert.deepEqual(pageRoom(true, box(0, 0, 0), box(0, 0, 0)),
    { minWidth: 258, maxWidth: 258, maxHeight: 442, autoPanPaddingTopLeft: [62, 8], autoPanPaddingBottomRight: [8, 140] });
});

test("template: a pop-up's room is asked again at every draw, and a long list scrolls inside the pop-up", () => {
  // Leaflet runs the text function before it measures the pop-up and moves the map for it, so the options set there count for that draw
  assert.match(templateHtml, /m\.bindPopup\(function \(\) \{ LF\.setOptions\(m\.getPopup\(\), popupOptions\(\)\); return popupHtml\(g, selectedId\); \}, where\);/);
  // Leaflet marks a box that reached maxHeight "scrolled" (its style sheet lets it scroll); the page stops that scrolling running on into the page
  // (and a pinch on it zooming the whole page: Safari forgets inside a box that scrolls that the map allows no pinch)
  const rule = "#map .leaflet-popup-scrolled { overflow-x: hidden; overscroll-behavior: contain; touch-action: pan-y; }";
  assert.ok(templateHtml.includes(rule));
  assert.match(fs.readFileSync(path.join(ROOT, "site", "leaflet.css"), "utf8"), /\.leaflet-popup-scrolled\{overflow:auto\}/);
  // only inside the phone's rules: a computer's pop-up is not boxed in, and no rule there sizes the pop-up by the screen's height
  const phoneRules = templateHtml.lastIndexOf("@media (max-width: 860px) {", templateHtml.indexOf(rule));
  assert.ok(phoneRules > 0 && !templateHtml.slice(phoneRules, templateHtml.indexOf(rule)).includes("@media (min-width"));
  assert.doesNotMatch(templateHtml, /\.leaflet-popup-content \{[^}]*max-height/);
});

test("template: the pop-up's layout does not depend on the screen's height", () => {
  // The numbers were once drawn first only on screens up to 620px high. The screen's height only stands in for the room a
  // pop-up really has (a taller header or legend, a large-text setting), so the numbers are first in the page itself, everywhere.
  const sheet = templateHtml.slice(templateHtml.lastIndexOf("<style>"), templateHtml.lastIndexOf("</style>"));
  assert.ok(sheet.includes(".mpop a.mpop__call {"));
  for (const q of sheet.matchAll(/@media[^{]*-height[^{]*\{/g)) {                  // no pop-up rule inside a query on the screen's height
    let depth = 1, end = q.index + q[0].length;
    for (; depth && end < sheet.length; end++) depth += sheet[end] === "{" ? 1 : sheet[end] === "}" ? -1 : 0;
    assert.doesNotMatch(sheet.slice(q.index, end), /mpop/);
  }
  assert.doesNotMatch(sheet, /\.mpop[^{]*\{[^}]*\border:/);                       // and nothing in a pop-up is drawn out of the page's order
  // what follows the last number keeps clear of its button
  assert.ok(sheet.includes(".mpop__more a.mpop__call + div { margin-top: 8px; }"));
});

// ---- the page itself: its whole script, as written, run against stand-ins for the browser and for Leaflet ----
// The dead taps in the pop-up of a spot that several listings share (owner, 2026-12-13) were in no function's result: they
// were in how the page's listeners meet Leaflet's way of drawing a pop-up again, which only running the page shows.
// Anything the page asks for that these tests do not look at: every property is a function that returns the same, and counts as 0.
// Nothing has a parent, a child or a neighbour, so a loop of the page's that walks its tree comes to an end here too.
const NO_KIN = new Set(["firstChild", "lastChild", "firstElementChild", "lastElementChild", "parentNode", "parentElement",
                        "nextSibling", "previousSibling", "nextElementSibling", "previousElementSibling"]);
function whatever(known) {
  return new Proxy(function () {}, {
    get: (t, k) => (known && k in known ? known[k] : k === Symbol.toPrimitive ? () => 0 : NO_KIN.has(k) ? null : whatever()),
    set: (t, k, v) => { (known = known || {})[k] = v; return true; },
    apply: () => whatever()
  });
}
/** The page on a phone (375 x 812) or a computer, showing `listings`; `saved` is what localStorage holds.
 *  An element exists if the template's markup has its id, and remembers its listeners, classes, text and innerHTML, no more.
 *  Time is the stand-in's own, and only passes when a test lets it: a tap comes a second after the one before unless it
 *  says otherwise (`gap`), and what the page left waiting runs in the order of its time, all of it or as much as is due
 *  within `wait` ms. So a test can look at the page in the middle of a flight.
 *  The Leaflet stand-in keeps six things the real 1.9.4 does (the first is how the pop-up broke; the second is what a
 *  pop-up drawn again during the click would run into):
 *  1. openPopup() on a pop-up that is already open only draws its content again: new elements, and no "popupopen"
 *     (Layer.openPopup -> DivOverlay._prepareOpen -> update); the function that gives the content runs at every draw;
 *  2. a click whose target is no longer inside the pop-up when Leaflet's own listener on the map hears it is a click on
 *     the map, and that closes the pop-up (Map._handleDOMEvent -> _isClickDisabled walks up from the target);
 *  3. a click on a pin opens or closes its pop-up before the page's own handler for that pin runs (Layer._openPopup);
 *  4. the map says "moveend" when a move is over: a flight (flyToBounds) after the time it was given, and never if another
 *     move takes its place first; a panBy that is not animated before it returns, and here setView and fitBounds too (Leaflet
 *     glides to a spot within a screen at the same zoom and says it a quarter second later; the page fits the map only
 *     while no listing is picked, so nothing waits on that). _stop(), the call
 *     Leaflet's own drag makes when the map is dragged, ends a flight where it is without a word (a glide it would
 *     end, where it is, with "moveend"; nothing glides here). A map whose size changed says it too (invalidateSize): that is strayMoveIn(),
 *     mapMoved() and mapResized() here. Any other way to move the map stops the test, and so does stop(): on a map that
 *     rests between two zoom levels, as a flight cut short leaves it, Leaflet's stop() zooms to the nearest one;
 *  5. a pin taken off the map loses its pop-up and cannot open it again;
 *  6. a pop-up has its own copy of the options it was made with, and L.setOptions changes them.
 *  And two things of the page's own style sheet: while a pop-up's text has the class "mpop--moved", taps do not reach
 *  its call links, and while it has the class "mpop--wait", taps do not reach
 *  its rows and links (pointer-events: none).
 *  A ResizeObserver here speaks only when a test says the map changed size (mapResized), not once when it starts to watch.
 *  The map's pictures load, as on the site, unless a test says they are blocked (`how.noPictures`): then the page draws the
 *  streets itself four seconds after the map is built, and its legend says so. `how.cannotFly`: a browser that cannot animate the map.
 *  Not kept: sizes, panning to fit, zooming, scrolling, focus. Those are looked at in a browser. */
function openPage(phone, listings, saved, how) {
  const cannotFly = !!(how && how.cannotFly), noPictures = !!(how && how.noPictures);
  assert.match(templateHtml, /leaflet\/1\.9\.4\/leaflet\.min\.js/, "another Leaflet: check the six things above against it");
  assert.ok(templateHtml.includes("#map .mpop--wait { pointer-events: none; }"));
  assert.ok(templateHtml.includes("#map .mpop--moved a.mpop__call { pointer-events: none; }"));
  const els = {}, store = Object.assign({}, saved), counted = [], onMapEvent = {}, heardByPage = [], START = Date.UTC(2026, 11, 13, 17);
  let open = null, pins = [], timers = [], now = 0, ticket = 0, moved = 0, flight = 0, cut = false, stray = null, atStray = null, legendHigh = 29;
  const watching = [];                                 // what the page asked a ResizeObserver to tell it
  let resizing = false, rowsTop = 0;                   // where on the screen a pop-up's rows are drawn (all at one height: there is no layout)
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [START + now])); } static now() { return START + now; } }
  const setTimeout = (fn, ms) => { timers.push({ fn, at: now + (ms || 0), id: ++ticket }); return ticket; };
  const clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
  const later = (ms) => {                              // let the waiting setTimeouts run in the order of their time: all, or those due within `ms`
    const until = ms === undefined ? Infinity : now + ms;
    for (let n = 0; ; n++) {
      assert.ok(n < 5000, "a timer of the page keeps setting itself again");
      const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!t || t.at > until) break;
      timers.shift(); now = t.at; inPage(t.fn);
    }
    if (ms !== undefined) now = until;
  };
  // Every way into the page's code has a time limit, so a loop of the page's that never ends on these stand-ins fails the
  // test, with its name, in place of hanging the run. (The limit is the vm's own: it needs no flag of a newer Node.)
  const LIMIT = 3000;
  let inside = 0, sandbox = null;
  const inPage = (fn, ...args) => {
    if (inside || !sandbox) return fn(...args);                      // already inside a timed call (the map telling the page something)
    inside++; sandbox.__enter = () => fn(...args);
    try { return vm.runInContext("__enter()", sandbox, { timeout: LIMIT }); } finally { inside--; }
  };
  const hears = (list) => (type, fn, o) => list.push({ type, fn, capture: o === true || !!(o && o.capture) });
  const classList = (classes) => ({ add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
    toggle: (c, on) => ((on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c)) });
  function element() {
    const heard = [];
    return whatever({ value: "", textContent: "", innerHTML: "", hidden: false, checked: false, offsetWidth: 375, heard, addEventListener: hears(heard),
      classList: classList(new Set()), querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }) });
  }
  const el = (id) => (id in els ? els[id] : (els[id] = templateHtml.includes(' id="' + id + '"') ? element() : null));
  const page = whatever({});                                                      // the document: filled in below, once its parts exist
  // a click on something inside the map, heard in the order a browser gives: on the way down (the page, then the map), the
  // thing itself, then on the way up Leaflet's own listener on the map (it was there first), the page's, and the page's on the document
  const click = (target) => {
    const stopped = (cls) => open && target.pop === open && open.box.classList.contains(cls);              // the page's style rules
    if (stopped("mpop--wait") || (stopped("mpop--moved") && target.closest('a[href^="tel:"]'))) target = open.frame;
    if (target.focus) target.focus();                                              // a click leaves the keyboard on the button
    const e = { type: "click", target, timeStamp: now }, on = (list, capture) => list.filter((l) => l.type === "click" && l.capture === capture).forEach((l) => inPage(l.fn, e));
    on(heardByPage, true); on(el("map").heard, true);
    (target.own || []).forEach((fn) => inPage(fn, e));
    if (open && target.pop && !(target.pop === open && target.drawn === open.drawn)) open = null;      // 2
    on(el("map").heard, false); on(heardByPage, false);
  };
  const tap = (target, wait, gap) => { later(gap === undefined ? 1000 : gap); click(target); later(wait); };
  const press = (id, attr, value, wait, gap) => {                                  // a click on the button of #id that has attr="value"
    const button = { getAttribute: (n) => (n === attr ? value : null), hasAttribute: (n) => n === attr };
    later(gap === undefined ? 1000 : gap);
    el(id).heard.filter((l) => l.type === "click").forEach((l) => inPage(l.fn, { type: "click", timeStamp: now, target: { closest: (sel) => (sel === "button" || sel.includes("[" + attr) ? button : null) } }));
    later(wait);
  };
  el("payload").textContent = JSON.stringify(Object.assign(pagePayload(), { listings, count: listings.length }));
  // the phone's map pane: under a 158px header; the legend is one line (29px) high and ends 104px above the bottom edge
  const legend = whatever({ getBoundingClientRect: () => ({ top: 812 - 104 - legendHigh, bottom: 812 - 104, height: legendHigh }) });
  Object.assign(el("mappane"), { querySelector: (sel) => (sel === ".mappane__note" ? legend : null), getBoundingClientRect: () => ({ top: 158, bottom: 812, height: 654, width: 375 }) });

  const tell = (type, more) => (onMapEvent[type] || []).slice().forEach((fn) => inPage(fn, Object.assign({ type }, more)));
  // 4 (cut: something ends the flight without a word, a finger on the map say; stray: another move ends `stray` ms into it)
  const jump = () => { moved++; clearTimeout(flight); tell("moveend"); return MAP; };
  const fly = (to, o) => {
    assert.ok(o && o.duration > 0, "a flight says how long it takes");
    moved++; clearTimeout(flight);
    if (stray !== null) { setTimeout(() => { tell("moveend"); atStray = open && open.html; }, stray); stray = null; }
    if (!cut) flight = setTimeout(() => tell("moveend"), 1000 * o.duration);
    return MAP;
  };
  const notModelled = (name) => () => { throw new Error("the page moved the map with MAP." + name + "(), which this stand-in does not model"); };
  const halt = () => { clearTimeout(flight); return MAP; };                       // Map._stop
  const unescaped = (s) => s.replace(/&(amp|lt|gt|quot);/g, (all, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"' }[name]));
  function popup(content, options) {
    const pop = { options: Object.assign({}, options), html: "", drawn: 0, parts: [], isOpen: () => open === pop };      // 6
    const find = (sel) => {
      const pick = /^\[data-pick="([\s\S]*)"\]$/.exec(sel);
      return pop.parts.find((p) => (pick ? p.getAttribute("data-pick") === pick[1] : sel === ".mpop__row.on" && / on$/.test(p.getAttribute("class")))) || null;
    };
    pop.box = whatever({ scrollTop: 0, classList: classList(new Set()), contains: (x) => !!x && pop.parts.includes(x), querySelector: find });
    pop.frame = { pop, closest: () => null, get drawn() { return pop.drawn; } };      // the pop-up's own frame: inside it, but no row and no link
    pop.getElement = () => whatever({ querySelector: (sel) => (sel === ".leaflet-popup-content" ? pop.box : null),
                                      querySelectorAll: (sel) => pop.parts.filter((p) => p.closest(sel)) });
    pop.draw = () => {                                                             // the rows and call links are new elements every time
      pop.drawn++; pop.html = typeof content === "function" ? content() : content;
      pop.box.scrollTop = 0;                                                       // measured afresh, a list that had been scrolled is at its top again
      if (pop.parts.includes(page.activeElement)) page.activeElement = null;       // and the button the keyboard was on is gone
      pop.parts = [...pop.html.matchAll(/<(button|a)\b([^>]*)>/g)].map(([, tag, text]) => {
        const has = {}, part = { pop, drawn: pop.drawn, own: [], addEventListener: (type, fn) => part.own.push(fn), focus: () => { page.activeElement = part; },
          getAttribute: (n) => (n in has ? has[n] : null), hasAttribute: (n) => n in has, top: rowsTop, getBoundingClientRect: () => ({ top: part.top, bottom: part.top }),
          closest: (sel) => ((sel === "[data-pick]" ? "data-pick" in has : sel === "[data-shul]" ? "data-shul" in has : sel === 'a[href^="tel:"]' && tag === "a" && /^tel:/.test(has.href)) ? part : null) };
        for (const [, name, value] of text.matchAll(/ ([a-zA-Z-]+)="([^"]*)"/g)) has[name] = unescaped(value);
        return part;
      });
    };
    return pop;
  }
  function layerGroup() {
    const mine = [], group = whatever({ add: (m) => mine.push(m), addTo: () => group,
      clearLayers: () => { if (open && mine.some((m) => m.pop === open)) open = null; pins = pins.filter((m) => !mine.includes(m)); mine.length = 0; } });   // 5
    return group;
  }
  function marker(at, made) {
    const on = {}, m = whatever({
      at, listing: /^pin\b/.test(made.icon.className),                             // a listing's pin, not a shul's star (they can share a point)
      on: (type, fn) => { (on[type] = on[type] || []).push(fn); return m; },
      bindPopup: (content, options) => { m.pop = popup(content, options); return m.on("click", () => (open === m.pop ? (open = null) : m.openPopup())); },   // 3
      getPopup: () => m.pop,
      openPopup: () => {
        if (!pins.includes(m)) return m;                                                                  // 5
        const fresh = open !== m.pop;
        open = m.pop; m.pop.draw();                                                                       // 1
        if (fresh) tell("popupopen", { popup: m.pop });
        return m;
      },
      addTo: (group) => { if (group.add) group.add(m); pins.push(m); return m; },
      tap: (wait, gap) => { later(gap === undefined ? 1000 : gap); (on.click || []).forEach((fn) => inPage(fn, {})); later(wait); }
    });
    return m;
  }
  const MAP = whatever({ on: (type, fn) => { (onMapEvent[type] = onMapEvent[type] || []).push(fn); return MAP; },
                         off: (type, fn) => { onMapEvent[type] = (onMapEvent[type] || []).filter((f) => f !== fn); return MAP; },
                         setView: jump, fitBounds: jump, flyToBounds: cannotFly ? jump : fly, _stop: halt,     // no animation: it is there before it returns
                         invalidateSize: () => { if (resizing) tell("moveend"); return MAP; },
                         panBy: (by, o) => { assert.ok(o && o.animate === false, "the page only moves the map by hand at once"); return jump(); },
                         getContainer: () => el("map"), getZoom: () => 13, closePopup: () => { open = null; } });
  for (const name of ["stop", "flyTo", "panTo", "setZoom", "zoomIn", "zoomOut", "setZoomAround", "panInsideBounds", "fitWorld"]) MAP[name] = notModelled(name);
  Object.assign(page, { getElementById: el, body: (els.body = element()), documentElement: element(), activeElement: null, addEventListener: hears(heardByPage),
                        querySelector: () => element(), querySelectorAll: () => [], createElement: element, createDocumentFragment: element });
  sandbox = vm.createContext({
    LakewoodSearch: S, LakewoodNotes: require("../site/notes-sync.js"), crypto: globalThis.crypto, console, setTimeout, clearTimeout, Date: Clock,
    LF: whatever({ map: () => MAP, marker, layerGroup, divIcon: (o) => o, setOptions: (o, options) => Object.assign(o.options, options), Browser: { any3d: !cannotFly },
                   tileLayer: () => { const tiles = whatever({ addTo: () => tiles, on: (type, fn) => { if (type === "tileload" && !noPictures) fn(); return tiles; } }); return tiles; } }),
    document: page,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { hash: "", hostname: "lakewoodnjrentals.com", pathname: "/", search: "" }, history: whatever({ state: null }), navigator: whatever(),
    getComputedStyle: () => ({ getPropertyValue: () => "" })
  });
  // the visit counter is the real one's shape: what the page hands it is kept in `counted`
  class Watcher { constructor(fn) { this.fn = fn; } observe() { watching.push(this.fn); } }
  sandbox.window = whatever({ innerWidth: phone ? 375 : 1280, scrollY: 0, ResizeObserver: Watcher, CSS: null, getSelection: () => "", goatcounter: { count: (o) => counted.push(o.path) } });
  sandbox.ResizeObserver = Watcher;
  const script = [...templateHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes("LakewoodSearch.enrich(DATA.listings"));
  assert.ok(script, "the page script was not found in the template");
  vm.runInContext(script, sandbox, { filename: "template.html (page script)", timeout: LIMIT });
  later();
  const part = (what, test) => { const p = open && open.parts.find(test); assert.ok(p, "no " + what + " in an open pop-up"); return p; };
  const row = (id) => part("row for " + id, (p) => p.getAttribute("data-pick") === id);
  const call = (digits) => part("call link for " + digits, (p) => p.getAttribute("href") === "tel:+1" + digits);
  return {
    el, store, counted, moves: () => moved, cutFlights: () => { cut = true; }, wait: (ms) => later(ms),
    strayMoveIn: (ms) => { stray = ms; }, atStrayMove: () => atStray,               // another move of the map ends `ms` into the next flight
    mapMoved: () => { tell("moveend"); later(); },                                  // the visitor has dragged the map, or zoomed
    // the map has changed size: the phone was turned, the browser's bars came or went
    mapResized: (wait, gap) => { later(gap === undefined ? 1000 : gap); resizing = true; watching.forEach((fn) => inPage(fn)); resizing = false; later(wait); },
    legendIs: (high) => { legendHigh = high; },
    rowsAt: (top) => { rowsTop = top; },                                            // from the next draw on, a pop-up's rows are this far down the screen
    showMap: () => (phone ? press("viewbar", "data-view", "map") : press("modeToggle", "data-mode", "cards")),
    showTable: (wait, gap) => (phone ? press("viewbar", "data-view", "table", wait, gap) : press("modeToggle", "data-mode", "table", wait, gap)),
    showOnMap: (id, wait, gap) => press("tablewrap", "data-showmap", id, wait, gap),      // "Show on map" in a row of the Table
    pin: (x) => { const m = pins.find((p) => p.listing && p.at[0] === x.lat && p.at[1] === x.lng); assert.ok(m, "no pin for " + x.id); return m; },
    popup: () => open, closePopup: () => { open = null; },                          // closePopup: the visitor taps the pop-up's x
    focused: () => page.activeElement,
    tapRow: (id, wait, gap) => tap(row(id), wait, gap), tapCall: (digits, wait, gap) => tap(call(digits), wait, gap),
    // a double tap. Both taps on the row before the page has drawn anything (`gap` 0), or the second one `gap` ms later on
    // whatever is under the finger by then: the same row if it was held in place, its call button if it was not
    tapRowTwice: (id, gap, under) => {
      const first = row(id);
      later(1000); click(first);
      if (gap) later(gap);
      click(!gap ? first : under ? call(under) : row(id));
      later();
    }
  };
}
// three listings that share a pin (one with two numbers) and one on a pin of its own
const AT = { lat: 40.1, lng: -74.2 }, ALONE = { lat: 40.12, lng: -74.22 };
function onePinAndAnother() {
  return [
    L(Object.assign({ id: "a", location: "Raintree", type: "House", bedrooms: "4", baths: "2½", rent: 950, phones: ["732-555-0111"], comments: "Colonial with backyard." }, AT)),
    L(Object.assign({ id: "b", location: "Raintree", rent: null, rent_display: "Call to discuss", phones: ["732-555-0122", "848-555-0133"],
                      utilities_included: ["Heat", "Water"], comments: "Basement apartment, private entrance." }, AT)),
    L(Object.assign({ id: "c", location: "Raintree Area", rent: 700, phones: ["732-555-0144"], comments: "Furnished room." }, AT)),
    L(Object.assign({ id: "d", location: "Westgate", rent: 600, phones: ["732-555-0155", "732-555-0166"], comments: "Private room for working men." }, ALONE))
  ];
}
function mapOf(phone, listings, saved, how) { const page = openPage(phone, listings || onePinAndAnother(), saved, how); page.showMap(); return page; }
const numbersIn = (html) => [...html.matchAll(/href="tel:\+1(\d+)"/g)].map((m) => m[1]);
// every tag is one of ours, written whole (attributes in double quotes, none of them a handler, links only tel:), and no stray angle bracket
function assertOurMarkup(html) {
  for (const tag of html.match(/<[^>]*>/g) || []) {
    assert.match(tag, /^<\/?(div|b|br|small|button|a|svg|path)( [a-zA-Z-]+="[^"<>]*")*\/?>$/, tag);
    for (const [, name, value] of tag.matchAll(/ ([a-zA-Z-]+)="([^"]*)"/g)) {
      assert.doesNotMatch(name, /^on/i, tag);
      if (name === "href") assert.match(value, /^tel:\+1\d+$/, tag);
    }
  }
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ""), /[<>]/);
}

test("page: the whole page script runs and draws the list, on a phone and on a computer", () => {
  for (const phone of [true, false]) {
    const page = openPage(phone, onePinAndAnother());
    assert.equal(page.el("count").textContent, "4");
    assert.match(page.el("tablewrap").innerHTML, /Basement apartment, private entrance\./);
    assert.equal(page.popup(), null);
    assert.doesNotMatch(page.counted.join(" | "), /map:/);                      // the map is not built, so not counted, until it is shown
  }
});

test("map pop-up, phone: tapping a listing at a spot several share shows its text and every number, and the next taps work too", () => {
  const page = mapOf(true);
  page.pin(AT).tap();
  assert.match(page.popup().html, /3 listings in this area/);
  assert.deepEqual(numbersIn(page.popup().html), []);                           // a list of rows; nothing is open yet
  page.tapRow("b");
  assert.ok(page.popup(), "the tap must not close the pop-up");
  assert.deepEqual(numbersIn(page.popup().html), ["7325550122", "8485550133"]);
  assert.match(page.popup().html, /Basement apartment, private entrance\./);
  page.tapRow("c");                                                             // owner, 2026-12-13: "nothing happens"
  assert.deepEqual(numbersIn(page.popup().html), ["7325550144"]);
  page.tapRow("a");
  assert.deepEqual(numbersIn(page.popup().html), ["7325550111"]);
  assert.ok(page.popup(), "still open");
});

test("map pop-up, phone: tapping the open listing again closes it; the one left open is the row the Table opens afterwards", () => {
  const page = mapOf(true);
  page.pin(AT).tap();
  page.tapRow("b"); page.tapRow("b");
  assert.ok(page.popup());
  assert.deepEqual(numbersIn(page.popup().html), []);
  page.tapRow("c");
  page.showTable();
  assert.match(page.el("tablewrap").innerHTML, /<tr class="r on" tabindex="0" data-id="c">/);
  assert.equal(page.el("body").classList.contains("phonemap"), false);
});

test("map pop-up, phone: a double tap on a listing opens it once, and never lands on the call button that has just appeared", () => {
  let page = mapOf(true);
  page.pin(AT).tap();
  page.tapRowTwice("b", 0);                                                     // both taps before anything is drawn: one pick, not open-and-shut
  assert.deepEqual(numbersIn(page.popup().html), ["7325550122", "8485550133"]);
  page = mapOf(true);
  page.pin(AT).tap();
  page.tapRowTwice("b", 250);                                                   // the row was held under the finger: the second tap is on it again
  assert.deepEqual(numbersIn(page.popup().html), ["7325550122", "8485550133"]);
  page = mapOf(true);
  page.pin(AT).tap();
  const sent = page.counted.length;
  page.tapRowTwice("b", 250, "7325550122");                                     // the row could not be held: its call button is under the finger
  assert.equal(page.counted.length, sent, "the second half of a double tap must not be a call");
  assert.ok(page.popup());
  page.tapCall("7325550122");                                                   // a moment later the button works
  assert.deepEqual(page.counted.slice(sent), ["call: Raintree"]);
});

test("map pop-up, computer: each pick in a shared pin's pop-up selects that listing (its card is beside the map)", () => {
  const page = mapOf(false);
  page.pin(AT).tap();
  page.tapRow("a");
  assert.match(page.popup().html, /class="mpop__row on" data-pick="a"/);
  page.tapRow("c");
  assert.ok(page.popup(), "still open");
  assert.match(page.popup().html, /class="mpop__row on" data-pick="c"/);
  assert.doesNotMatch(page.popup().html, /class="mpop__row on" data-pick="a"/);
});

test("map pop-up: a pick leaves the map where it is on a phone; on a computer only the first pick at a spot moves it", () => {
  let page = mapOf(true);
  page.pin(AT).tap();
  let before = page.moves();
  page.tapRow("a"); page.tapRow("b"); page.tapRow("b");
  assert.equal(page.moves(), before);
  page = mapOf(false);
  page.pin(AT).tap();
  before = page.moves();
  page.tapRow("a");
  assert.equal(page.moves(), before + 1);                                       // to the listing's neighbourhood, as a click on its card does
  assert.ok(page.popup(), "open again once the map has arrived");
  page.tapRow("c"); page.tapRow("b");
  assert.equal(page.moves(), before + 1);
});

test("map pop-up: after a flight it is drawn when the flight ends: not before, not by the long stop, and not at some other move of the map", () => {
  let page = mapOf(false);
  page.pin(ALONE).tap(500);                                                     // Leaflet opens it at the click; the page flies the map there
  assert.equal(page.popup().drawn, 1);
  page.wait(200);
  assert.equal(page.popup().drawn, 2);                                          // drawn again 0.6 s after the click, where the map now is
  page.wait();
  assert.equal(page.popup().drawn, 2);                                          // and once: the long stop for a flight that never ends is gone
  page = mapOf(false);
  page.pin(AT).tap();
  page.strayMoveIn(100);                                                        // the window changes size 0.1 s into the flight, say
  page.tapRow("a", 500);
  assert.doesNotMatch(page.atStrayMove(), /class="mpop__row on"/);              // not then: drawn in mid-flight it would end up in the wrong place
  assert.doesNotMatch(page.popup().html, /class="mpop__row on"/);
  page.wait(150);
  assert.match(page.popup().html, /class="mpop__row on" data-pick="a"/);        // at the flight's own end
});

test("map pop-up: a flight that is cut short still gets its pop-up, soon if another move took its place", () => {
  let page = mapOf(false);
  page.pin(AT).tap();
  page.cutFlights(); page.strayMoveIn(270);                                     // a double click zooms the map: the flight is over without a word
  page.tapRow("a", 700);
  assert.doesNotMatch(page.popup().html, /class="mpop__row on"/);               // the zoom ended before the flight could have: not its end
  page.wait(200);
  assert.match(page.popup().html, /class="mpop__row on" data-pick="a"/);        // shortly after the flight was due (it was 2.5 s: "nothing happens")
  page = mapOf(false);
  page.pin(AT).tap();
  page.cutFlights();                                                            // a finger on the map: Leaflet never says "moveend"
  page.tapRow("a", 2000);
  assert.doesNotMatch(page.popup().html, /class="mpop__row on"/);
  page.wait(600);
  assert.match(page.popup().html, /class="mpop__row on" data-pick="a"/);        // the long stop
});

test("map pop-up: the wait for a flight ends with it, and only the latest wait counts", () => {
  let page = mapOf(false);
  page.pin(AT).tap(); page.tapRow("a");                                         // flown there, drawn on arrival
  page.closePopup();
  page.mapMoved();                                                              // the visitor drags the map afterwards
  assert.equal(page.popup(), null, "a later move of the map must not open the pop-up again");
  page = mapOf(false);
  page.pin(ALONE).tap(200);
  page.pin(ALONE).tap(700, 0);                                                  // clicked again 0.2 s later: Leaflet shuts it, the page flies again
  assert.ok(page.popup(), "open when the second flight is over");
  page.closePopup();
  page.wait();
  assert.equal(page.popup(), null, "the first click's wait must not open it again");
});

test("map pop-up: one the visitor opens while another is still due stays, and a listing picked in it is drawn once", () => {
  let page = mapOf(true);
  page.cutFlights();
  page.pin(ALONE).tap(300);                                                     // its pop-up is to be drawn again when the map arrives, which it never does
  page.pin(AT).tap(undefined, 200);                                             // meanwhile the visitor opens the list of the spot next to it
  assert.match(page.popup().html, /3 listings in this area/);                   // every wait is over, and theirs is still the one that is open
  page = openPage(true, onePinAndAnother());
  page.cutFlights();
  page.showOnMap("c", 300);                                                     // "Show on map": the pop-up is due on arrival
  assert.equal(page.popup(), null);
  page.pin(AT).tap(200, 100);                                                   // the visitor opens that spot's pop-up themselves ...
  const pop = page.popup(), drawn = pop.drawn;
  page.tapRow("a", undefined, 100);                                             // ... and picks another listing in it
  assert.equal(pop.drawn, drawn + 1);                                           // once: stopping the map says "moveend", which the wait must not hear
  assert.match(pop.html, /class="mpop__row on" data-pick="a"/);
});

test("map pop-up: a picked listing is drawn once where the map does not fly; on a phone a tap half a second later counts again", () => {
  const page = mapOf(true);
  page.pin(AT).tap();
  const pop = page.popup(), drawn = pop.drawn;
  page.tapRow("a");
  assert.equal(pop.drawn, drawn + 1);
  page.tapRowTwice("b", 500);                                                   // not a double tap: it opens, then closes
  assert.deepEqual(numbersIn(pop.html), []);
  assert.equal(pop.drawn, drawn + 3);
  const desk = mapOf(false);
  desk.pin(AT).tap(); desk.tapRow("a");                                         // a computer's first pick at a spot flies there
  const list = desk.popup(), before = list.drawn;
  desk.tapRow("c");                                                             // the next one does not: nothing to wait for, so no second draw later
  assert.equal(list.drawn, before + 1);
});

test("map pop-up: on a browser that cannot animate the map it is drawn at once", () => {
  const page = mapOf(false, null, null, { cannotFly: true });
  page.pin(AT).tap();
  page.tapRow("a", 0);
  assert.match(page.popup().html, /class="mpop__row on" data-pick="a"/);
});

test("map pop-up: drawing it again keeps a long list where it was scrolled to and the keyboard on the row", () => {
  const page = mapOf(false);
  page.pin(AT).tap(); page.tapRow("a");
  assert.equal(page.focused().getAttribute("data-pick"), "a");
  assert.ok(page.popup().parts.includes(page.focused()), "the row as it is drawn now, not the one that was clicked");
  page.popup().box.scrollTop = 120;
  page.tapRow("c");
  assert.equal(page.popup().box.scrollTop, 120);
  assert.equal(page.focused().getAttribute("data-pick"), "c");
  assert.ok(page.popup().parts.includes(page.focused()));
  const phone = mapOf(true);
  phone.pin(AT).tap();
  phone.popup().box.scrollTop = 80;
  phone.tapRow("b");
  assert.equal(phone.popup().box.scrollTop, 80);
});

test("map, phone: \"Show on map\" opens the listing's pop-up when the map has arrived, with that listing open; nothing opens on a map the visitor has left", () => {
  let page = openPage(true, onePinAndAnother());
  page.showOnMap("c");
  assert.ok(page.el("body").classList.contains("phonemap"));
  assert.match(page.popup().html, /class="mpop__row on" data-pick="c" aria-expanded="true"/);
  assert.deepEqual(numbersIn(page.popup().html), ["7325550144"]);
  page = mapOf(true);
  page.pin(ALONE).tap(200);                                                     // the map starts to fly to the pin ...
  page.showTable(undefined, 100);                                               // ... and the visitor goes back to the Table before it is there
  page.wait();
  assert.equal(page.popup(), null);
});

test("map pop-up: a pin with one listing shows its text and every number on a phone, the first number on a computer", () => {
  let page = mapOf(true);
  page.pin(ALONE).tap();
  assert.deepEqual(numbersIn(page.popup().html), ["7325550155", "7325550166"]);
  assert.match(page.popup().html, /Private room for working men\./);
  page = mapOf(false);
  page.pin(ALONE).tap();
  assert.deepEqual(numbersIn(page.popup().html), ["7325550155"]);
});

test("map pop-up, phone: only the opened listing's details are shown, with its baths and what the rent includes", () => {
  const page = mapOf(true);
  page.pin(AT).tap(); page.tapRow("b");
  const html = page.popup().html;
  assert.deepEqual([...html.matchAll(/class="mpop__row( on)?" data-pick="([^"]*)"/g)].map((m) => m[2] + (m[1] || "")), ["a", "b on", "c"]);
  assert.match(html, /1 ba/);
  assert.match(html, /Heat, Water included/);
  assert.doesNotMatch(html, /555-0111|555-0144|Colonial|Furnished room/);
});

test("map pop-up, computer: the pop-up reads as it did before (the owner asked for a fix, not a new design)", () => {
  const page = mapOf(false);
  page.pin(AT).tap(); page.tapRow("b");
  assert.equal(page.popup().html,
    '<div class="mpop"><b>3 listings in this area</b>' +
    '<button type="button" class="mpop__row" data-pick="a">Raintree – House · 4 bd · $950</button>' +
    '<button type="button" class="mpop__row on" data-pick="b">Raintree – Apartment · 2 bd · Call to discuss</button>' +
    '<button type="button" class="mpop__row" data-pick="c">Raintree Area – Apartment · 2 bd · $700</button>' +
    "<small>Approximate area</small></div>");
  page.pin(ALONE).tap();
  assert.equal(page.popup().html,
    '<div class="mpop"><b>Westgate</b><br>Apartment · 2 bd · $600' +
    '<br><a class="mpop__call" href="tel:+17325550155" data-area="Westgate">732-555-0155</a><small>Approximate area</small></div>');
});

test("map pop-up: a call tapped in it is counted once, under the area: never the number, a street address, or the taps on rows", () => {
  const address = L(Object.assign({ id: "z", location: "957 W. County Ln.", phones: ["732-555-0177"] }, { lat: 40.13, lng: -74.23 }));
  const page = mapOf(true, onePinAndAnother().concat([address])), atStart = page.counted.length;
  assert.ok(page.counted.includes("map: phone"));
  page.pin(AT).tap(); page.tapRow("a"); page.tapRow("b");
  assert.equal(page.counted.length, atStart);                                   // opening a listing is not an event
  const links = page.popup().html.match(/<a [^>]*>/g) || [];
  assert.equal(links.length, 2);
  for (const a of links) assert.match(a, /^<a class="mpop__call" href="tel:\+1\d{10}" data-area="Raintree">$/);
  page.tapCall("8485550133");
  assert.ok(page.popup(), "the pop-up stays while the phone dials");
  page.pin(address).tap();
  page.tapCall("7325550177");
  assert.deepEqual(page.counted.slice(atStart), ["call: Raintree", "call: street address"]);
  assert.doesNotMatch(page.counted.join(" "), /\d{3}/);
});

test("map pop-up: advertiser text and the visitor's own note cannot add markup, on a phone or a computer", () => {
  const bad = (id, at) => L(Object.assign({ id, location: "</div><img src=x onerror=alert(1)>", type: "<b>House</b>", bedrooms: "<i>3</i>", baths: '"><svg onload=alert(1)>',
    rent: null, rent_display: "<u>Call</u>", utilities_included: ["<s>Heat</s>"], phones: ['732-555-0101"><script>'], comments: '<script>alert(1)</script> "x" & y' }, at));
  const rows = [bad('x" onclick="alert(1)', AT), bad("y'><b>", AT), bad("z<i>", ALONE)], notes = S.parseNotes(null);
  S.setNote(notes, rows[0], { note: "<img src=x onerror=1>", star: true }, pagePayload().list_date, 1);
  for (const phone of [true, false]) {
    const page = mapOf(phone, rows, { "lr-notes": JSON.stringify(notes) });
    page.pin(AT).tap();
    assertOurMarkup(page.popup().html);
    page.tapRow(rows[0].id);                                                    // an id with quotes in it still finds its listing
    assertOurMarkup(page.popup().html);
    assert.match(page.popup().html, /class="mpop__row on" data-pick="x&quot; onclick=&quot;alert\(1\)"/);
    if (phone) {
      assert.ok(page.popup().html.includes("&lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &amp; y"));       // shown as text, not dropped
      assert.ok(page.popup().html.includes("<b>My note:</b> &lt;img src=x onerror=1&gt;"));
      assert.match(page.popup().html, /href="tel:\+17325550101"/);
    }
    page.pin(ALONE).tap();
    assertOurMarkup(page.popup().html);
  }
});

test("map pop-up, phone: the visitor's star and note show with the opened listing; looking at them stores and sends nothing", () => {
  const rows = onePinAndAnother(), notes = S.parseNotes(null);
  S.setNote(notes, rows[1], { note: "Called, no answer", star: true }, pagePayload().list_date, 1);
  const page = mapOf(true, rows, { "lr-notes": JSON.stringify(notes) }), before = JSON.stringify(page.store), sent = page.counted.length;
  page.pin(AT).tap(); page.tapRow("b");
  assert.match(page.popup().html, /data-pick="b"[^>]*>★ Raintree/);
  assert.match(page.popup().html, /<div class="mpop__note"><b>My note:<\/b> Called, no answer<\/div>/);
  assert.equal(JSON.stringify(page.store), before);
  assert.equal(page.counted.length, sent);
  assert.doesNotMatch(page.counted.join(" "), /Called|note|star/i);
  // a pin with one listing shows them too, on a phone and on a computer
  S.setNote(notes, rows[3], { note: "Second floor", star: true }, pagePayload().list_date, 1);
  for (const phone of [true, false]) {
    const one = mapOf(phone, rows, { "lr-notes": JSON.stringify(notes) });
    one.pin(ALONE).tap();
    assert.match(one.popup().html, /<b>★ Westgate<\/b>/);
    assert.match(one.popup().html, /<div class="mpop__note"><b>My note:<\/b> Second floor<\/div>/);
  }
});

test("map pop-up, phone: one that is open is fitted again when the map changes size, and none is opened by it; a computer's is left alone", () => {
  const page = mapOf(true);
  page.mapResized();
  assert.equal(page.popup(), null);                                             // nothing was open: nothing opens
  page.pin(AT).tap(); page.tapRow("b");
  const pop = page.popup(), drawn = pop.drawn, room = pop.options.maxHeight;
  pop.box.scrollTop = 60;
  page.legendIs(66);                                                            // less room: the phone was turned, say, or the legend grew
  page.mapResized();
  assert.equal(page.popup(), pop);
  assert.equal(pop.drawn, drawn + 1);                                           // drawn again, once, with the room there is now
  assert.equal(pop.options.maxHeight, room - 37);
  assert.match(pop.html, /class="mpop__row on" data-pick="b"/);                 // the same listing open, the list where it was
  assert.equal(pop.box.scrollTop, 60);
  assert.notEqual(pop.options.autoPan, false);                                  // and Leaflet moves the map to fit it
  page.closePopup();
  page.mapResized();
  assert.equal(page.popup(), null);
  const flying = mapOf(true);
  flying.pin(ALONE).tap(200);
  flying.mapResized(undefined, 100);                                            // turned in mid-flight: the pop-up still comes once the map is there
  assert.ok(flying.popup());
  assert.deepEqual(numbersIn(flying.popup().html), ["7325550155", "7325550166"]);
  flying.showTable();
  flying.mapResized();                                                          // and on a map the visitor has left nothing opens
  assert.equal(flying.popup(), null);
  // a computer's pop-up has one size whatever the window's: drawn again it would only pull the map back to itself
  const desk = mapOf(false);
  desk.pin(AT).tap(); desk.tapRow("b");
  const was = desk.popup().drawn, moves = desk.moves();
  desk.mapResized();
  assert.equal(desk.popup().drawn, was);
  assert.equal(desk.moves(), moves);
});

test("map pop-up: where the map's pictures are blocked, one that is open is fitted again when the legend grows", () => {
  const page = openPage(true, onePinAndAnother(), null, { noPictures: true });
  page.showOnMap("d", 1000);                                                    // the map is built now; the pop-up comes when it has flown there
  const pop = page.popup(), drawn = pop.drawn;
  assert.deepEqual(numbersIn(pop.html), ["7325550155", "7325550166"]);
  page.wait(2500);
  assert.equal(pop.drawn, drawn);
  page.legendIs(66);
  page.wait(1000);                                                              // four seconds after the map was built the legend says what is drawn
  assert.equal(pop.drawn, drawn + 1);
  assert.equal(page.popup(), pop);
  const plain = openPage(true, onePinAndAnother());                             // the pictures load: nothing of the kind
  plain.showOnMap("d", 1000);
  const before = plain.popup().drawn;
  plain.wait();
  assert.equal(plain.popup().drawn, before);
});

test("map pop-up, phone: where the tapped row could not stay under the finger, its numbers take no tap for 0.8 s; rows do after 0.4", () => {
  const page = mapOf(true);
  page.pin(AT).tap();
  const sent = page.counted.length;
  page.rowsAt(-60);                                                             // no room: the opened row ends 60px higher, its number where the finger is
  page.tapRowTwice("b", 600, "7325550122");                                     // a slow double tap, the second one on that number
  assert.equal(page.counted.length, sent);                                      // not a call
  assert.deepEqual(numbersIn(page.popup().html), ["7325550122", "8485550133"]);
  page.tapCall("7325550122");                                                   // a second later the visitor means it
  assert.equal(page.counted.length, sent + 1);
  page.rowsAt(-120);
  page.tapRow("c", 500);                                                        // another row jumps too ...
  page.rowsAt(-180);
  page.tapRow("a", 500, 0);                                                     // ... and half a second later a row can be tapped all the same
  assert.deepEqual(numbersIn(page.popup().html), ["7325550111"]);
  const now = page.counted.length;
  page.tapCall("7325550111", 0, 0);                                             // it jumped as well: its number waits its own 0.8 s, not what was left of the first
  assert.equal(page.counted.length, now);
  page.tapCall("7325550111", 0, 400);
  assert.equal(page.counted.length, now + 1);
  // a row that stayed where it was: its number answers as soon as the pop-up takes taps again
  const still = mapOf(true);
  still.pin(AT).tap();
  const before = still.counted.length;
  still.tapRowTwice("b", 500, "7325550122");
  assert.equal(still.counted.length, before + 1);
});

test("map pop-up, phone: a listing tapped while the map is still flying ends the flight where it is; nothing is drawn later", () => {
  const page = mapOf(true);
  page.pin(ALONE).tap(100);                                                     // the map starts to fly to that pin ...
  page.pin(AT).tap(0, 100);                                                     // ... the visitor opens the spot next to it ...
  const pop = page.popup(), drawn = pop.drawn, moves = page.moves();
  page.tapRow("a", undefined, 100);                                             // ... and taps a listing, 0.3 s into the flight
  assert.equal(page.popup(), pop);
  assert.match(pop.html, /class="mpop__row on" data-pick="a"/);
  assert.deepEqual(numbersIn(pop.html), ["7325550111"]);
  assert.equal(pop.drawn, drawn + 1);
  assert.equal(page.moves(), moves);                                            // the page did not move the map again (a row that cannot be measured here is not held)
});

test("map pop-up, phone: it is given the room the map has at each draw; a computer's is placed as before", () => {
  const page = mapOf(true), pop = page.pin(AT).pop;
  page.pin(AT).tap();
  const own = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.autoPan; return c; };      // autoPan is Leaflet's own switch (on, but for the draw that holds a row)
  // right of the zoom buttons (they end 58px in), above the legend (its top is 133px above the map's lower edge), one width
  assert.deepEqual(own(pop.options), { minWidth: 258, maxWidth: 258, maxHeight: 457, autoPanPaddingTopLeft: [62, 8], autoPanPaddingBottomRight: [8, 139] });
  page.legendIs(66);                                                            // the map pictures are blocked: the legend says so, on three lines
  page.tapRow("b");
  assert.deepEqual(own(pop.options), { minWidth: 258, maxWidth: 258, maxHeight: 420, autoPanPaddingTopLeft: [62, 8], autoPanPaddingBottomRight: [8, 176] });
  assert.notEqual(pop.options.autoPan, false);                                  // Leaflet moves the map for the next pop-up again
  const desk = mapOf(false);
  desk.pin(AT).tap(); desk.tapRow("a"); desk.tapRow("b");
  assert.deepEqual(own(desk.pin(AT).pop.options), { maxWidth: 280, autoPanPadding: [30, 30] });
});

test("sample week, phone: every listing on the map can be opened to its text and all its numbers, one tap after another", () => {
  const week = pagePayload().listings, page = mapOf(true, week), spots = S.groupByPoint(week);
  assert.ok(spots.filter((g) => g.rows.length > 1).length >= 10, "the sample week has spots that several listings share");
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  for (const g of spots) {
    page.pin(g).tap();
    for (const x of g.rows) {
      if (g.rows.length > 1) page.tapRow(x.id);
      assert.ok(page.popup(), x.id);
      assert.deepEqual(numbersIn(page.popup().html), x.phones.map((p) => p.replace(/\D/g, "")), x.id);
      assert.ok(page.popup().html.includes(esc(x.comments)), x.id);
      assertOurMarkup(page.popup().html);
    }
    page.closePopup();
  }
});

test("template: the notice that this is an unofficial index of the Masa U'Matan list, with its links, stays on the page", () => {
  const fine = templateHtml.slice(templateHtml.indexOf('<div class="fineprint"'), templateHtml.indexOf("</main>"));
  assert.match(fine, /Masa U&rsquo;Matan/);
  assert.match(fine, /href="https:\/\/masaumatan\.com"/);
  assert.match(fine, /href="https:\/\/masaumatan\.com\/MasaRentals\.pdf"/);
  assert.match(fine, /not affiliated/);
  assert.doesNotMatch(templateHtml, /id="srcBtn"/);              // owner: no "Source" button in the top bar
});

test("real picker: typing 'clover' offers Clover first, and only one Clover", () => {
  const picker = data.picker || [];
  if (!picker.length) return;
  const r = names(S.suggestPlaces(picker, "clover"));
  assert.equal(r[0], "Clover");
  assert.equal(r.filter((n) => /clover/i.test(n)).length, 1);
});

test("real listings: picking Clover sorts a Clover listing first, before Arlington", () => {
  const picker = data.picker || [];
  const pin = picker.find((p) => p.name === "Clover");
  if (!pin) return;
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  const out = S.search(rows, Object.assign(S.defaultState(), { origin: { lat: pin.lat, lng: pin.lng, name: pin.name }, sort: "distance" }));
  const inClover = (r) => /clover/i.test(r.location) || (r.areas || []).includes("Clover");   // an address placed in Clover counts
  assert.ok(inClover(out[0]), out[0].location);   // at the same spot, a listing of the place comes before one that is not
  const iClover = out.findIndex((r) => /clover/i.test(r.location));
  const iArlington = out.findIndex((r) => /^arlington/i.test(r.location));
  assert.ok(iClover < iArlington);
});

test("template: declares UTF-8 so fractions like 3\u00bd render correctly (not 3\u00c2\u00bd)", () => {
  assert.match(templateHtml.slice(0, 200), /<meta charset="utf-8">/i);
});

test("suggestPlaces: a place is found by its other spellings too (Lutsk for Lutzk)", () => {
  const picker = [{ name: "Lutzk", aka: ["Lutsk"] }, { name: "Locust Street" }];
  assert.deepEqual(names(S.suggestPlaces(picker, "lutsk")), ["Lutzk"]);
  assert.deepEqual(names(S.suggestPlaces(picker, "lutz")), ["Lutzk"]);
  assert.deepEqual(names(S.suggestPlaces(picker, "locu")), ["Locust Street"]);
});

test("real picker: typing Lutsk or Lutzk offers Lutzk", () => {
  const picker = data.picker || [];
  if (!picker.length) return;
  assert.equal(names(S.suggestPlaces(picker, "lutsk"))[0], "Lutzk");
  assert.equal(names(S.suggestPlaces(picker, "lutzk"))[0], "Lutzk");
});

// ---- streets: any street in the area, sorted by distance to the street itself -----------------------------
// compact format: [name, townIndex, [path...]]; a path is the first point (offset from base) then steps, in 1e-4 degrees
function enc(points) {                       // points as [dlat, dlng] offsets from base
  const out = []; let pl = 0, pn = 0;
  for (const [la, ln] of points) { out.push(la - pl, ln - pn); pl = la; pn = ln; }
  return out;
}
const STREET_DATA = {
  base: [40.0, -74.4], unit: 0.0001, towns: ["Lakewood", "Jackson"],
  streets: [
    ["Ridge Avenue", 0, [enc([[990, 1915], [990, 2358]])]],        // long east-west street (lng -74.2085 .. -74.1642)
    ["Nowlan Place", 0, [enc([[960, 1987], [1010, 1987]])]],        // crosses it at lng -74.2013
    ["Ocean Avenue", 0, [enc([[907, 1900], [907, 2100]])]],         // Lakewood
    ["Ocean Avenue", 1, [enc([[1200, 400], [1200, 500]])]],         // a second, far-away one in Jackson
    ["Clover Street", 0, [enc([[887, 1997], [927, 1997]])]],
    ["Route 88", 0, [enc([[907, 1700], [907, 2300]])]],
  ],
};
const STREETS = S.decodeStreets(STREET_DATA);
const sn = (a) => a.map((s) => s.n + (s.t && a.filter((x) => x.n === s.n).length > 1 ? " (" + s.t + ")" : ""));

test("decodeStreets: turns the compact data into lines of [lat, lng]", () => {
  assert.equal(STREETS.length, 6);
  assert.deepEqual(STREETS[0].paths[0][0].map((v) => +v.toFixed(4)), [40.099, -74.2085]);
  assert.ok(STREETS[0].tokens.includes("ridge"));
  assert.deepEqual(S.decodeStreets(null), []);
});

test("pathMiles: distance to the street's line, not to its middle", () => {
  const ridge = STREETS[0].paths;
  const midLat = 40.099, midLng = -74.18635;
  assert.ok(S.pathMiles(midLat, midLng, ridge) < 0.001);                       // on the street
  assert.ok(S.pathMiles(midLat + 0.0145, midLng, ridge) > 0.95);                // 1 mile north of it
  // 1.1 miles past the east end: distance is to the end, not to the middle
  const past = S.pathMiles(40.099, -74.1642 + 0.0206, ridge);
  assert.ok(past > 1.0 && past < 1.2, past);
});

test("search: a street origin sorts listings by distance to the whole street", () => {
  const rows = S.enrich([
    L({ id: "east-end", lat: 40.0992, lng: -74.1650 }),       // beside the east end of Ridge Ave
    L({ id: "middle-off", lat: 40.1050, lng: -74.1863 }),     // 0.4 mi north of the middle
    L({ id: "far", lat: 40.0500, lng: -74.2000 }),
  ]);
  const street = STREETS[0];
  const st = Object.assign(S.defaultState(), { origin: { lat: street.lat, lng: street.lng, paths: street.paths }, sort: "distance" });
  assert.deepEqual(S.search(rows, st).map((r) => r.id), ["east-end", "middle-off", "far"]);
  // against the street's midpoint alone the east-end listing would have been 1.1 miles away, behind middle-off
  const pointOnly = Object.assign(S.defaultState(), { origin: { lat: street.lat, lng: street.lng }, sort: "distance" });
  assert.equal(S.search(S.enrich(rows.map((r) => Object.assign({}, r))), pointOnly)[0].id, "middle-off");
});

test("search: the within-miles limit also uses distance to the street", () => {
  const rows = S.enrich([L({ id: "a", lat: 40.0992, lng: -74.1650 }), L({ id: "b", lat: 40.0500, lng: -74.2000 })]);
  const street = STREETS[0];
  const st = Object.assign(S.defaultState(), { origin: { lat: street.lat, lng: street.lng, paths: street.paths }, maxMiles: 1 });
  assert.equal(ids(S.search(rows, st)), "a");
});

test("suggestStreets: matches typed street names, with abbreviations and a house number ignored", () => {
  assert.deepEqual(sn(S.suggestStreets(STREETS, "ridge")), ["Ridge Avenue"]);
  assert.deepEqual(sn(S.suggestStreets(STREETS, "ridge ave")), ["Ridge Avenue"]);
  assert.deepEqual(sn(S.suggestStreets(STREETS, "415 ridge ave")), ["Ridge Avenue"]);
  assert.deepEqual(sn(S.suggestStreets(STREETS, "now pl")), ["Nowlan Place"]);
  assert.deepEqual(sn(S.suggestStreets(STREETS, "RIDGE")), ["Ridge Avenue"]);
});

test("suggestStreets: one letter is too little; same name in two towns is two suggestions", () => {
  assert.deepEqual(S.suggestStreets(STREETS, "r"), []);
  assert.deepEqual(sn(S.suggestStreets(STREETS, "ocean")), ["Ocean Avenue (Lakewood)", "Ocean Avenue (Jackson)"]);
  assert.deepEqual(S.suggestStreets(STREETS, "zzzz"), []);
  assert.deepEqual(S.suggestStreets(null, "ridge"), []);
});

test("suggestCrossings: finds where two streets meet, in either order and with and / & / slash", () => {
  for (const text of ["clover & ocean", "ocean and clover", "Clover / Ocean Ave", "ocean@clover"]) {
    const c = S.suggestCrossings(STREETS, text);
    assert.equal(c.length, 1, text);
    assert.equal(c[0].name.includes("Clover Street") && c[0].name.includes("Ocean Avenue"), true, text);
    assert.ok(Math.abs(c[0].lat - 40.0907) < 0.0003 && Math.abs(c[0].lng - -74.2003) < 0.0003, text);
  }
});

test("suggestCrossings: streets that do not meet give no intersection, and the far-away namesake is not used", () => {
  assert.deepEqual(S.suggestCrossings(STREETS, "ridge & clover"), []);
  assert.deepEqual(S.suggestCrossings(STREETS, "clover"), []);                 // one street is not an intersection
  const c = S.suggestCrossings(STREETS, "nowlan & ridge");
  assert.equal(c.length, 1);
  assert.ok(Math.abs(c[0].lng - -74.2013) < 0.0003);
  assert.equal(S.suggestCrossings(STREETS, "ocean & route 88").length, 1);
});

test("suggestAll: an intersection comes first, places and streets are ranked by how well they match", () => {
  const picker = [{ name: "Clover", lat: 40.0907, lng: -74.2003 }, { name: "Raintree", lat: 40.0968, lng: -74.1646 }];
  const all = S.suggestAll(picker, STREETS, "clover");
  assert.deepEqual(all.map((i) => i.kind + ":" + i.name), ["place:Clover", "street:Clover Street"]);
  const x = S.suggestAll(picker, STREETS, "clover & ocean");
  assert.equal(x[0].kind, "cross");
  assert.ok(S.suggestAll(picker, STREETS, "rain").every((i) => i.kind === "place"));
  assert.equal(S.suggestAll(picker, STREETS, "ridge")[0].kind, "street");
  assert.deepEqual(S.suggestAll(picker, STREETS, ""), []);
});

test("suggestAll: a street result carries its lines so the page can sort by them", () => {
  const r = S.suggestAll([], STREETS, "ridge ave")[0];
  assert.equal(r.kind, "street");
  assert.ok(Array.isArray(r.paths) && r.paths[0].length >= 2);
  assert.equal(r.town, "Lakewood");
});

test("template: streets are wired into the search box, Enter and the empty state", () => {
  assert.match(templateHtml, /LakewoodSearch\.decodeStreets\(DATA\.streets\)/);
  assert.match(templateHtml, /LakewoodSearch\.suggestAll\(PICKER, STREETS/);
  assert.match(templateHtml, /paths: pl\.kind === "street" \? pl\.paths : null/);
  assert.match(templateHtml, /lastCount === 0/);                         // Enter takes the best suggestion when nothing matches
  assert.match(templateHtml, /No listing mentions/);
  assert.match(templateHtml, /OpenStreetMap contributors/);              // the street data's required credit
});

test("template: descriptions use a readable sans font at 15px or more (not the small condensed serif)", () => {
  const css = templateHtml.slice(templateHtml.indexOf(".card__desc {"), templateHtml.indexOf(".card__desc:empty"));
  assert.doesNotMatch(css, /Source Serif/);
  const px = +/font-size:\s*(\d+(?:\.\d+)?)px/.exec(css)[1];
  assert.ok(px >= 15, "font-size " + px);
  assert.match(css, /line-height:\s*1\.5/);
});

// ---- related words, other spellings and typos ----------------------------------------------------
function textRows() {
  return S.enrich([
    L({ id: "bochur", type: "Room", location: "Yeshiva Area", comments: "For Bochur. Separate entrance & bathroom." }),
    L({ id: "men", type: "House", location: "14th & Lexington", comments: "Furnished room in a house of single men. Use of W/D." }),
    L({ id: "guys", type: "Room", location: "Central", comments: "Priv. room, fully furn. house working guys. Shared kitchen." }),
    L({ id: "women", type: "Room", location: "Westgate", comments: "Furnished rooms for women/girls in shared house." }),
    L({ id: "apt", location: "Albert", comments: "Nice apartment with full basement. Available immediately." }),
    L({ id: "pool", type: "House", location: "Raintree", comments: "Colonial with finished bsmt, backyard and heated pool near the synagogue." }),
  ]);
}
const found = (text) => {
  const st = S.defaultState(); st.q = text;
  return S.search(textRows(), st).map((r) => r.id).sort();
};

test("boy, bachur, bocher and bochurim all find the same listings (single men / yeshiva boys)", () => {
  const want = ["bochur", "guys", "men"];
  for (const word of ["boy", "boys", "bochur", "bachur", "bocher", "bochurim", "bachurim", "guys", "yeshiva boy"]) {
    const got = found(word);
    if (word === "yeshiva boy") { assert.deepEqual(got, ["bochur"]); continue; }   // both words must match (AND)
    assert.deepEqual(got, want, word);
  }
});

test("related words are whole words: men does not match women, apartment or basement", () => {
  assert.deepEqual(found("men"), ["bochur", "guys", "men"]);
  assert.ok(!found("men").includes("women") && !found("men").includes("apt") && !found("men").includes("pool"));
});

test("girls and women find the women's listing, and not the men's", () => {
  assert.deepEqual(found("girl"), ["women"]);
  assert.deepEqual(found("women"), ["women"]);
});

test("other words for the same thing: synagogue/shul/minyan, bsmt/basement, apt/apartment", () => {
  assert.deepEqual(found("shul"), ["pool"]);
  assert.deepEqual(found("synagogue"), ["pool"]);
  assert.deepEqual(found("basement"), ["apt", "pool"]);
  assert.deepEqual(found("bsmt"), ["apt", "pool"]);
  assert.deepEqual(found("apartment"), ["apt"]);
  assert.deepEqual(found("apt"), ["apt"]);
});

test("small typos still find the word (needs 6+ letters, same first letter)", () => {
  assert.deepEqual(found("basment"), ["apt", "pool"]);
  assert.deepEqual(found("furnshed"), ["guys", "men", "women"]);
  assert.deepEqual(found("kitchn"), ["guys"]);
  assert.deepEqual(found("kit"), ["guys"]);                                        // 3 letters: a word beginning only
  assert.deepEqual(found("colonail"), ["pool"]);
  assert.deepEqual(found("Raintre"), ["pool"]);
  assert.deepEqual(found("bacher"), ["bochur", "guys", "men"]);                    // a spelling nobody listed
});

test("typos do not match unrelated words", () => {
  assert.deepEqual(found("bridge"), []);
  assert.deepEqual(found("zebra"), []);
  assert.deepEqual(found("poolside"), []);
});

test("exact searches still work exactly: phone numbers, locations and 3-letter words", () => {
  assert.deepEqual(found("732-555"), ["apt", "bochur", "guys", "men", "pool", "women"]);
  assert.deepEqual(found("westgate"), ["women"]);
  assert.deepEqual(found("wd"), ["men"]);
  assert.deepEqual(found("w/d"), ["men"]);
});

test("words combine with AND, each using related words and typos", () => {
  assert.deepEqual(found("boy furnished"), ["guys", "men"]);
  assert.deepEqual(found("bachur separate"), ["bochur"]);
  assert.deepEqual(found("synagogue pool"), ["pool"]);
});

test("editDistance counts one typo or one swap as 1 and gives up early", () => {
  assert.equal(S.editDistance("basement", "basment", 2), 1);
  assert.equal(S.editDistance("furnished", "furnished", 2), 0);
  assert.equal(S.editDistance("kitchen", "kitchne", 2), 1);              // swapped letters
  assert.equal(S.editDistance("pool", "garage", 2), 3);                  // "more than 2"
  assert.equal(S.editDistance("abc", "abcdefghi", 2), 3);
});

test("soundKey makes Hebrew spelling variants meet", () => {
  const key = S.soundKey;
  assert.equal(key("bochur"), key("bachur"));
  assert.equal(key("bochur"), key("bocher"));
  assert.equal(key("chosson"), key("chasan"));
  assert.equal(key("chasan"), key("chassan"));
  assert.notEqual(key("bochur"), key("raintree"));
});

test("relatedWords lists what a word also stands for", () => {
  const r = S.relatedWords("boy");
  assert.ok(r.includes("bochur") && r.includes("guys") && r.includes("men"));
  assert.ok(!r.includes("boys"));                                        // not the word itself (plural)
  assert.deepEqual(S.relatedWords("raintree"), []);
});

test("every concept has at least two words and no word is in two groups of different meaning by accident", () => {
  const seen = {};
  S.CONCEPTS.forEach((g, i) => {
    assert.ok(g.length >= 2, "group " + i);
    g.forEach((w) => { if (!/\s/.test(w)) { assert.ok(!(w in seen) || seen[w] === i, "'" + w + "' is in groups " + seen[w] + " and " + i); seen[w] = i; } });
  });
});

test("suggestions forgive typos: raintre, luzk, clifto", () => {
  const picker = [{ name: "Raintree" }, { name: "Lutzk" }, { name: "Clifton Avenue" }, { name: "Westgate" }];
  assert.equal(S.suggestPlaces(picker, "raintre")[0].name, "Raintree");
  assert.equal(S.suggestPlaces(picker, "luzk")[0].name, "Lutzk");
  assert.equal(S.suggestPlaces(picker, "clifto")[0].name, "Clifton Avenue");
  assert.deepEqual(S.suggestPlaces(picker, "qqqq"), []);
});

test("real listings: boy / bachur / bocher find the same listings, and 'For Bochur' is among them", () => {
  const rows = (w) => { const st = S.defaultState(); st.q = w; return S.search(S.enrich(data.listings.map((x) => Object.assign({}, x))), st).map((r) => r.id).sort(); };
  const a = rows("boy");
  assert.deepEqual(rows("bachur"), a);
  assert.deepEqual(rows("bocher"), a);
  assert.ok(a.length >= 1);
  if (data.listings.some((x) => /bochur/i.test(x.comments))) {
    assert.ok(data.listings.filter((x) => /bochur/i.test(x.comments)).every((x) => a.includes(x.id)));
  }
});

test("template: the page tells the visitor which related words are also being matched", () => {
  assert.match(templateHtml, /id="related"/);
  assert.match(templateHtml, /Also matching related words/);
  assert.match(templateHtml, /LakewoodSearch\.relatedWords\(w\)/);
});

test("a street flagged as a duplicate of a neighborhood is not suggested, but still makes intersections", () => {
  const data = JSON.parse(JSON.stringify(STREET_DATA));
  data.streets[4].push(1);                                         // Clover Street duplicates the Clover neighborhood
  const streets = S.decodeStreets(data);
  assert.deepEqual(S.suggestStreets(streets, "clover"), []);
  assert.equal(S.suggestStreets(streets, "clover", 8, true).length, 1);
  assert.equal(S.suggestCrossings(streets, "clover & ocean").length, 1);
  assert.ok(S.suggestAll([], streets, "clover").every((i) => i.kind !== "street"));
  assert.equal(S.suggestAll([], streets, "clover & ocean")[0].kind, "cross");
});

test("suggestions never treat a number as a typo: 13th is not 10th", () => {
  const picker = [{ name: "10th Street" }, { name: "13th Street" }, { name: "14th Street" }];
  assert.deepEqual(names(S.suggestPlaces(picker, "13th")), ["13th Street"]);
  assert.deepEqual(names(S.suggestPlaces(picker, "12th")), []);
});

test("template: a street origin says distances are to the street, a neighborhood says to its middle", () => {
  assert.match(templateHtml, /closest point on the street/);
  assert.match(templateHtml, /middle of each neighborhood/);
});

test("real streets: ocean avenue, cedar bridge and an intersection are found in the shipped street data", () => {
  const fs2 = require("node:fs");
  const file = path.join(ROOT, "streets.json");
  if (!fs2.existsSync(file)) return;
  const streets = S.decodeStreets(JSON.parse(fs2.readFileSync(file, "utf8")));
  assert.ok(S.suggestStreets(streets, "cedar bridge").some((s) => s.n === "Cedar Bridge Avenue"));
  assert.ok(S.suggestStreets(streets, "ocean ave", 20).some((s) => s.n === "Ocean Avenue"));
  assert.ok(S.suggestStreets(streets, "415 laurel ave").some((s) => s.n === "Laurel Avenue" && s.t === "Lakewood"));
  const x = S.suggestCrossings(streets, "clover & ocean")[0];
  assert.ok(x && Math.abs(x.lat - 40.0907) < 0.002 && Math.abs(x.lng - -74.2003) < 0.002, JSON.stringify(x));
  const r = S.suggestCrossings(streets, "ridge and nowlan")[0];
  assert.ok(r && Math.abs(r.lat - 40.0991) < 0.002 && Math.abs(r.lng - -74.2015) < 0.002, JSON.stringify(r));
});

test("streets: among equally good matches Lakewood's own come first, wherever the other towns' streets are", () => {
  const data = {
    base: [40.0, -74.4], unit: 0.0001, towns: ["Lakewood", "Jackson", "Brick"],
    streets: [
      ["Birch Court", 2, [enc([[500, 2500], [520, 2500]])]],          // Brick: shorter name, nearest-listed alphabetically
      ["Birch Street", 1, [enc([[1000, 500], [1010, 500]])]],         // Jackson
      ["Birchwood Drive", 0, [enc([[950, 2000], [960, 2000]])]],      // Lakewood
    ],
  };
  const streets = S.decodeStreets(data);
  assert.deepEqual(S.suggestStreets(streets, "birch").map((s) => s.n + "|" + s.t),
    ["Birchwood Drive|Lakewood", "Birch Court|Brick", "Birch Street|Jackson"]);
  assert.equal(S.suggestStreets(streets, "birch")[0].t, "Lakewood");
  assert.equal(S.suggestAll([], streets, "birch")[0].town, "Lakewood");
});

test("suggestAll: a neighborhood carries its town, just like a street", () => {
  const picker = [{ name: "Harfield", town: "Jackson", lat: 40.14, lng: -74.27 }, { name: "Raintree", town: "Lakewood", lat: 40.09, lng: -74.16 },
                  { name: "Jackson", lat: 40.1, lng: -74.35 }];
  const h = S.suggestAll(picker, [], "harf")[0];
  assert.equal(h.kind, "place");
  assert.equal(h.town, "Jackson");
  assert.equal(S.suggestAll(picker, [], "rain")[0].town, "Lakewood");
  assert.equal(S.suggestAll(picker, [], "jackson")[0].town, undefined);      // a town is not in itself
});

test("template: the suggestion list shows the town for neighborhoods, streets and intersections", () => {
  assert.match(templateHtml, /var hint = pl\.kind === "cross"/);
  assert.match(templateHtml, /\(pl\.town \|\| ""\)/);
});

test("real picker: every neighborhood suggestion has a town, except the towns themselves", () => {
  const picker = data.picker || [];
  if (!picker.length) return;
  const TOWNS = ["Lakewood", "Jackson", "Howell", "Toms River", "Manchester", "Brick"];
  for (const p of picker) {
    if (TOWNS.includes(p.name)) assert.equal(p.town, undefined, p.name);
    else assert.ok(TOWNS.includes(p.town), p.name + " has no town");
  }
  const by = Object.fromEntries(picker.map((p) => [p.name, p.town]));
  assert.equal(by["Harfield"], "Jackson");
  assert.equal(by["Harmony Farms"], "Jackson");
  assert.equal(by["Harmony Hills"], "Jackson");
});

// ---- 55+ communities: a search term, a one-tap filter, and a suggestion ------------------------------------
function ageRows() {
  return S.enrich([
    L({ id: "text", location: "Westgate", comments: "55+community. Fully renovated. Pesach kitchen." }),
    L({ id: "place", location: "Fairways", comments: "Beautifully renovated, near several Shuls, full basement." }),
    L({ id: "enc", location: "22 Enclave Blvd.", comments: "One year lease. Available immediately." }),
    L({ id: "word", location: "55+Community", comments: "Available immediately." }),
    L({ id: "senior", location: "Albert", comments: "Quiet senior community, 55 plus." }),
    L({ id: "phone", location: "Raintree", comments: "Nice house.", phones: ["732-555-0101"] }),
    L({ id: "plain", location: "Pawnee", comments: "Brand new apartment." }),
  ]);
}
const age = (text) => { const st = S.defaultState(); st.q = text; return S.search(ageRows(), st).map((r) => r.id).sort(); };

test("normalizeQuery: every way of saying 55+ becomes 55+", () => {
  for (const q of ["55+", "55 plus", "55plus", "55 Plus", "over 55", "Over 55", "55 and over", "55 and older", "fifty five plus", "fifty-five+",
                   "senior community", "active adult", "adult living", "age restricted community", "retirement community"]) {
    assert.equal(S.normalizeQuery(q), "55+", q);
  }
  assert.equal(S.normalizeQuery("Raintree 55 plus furnished"), "raintree 55+ furnished");
  assert.equal(S.normalizeQuery("2 bedroom"), "2 bedroom");
  assert.equal(S.normalizeQuery("555"), "555");
});

test("55+ is searchable: 55+, 55 plus, over 55, senior all find the 55+ listings", () => {
  const want = ["enc", "place", "senior", "text", "word"];
  for (const q of ["55+", "55 plus", "55plus", "over 55", "55 and over", "senior", "seniors", "senior community", "active adult"]) {
    assert.deepEqual(age(q), want, q);
  }
});

test("a listing is a 55+ one if it says so OR is in the Fairways or the Enclave", () => {
  assert.ok(age("55+").includes("place"));          // Fairways: no mention of 55+ in its text
  assert.ok(age("55+").includes("enc"));            // 22 Enclave Blvd.: nor here
});

test("searching the neighborhood name finds only that neighborhood, not every 55+ listing", () => {
  assert.deepEqual(age("fairways"), ["place"]);
  assert.deepEqual(age("enclave"), ["enc"]);
});

test("a bare number is a whole word: 55 does not match the phone number 732-555-0101", () => {
  assert.ok(!age("55").includes("phone"));
  assert.deepEqual(age("55"), ["senior", "text", "word"]);       // the word "55" in "55+community", "55+Community", "55 plus"
  assert.deepEqual(age("732"), ["enc", "phone", "place", "plain", "senior", "text", "word"].sort());
  assert.equal(age("732-555").length, 7);                        // phone searches still match as text (every fixture row has it)
  assert.equal(age("732-555-0101").length, 7);
});

test("the 55+ filter keeps only those listings, and combines with the other filters", () => {
  const st = S.defaultState(); st.age55 = true;
  assert.deepEqual(S.search(ageRows(), st).map((r) => r.id).sort(), ["enc", "place", "senior", "text", "word"]);
  st.q = "renovated";
  assert.deepEqual(S.search(ageRows(), st).map((r) => r.id).sort(), ["place", "text"]);
  assert.equal(S.defaultState().age55, false);
});

test("the visible 55+ chip is not counted in the Filters badge", () => {
  const st = S.defaultState(); st.age55 = true;
  assert.equal(S.activeFilterCount(st), 0);
});

test("suggestions offer 55+ communities as a topic first, and only for 55+ words", () => {
  for (const q of ["55", "55+", "55 plus", "over 55", "senior", "seniors", "active adult", "retire"]) {
    const first = S.suggestAll([], [], q)[0];
    assert.ok(first && first.kind === "topic" && first.topic === "age55", q);
  }
  for (const q of ["rain", "fairways", "ocean", "13th", "furnished"]) {
    assert.ok(S.suggestAll([{ name: "Fairways", lat: 1, lng: 2 }, { name: "Raintree", lat: 1, lng: 2 }], [], q).every((i) => i.kind !== "topic"), q);
  }
});

test("template: a 55+ chip in the search bar, wired to the filter and to the topic suggestion", () => {
  assert.match(templateHtml, /id="age55Btn"/);
  assert.match(templateHtml, /function setAge55\(on\)/);
  assert.match(templateHtml, /pl\.kind === "topic"\) \{ setAge55\(true\)/);
  assert.match(templateHtml, /only 55\+ listings/);
  assert.match(templateHtml, /LakewoodSearch\.normalizeQuery\(S\.q\)/);
});

test("real listings: the 55+ filter finds the Fairways, the Enclave and the 55+ listing", () => {
  const rows = S.enrich(data.listings.map((x) => Object.assign({}, x)));
  const st = S.defaultState(); st.age55 = true;
  const got = S.search(rows, st);
  assert.ok(got.length >= 1);
  assert.ok(got.every((r) => /fairways|enclave|55/i.test(r.location + " " + r.comments)));
  const typed = S.defaultState(); typed.q = "55 plus";
  assert.deepEqual(S.search(rows, typed).map((r) => r._i).sort(), got.map((r) => r._i).sort());
});

// ---- short typos and sounds-like: "jak" for Jackson --------------------------------------------------------------
test("closeWord: a typo of the start of a word, or something that sounds like it", () => {
  assert.ok(S.closeWord("jak", "jackson"));        // one letter off the start, and j-k starts j-k-s-n
  assert.ok(S.closeWord("jaks", "jackson"));
  assert.ok(S.closeWord("jaksn", "jackson"));
  assert.ok(S.closeWord("raintre", "raintree"));
  assert.ok(S.closeWord("luzk", "lutzk"));
  assert.ok(S.closeWord("brookwod", "brookwood"));
  assert.ok(!S.closeWord("jak", "raintree"));
  assert.ok(!S.closeWord("jak", "howell"));
  assert.ok(!S.closeWord("bak", "jackson"));        // the first letter must be the same
});

test("suggestions: jak and its misspellings offer Jackson first", () => {
  const picker = [{ name: "Raintree", town: "Lakewood" }, { name: "Jackson" }, { name: "Jackson 21", town: "Jackson" }, { name: "Howell" }];
  for (const q of ["jak", "jaks", "jacks", "jaksn", "jackso", "Jak", "JAK"]) {
    assert.equal(S.suggestPlaces(picker, q)[0].name, "Jackson", q);
  }
  assert.deepEqual(S.suggestPlaces(picker, "jak").map((p) => p.name), ["Jackson", "Jackson 21"]);
  assert.deepEqual(S.suggestPlaces(picker, "qxz"), []);
});

test("suggestions with streets: jak finds Jackson's streets too, after the town", () => {
  const data = { base: [40.0, -74.4], unit: 0.0001, towns: ["Lakewood", "Jackson"],
                 streets: [["Jackson Mills Road", 1, [enc([[1000, 500], [1010, 500]])]], ["Raintree Lane", 0, [enc([[900, 2000], [910, 2000]])]]] };
  const all = S.suggestAll([{ name: "Jackson" }], S.decodeStreets(data), "jak");
  assert.deepEqual(all.map((i) => i.name), ["Jackson", "Jackson Mills Road"]);
});

test("listing text: a short misspelling matches only when nothing matches exactly (jak -> Jacksn, Jackson)", () => {
  const rows = () => S.enrich([
    L({ id: "jacksn", location: "Hyson Area, Jacksn", comments: "Nice house." }),
    L({ id: "jackson", location: "Jackson", comments: "Quiet street." }),
    L({ id: "rain", location: "Raintree", comments: "Beautiful ranch." }),
    L({ id: "pool", location: "Westgate", comments: "Heated pool and yard." }),
    L({ id: "pole", location: "Albert", comments: "Pole barn nearby." }),
  ]);
  const f = (t) => { const st = S.defaultState(); st.q = t; return S.search(rows(), st).map((r) => r.id).sort(); };
  assert.deepEqual(f("jak"), ["jacksn", "jackson"]);
  assert.deepEqual(f("jaks"), ["jacksn", "jackson"]);
  assert.deepEqual(f("pool"), ["pool"]);                      // matches exactly, so "pole" is not dragged in
  assert.deepEqual(f("zqx"), []);
  assert.deepEqual(f("jak ranch"), []);                       // both words must match
  assert.deepEqual(f("jak house"), ["jacksn"]);
});

test("the empty state offers the suggestion when the text matches no listing (jak)", () => {
  assert.match(templateHtml, /No listing mentions/);
  const st = S.defaultState(); st.q = "xj";
  assert.deepEqual(S.search(S.enrich([L({ id: "a" })]), st), []);
});

test("typo suggestions appear only when nothing matches properly (ster -> Sterling, not every Street)", () => {
  const picker = [{ name: "Sterling Forest" }, { name: "Sterling Place" }, { name: "7th Street" }, { name: "Ridge Avenue & Negba Street" }];
  assert.deepEqual(names(S.suggestPlaces(picker, "ster")), ["Sterling Place", "Sterling Forest"]);
  assert.deepEqual(S.suggestAll(picker, [], "ster").map((i) => i.name), ["Sterling Place", "Sterling Forest"]);
  // but with no proper match at all, the near-misses are offered
  assert.ok(names(S.suggestPlaces(picker, "stirling")).includes("Sterling Place"));
});

// ---- shuls ("near this shul") -----------------------------------------------
const SHULS = [
  { name: "Bais Medrash Heichal Hatorah", lat: 40.09, lng: -74.21, town: "Lakewood", address: "10 Main St", aka: [] },
  { name: "Congregation Heichal Menachem", lat: 40.17, lng: -74.2, town: "Howell", address: "", aka: [] },
  { name: "Chabad of Jackson, NJ", lat: 40.1, lng: -74.22, town: "Lakewood", address: "645 Cross St", aka: [] },
  { name: "Spruce Street Shul", lat: 40.08, lng: -74.2, town: "Lakewood", address: "", aka: [] },
  { name: "Beis Medrash Ohel Torah", lat: 40.07, lng: -74.2, town: "Lakewood", address: "958 E County Line Rd", aka: [] },
];

test("shuls: found by name, in any spelling of beis/bais/beit medrash/midrash", () => {
  assert.equal(S.suggestShuls(SHULS, "heichal")[0].name, "Bais Medrash Heichal Hatorah");   // Lakewood before Howell
  assert.equal(S.suggestShuls(SHULS, "heichal").length, 2);
  assert.equal(S.suggestShuls(SHULS, "beit midrash ohel")[0].name, "Beis Medrash Ohel Torah");
  assert.equal(S.suggestShuls(SHULS, "bais medrash ohel torah")[0].name, "Beis Medrash Ohel Torah");
});

test("shuls: generic words are ignored when something specific is typed", () => {
  assert.equal(S.suggestShuls(SHULS, "chabad shul")[0].name, "Chabad of Jackson, NJ");
  assert.equal(S.suggestShuls(SHULS, "spruce")[0].name, "Spruce Street Shul");
  assert.equal(S.suggestShuls(SHULS, "x").length, 0);
});

test("shuls: appear in the combined suggestions with their town, ahead of weaker matches", () => {
  const picker = [{ name: "Heights", town: "Lakewood", lat: 40.09, lng: -74.2 }];
  const all = S.suggestAll(picker, [], "spruce", 8, SHULS);
  assert.equal(all[0].kind, "shul");
  assert.equal(all[0].town, "Lakewood");
  assert.equal(S.suggestAll(picker, [], "heights", 8, SHULS)[0].kind, "place");
});

test("shuls: the real list has Lakewood shuls with coordinates near Lakewood", () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "shuls.json"), "utf8")).shuls;
  assert.ok(data.length > 150);
  assert.ok(data.every((s) => Math.abs(s.lat - 40.1) < 0.2 && Math.abs(s.lng + 74.2) < 0.25));
  assert.ok(S.suggestShuls(data.map((s) => Object.assign({ aka: [] }, s)), "heichal hachassidus").length >= 1);
});

test("shuls: a neighborhood that is also a shul shows once, and BMG finds every BMG building", () => {
  const picker = [{ name: "Kol Shimshon", town: "Lakewood", lat: 40.1, lng: -74.2, shul: true },
                  { name: "BMG (Main Building, 6th St)", town: "Lakewood", lat: 40.095, lng: -74.222, shul: true, aka: ["BMG"] }];
  const shuls = [{ name: "BMG - Bais Aharon (10th St)", lat: 40.099, lng: -74.217, town: "Lakewood", address: "350 10th St", aka: ["BMG"] },
                 { name: "Kol Aryeh", lat: 40.105, lng: -74.242, town: "Lakewood", address: "521 Hope Chapel Rd", aka: [] }];
  const kol = S.suggestAll(picker, [], "kol", 8, shuls);
  assert.deepEqual(kol.map((i) => i.name + ":" + i.kind), ["Kol Shimshon:place", "Kol Aryeh:shul"]);
  assert.equal(kol[0].shul, true);
  const bmg = S.suggestAll(picker, [], "bmg", 8, shuls).map((i) => i.name);
  assert.ok(bmg.includes("BMG - Bais Aharon (10th St)") && bmg.includes("BMG (Main Building, 6th St)"));
});

test("suggestions: another spelling of a place ('BMG', 'Yeshiva') finds it even when its own name does not match", () => {
  const picker = [{ name: "Bais Shalom", town: "Lakewood", lat: 40.099, lng: -74.217, aka: ["BMG"], shul: true }];
  assert.equal(S.suggestAll(picker, [], "bmg", 8, [])[0].name, "Bais Shalom");
});

test("shuls: a whole-word match comes before a longer word that merely starts the same", () => {
  const shuls = [{ name: "Kollel Ner Avrohom", lat: 40.1, lng: -74.2, town: "Lakewood", address: "", aka: [] },
                 { name: "Kol Aryeh", lat: 40.1, lng: -74.2, town: "Lakewood", address: "", aka: [] }];
  assert.equal(S.suggestShuls(shuls, "kol")[0].name, "Kol Aryeh");
});

// ---- the page map -------------------------------------------------------------
test("map: pins are grouped by spot, with short prices and an honest circle size", () => {
  const a = L({ id: "a", lat: 40.1, lng: -74.2, rent: 1800 }), b = L({ id: "b", lat: 40.1, lng: -74.2, rent: 950 });
  const c = L({ id: "c", lat: 40.11, lng: -74.21, rent: null, rent_display: "Call to discuss" }), d = L({ id: "d", rent: 700 });
  const g = S.groupByPoint([a, b, c, d]);                  // d has no point
  assert.equal(g.length, 2);
  assert.deepEqual(g[0].rows.map((x) => x.id), ["a", "b"]);
  assert.equal(S.rentLabel(a), "$1.8k");
  assert.equal(S.rentLabel(b), "$950");
  assert.equal(S.rentLabel(c), "Call");
  assert.equal(S.rentLabel(L({ rent: null, rent_display: "$450/week" })), "$450/wk");
  assert.equal(S.uncertaintyMiles(L({ geo: "place" })), 0.15);
  assert.equal(S.uncertaintyMiles(L({ geo: "town" })), 1);
  assert.ok(S.uncertaintyMiles(L({ geo: "place", geo_spread: 0.8 })) >= 0.5);   // two places averaged: somewhere between
});

test("search: typing just 'shul' tells the visitor to type a shul's name", () => {
  const shuls = [{ name: "Spruce Street Shul", lat: 40.08, lng: -74.2, town: "Lakewood", address: "", aka: [] }];
  for (const w of ["shul", "synagogue", "minyan", "bais medrash"]) {
    const all = S.suggestAll([], [], w, 8, shuls);
    assert.equal(all[0].kind, "hint", w);
  }
  assert.notEqual(S.suggestAll([], [], "spruce", 8, shuls)[0].kind, "hint");
});

test("hasPrice: a listing shows a price when it has a monthly or weekly rent", () => {
  assert.equal(S.hasPrice(L({ rent: 1800 })), true);
  assert.equal(S.hasPrice(L({ rent: null, rent_display: "$450/week" })), true);
  assert.equal(S.hasPrice(L({ rent: null, rent_display: "Call to discuss" })), false);
});

test("map: every shul in shuls.json is a marker on the page, with a town", () => {
  const pins = data.shulpins || [];
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, "shuls.json"), "utf8")).shuls.filter((s) => !s.hide);
  assert.equal(pins.length, file.length);
  assert.ok(pins.length > 200);
  assert.ok(pins.every((p) => typeof p[1] === "number" && typeof p[2] === "number" && p[3]));
});

// ---- typing a place is a location search --------------------------------------

test("placeIntent: a place, shul or street typed in the box means 'near it'; ordinary words stay keywords", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const of = (q) => { const r = S.placeIntent(q, data.picker, streets, shuls, data.preferred); return r ? r.item.name + (r.rest ? " +" + r.rest : "") : null; };
  assert.equal(of("raintree"), "Raintree");
  assert.equal(of("Raintree "), "Raintree");
  assert.equal(of("bmg"), "BMG");                               // owner: BMG alone = the campus between 6th and 7th
  assert.equal(of("kol aryeh"), "Kol Aryeh");
  assert.equal(of("beis aharon"), "Beis Aharon");
  assert.equal(of("spruce st"), "Spruce Street");
  assert.equal(of("raintree pool"), "Raintree +pool");          // a place plus a keyword
  assert.equal(of("furnished raintree"), "Raintree +furnished");
  assert.match(of("clover & ocean"), /Clover/);                 // an intersection
  assert.equal(of("yeshiva"), "BMG");                           // owner: "yeshiva" means BMG
  assert.equal(of("forest"), "Forest Avenue");                  // owner: the street people mean by "forest"
  assert.equal(of("birch"), "Birch Street");                    // ... and by "birch" (Lakewood, at Williams)
  assert.equal(of("forest ave"), "Forest Avenue");              // more words single the street out
  // typos of a place are that place (owner, 2026-11-24): "foreset" is Forest Avenue, not Sterling Forest
  for (const w of ["foreset", "forset", "forrest"]) assert.equal(of(w), "Forest Avenue", w);
  assert.equal(of("spruse street"), "Spruce Street");
  assert.equal(of("kol aryh"), "Kol Aryeh");
  assert.equal(of("raintrea"), "Raintree");
  assert.equal(of("jak"), "Jackson");
  assert.equal(of("sterling forest"), "Sterling Forest");       // if you meant Sterling Forest you type Sterling first
  for (const w of ["pool", "boy", "basement", "furnishd", "basment", "poool", "55+", "shul", "ra", "zzzzqq", "qwertyu"]) assert.equal(of(w), null, w);   // keywords (and typos of keywords)
});

test("suggestions: 'yeshiva' gives exactly the 'bmg' list, the 6th-7th St campus first; forest/birch put the usual street first", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const names = (q) => S.suggestAll(data.picker, streets, q, 8, shuls, data.preferred).map((i) => i.name);
  assert.deepEqual(names("yeshiva"), names("bmg"));
  assert.equal(names("yeshiva")[0], "BMG");
  for (const n of ["Beis Shalom", "Beis Aharon", "Forest Beis Medrash", "Princeton Beis Medrash"]) assert.ok(names("yeshiva").includes(n), n);
  const forest = S.suggestAll(data.picker, streets, "forest", 8, shuls, data.preferred);
  assert.equal(forest[0].name, "Forest Avenue");
  assert.equal(S.suggestAll(data.picker, streets, "foreset", 8, shuls, data.preferred)[0].name, "Forest Avenue");   // a typo, still first
  assert.equal(forest[0].town, "Lakewood");
  assert.ok(forest.slice(1).every((i) => i.name !== "Forest Avenue" || i.town !== "Lakewood"));   // not listed twice
  const birch = S.suggestAll(data.picker, streets, "birch", 8, shuls, data.preferred);
  assert.equal(birch[0].name + " " + birch[0].town, "Birch Street Lakewood");
});



test("searchAll: a keyword puts the matching listings first and keeps every other listing below them", () => {
  const rows = S.enrich([
    L({ id: "a", location: "Raintree", comments: "Has a pool and a big yard." }),
    L({ id: "b", location: "Albert", comments: "Quiet street." }),
    L({ id: "c", location: "Pawnee", comments: "Pool access in the community.", rent: 1500 }),
    L({ id: "d", location: "Marc Drive", type: "Room", comments: "Furnished room." }),
  ]);
  const st = S.defaultState();
  st.q = "pool";
  let r = S.searchAll(rows, st);
  assert.deepEqual(r.matches.map((x) => x.id), ["a", "c"]);
  assert.deepEqual(r.others.map((x) => x.id), ["b", "d"]);
  assert.ok(r.matches.every((x) => x._kw === true) && r.others.every((x) => x._kw === false));
  // the other filters are still strict: a type filter removes listings from both groups
  st.types = new Set(["Apartment"]);
  r = S.searchAll(rows, st);
  assert.deepEqual(r.others.map((x) => x.id), ["b"]);
  // each group follows the sort
  st.types = new Set(); st.sort = "price-asc";
  r = S.searchAll(rows, st);
  assert.deepEqual(r.matches.map((x) => x.id), ["c", "a"]);
  // no words: everything is a match
  st.q = "";
  r = S.searchAll(rows, st);
  assert.equal(r.matches.length, 4);
  assert.equal(r.others.length, 0);
  // words nobody uses: no matches, but the whole list is still there
  st.q = "zzzzz";
  r = S.searchAll(rows, st);
  assert.equal(r.matches.length, 0);
  assert.equal(r.others.length, 4);
});

test("uncertaintyMiles: a town-only listing is as wide as the Jewish area of that town (0.5 to 1.5 mi)", () => {
  assert.equal(S.uncertaintyMiles(L({ geo: "town", geo_area_miles: 0.4 })), 0.5);
  assert.equal(S.uncertaintyMiles(L({ geo: "town", geo_area_miles: 2.5 })), 1.5);
  assert.equal(S.uncertaintyMiles(L({ geo: "town", geo_area_miles: 1.1 })), 1.1);
  assert.equal(S.uncertaintyMiles(L({ geo: "town" })), 1);
});

test("suggestions: a typed word does not match the middle of another word ('pool' is not Liverpool)", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const names = S.suggestAll(data.picker, streets, "pool", 8, [], data.preferred).map((i) => i.name);
  assert.ok(!names.some((n) => /liverpool/i.test(n)), names.join(", "));
  assert.ok(S.relatedWords("pool").includes("swimming pool"));      // the page offers these as keyword suggestions
});

test("browse list: a neighborhood written with its town ('New Prospect Jackson') is still listed", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const of = (n) => { const it = S.placeForName(n, data.picker, streets, shuls, data.preferred); return it && it.name; };
  assert.equal(of("New Prospect Jackson"), "New Prospect");
  assert.equal(of("Lutzk near Westgate"), "Lutzk");                      // "A near B" is listed under A (Dec. 23, 2026 list)
  assert.equal(of("Brookwood 4 Jackson"), "Brookwood 4");
  assert.equal(of("Harmony Hills Jackson"), "Harmony Hills");
  assert.equal(of("Mackenzie Area Toms River"), "Mackenzie");
  assert.equal(of("Jackson"), "Jackson");                       // a town on its own is not stripped away
  assert.equal(of("55+Community"), "55+ Communities");   // the one 55+ row (owner)
  assert.equal(of("Prime Jackson"), null);                      // owner: never its own row (listed under Jackson)
});

test("browse list: owner's neighborhoods (Chestnut, Locust, Chateau, Jackson 21, Oak Meadows, The Vineyards)", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const of = (n) => { const it = S.placeForName(n, data.picker, streets, shuls, data.preferred); return it && it.kind + ":" + it.name; };
  for (const [name, want] of [["Chestnut", "Chestnut"], ["Off Chestnut", "Chestnut"], ["Locust", "Locust"], ["Off Locust St.", "Locust"],
                              ["Near Chateau", "Chateau Park"], ["Club at Jackson 21", "Jackson 21"], ["Club 21 Jackson", "Jackson 21"],
                              ["Oak Meadows", "Oak Meadows"], ["The Vineyards", "The Vineyards"], ["Chestnut Acres", "Chestnut Acres"],
                              ["Locust Grove", "Locust Grove"]]) assert.equal(of(name), "place:" + want, name);
});

// ---- one grouping for the neighbourhood lists, and shared areas ----------------
test("lists: a listing in a shared area counts under each of its neighbourhoods, once", () => {
  const resolve = (n) => ({ "albert run": { kind: "place", name: "Albert Run" }, sims: { kind: "place", name: "Sims" },
    albert: { kind: "place", name: "Albert" }, "off locust st.": { kind: "place", name: "Locust" }, locust: { kind: "place", name: "Locust" },
    "marc drive": { kind: "street", name: "Marc Drive" } })[n.toLowerCase()] || null;
  const rows = [L({ id: "a", location: "Albert Run / Sims", areas: ["Albert Run", "Sims", "Albert"] }), L({ id: "b", location: "Albert Area" }),
                L({ id: "c", location: "Off Locust St." }), L({ id: "d", location: "Marc Drive" })];
  const g = S.placeGroups(rows, resolve);
  assert.deepEqual(g.nb.map((x) => x.name + " " + x.n), ["Albert 2", "Albert Run 1", "Locust 1", "Sims 1"]);
  assert.deepEqual(g.st.map((x) => x.name + " " + x.n), ["Marc Drive 1"]);
});

test("search: a listing in a shared area is 'right here' for each of its neighbourhoods", () => {
  const here = L({ id: "a", lat: 40.069, lng: -74.197, areas: ["Albert Run", "Sims", "Albert"] });
  const near = L({ id: "b", lat: 40.064, lng: -74.199 });
  const st = S.defaultState();
  st.origin = { lat: 40.064, lng: -74.199, name: "Albert" }; st.sort = "distance";
  S.search([near, here], st);
  assert.equal(here._dist, 0);
  st.origin = { lat: 40.064, lng: -74.199, name: "Raintree" };
  S.search([near, here], st);
  assert.ok(here._dist > 0.2);
});

test("real data: Sims, Albert Run and Albert all include the Radiant Hill listing, if it is still listed", () => {
  const data = pagePayload();
  const x = data.listings.find((l) => /^albert run|^sims/i.test(l.location));
  if (!x) return;                                                 // weekly list moved on
  assert.deepEqual(x.areas.slice().sort(), ["Albert", "Albert Run", "Sims"]);
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const g = S.placeGroups(data.listings, (n) => S.placeForName(n, data.picker, streets, shuls, data.preferred));
  for (const name of ["Albert", "Albert Run", "Sims"]) assert.ok(g.nb.find((e) => e.name === name).ids[x.id], name);
});

// ---- Table view: click a column header to sort --------------------------------
test("sortRows: every table column sorts both ways, listings without the value stay last", () => {
  const rows = () => S.enrich([
    L({ id: "a", location: "Westgate", type: "House", rent: 3000, bedrooms_num: 4, baths: "2½" }),
    L({ id: "b", location: "13th & Princeton", type: "Apartment", rent: null, rent_display: "Call to discuss", bedrooms_num: 2, baths: "" }),
    L({ id: "c", location: "5th & Lexington", type: "Room", rent: 900, bedrooms_num: 1, baths: "1" }),
  ]);
  const ids = (mode) => S.sortRows(rows(), mode).map((x) => x.id).join("");
  assert.equal(ids("price-asc"), "cab");
  assert.equal(ids("price-desc"), "acb");               // no rent: still last
  assert.equal(ids("beds-desc"), "abc");
  assert.equal(ids("beds-asc"), "cba");
  assert.equal(ids("baths-desc"), "acb");               // no bath count: last
  assert.equal(ids("baths-asc"), "cab");
  assert.equal(ids("loc"), "cba");                      // numbers count as numbers: 5th before 13th
  assert.equal(ids("loc-desc"), "abc");
  assert.equal(ids("type-apartment"), "bac");          // apartments on top, then House, Room ...
  assert.equal(ids("type-house"), "acb");               // houses on top, then Room, Townhouse, wrapping to Apartment
  assert.equal(ids("type-room"), "cba");
  assert.equal(ids("default"), "abc");
});

test("nextColumnSort: first click is the useful direction, then reverse, then back to normal", () => {
  assert.equal(S.nextColumnSort("price", "default", false), "price-asc");
  assert.equal(S.nextColumnSort("price", "price-asc", false), "price-desc");
  assert.equal(S.nextColumnSort("price", "price-desc", false), "default");
  assert.equal(S.nextColumnSort("price", "price-desc", true), "distance");   // with a "Near" place, back to nearest first
  assert.equal(S.nextColumnSort("beds", "default", false), "beds-desc");
  assert.equal(S.nextColumnSort("beds", "price-asc", false), "beds-desc");
  assert.equal(S.nextColumnSort("loc", "default", false), "loc");
});

test("neighbourhood list: 'Outside Brookwd 1' counts under Brookwood 1 and description words are not neighbourhoods", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const place = S.placeForName("Outside Brookwd 1", data.picker, streets, shuls, data.preferred);
  assert.equal(place && place.name, "Brookwood 1");
  assert.ok(!(data.neighborhoods || []).some((n) => /KITCHENETTE/.test(n.name)));
});

test("type column: each click puts the next of the four types on top, then back to normal", () => {
  let mode = "default";
  const seen = [];
  for (let i = 0; i < 5; i++) { mode = S.nextColumnSort("type", mode, false); seen.push(mode); }
  assert.deepEqual(seen, ["type-apartment", "type-house", "type-room", "type-townhouse", "default"]);
  const rows = S.enrich([L({ id: "1", type: "Other" }), L({ id: "2", type: "Townhouse / Attached" }), L({ id: "3", type: "Apartment" }),
    L({ id: "4", type: "Room" }), L({ id: "5", type: "House" })]);
  assert.equal(S.sortRows(rows, "type-townhouse").map((x) => x.id).join(""), "23541");   // "Other" always last
});

test("newest first: the default order follows the issue number in each ad's code, and this week's ads are marked new", () => {
  assert.equal(S.issueNumber({ id: "11TT78_1057:7" }), 1057);
  assert.equal(S.issueNumber({ id: "A998_718:3" }), 718);
  assert.equal(S.issueNumber({ id: "p3r21" }), null);
  const rows = S.enrich([L({ id: "a_1036:1" }), L({ id: "p3r21" }), L({ id: "b_1057:1" }), L({ id: "c_1057:2" }), L({ id: "d_1056:4" }),
    L({ id: "e_1057:3" }), L({ id: "f_9999:1" })]);
  assert.deepEqual(rows.filter((x) => x._new).map((x) => x.id), ["b_1057:1", "c_1057:2", "e_1057:3", "f_9999:1"]);
  assert.equal(S.newestIssue(rows), 1057);              // one stray high number does not become "this week"
  const order = S.sortRows(rows.filter((x) => x.id !== "f_9999:1"), "default").map((x) => x.id);
  assert.deepEqual(order, ["b_1057:1", "c_1057:2", "e_1057:3", "d_1056:4", "a_1036:1", "p3r21"]);   // no code number: last
});

test("newest first on this week's list: about a batch of new ads, all at the top", () => {
  const rows = S.enrich(pagePayload().listings);
  const fresh = rows.filter((x) => x._new).length;
  assert.ok(fresh >= 3 && fresh < rows.length / 2, String(fresh));
  const sorted = S.sortRows(rows.slice(), "default");
  assert.ok(sorted.slice(0, fresh).every((x) => x._new));
});

// The codes of the Dec. 16, 2026 list's last three batches, as printed. Batch 1061 opens with three ads that still carry
// last week's issue (1180). They are renewals: each was in the Dec. 9 list word for word under an older code
// (1AA002_726:6, 1AA009_740:12, 9TT46_665:13), so on Dec. 16 they are not new.
const RENEWED = ["1AA180_1061:1", "1AA180_1061:3", "11TT80_1061:4"];
const DEC16 = {
  1060: ["U1AA180_1060:15", "U1AA180_1060:19", "1AA180_1060:4", "11A80_1060:11", "1A180_1060:7", "1A180_1060:8", "U11TT80_1060:13", "U11TT80_1060:16",
         "U11TT80_1060:17", "U1HH180_1060:18", "1HH180_1060:1", "1HH180_1060:2", "11TT80_1060:3", "1HH180_1060:6"],
  1061: ["1AA180_1061:1", "1AA180_1061:3", "11TT80_1061:4", "11TT81_1061:7", "1HH181_1061:8", "1H181_1061:5", "1H181_1061:6", "11A81_1061:14",
         "1AA181_1061:9", "11AA81_1061:10", "11AA81_1061:11", "11A81_1061:12", "11AA81_1061:13"],
  1062: ["UHH1181_1062:1", "UHH1181_1062:2", "UHH1181_1062:4", "UHH1181_1062:7", "U11TT81_1062:10", "U11TT81_1062:12", "U1HH181_1062:15",
         "URR1181_1062:3", "UH1181_1062:6", "U1A181_1062:11", "U1AA181_1062:13", "U1AA181_1062:14", "U1AA181_1062:5"]
};
const OLDER = ["1HH178_1058:2", "11HH79_1058:18", "U1AA179_1059:5", "U1AA179_1059:9", "1HH074_858:4", "1A070_848:15", "1R172_1049:4", "p2r18"];
const dec16 = (more) => S.enrich(OLDER.concat(DEC16[1060], DEC16[1061], DEC16[1062], more || []).map((id) => L({ id })));
const newIds = (rows) => rows.filter((x) => x._new).map((x) => x.id);

test("new this week: the issue is the digits before the underscore, the batch the number before the colon", () => {
  assert.equal(S.paperIssue({ id: "11TT81_1061:7" }), 1181);
  assert.equal(S.paperIssue({ id: "U1AA181_1062:13" }), 1181);
  assert.equal(S.paperIssue({ id: "UHH1181_1062:1" }), 1181);
  assert.equal(S.paperIssue({ id: "1AA180_1061:3" }), 1180);
  assert.equal(S.paperIssue({ id: "1A070_848:15" }), 1070);
  assert.equal(S.paperIssue({ id: "AA943_663:9" }), 943);                                    // an ad that has run for years
  for (const id of ["p2r18", "RCF916:9", "", undefined, "a_1057:1", "1AA1811234_1062:1"]) assert.equal(S.paperIssue({ id }), null, String(id));
  assert.equal(S.issueNumber({ id: "U1AA181_1062:13" }), 1062);
});

test("new this week: every ad of the newest issue, in each batch that holds them (Dec. 16: both batches, not only the last)", () => {
  const rows = dec16();
  assert.deepEqual(S.newBatches(rows), { 1061: true, 1062: true });
  const fresh = DEC16[1061].concat(DEC16[1062]).filter((id) => !RENEWED.includes(id));
  assert.deepEqual(newIds(rows).sort(), fresh.slice().sort());                          // 23 here; the rule before marked the 13 of batch 1062
  assert.equal(fresh.length, 23);
  for (const id of RENEWED) assert.ok(!rows.find((x) => x.id === id)._new, id + ": last week's issue in this week's batch is a renewed ad");
  assert.ok(!rows.find((x) => x.id === "1HH180_1060:6")._new, "last week's batch");
  const order = S.sortRows(rows.slice(), "default").map((x) => S.issueNumber(x));
  assert.deepEqual(order.slice(0, 26), Array(13).fill(1062).concat(Array(13).fill(1061)));      // newest first goes by batch
  assert.equal(order[order.length - 1], null);                                                    // no code: last
});

test("new this week: one misread code never makes an old batch new, or a new issue", () => {
  // an ad of the newest issue whose batch number came out garbled (771), and the real old ads of that batch
  let rows = dec16(["U1AA181_771:4", "1A070_771:2", "1A070_771:9"]);
  assert.deepEqual(S.newBatches(rows), { 1061: true, 1062: true });
  assert.deepEqual(newIds(rows).filter((id) => /_771:/.test(id)), []);
  // one code that reads as a far higher issue is not "the newest issue": three ads must share it
  rows = dec16(["U1AA999_1062:20", "U1AA999_640:1"]);
  assert.deepEqual(S.newBatches(rows), { 1061: true, 1062: true });
  assert.ok(!rows.find((x) => x.id === "U1AA999_640:1")._new);
  // ... and it takes no tag away: the week's 23 new ads keep theirs, and the garbled one has the tag its batch gives it
  assert.deepEqual(newIds(rows).sort(), DEC16[1061].concat(DEC16[1062], ["U1AA999_1062:20"]).filter((id) => !RENEWED.includes(id)).sort());
  assert.equal(newIds(dec16(["11TT82_1062:30"])).length, 24);                           // read as next week's issue: the same
  // next week: three ads of issue 1182 in a new batch are the new ones, and last week's batches are not
  rows = dec16(["11AA82_1063:10", "1A182_1063:1", "11TT82_1063:2", "11AA81_1061:15"]);
  assert.deepEqual(S.newBatches(rows), { 1063: true });
  assert.deepEqual(newIds(rows).sort(), ["11AA82_1063:10", "11TT82_1063:2", "1A182_1063:1"]);
});

test("new this week: what the build says goes before the code's own answer", () => {
  const rows = S.enrich(DEC16[1062].concat(OLDER).map((id) => L({ id, new_this_week: id === "p2r18" })));
  assert.deepEqual(newIds(rows), ["p2r18"]);
});

test("listed since: in an opened table row, on a card and in a phone's map pop-up, and nothing for an ad without a date", () => {
  assert.equal(S.listedSince({ listed_since: "Dec. 9, 2026" }), "Listed since Dec. 9, 2026");
  assert.equal(S.listedSince({}), "");
  assert.equal((templateHtml.match(/sinceLine\(x\)/g) || []).length, 3);          // its definition, the cards, the table
  const rows = onePinAndAnother().map((x, i) => (i ? x : Object.assign({}, x, { listed_since: "Sept.\u2013Oct. 2026" })));
  const page = mapOf(true, rows);
  page.pin(AT).tap();
  page.tapRow("a");
  assert.match(page.popup().html, /Listed since Sept\.\u2013Oct\. 2026/);
  assertOurMarkup(page.popup().html);
  page.tapRow("b");
  assert.doesNotMatch(page.popup().html, /Listed since/);
  page.showTable();                                                              // opens the row last picked on the map
  assert.doesNotMatch(page.el("tablewrap").innerHTML, /Listed since/);
});

test("listed since: the Table's opened row says it", () => {
  const rows = onePinAndAnother().map((x) => Object.assign({}, x, { listed_since: "2024 or earlier" }));
  const page = mapOf(true, rows);
  page.pin(AT).tap();
  page.tapRow("a");
  page.showTable();
  assert.equal((page.el("tablewrap").innerHTML.match(/Listed since 2024 or earlier/g) || []).length, 1);
});

// ---- anonymous visit and call-tap counts ---------------------------------------
test("counting: only the public site, never a device switched off with #nocount", () => {
  assert.equal(S.countsHere("lakewoodnjrentals.com", null), true);
  assert.equal(S.countsHere("www.lakewoodnjrentals.com", null), true);
  assert.equal(S.countsHere("lakewoodnjrentals.com", "t"), false);                         // this device opted out
  for (const host of ["localhost", "127.0.0.1", "", "claude.ai", "example.com"]) assert.equal(S.countsHere(host, null), false, host);
  assert.equal(S.countSwitch("#nocount"), "off");
  assert.equal(S.countSwitch("#count"), "on");
  assert.equal(S.countSwitch("#something"), null);
  assert.equal(S.dayOf(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  assert.equal(S.visitKind(null, "2026-12-11"), "new");
  assert.equal(S.visitKind("2026-12-11", "2026-12-11"), "new");        // a reload the same day is the same new visitor
  assert.equal(S.visitKind("2026-12-10", "2026-12-11"), "returning");
});

test("counting: a call tap is filed under the area, never a phone number or a street address", () => {
  assert.equal(S.callArea(L({ location: "Raintree", phones: ["732-555-0101"] })), "Raintree");
  assert.equal(S.callArea(L({ location: "13th & Princeton" })), "13th & Princeton");
  assert.equal(S.callArea(L({ location: "957 W. County Ln." })), "street address");
  assert.equal(S.callArea(L({ location: "22 Enclave Blvd.", geo_neighborhood: "enclave" })), "enclave");
  assert.equal(S.callArea(L({ location: "" })), "unknown");
  assert.doesNotMatch(S.callArea(L({ location: "Raintree", phones: ["732-555-0101"] })), /555/);
});

test("counting: the page loads the counter only through countsHere, pinned with an integrity hash, and sends no number", () => {
  assert.match(templateHtml, /if \(code && LakewoodSearch\.countsHere\(location\.hostname, flag\(\)\)\)/);
  assert.match(templateHtml, /gc\.zgo\.at\/count\.v5\.js/);
  assert.match(templateHtml, /sc\.integrity = "sha384-/);
  const call = templateHtml.slice(templateHtml.indexOf("window.goatcounter.count({"), templateHtml.indexOf("event: true });") + 20);
  assert.match(call, /data-area/);
  assert.doesNotMatch(call, /href|phone/i);
});

test("counting: the map being opened is counted once per visit, as phone or computer, and nothing else is sent", () => {
  const ensure = templateHtml.slice(templateHtml.indexOf("function ensureMap()"), templateHtml.indexOf("function openMap()"));
  assert.match(ensure, /if \(MAP \|\| !MAPPED\) return;/);                  // built once, so counted once
  assert.match(ensure, /countEvent\("map: " \+ \(isPhone\(\) \? "phone" : "computer"\), "Map opened"\)/);
  // every event the page can send besides the call tap: a new one needs the owner's OK
  const sent = [...templateHtml.matchAll(/countEvent\("([^"]*)" \+ ([^;]*), "([^"]+)"\)/g)].map((m) => m[1] + "|" + m[3]);
  assert.deepEqual(sent.sort(), ["map: |Map opened", "picked bedrooms: |Choice", "picked neighborhood: |Choice",
    "picked type: |Choice", "visitor: |Visitor"]);
  assert.equal(templateHtml.split("countEvent(").length - 1, sent.length);
  const helper = templateHtml.slice(templateHtml.indexOf("countEvent = function (path, title)"), templateHtml.indexOf("// ---- filtering ----"));
  assert.match(helper, /if \(flag\(\) === "t"\) return;/);                    // a device that opted out sends nothing
  assert.match(helper, /window\.goatcounter\.count\(\{ path: path, title: title, event: true \}\)/);
});

test("counting: choices send only our own names, and typing alone sends nothing", () => {
  const pick = templateHtml.slice(templateHtml.indexOf("function pickPlace(pl)"), templateHtml.indexOf("function setOrigin("));
  assert.match(pick, /if \(pl\.kind === "place"\) countEvent\("picked neighborhood: " \+ pl\.name, "Choice"\)/);
  const typing = templateHtml.slice(templateHtml.indexOf("function setPreview("), templateHtml.indexOf('q.addEventListener("keydown"'));
  assert.doesNotMatch(typing, /countEvent/);                                  // sorting as you type is not a pick
  assert.doesNotMatch(templateHtml, /countEvent\([^;]*q\.value/);
});

// ---- owner, 2026-11-26: abbreviations, areas that are also streets, 55+, addresses, nothing left out ----
const pageLists = (rows) => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets), shuls = S.decodeShuls(data);
  const listings = S.enrich((rows || data.listings).map((x) => Object.assign({}, x)));
  const g = S.listGroups(data, listings, streets, shuls);
  const ids = (list, name) => Object.keys((g[list].find((e) => e.name === name) || { ids: {} }).ids);
  return { data, streets, shuls, listings, g, ids };
};

test("abbreviations: Rd, Ct, Ln, Rt and County Ln are read as the street words, typed or in the list", () => {
  const { data, streets, shuls } = pageLists();
  const sorts = (q) => { const r = S.placeIntent(q, data.picker, streets, shuls, data.preferred); return r && r.item.name; };
  for (const [typed, want] of [["medina rd", "Medina Road"], ["rose ct", "Rose Court"], ["shady ln", "Shady Lane"], ["rt 9", "Route 9"],
                               ["Rt.70", "Route 70"], ["county ln", "County Line Road"], ["jackson pines rd", "Jackson Pines Road"]]) {
    assert.equal(sorts(typed), want, typed);
  }
  assert.equal(S.placeForName("Spruce St.Area", data.picker, streets, shuls, data.preferred).name, "Spruce Street");
});

test("lists: Medina Road and Ridge are in both the Neighborhood and the Street list", () => {
  const rows = [L({ id: "m", location: "Medina Rd." }), L({ id: "r", location: "Ridge Area" }), L({ id: "h", location: "Heart of Ridge" }),
                L({ id: "s", location: "Shady Ln." })];
  const { ids, g } = pageLists(rows);
  assert.deepEqual(ids("nb", "Medina Road"), ["m"]);
  assert.deepEqual(ids("st", "Medina Road"), ["m"]);
  assert.deepEqual(ids("nb", "Ridge").sort(), ["h", "r"]);
  assert.deepEqual(ids("st", "Ridge Avenue").sort(), ["h", "r"]);
  assert.ok(!g.nb.some((e) => /heart of ridge|shady/i.test(e.name)));        // an ordinary street is not an area
});

test("lists: 55+ is one row (Fairways, Enclave and a vague '55+Community'), not a typed suggestion", () => {
  const { data, streets, shuls, listings, ids } = pageLists();
  const row = "55+ Communities";
  const expected = listings.filter((x) => /fairways|enclave|55\+/i.test(x.location)).map((x) => x.id).sort();
  assert.deepEqual(ids("nb", row).sort(), expected);
  for (const q of ["55", "55+", "fairways", "enclave"]) {
    assert.ok(!S.suggestAll(data.picker, streets, q, 8, shuls, data.preferred).some((i) => i.name === row), q);
  }
});

test("'Fairways' is the neighbourhood, typed and in the lists, not Fairways Boulevard", () => {
  const { data, streets, shuls, listings, g, ids } = pageLists();
  const hood = "The Fairways at Lake Ridge (55+)";
  assert.equal(S.placeIntent("fairways", data.picker, streets, shuls, data.preferred).item.name, hood);
  for (const x of listings.filter((l) => l.location === "Fairways")) assert.ok(ids("nb", hood).includes(x.id));
  assert.ok(!g.st.some((e) => e.name === "Fairways Boulevard"));
  assert.ok(S.suggestAll(data.picker, streets, "fairways boulevard", 8, shuls, data.preferred).some((i) => i.name === "Fairways Boulevard"));
});

test("lists: Prime Jackson is under Jackson, an address under its neighbourhood, and no sample listing is left out", () => {
  const { listings, g, ids } = pageLists();
  for (const x of listings.filter((l) => /^prime jackson/i.test(l.location))) assert.ok(ids("nb", "Jackson").includes(x.id));
  assert.ok(!g.nb.concat(g.st).some((e) => /prime|^\d+ \w+ (blvd|ave|ln)/i.test(e.name)));
  assert.deepEqual(S.unlisted(listings, g).map((x) => x.location), []);
});

test("lists: only places with a current listing, and a listing counts under every place it names", () => {
  const rows = [L({ id: "r", location: "Ridge / Negba St." }), L({ id: "m", location: "Central / Monterey" }),
                L({ id: "t", location: "Whitewater Ct. / Toms River" })];
  const { ids, g } = pageLists(rows);
  assert.deepEqual(ids("nb", "Ridge"), ["r"]);
  assert.deepEqual(ids("st", "Negba Street"), ["r"]);
  assert.deepEqual(ids("nb", "Monterey"), ["m"]);
  assert.ok(g.nb.concat(g.st).every((e) => e.n > 0));
  assert.ok(!g.nb.concat(g.st).some((e) => e.name === "Toms River"));     // a town after the name is not a second place
  assert.deepEqual(S.namedPlaces("Jackson, Dunhill Rd."), ["Jackson", "Dunhill Rd."]);
});

test("typing still finds a saved place that has no listing", () => {
  const { data, streets, shuls, g } = pageLists([L({ id: "a", location: "Raintree" })]);
  assert.ok(!g.nb.some((e) => e.name === "Bent Hook"));
  for (const q of ["bent hook", "emerald hills", "the concord"]) {
    const r = S.placeIntent(q, data.picker, streets, shuls, data.preferred);
    assert.ok(r && r.item.name.toLowerCase().includes(q.replace("the ", "")), q);
  }
});

test("a street word with a usual street is offered once, even when the street is also a saved place", () => {
  const { data, streets, shuls } = pageLists();
  for (const [q, want] of [["forest", "Forest Avenue"], ["birch", "Birch Street"], ["laurel", "Laurel Avenue"]]) {
    const items = S.suggestAll(data.picker, streets, q, 8, shuls, data.preferred);
    assert.equal(items[0].name, want);
    assert.equal(items.filter((i) => i.name === want && (i.town || "Lakewood") === "Lakewood").length, 1, q);
  }
});

test("titles: a listing is grouped by what the PDF printed, so the lists do not depend on the standard title", () => {
  const rows = [L({ id: "c", location: "Central Avenue & Monterey Circle, Lakewood", location_printed: "Central / Monterey" }),
                L({ id: "m", location: "Medina Road, Lakewood", location_printed: "Medina Rd." }),
                L({ id: "t", location: "3rd Avenue, Pine Lake Park, Manchester", location_printed: "Pine Lake Park, Manchester", areas: ["3rd Avenue"] })];
  const { ids, listings, g } = pageLists(rows);
  assert.deepEqual(S.unlisted(listings, g).map((x) => x.id), []);
  assert.deepEqual(ids("st", "Medina Road"), ["m"]);
  assert.ok(ids("nb", "Pine Lake Park").includes("t"));
  assert.ok(Object.keys(g).length === 2);
  assert.ok(g.st.concat(g.nb).some((e) => Object.keys(e.ids).includes("c")));
});

test("rent suffixes still read /wk and /mo (the slash is only escaped in the source)", () => {
  assert.equal(S.PER_WEEK, "/wk");
  assert.equal(S.PER_MONTH, "/mo");
  assert.equal(S.rentLabel(L({ rent: null, rent_display: "$450/week" })), "$450/wk");
});

// ---- the visitor's own notes and stars (owner, 2026-12-09): kept in the browser, never sent anywhere ----
const AD = (over) => L(Object.assign({ id: "1A151_1008:9", location: "Ridge Avenue, Lakewood", location_printed: "Ridge Ave.", phones: ["732-555-0101"] }, over));
const LIST = "Wednesday, Dec. 9, 2026";

test("notes: a note is filed under the ad's printed code; an ad without a readable code under its phone and location", () => {
  assert.equal(S.noteKey(AD()), "1A151_1008:9");
  assert.equal(S.noteKey(AD({ id: "RCF916:9" })), "RCF916:9");
  assert.equal(S.noteKey(AD({ id: "p2r27" })), "ph:7325550101|ridge ave.");
  assert.equal(S.noteKey(AD({ id: "p9r3" })), S.noteKey(AD({ id: "p2r27" })));          // the made-up id changes weekly, the key does not
});

test("notes: writing, starring and clearing; an entry with no text and no star is removed", () => {
  const store = S.parseNotes(null), x = AD();
  assert.equal(S.noteFor(store, x), null);
  S.setNote(store, x, { note: "called Tues, no answer" }, LIST, 5);
  assert.deepEqual(S.noteFor(store, x), { note: "called Tues, no answer", star: false, t: 5,
    seen: { location: "Ridge Avenue, Lakewood", printed: "ridge ave.", type: "Apartment", bedrooms: "2", baths: "1", rent: "$1,800/mo",
            phones: ["732-555-0101"], list: LIST } });
  S.setNote(store, x, { star: true }, LIST, 6);
  assert.equal(S.noteFor(store, x).note, "called Tues, no answer");                     // the star does not touch the text
  assert.equal(S.noteFor(store, x).star, true);
  S.setNote(store, x, { note: "   " }, LIST, 7);
  assert.equal(S.noteFor(store, x).star, true);                                         // still starred, so still kept
  assert.equal(S.setNote(store, x, { star: false }, LIST, 8), null);
  assert.deepEqual(store.items, {});
  assert.equal(S.setNote(store, x, { note: "x".repeat(5000) }, LIST, 9).note.length, S.NOTE_MAX);
});

test("notes: the stored text survives a round trip, and rubbish is read as no notes", () => {
  const store = S.parseNotes(null);
  S.setNote(store, AD(), { note: "nice porch", star: true }, LIST, 3);
  assert.deepEqual(S.parseNotes(JSON.stringify(store)), store);
  for (const bad of ["", "{", "null", "[1,2]", '"text"', '{"items":[1]}', '{"items":{"a":null,"b":5,"c":{"note":7},"d":{"note":"  "}}}'])
    assert.deepEqual(S.parseNotes(bad), { v: 1, items: {} }, bad);
  assert.deepEqual(S.parseNotes('{"items":{"k":{"note":"hi"}}}').items.k, { note: "hi", star: false, t: 0, seen: {} });   // an older shape
  assert.equal(Object.getPrototypeOf(S.parseNotes('{"items":{"__proto__":{"note":"x"}}}').items), Object.prototype);
});

test("notes: a code that comes round again on a different ad does not get the earlier ad's note", () => {
  const store = S.parseNotes(null);
  S.setNote(store, AD(), { note: "landlord is flexible" }, LIST, 1);
  const moved = AD({ phones: ["848-555-0199"] });                                       // new phone, same printed location: the same ad
  assert.equal(S.noteFor(store, moved).note, "landlord is flexible");
  const retitled = AD({ location: "Ridge Avenue & Brook Road, Lakewood", location_printed: "Ridge / Brook" });   // same phone
  assert.equal(S.noteFor(store, retitled).note, "landlord is flexible");
  const other = AD({ phones: ["848-555-0199"], location: "Raintree", location_printed: "Raintree" });
  assert.equal(S.noteFor(store, other), null);
  assert.deepEqual(S.goneNotes(store, [other]).map((g) => g.note), ["landlord is flexible"]);
  S.setNote(store, other, { note: "a different place" }, LIST, 2);                      // writing on the new ad keeps the old note
  assert.equal(S.noteFor(store, other).note, "a different place");
  assert.deepEqual(S.goneNotes(store, [other]).map((g) => g.note), ["landlord is flexible"]);
});

test("notes: a listing that leaves the list keeps its note as last seen, and gets it back when it returns", () => {
  const store = S.parseNotes(null), a = AD(), b = AD({ id: "2H220_1105:3", location: "Raintree", location_printed: "Raintree", rent: null, rent_display: "$450/week" });
  S.setNote(store, a, { note: "too small" }, "Wednesday, Dec. 2, 2026", 1);
  S.setNote(store, b, { star: true }, "Wednesday, Dec. 2, 2026", 2);
  assert.deepEqual(S.goneNotes(store, [a, b]), []);
  const gone = S.goneNotes(store, [a]);
  assert.deepEqual(gone.map((g) => [g.key, g.star, g.seen.rent, g.seen.list]), [["2H220_1105:3", true, "$450/wk", "Wednesday, Dec. 2, 2026"]]);
  assert.deepEqual(S.goneNotes(store, []).map((g) => g.key), ["2H220_1105:3", "1A151_1008:9"]);     // newest first
  assert.equal(S.noteFor(store, b).star, true);                                          // back on the list: the star is there again
});

test("notes: each listing is marked, what is remembered follows the current list, and the filter shows only marked listings", () => {
  const store = S.parseNotes(null), rows = S.enrich([AD(), AD({ id: "2H220_1105:3", location: "Raintree", rent: 2400 })]);
  S.setNote(store, rows[0], { note: " asked for January " }, "Wednesday, Dec. 2, 2026", 1);
  assert.equal(S.markNotes(store, rows, LIST), true);                                    // the list date moved on: write it back
  assert.equal(S.markNotes(store, rows, LIST), false);
  assert.deepEqual(rows.map((x) => [x._mine, x._note, x._star]), [[true, "asked for January", false], [false, "", false]]);
  assert.equal(S.noteFor(store, rows[0]).seen.list, LIST);
  const st = S.defaultState();
  assert.equal(S.activeFilterCount(st), 0);
  assert.equal(S.search(rows, st).length, 2);
  st.mine = true;
  assert.equal(S.activeFilterCount(st), 1);
  assert.deepEqual(S.search(rows, st).map((x) => x.id), ["1A151_1008:9"]);
});

test("notes: copying all notes gives plain text, listed ones first and the gone ones after", () => {
  const store = S.parseNotes(null), a = AD(), b = AD({ id: "2H220_1105:3", location: "Raintree", type: "House / Attached", bedrooms: "4", baths: "2½", rent: 3500, phones: ["917-555-0144"] });
  S.setNote(store, a, { note: "called Tues\nno answer", star: true }, LIST, 1);
  S.setNote(store, b, { note: "rented?" }, "Wednesday, Dec. 2, 2026", 2);
  assert.equal(S.notesText(store, [a], LIST), [
    "My notes - Lakewood NJ Area Rentals, list of Dec. 9",
    "",
    "★ Ridge Avenue, Lakewood - Apartment, 2 bd, 1 ba, $1,800/mo - 732-555-0101",
    "  called Tues",
    "  no answer",
    "",
    "No longer listed:",
    "",
    "Raintree - House, 4 bd, 2½ ba, $3,500/mo - 917-555-0144 (last on the list of Dec. 2)",
    "  rented?"].join("\n"));
});

// ---- owner, 2026-12-09: a listing listed under a place is "right here" for it, and says how ----
test("picking a place puts its own listings first: On a street, in its area, In a neighbourhood", () => {
  const rows = [
    L({ id: "street", location: "Ridge Avenue, Lakewood", location_printed: "Ridge Ave.", lat: 40.0979, lng: -74.2013 }),
    L({ id: "area", location: "Ridge Avenue Area, Lakewood", location_printed: "Ridge Area", lat: 40.0979, lng: -74.2013 }),
    L({ id: "corner", location: "Brook Road & Ridge Avenue & East 7th Street, Lakewood", location_printed: "Brook / Ridge / E.7th", lat: 40.09834, lng: -74.1895 }),
    L({ id: "between", location: "Between Ridge Avenue & Bergen Avenue, Lakewood", location_printed: "Ridge / Bergen", lat: 40.095, lng: -74.2008 }),
    L({ id: "other", location: "Dewey Avenue, Lakewood", location_printed: "Dewey Ave.", lat: 40.0985, lng: -74.2014 }),
  ];
  const { listings, g } = pageLists(rows);
  S.markListed(listings, g);
  for (const [list, name] of [["st", "Ridge Avenue"], ["nb", "Ridge"]]) {                  // the street's row and the neighbourhood's row
    const origin = Object.assign({}, g[list].find((e) => e.name === name).item);
    const out = S.search(listings, Object.assign(S.defaultState(), { origin, sort: "distance" }));
    const label = (id) => S.placeLabel(out.find((x) => x.id === id), origin.name);
    assert.equal(out[out.length - 1].id, "other", name);                  // pinned nearer than the corner, but not listed under Ridge
    assert.deepEqual(out.slice(0, 4).map((x) => x._dist), [0, 0, 0, 0], name);
    assert.equal(label("street"), "On Ridge Avenue", name);
    assert.equal(label("corner"), "On Ridge Avenue", name);               // at the junction of three streets: on Ridge Avenue
    assert.equal(label("area"), "Ridge Avenue area", name);               // the printed text says Area
    assert.equal(label("between"), "Ridge Avenue area", name);            // "Between Ridge Avenue & Bergen Avenue": in the area
    assert.equal(label("other"), "");                                     // not listed there: the plain distance label
  }
});

test("a neighbourhood listing says In <name>; a printed Area says <name> area; a corner says At", () => {
  const rows = [L({ id: "a", location: "Brook Hill", location_printed: "Brook Hill", lat: 40.1, lng: -74.19 }),
                L({ id: "b", location: "Brook Hill Area", location_printed: "Brook Hill Area", lat: 40.1, lng: -74.19 }),
                L({ id: "c", location: "Route 9 & James Street, Lakewood", location_printed: "Rt.9 / James St.", lat: 40.09, lng: -74.2 })];
  const { listings, g } = pageLists(rows);
  S.markListed(listings, g);
  const at = (id, name) => S.placeLabel(listings.find((x) => x.id === id), name);
  assert.equal(at("a", "Brook Hill"), "In Brook Hill");
  assert.equal(at("b", "Brook Hill"), "Brook Hill area");
  assert.equal(at("c", "James Street"), "On James Street");
  assert.equal(S.placeLabel(listings[0], "Ridge"), "");
});

test("'Brook' is Brook Road and 'Monmouth' is Monmouth Avenue (owner, 2026-12-09), not Brook Hill or Monmouth Views", () => {
  const { data, streets, shuls } = pageLists([]);
  const of = (n) => { const it = S.placeForName(n, data.picker, streets, shuls, data.preferred); return it && it.name; };
  assert.equal(of("Brook"), "Brook Road");
  assert.equal(of("Brook Hill"), "Brook Hill");
  assert.equal(of("Monmouth"), "Monmouth Avenue");
  assert.equal(of("Monmouth Views"), "Monmouth Views");
  const rows = [L({ id: "k", location: "Brook Road & Ridge Avenue & East 7th Street, Lakewood", location_printed: "Brook / Ridge / E.7th" }),
                L({ id: "s", location: "Squankum Road & Monmouth Avenue, Lakewood", location_printed: "Squankum / Monmouth" }),
                L({ id: "v", location: "Monmouth Views", location_printed: "Monmouth Views" })];
  const { ids } = pageLists(rows);
  assert.deepEqual(ids("nb", "Monmouth Views"), ["v"]);                  // the corner is not in Monmouth Views
  assert.deepEqual(ids("st", "Monmouth Avenue"), ["s"]);
  assert.deepEqual(ids("st", "Brook Road"), ["k"]);                      // and Brook is not Brook Hill
  assert.deepEqual(ids("nb", "Brook Hill"), []);
});
