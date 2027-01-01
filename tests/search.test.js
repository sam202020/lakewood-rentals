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
  assert.ok(!tags(rows[3]).some((t) => /choson|kallah/i.test(t)));      // a tag never says who a rental is for (owner, 2026-12-23)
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

test("template: phone rows, table call buttons and map pop-ups all file a call or text tap", () => {
  // every call link is written by one of two functions, and each puts the listing's area on it for the counter
  assert.match(templateHtml, /'<a class="' \+ cls \+ '" href="' \+ telHref\(p\) \+ '"' \+ attrs \+ ">"/);                 // contactLinks
  assert.match(templateHtml, /'<a class="' \+ cls \+ '" href="' \+ telHref\(p\) \+ '"' \+ areaAttr\(x\) \+ ' aria-label="Call '/);   // firstContact
  assert.match(templateHtml, /class="mpop__call" href="' \+ telHref\(p\) \+ '"' \+ areaAttr\(x\)/);                          // a computer's short pop-up
  for (const cls of ["prow__call", "tcall"]) assert.ok(templateHtml.includes(`firstContact(x, ct, "${cls}", `), cls);
  const uses = [...templateHtml.matchAll(/contactLinks\(([^;\n]*?), (?:14|15|0), (areaAttr\(x\)|' data-nocount="1"')(?:, own)?\)/g)].map((m) => m[2]);
  assert.equal(uses.length, 4);                                         // cards, a phone's pop-up, the table, "No longer listed"
  assert.equal([...templateHtml.matchAll(/contactLinks\(/g)].length, 5);      // those four and the function itself: no use this test does not see
  assert.equal(uses.filter((a) => a === "areaAttr(x)").length, 3);
  assert.equal(uses.filter((a) => a.includes('data-nocount="1"')).length, 1);      // a listing that has left the list is never counted
  // text links are counted too, as text taps (owner, 2026-12-31): each carries what the call link beside it does
  assert.match(templateHtml, /e\.target\.closest\('a\[href\^="tel:"\], a\[href\^="sms:"\]'\)/);
  assert.equal(count(templateHtml, `href="' + smsHref(p) + '"`), 3);              // contactLinks, firstContact, the short pop-up
  assert.equal([...templateHtml.matchAll(/data-text="1" href="' \+ smsHref\(p\) \+ '"' \+ (?:areaAttr\(x\)|attrs) \+/g)].length, 3);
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
  assert.ok(sheet.includes(".mpop__more > a.mpop__call + div, .mpop__more > .callpair + div { margin-top: 8px; }"));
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
 *  its call links or the Text links beside them (both have the class "mpop__call"), and while it has the class
 *  "mpop--wait", taps do not reach its rows and links (pointer-events: none).
 *  A ResizeObserver here speaks only when a test says the map changed size (mapResized), not once when it starts to watch.
 *  The map's pictures load, as on the site, unless a test says they are blocked (`how.noPictures`): then the page draws the
 *  streets itself four seconds after the map is built, and its legend says so. `how.cannotFly`: a browser that cannot animate the map.
 *  Not kept: sizes, panning to fit, zooming, scrolling, focus. Those are looked at in a browser. */
function openPage(phone, listings, saved, how) {
  const cannotFly = !!(how && how.cannotFly), noPictures = !!(how && how.noPictures);
  assert.match(templateHtml, /leaflet\/1\.9\.4\/leaflet\.min\.js/, "another Leaflet: check the six things above against it");
  assert.ok(templateHtml.includes("#map .mpop--wait { pointer-events: none; }"));
  assert.ok(templateHtml.includes("#map .mpop--moved a.mpop__call { pointer-events: none; }"));
  const els = {}, store = Object.assign({}, saved), counted = [], onMapEvent = {}, heardByPage = [], made = [], START = Date.UTC(2026, 11, 13, 17);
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
    const contactLink = target.getAttribute && /\bmpop__call\b/.test(target.getAttribute("class") || "");      // a call link, or a text link beside it
    if (stopped("mpop--wait") || (stopped("mpop--moved") && contactLink)) target = open.frame;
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
  el("fineprint").parentNode = whatever({});          // the fine print is always inside the list or the table, which the page puts it in
  // the phone's map pane: under a 158px header; the legend is one line (29px) high and ends 104px above the bottom edge
  const legend = whatever({ getBoundingClientRect: () => ({ top: 812 - 104 - legendHigh, bottom: 812 - 104, height: legendHigh }) });
  Object.assign(el("mappane"), { querySelector: (sel) => (sel === ".mappane__note" ? legend : null), getBoundingClientRect: () => ({ top: 158, bottom: 812, height: 654, width: 375 }) });
  // `how.report`: the address data/contact.json gives for reporting an ad ("" = none), in place of the one the build put in the data
  if (how && "report" in how) el("payload").textContent = JSON.stringify(Object.assign(JSON.parse(el("payload").textContent), { report: how.report }));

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
          closest: (sel) => ((sel === "[data-pick]" ? "data-pick" in has : sel === "[data-shul]" ? "data-shul" in has : sel === 'a[href^="tel:"], a[href^="sms:"]' && tag === "a" && /^(tel|sms):/.test(has.href)) ? part : null) };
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
  // a computer's filter drop-downs and a phone's chips: the page writes on each what is chosen (refreshDrops)
  const drops = ["type", "beds", "rent", "utils", "more"].map((k) => {
    const val = element(), btn = element();
    return Object.assign(element(), { kind: k, val, getAttribute: (n) => (n === "data-drop" ? k : null), querySelector: (sel) => (sel === ".fdrop__val" ? val : btn) });
  });
  const chips = ["beds", "rent", "type"].map((k) => Object.assign(element(), { kind: k, getAttribute: (n) => (n === "data-group" ? k : null) }));
  Object.assign(page, { getElementById: el, body: (els.body = element()), documentElement: element(), activeElement: null, addEventListener: hears(heardByPage),
                        querySelector: () => element(), querySelectorAll: (sel) => (sel === ".fdrop" ? drops : sel === ".pchip" ? chips : []),
                        createElement: () => { const e = element(); made.push(e); return e; },
                        createDocumentFragment: element });
  sandbox = vm.createContext({
    LakewoodSearch: S, LakewoodNotes: require("../site/notes-sync.js"), crypto: globalThis.crypto, AbortController, fetch: () => Promise.reject(new Error("offline")), console, setTimeout, clearTimeout, Date: Clock,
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
  const text = (digits) => part("text link for " + digits, (p) => p.getAttribute("href") === "sms:+1" + digits);
  return {
    el, store, counted, navigator: sandbox.navigator, moves: () => moved, cutFlights: () => { cut = true; }, wait: (ms) => later(ms),
    strayMoveIn: (ms) => { stray = ms; }, atStrayMove: () => atStray,               // another move of the map ends `ms` into the next flight
    mapMoved: () => { tell("moveend"); later(); },                                  // the visitor has dragged the map, or zoomed
    // the map has changed size: the phone was turned, the browser's bars came or went
    mapResized: (wait, gap) => { later(gap === undefined ? 1000 : gap); resizing = true; watching.forEach((fn) => inPage(fn)); resizing = false; later(wait); },
    legendIs: (high) => { legendHigh = high; },
    rowsAt: (top) => { rowsTop = top; },                                            // from the next draw on, a pop-up's rows are this far down the screen
    showMap: () => (phone ? press("viewbar", "data-view", "map") : press("modeToggle", "data-mode", "cards")),
    // the "My notes" chip (the page hears it on the document), and the "No longer listed" section it then shows
    pressMine: () => {
      const chip = { id: "mineBtn", getAttribute: () => null, hasAttribute: () => false };
      later(1000);
      heardByPage.filter((l) => l.type === "click").forEach((l) => inPage(l.fn, { type: "click", timeStamp: now, target: { closest: (sel) => (sel.includes("#mineBtn") ? chip : null) } }));
      later();
    },
    goneHtml: () => { const e = made.find((m) => m.className === "gone"); return e ? e.innerHTML : ""; },
    showTable: (wait, gap) => (phone ? press("viewbar", "data-view", "table", wait, gap) : press("modeToggle", "data-mode", "table", wait, gap)),
    // the cards: a phone's List, a computer's cards beside the map
    showList: (wait, gap) => (phone ? press("viewbar", "data-view", "cards", wait, gap) : press("modeToggle", "data-mode", "cards", wait, gap)),
    // the visitor types in the search box: the rows the drop-down under it then offers, each as "name | what it is"
    // A browser runs the page's own handler first (q.oninput: what the words mean, and the list drawn again), then the
    // listeners (the drop-down). The line under the box after it is `under()`: "Nearest first to X ...", "Did you
    // mean X? ...", or "" while the words stay a word search.
    typeSearch: (text) => {
      const from = made.length, near = el("nearStatus"), UNSET = "\u0000";
      const was = near.innerHTML === "" ? String(near.textContent) : String(near.innerHTML).replace(/<[^>]+>/g, "");
      el("q").value = text;
      near.innerHTML = near.textContent = UNSET;                                  // which of the two the page writes, if either
      assert.equal(typeof el("q").oninput, "function", "the page no longer handles a typed word in q.oninput");
      inPage(el("q").oninput, { type: "input", target: el("q") });
      const line = near.innerHTML !== UNSET ? String(near.innerHTML).replace(/<[^>]+>/g, "") : near.textContent !== UNSET ? String(near.textContent) : was;
      near.innerHTML = ""; near.textContent = line;                               // as a browser leaves it: one text, however it was written
      el("q").heard.filter((l) => l.type === "input").forEach((l) => inPage(l.fn, { type: "input", target: el("q") }));
      return made.slice(from).map((m) => String(m.innerHTML)).filter((h) => h.includes("sugg__name"))
        .map((h) => unescaped(h.replace(/<\/span><span[^>]*>/, " | ").replace(/<[^>]+>/g, "")));
    },
    under: () => unescaped(String(el("nearStatus").textContent)),                 // the line under the search box, after typeSearch
    // a key pressed in the search box (Enter, ArrowDown ...): true when the page took the key for itself
    pressKey: (key) => {
      let taken = false;
      later(1000);
      el("q").heard.filter((l) => l.type === "keydown").forEach((l) => inPage(l.fn, { type: "keydown", key, target: el("q"), preventDefault: () => { taken = true; } }));
      later();
      return taken;
    },
    near: () => (el("nearChip").hidden ? "" : unescaped(String(el("nearLabel").textContent))),      // what the "Near" chip says; "" when there is none
    clearNear: () => { later(1000); inPage(el("nearClear").onclick); later(); },                    // the chip's x
    // the card as last drawn (on a phone, the List's row) whose markup has `words`
    card: (words) => { const c = made.filter((m) => /^card\b/.test(String(m.className || "")) && String(m.innerHTML).includes(words)).pop(); assert.ok(c, "no card says " + words); return String(c.innerHTML); },
    // a click on a row of the Table, not on a link in it: the row opens, its details in a row under it (returned)
    openRow: (id, wait, gap) => {
      const tr = { getAttribute: (n) => (n === "data-id" ? id : null), getBoundingClientRect: () => ({ top: 0 }) };
      later(gap === undefined ? 1000 : gap);
      el("tablewrap").heard.filter((l) => l.type === "click").forEach((l) => inPage(l.fn, { type: "click", timeStamp: now, target: { closest: (sel) => (sel === "tr.r" ? tr : null) } }));
      later(wait);
      const m = /<tr class="detail">[\s\S]*?<\/tr>/.exec(el("tablewrap").innerHTML);
      return m ? m[0] : "";
    },
    // a filter's checkbox ticked or cleared, "Reset all filters", and what a drop-down's button and a phone's chip then say
    check: (id, on) => { later(1000); el(id).checked = on; inPage(el(id).onchange, { target: el(id) }); later(); },
    pressReset: () => { later(1000); inPage(el("reset").onclick); later(); },
    dropSays: (k) => String(drops.find((d) => d.kind === k).val.textContent), chipSays: (k) => String(chips.find((c) => c.kind === k).textContent),
    showOnMap: (id, wait, gap) => press("tablewrap", "data-showmap", id, wait, gap),      // "Show on map" in a row of the Table
    pin: (x) => { const m = pins.find((p) => p.listing && p.at[0] === x.lat && p.at[1] === x.lng); assert.ok(m, "no pin for " + x.id); return m; },
    popup: () => open, closePopup: () => { open = null; },                          // closePopup: the visitor taps the pop-up's x
    focused: () => page.activeElement,
    tapRow: (id, wait, gap) => tap(row(id), wait, gap), tapCall: (digits, wait, gap) => tap(call(digits), wait, gap),
    tapText: (digits, wait, gap) => tap(text(digits), wait, gap),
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

// ---- the site's own words never say who a rental is for (owner, 2026-12-23) ----
// Housing-ad law is stricter about a site's own words than about what its advertisers wrote. The words for a kind of
// tenant (the first three CONCEPTS groups) are in the search so that a visitor's own typed word finds the ads that use
// them. The site itself never offers one: not as a tag, not as a keyword in the empty search box, and not as a page
// (tests/test_pages.py). The list's HUD column is not in the page at all.
const TENANT_WORDS = S.CONCEPTS.slice(0, 3).flat();
function tenantWordIn(text) {
  const t = " " + String(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
  return TENANT_WORDS.find((w) => t.includes(" " + w + " ")) || null;
}

test("a tag never says who a rental is for, whatever the ad says", () => {
  assert.ok(S.CONCEPTS[0].includes("bochur") && S.CONCEPTS[1].includes("girl") && S.CONCEPTS[2].includes("kallah"));
  assert.ok(S.CONCEPTS[3].includes("shul"));                       // the tenant groups are the first three, and only those
  assert.equal(tenantWordIn("Choson / Kallah"), "choson");         // what the check is for
  assert.equal(tenantWordIn("Great for a young couple"), "couple");
  assert.equal(tenantWordIn("Short-term OK"), null);
  for (const rule of S.TAGRULES) assert.equal(tenantWordIn(rule[0]), null, rule[0]);
  // the patterns too: an ad that uses every such word, and says it takes HUD, gets no tag from any of it
  const ad = S.enrich([L({ comments: TENANT_WORDS.join(", ") + ". Choson/Kallah apt. HUD approved, Section 8 ok." })])[0];
  assert.deepEqual(ad._tags, []);
});

test("typing a word for a kind of tenant still finds the ads that use it, in any spelling", () => {
  for (const q of ["choson", "kallah", "choson/kallah", "chosson kallah", "chasan", "newlywed", "couple"]) assert.equal(ids(run({ q })), "d", q);
  for (const q of ["men", "guys", "bochurim"]) assert.equal(ids(run({ q })), "e", q);     // "Private room for working men."
  assert.ok(S.relatedWords("couple").includes("kallah"));          // and the page still says which other words it matched
});

test("template: the keywords the empty search box offers are never words for a kind of tenant", () => {
  const list = JSON.parse(templateHtml.match(/var KEYWORDS = (\[[^\]]*\]);/)[1]);
  assert.ok(list.includes("furnished") && list.includes("pool") && list.length > 10);
  for (const w of list) assert.equal(tenantWordIn(w), null, w);
  // nor is one a topic the box suggests by itself: the only topic is the 55+ communities
  assert.deepEqual([...fs.readFileSync(path.join(ROOT, "site", "search-core.js"), "utf8").matchAll(/kind: "topic", name: "([^"]+)"/g)].map((m) => m[1]), ["55+ communities"]);
});

test("the list's HUD column is nowhere in the page: not in its data, its script or its words", () => {
  // New Jersey protects a tenant's source of lawful income (housing vouchers): never a filter, a tag, a sort or a page
  const own = { "template.html": templateHtml };
  for (const name of ["search-core.js", "pages.js"]) own[name] = fs.readFileSync(path.join(ROOT, "site", name), "utf8");
  for (const name in own) assert.doesNotMatch(own[name], /accepts_hud|\bhud\b|section\s*8|voucher/i, name);
  // whatever the parser reads of that column, the build drops it (tests/test_page.py puts the field on every listing and looks)
  const week = pagePayload().listings;
  assert.ok(week.length > 100 && week.every((x) => !Object.keys(x).some((k) => /hud/i.test(k))));
  assert.deepEqual(Object.keys(S.defaultState()).filter((k) => /hud|voucher|income/i.test(k)), []);
});

test("page: the fine print says whose words the ads are, and names a report address only when one is set", () => {
  assert.ok(templateHtml.includes("<p>Each ad is the advertiser&rsquo;s own text from Masa U&rsquo;Matan&rsquo;s list, with abbreviations spelled out."));
  assert.match(templateHtml, /<span id="reportLine" hidden>\s*To report an ad, write to <a id="reportLink"><\/a>\.<\/span><\/p>/);
  const listing = [L({ id: "a", lat: 40.1, lng: -74.2 })];
  const without = openPage(false, listing, {}, { report: "" });    // no address in data/contact.json: the page leaves the line alone
  assert.equal(typeof pagePayload().report, "string");             // the build always says which it is
  assert.notEqual(typeof without.el("reportLink").href, "string");
  assert.equal(without.el("reportLink").textContent, "");
  const page = openPage(false, listing, {}, { report: "ads@example.com" });
  assert.equal(page.el("reportLink").href, "mailto:ads@example.com");
  assert.equal(page.el("reportLink").textContent, "ads@example.com");
  assert.equal(page.el("reportLine").hidden, false);
  assert.match(templateHtml, /if \(DATA\.report\) \{[^}]*getElementById\("reportLine"\)\.hidden = false;\s*\}/);
});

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
const textsIn = (html) => [...html.matchAll(/href="sms:\+1(\d+)"/g)].map((m) => m[1]);
// every tag is one of ours, written whole (attributes in double quotes, none of them a handler, links only tel: or sms:), and no stray angle bracket
function assertOurMarkup(html) {
  for (const tag of html.match(/<[^>]*>/g) || []) {
    assert.match(tag, /^<\/?(div|b|br|small|span|button|a|svg|path)( [a-zA-Z-]+="[^"<>]*")*\/?>$/, tag);
    for (const [, name, value] of tag.matchAll(/ ([a-zA-Z-]+)="([^"]*)"/g)) {
      assert.doesNotMatch(name, /^on/i, tag);
      if (name === "href") assert.match(value, /^(tel|sms):\+1\d+$/, tag);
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
  assert.match(templateHtml, /LakewoodSearch\.queryTerms\(S\.q\)/);          // the typed words, normalised ("55 plus" is 55+)
  assert.deepEqual([S.queryTerms("55 plus"), S.queryTerms("over 55, pool")], [["55+"], ["55+", "pool"]]);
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

// ids "<issue>_<batch>:<n>"; `miles` north of the middle of Lakewood (0.0145 of a degree is about a mile), or no pin at all
const placedAt = (id, miles, more) => L(Object.assign({ id, lat: miles === null ? null : S.LAKEWOOD_CENTER[0] + miles * 0.0145, lng: miles === null ? null : S.LAKEWOOD_CENTER[1] }, more));
const listOrder = (rows, state) => S.search(rows, Object.assign(S.defaultState(), state)).map((x) => x.id);

test("the page's own order: this week's new ads first, then list by list, and within a list nearest the middle of Lakewood first", () => {
  const rows = S.enrich([
    placedAt("1A182_1063:1", 1), placedAt("1A182_1063:2", 4), placedAt("1A182_1064:3", 2),         // last week's, in two batches
    placedAt("1A183_1064:4", 5), placedAt("1A183_1065:5", null), placedAt("1A183_1065:6", 3), placedAt("1A183_1065:7", 0.5),
    placedAt("1A100_900:1", 0.1)]);                                                                 // years old, in the very middle
  assert.deepEqual(listOrder(rows), ["1A183_1065:7", "1A183_1065:6", "1A183_1064:4", "1A183_1065:5",   // no pin: last of its list
    "1A182_1063:1", "1A182_1064:3", "1A182_1063:2", "1A100_900:1"]);
});

test("the page's own order: an ad new this week leads though its code is last week's, and a picked place is what near means", () => {
  const rows = S.enrich([placedAt("1A183_1065:1", 1, { new_this_week: true }), placedAt("1A183_1065:2", 3, { new_this_week: true }),
    placedAt("1A183_1065:3", 2, { new_this_week: false }), placedAt("1A182_1064:4", 2, { new_this_week: true })]);
  assert.deepEqual(listOrder(rows), ["1A183_1065:1", "1A183_1065:2", "1A182_1064:4", "1A183_1065:3"]);
  const origin = { lat: S.LAKEWOOD_CENTER[0] + 4 * 0.0145, lng: S.LAKEWOOD_CENTER[1], name: "your location" };
  assert.deepEqual(listOrder(rows, { origin }), ["1A183_1065:2", "1A183_1065:1", "1A182_1064:4", "1A183_1065:3"]);
  assert.deepEqual(listOrder(rows, { origin, sort: "distance" }), ["1A183_1065:2", "1A183_1065:3", "1A182_1064:4", "1A183_1065:1"]);
});

test("the page's own order: a code whose issue does not read, or reads too high, goes with the batch before it", () => {
  const ids = ["1A183_1065:1", "1A183_1065:2", "1A183_1065:3", "1A182_1063:1", "1A182_1063:2", "1A182_1063:3", "1A181_1061:1"];
  const old = { new_this_week: false };
  const rows = S.enrich(ids.map((id) => placedAt(id, 1, old)).concat([placedAt("RCF_1062:9", 2, old), placedAt("1A999_1063:8", 2, old), placedAt("p2r18", 0, old)]));
  assert.deepEqual(rows.slice(7).map((x) => x._week), [1181, 1182, null]);
  assert.equal(listOrder(rows).pop(), "p2r18");
});

// the visitor chooses "Nearest to me" in the Sort menu, or presses the button; `where` is what the browser answers (null: refused)
function askLocation(how, where) {
  const near = placedAt("1A183_1065:1", 0.2), far = placedAt("1A183_1065:2", 5), page = openPage(true, [near, far]);
  let asked = 0;
  page.navigator.geolocation = { getCurrentPosition: (yes, no) => { asked++; where ? yes({ coords: { latitude: where[0], longitude: where[1] } }) : no({ code: 1 }); } };
  const sort = page.el("sort"), first = () => /data-id="([^"]+)"/.exec(page.el("tablewrap").innerHTML)[1];
  assert.equal(first(), near.id);
  assert.equal(asked, 0, "never asked unless the visitor wants it");
  if (how === "menu") { sort.value = "distance"; sort.onchange({ target: sort }); } else page.el("locateBtn").onclick();
  assert.equal(asked, 1);
  return { page, sort, first, near, far };
}

test("nearest to me: the Sort menu and the button ask for the location, and the list is then sorted from it", () => {
  for (const how of ["menu", "button"]) {
    const { page, sort, first, near, far } = askLocation(how, [S.LAKEWOOD_CENTER[0] + 5 * 0.0145, S.LAKEWOOD_CENTER[1]]);
    assert.equal(first(), far.id, how);
    assert.equal(page.near(), "your location");
    assert.equal(sort.value, "distance");
    assert.match(page.under(), /your location is not saved/);
    assert.equal(page.el("newOpt").textContent, "New, then nearest");
    assert.ok(!/40\.1/.test(JSON.stringify(page.store) + page.counted.join()), "the location is kept and counted nowhere");
    page.clearNear();
    assert.equal(first(), near.id);
    assert.equal(sort.value, "default");
    assert.equal(page.el("newOpt").textContent, "Newest first");
  }
});

test("nearest to me: refused, or far from Lakewood, the list keeps its order and the page says why", () => {
  const { page, sort, first, near } = askLocation("menu", null);
  assert.equal(first(), near.id);
  assert.equal(sort.value, "default");
  assert.equal(page.near(), "");
  assert.match(page.under(), /get your location/);
  const brooklyn = askLocation("menu", [40.63, -73.99]);
  assert.equal(brooklyn.first(), brooklyn.near.id);
  assert.equal(brooklyn.sort.value, "default");
  assert.equal(brooklyn.page.near(), "");
  assert.match(brooklyn.page.under(), /about 3\d miles from Lakewood/);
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
  assert.equal(S.listedSince({ listed_since: "Dec. 9, 2026", back: true }), "Back in the list since Dec. 9, 2026");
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

test("Wilson is Wilson Avenue: a street no map shows, typed and in the Street list (found 2026-12-16)", () => {
  const rows = [L({ id: "w", location: "Wilson Avenue & Yesodei Court, Lakewood", location_printed: "Wilson / Yesodei Ct." }),
                L({ id: "y", location: "Yesodei Court, Lakewood", location_printed: "Yesodei Ct." })];
  const { data, streets, shuls, ids, listings, g } = pageLists(rows);
  const sorts = (q) => { const r = S.placeIntent(q, data.picker, streets, shuls, data.preferred); return r && r.item.name; };
  for (const typed of ["wilson", "wilson ave", "Wilson Avenue", "wilsn"]) assert.equal(sorts(typed), "Wilson Avenue", typed);
  assert.equal(sorts("yesodei"), "Yesodei Court");
  for (const typed of ["will", "william", "willow"]) assert.equal(sorts(typed), null, typed);     // many streets: still a keyword
  assert.ok(!streets.some((s) => /^wilson/i.test(s.n)));                 // the street data has no line for it, the saved place stands in
  assert.deepEqual(S.unlisted(listings, g).map((x) => x.id), []);
  assert.deepEqual(ids("st", "Wilson Avenue"), ["w"]);
  assert.deepEqual(ids("st", "Yesodei Court").sort(), ["w", "y"]);
  assert.ok(!g.nb.concat(g.st).some((e) => /&/.test(e.name)));           // no third row for the pair
  assert.ok(!g.nb.some((e) => /wilson/i.test(e.name)));                  // a street, not a neighbourhood
  S.markListed(listings, g);
  assert.equal(S.placeLabel(listings[0], "Wilson Avenue"), "On Wilson Avenue");
  assert.equal(S.placeLabel(listings[0], "Yesodei Court"), "On Yesodei Court");
  assert.equal(S.placeLabel(listings[1], "Wilson Avenue"), "");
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

// ---- what the paper says with its type and drawings (parse.py row_marks): basements, texts, notes, the furnished box ----
test("new this week: a code whose issue does not read keeps the tag its batch gives it; only another real issue is a renewal", () => {
  // codes of this week's batch 1062 that came out garbled: the issue's first digit lost (181), no issue, no underscore, too long
  const garbled = ["UAA181_1062:21", "UAA_1062:22", "RCF1062:23", "1AA1811234_1062:24"];
  let rows = dec16(garbled.concat(["UAA181_1060:30", "UAA_858:9"]));                  // the same slips in older batches
  assert.deepEqual(garbled.map((id) => S.paperIssue({ id })), [181, null, null, null]);
  assert.deepEqual(S.newBatches(rows), { 1061: true, 1062: true });
  for (const id of garbled) assert.ok(rows.find((x) => x.id === id)._new, id);
  assert.ok(!rows.find((x) => x.id === "UAA181_1060:30")._new && !rows.find((x) => x.id === "UAA_858:9")._new);
  for (const id of RENEWED) assert.ok(!rows.find((x) => x.id === id)._new, id);       // 1180 is a real issue: 17 ads carry it
  assert.equal(newIds(rows).length, 23 + garbled.length);
});

test("new this week: codes that show no issue fall back to the highest batch three ads share", () => {
  const rows = S.enrich(["a_1056:4", "b_1057:1", "c_1057:2", "e_1057:3", "p3r21"].map((id) => L({ id })));
  assert.equal(S.newBatches(rows), null);
  assert.deepEqual(newIds(rows), ["b_1057:1", "c_1057:2", "e_1057:3"]);
});

test("the kind of home: a skinny A is a basement apartment, a bold A is not, and other types say nothing of it", () => {
  assert.equal(S.typeLabel({ type: "Apartment", basement: true }), "Basement apartment");
  assert.equal(S.typeLabel({ type: "Apartment", basement: true }, true), "Basement apt.");
  assert.equal(S.typeLabel({ type: "Apartment", basement: false }), "Apartment (not basement)");
  assert.equal(S.typeLabel({ type: "Apartment", basement: false }, true), "Apartment");
  assert.equal(S.typeLabel({ type: "Apartment" }), "Apartment");                                  // an older list: the type alone
  assert.equal(S.typeLabel({ type: "Townhouse / Attached" }), "Townhouse");
  assert.equal(S.typeLabel({ type: "House", basement: true }), "House");
  assert.equal(S.typeLabel({}), "");
});

test("no basement apartments: the filter drops basement apartments and apartments the paper does not mark either way; the word finds them", () => {
  const rows = S.enrich([L({ id: "skinny", basement: true, comments: "Bright and new." }), L({ id: "bold", basement: false, comments: "Ground floor." }),
    L({ id: "unknown", comments: "Great basement. Pool." }), L({ id: "house", type: "House", comments: "Finished basement." }),
    L({ id: "room", type: "Room", comments: "Basement room." }), L({ id: "town", type: "Townhouse / Attached" }), L({ id: "other", type: "Other" })]);
  const st = S.defaultState();
  assert.equal(st.noBasement, false);
  assert.equal(S.search(rows, st).length, 7);
  st.noBasement = true;
  // a house with a basement is not a basement apartment; an apartment whose letter was not read may well be one (13 in 14 are).
  // Only apartments are left out: a room, a townhouse and a home of no known kind stay.
  assert.deepEqual(S.search(rows, st).map((x) => x.id), ["bold", "house", "room", "town", "other"]);
  assert.equal(S.activeFilterCount(st), 1);
  const found = S.searchAll(rows, Object.assign(S.defaultState(), { q: "basement" })).matches.map((x) => x.id);
  assert.deepEqual(found.sort(), ["house", "room", "skinny", "unknown"]);                     // its words never say so: its type does
  assert.deepEqual(rows[0]._tags.map((t) => t[0]).filter((t) => t === "Basement"), []);
  assert.ok(rows[2]._tags.some((t) => t[0] === "Basement"));                                  // the tag still marks words that say basement
  const again = S.enrich([L({ id: "both", basement: true, comments: "Basement apartment, private entrance." })]);
  assert.deepEqual(again[0]._tags.map((t) => t[0]).filter((t) => t === "Basement"), []);     // "Basement apartment" already says it
});

test("bedrooms: '2 or 3' passes a 3+ filter, '3+' is three, and they sort between the whole numbers", () => {
  const rows = S.enrich([L({ id: "two", bedrooms: "2", bedrooms_num: 2 }), L({ id: "range", bedrooms: "2–3", bedrooms_num: 2, bedrooms_max: 3 }),
    L({ id: "three", bedrooms: "3", bedrooms_num: 3 }), L({ id: "plus", bedrooms: "3+", bedrooms_num: 3 }), L({ id: "four", bedrooms: "4", bedrooms_num: 4 }),
    L({ id: "den", bedrooms: "2+", bedrooms_num: 2, den: true, comments: "Fully renovated." }), L({ id: "none", bedrooms: "", bedrooms_num: null })]);
  assert.equal(S.mostBedrooms(rows[1]), 3);
  assert.equal(S.mostBedrooms(rows[3]), 3);
  assert.equal(S.mostBedrooms(rows[6]), 0);
  const beds = (n) => S.search(rows, Object.assign(S.defaultState(), { beds: n })).map((x) => x.id).sort();
  assert.deepEqual(beds(3), ["four", "plus", "range", "three"]);
  assert.deepEqual(beds(4), ["four"]);
  assert.deepEqual(beds(2), ["den", "four", "plus", "range", "three", "two"]);
  assert.deepEqual(S.sortRows(rows.slice(), "beds-desc").map((x) => x.id), ["four", "plus", "three", "range", "den", "two", "none"]);
  assert.deepEqual(S.sortRows(rows.slice(), "beds-asc").map((x) => x.id), ["two", "den", "range", "three", "plus", "four", "none"]);
  assert.ok(rows[5]._tags.some((t) => t[0] === "Den"));
  assert.deepEqual(S.searchAll(rows, Object.assign(S.defaultState(), { q: "den" })).matches.map((x) => x.id), ["den"]);
});

test("baths: a count with two half baths ('3 2/2' in the paper) reads as such and sorts as four", () => {
  assert.equal(S.bathsLabel({ baths: "2½" }), "2½");
  assert.equal(S.bathsLabel({ baths: "2½" }, true), "2½");
  assert.equal(S.bathsLabel({ baths: "3", half_baths: 2 }), "3 + 2 half");
  assert.equal(S.bathsLabel({ baths: "3", half_baths: 2 }, true), "3\u2009\u00b2\u2044\u2082");
  assert.equal(S.bathsLabel({ baths: "", half_baths: 2 }), "2 half");
  assert.equal(S.bathsLabel({}), "");
  const rows = S.enrich([L({ id: "a", baths: "3" }), L({ id: "b", baths: "3", half_baths: 2 }), L({ id: "c", baths: "3½" }), L({ id: "d", baths: "" })]);
  assert.deepEqual(rows.map((x) => x._baths), [3, 4, 3.5, null]);
  assert.deepEqual(S.sortRows(rows.slice(), "baths-desc").map((x) => x.id), ["b", "c", "a", "d"]);
});

test("furnished: the paper's grey box and the ad's words together decide the filter; the tag never overstates", () => {
  const says = S.saysFurnished;
  for (const t of ["Furnished ground floor apartment.", "Partly furnished. Huge backyard.", "Option to be furnished.", "Small newer furnished/unfurnished.",
                   "Fully-furnished ranch", "Unfurnished, can be furnished.", "New furnishings."]) assert.equal(says(t), true, t);
  for (const t of ["Entire house (not furnished), new kitchen", "Unfurnished basement.", "Non-furnished room.", "Un-furnished.", "No furniture.", "", undefined])
    assert.equal(says(t), false, String(t));
  const rows = S.enrich([
    L({ id: "light", furnishing: "furnished", furnished: true, comments: "For Bochur. Separate entrance." }),          // the box alone
    L({ id: "split", furnishing: "optional", furnished: true, comments: "Small newer furnished/unfurnished." }),
    L({ id: "partly", furnishing: "unfurnished", furnished: true, comments: "Partly furnished. Huge backyard." }),      // a dark box, but the ad says so
    L({ id: "not", furnishing: "unfurnished", furnished: false, comments: "Entire house (not furnished), large deck." }),
    L({ id: "dark", furnishing: "unfurnished", furnished: false, comments: "Split level with playroom." }),
    L({ id: "oldyes", furnished: true, comments: "Beautiful furnished apartment." }),                                   // lists read before the box was
    L({ id: "oldnot", furnished: true, comments: "Entire house (not furnished)." }),
    L({ id: "oldflag", furnished: true, comments: "Nice place." })]);
  const got = Object.fromEntries(rows.map((x) => [x.id, [x._furnished, S.furnishedLabel(x)]]));
  assert.deepEqual(got, { light: [true, "Furnished"], split: [true, "Furnished or unfurnished"], partly: [true, ""], not: [false, ""], dark: [false, ""],
                          oldyes: [true, "Furnished"], oldnot: [false, ""], oldflag: [true, "Furnished"] });
  const st = Object.assign(S.defaultState(), { furnished: true });
  assert.deepEqual(S.search(rows, st).map((x) => x.id), ["light", "split", "partly", "oldyes", "oldflag"]);
  assert.deepEqual(S.searchAll(rows, Object.assign(S.defaultState(), { q: "furnished" })).matches.map((x) => x.id).includes("light"), true);
});

test("how an ad asks to be reached: italics offer a text, the note under the number decides the rest", () => {
  const of = (over) => S.contactOf(Object.assign({ phones: ["732-555-0101", "848-555-0102"] }, over));
  assert.deepEqual(of({}), { note: "", noCall: false, texts: [], first: "call", noteFor: "" });
  assert.deepEqual(of({ texts: ["732-555-0101"] }), { note: "", noCall: false, texts: ["732-555-0101"], first: "call", noteFor: "" });
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Prefer text" }), { note: "Prefer text", noCall: false, texts: ["732-555-0101"], first: "text", noteFor: "" });
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Text or WhatsApp" }).first, "text");
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "WhatsApp or text" }).first, "text");
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Call or text" }).first, "call");
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Text only" }), { note: "Text only", noCall: true, texts: ["732-555-0101", "848-555-0102"], first: "text", noteFor: "" });
  assert.deepEqual(of({ contact_note: "No calls" }), { note: "No calls", noCall: true, texts: ["732-555-0101", "848-555-0102"], first: "text", noteFor: "" });
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Call only" }), { note: "Call only", noCall: false, texts: [], first: "call", noteFor: "" });
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "No text" }).texts, []);
  assert.deepEqual(of({ contact_note: "Prefer text" }), { note: "Prefer text", noCall: false, texts: ["732-555-0101"], first: "text", noteFor: "" });   // the note says so, italics or not
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Extension 102" }), { note: "Extension 102", noCall: false, texts: ["732-555-0101"], first: "call", noteFor: "" });
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Text, leave message" }).first, "text");
  assert.deepEqual(of({ texts: ["732-555-0101"], contact_note: "Call, leave message" }).first, "call");
  assert.deepEqual(of({ texts: ["999-555-0000"] }).texts, []);                                    // a number the listing does not have is never offered
  assert.deepEqual(S.contactOf({ phones: [], contact_note: "Text only" }), { note: "Text only", noCall: false, texts: [], first: "call", noteFor: "" });
  assert.deepEqual(S.contactOf({}), { note: "", noCall: false, texts: [], first: "call", noteFor: "" });
});

test("how an ad asks to be reached: other ways of saying texts only, calls only and please text", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  // texts only: never a call link
  for (const note of ["Text only", "Texts only", "Only text", "WhatsApp only", "Text or WhatsApp only", "No calls", "No phone calls", "Don't call", "No calls please", "No calls, text only",
                      "Don\u2019t call", "Do not call", "Text message only", "Text messages only", "No voice calls", "No voice calls please",
                      // a refusal is outright whatever comes after it, unless that says when
                      "No calls (text only)", "No calls or text only", "No calls text only", "No calls \u2013 text only", "No calls\u2014text", "No calls: text", "No calls at all",
                      "No calls - text after 6", "No calls. Text after 9", "No calls, text after 9", "No calls (text after 6)", "No calls: text after 6",
                      "No calls; text after 6", "No calls! Text after 6", "No calls \u2013 text after 6", "No calls\u2014text after 6",
                      "No calling", "Don\u2018t call", "Don`t call", "Don\u02bct call", "No calls pls text", "No calls after 9. No calls please",
                      "Text only, no calls after 9", "WhatsApp only, no texts"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // ... but a note that only says when not to call keeps its call link (the note beside it says the rest), and "or" is not "only"
  for (const note of ["No calls after 9", "No calls after 9pm", "No calls on Shabbos", "No calls or texts on Shabbos", "Call or text only", "Calls or texts only", "Call or text",
                      "No texts after 10", "No texts or calls on Shabbos", "No texting after 10pm", "Don\u2019t text after 10",
                      "No calls 9-5", "No calls 9\u20135", "No calls before 9am", "No calls from agents", "No calls Fri night", "No calls until Sunday", "No calls unless urgent",
                      "No calls during work hours", "No text on Shabbos", "No texts late at night", "No texts motzei Shabbos", "Don't call or text after 10",
                      "No calls after 9. No texts after 10", "No calls extension 12 after 9", "No calls Fri", "No calls Sundays", "No texts Sat",
                      "No calls Wednesday or Thurs", "No texts Tues"])
    assert.equal(of(note), "call, text, call", note);
  for (const note of ["Text or call only", "Text or calls only"]) assert.equal(of(note), "call, text, text", note);       // both, text named first
  // calls only: never a Text link, italics or not
  for (const note of ["Call only", "Calls only", "Only calls", "No text", "No texts", "No texting", "Don't text", "Don\u2019t text", "Do not text", "No text messages",
                      "No texts please", "No text, call only",
                      // "no text" goes on in other words: still no Text link (a text to a landline is lost unheard)
                      "No text or WhatsApp", "No texts or WhatsApp", "No text or call only", "No text call only", "No text just call", "Landline (no text)",
                      "No text (landline)", "No texts (landline)", "No text: landline", "No text \u2013 call", "No texts\u2014call only", "No texts accepted", "No text msgs",
                      "No texts on this number", "No texts to this number", "No texts or emails", "No texts will be answered", "Don't text call",
                      "Don\u2019t text this number", "Do not text or WhatsApp", "No text at all", "No texts. Call after 6", "No texts extension 12",
                      "No texts after 10, no texts at all",
                      "Calls only, no WhatsApp", "Call only, no WhatsApp",
                      // both refused: the ad must still be reached, and a call is not lost unheard
                      "No texts or calls", "No calls or texts", "No calls, no texts", "No calls. No texts.", "No calls/texts", "No calls & texts", "No calls nor texts",
                      "Don't call or text", "No texts, no calls"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  // whatever a note says, an ad with a number is never left with no link at all, one number or two
  for (const note of ["No calls, no texts", "No texts, WhatsApp only", "WhatsApp only, no texts", "No calls. Call only", "Text only. No text", "No calls or texts or WhatsApp",
                      "Only calls only text", "No text no calls no nothing", "Don't call don't text", "no", "only", "No", "\u05d8\u05e7\u05e1\u05d8 \u05d1\u05dc\u05d1\u05d3", "constructor"])
    for (const texts of [[], ["732-555-0101"]]) for (const phones of [["732-555-0101"], ["732-555-0101", "848-555-0102"]]) {
      const c = S.contactOf({ phones, texts, contact_note: note });
      assert.ok(!c.noCall || c.texts.length > 0, note);
    }
  // "WhatsApp only" with a "no texts" beside it is still an ad to write to: every number gets its Text link
  assert.deepEqual(S.contactOf({ phones: ["732-555-0101", "848-555-0102"], contact_note: "WhatsApp only, no texts" }).texts, ["732-555-0101", "848-555-0102"]);
  // a text is asked for: the phone's one button texts
  for (const note of ["Prefer text", "Prefers text", "Prefer a text", "Prefer to text", "Preferred text", "Please text", "Texts preferred", "Text or WhatsApp",
                      "WhatsApp or text", "Text or voicemail", "Text, leave message"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  // nothing asked: a call, and a Text link only for a number in italics
  for (const note of ["", "Extension 102", "Call, leave message"]) { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
});

test("how an ad asks to be reached: a refused call is taken at its word only where the note leaves no doubt", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  // the note goes on to say when, spelled any way, in brackets or after a mark: that link stays, with the note beside it
  for (const when of ["on Shabbas", "Shabbes", "on Sabbath", "on Y.T.", "yontif", "holidays", "Chol Hamoed", "tonight", "at work", "business hours", "wkends", "eves", "at nite",
                      "overnight", "lunch time", "in the a.m.", "a.m", "in the p.m.", "p. m.", "10 p.m.-8 a.m.", "at noon", "supper time", "after dark", "weekdays", "Mon-Thurs", "from agents",
                      "(after 9)", ": 10pm-8am", "- after 9pm", ", after 9pm", "- Shabbos", "[Shabbos]"])
    for (const refused of ["No calls", "No texts"]) {
      const note = refused + (/^[:,]/.test(when) ? "" : " ") + when;
      assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note);
    }
  // a refused call that goes on in words nobody listed (of whom, or anything else): in doubt the ad can still be called
  for (const note of ["No calls agents", "No calls by agents", "No calls realtors", "No calls returned w/o message", "No calls week-ends", "No calls mid-day",
                      "No calls or messages", "No call backs"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  // a refusal that says nothing more is outright: no call link, and a Text link on every number
  for (const note of ["No calls thanks", "No calls thank you", "No calls pls", "No calls plz", "No calls whatsoever", "No calls ever", "No calls, period", "No calls accepted",
                      "No calls will be answered", "No calls on this number", "No calls landline", "No calls!!", "No calls...", "Never call", "Can't call", "Cannot call",
                      "Can\u2019t call", "Cant call", "Don\u00b4t call", "Don\u2032t call", "Dont call",
                      // the next way the note names ends what the refusal says: the hour is the text's, with any mark or none between
                      "No calls text after 6", "No calls-text after 6", "No calls -text after 6", "No calls- text after 6pm", "No calls please text 9-9", "No calls pls text 9-9",
                      "No calls text 24/7", "No calls WhatsApp 9-5", "No calls [text after 6]", "No calls txt after 6", "No calls sms after 6", "No calls texting after 6",
                      // calls and one more way refused, and the note asks for the third
                      "Text only, no calls or WhatsApp", "Text only. No calls or WhatsApp", "Text only no calls or WhatsApp", "No calls or WhatsApp, text only",
                      "No calls or messages - text only", "No calls or messages, text only", "Text only, no calls or messages", "No calls or WhatsApp", "No calls/WhatsApp",
                      "WhatsApp only, no calls or texts", "No calls or texts, WhatsApp only", "No calls or voicemail, text only"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // a refused text is taken at its word unless the note says when: a text to a number that takes none is lost unheard
  for (const note of ["No texts agents", "No texts realtors", "No text week-ends", "Can't text", "Cannot text", "Cant text", "Never text", "No sms", "No SMS please",
                      "No text call after 6", "No text-call after 6", "No text. Call after 6", "No texts call 9-5", "No text or WhatsApp call after 6"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  for (const note of ["No texts on Shabbas", "No text in the a.m.", "No texts (after 10)", "No sms after 10", "No texts or WhatsApp after 10", "Never text after 10"])
    assert.equal(of(note), "call, text, call", note);
  // said twice, the firmer one counts; and two refusals each keep their own words
  assert.equal(of("No calls after 9. No calls please"), "no call, text, text");
  assert.equal(of("No calls please. No calls after 9"), "no call, text, text");
  assert.equal(of("No calls after 9, no texts"), "call, no text, call");
  assert.equal(of("No texts, no calls after 9"), "call, no text, call");
  assert.equal(of("No calls, no texts after 9"), "no call, text, text");
  // "or", "and" and a slash join what is refused, and what follows is said of both; a comma parts two refusals
  for (const note of ["No calls/texts", "No calls & texts", "No calls and texts", "No calls nor texts", "Don't call or text"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  assert.equal(of("No calls or no texts after 9"), "call, text, call");
  assert.equal(of("No calls and no texts after 9"), "call, text, call");
  assert.equal(of("No calls, don't WhatsApp, text me"), "no call, text, text");          // a second refusal ends the first one's words
  assert.equal(of("Text only. No calls after 9"), "no call, text, text");               // "Text only" is said of every hour
  // other ways of saying texts only, calls only, and of asking for a text
  for (const note of ["Texting only", "Text-only", "Texts-only", "SMS only", "Only texting", "Only SMS", "WhatsApp-only", "Text msgs only", "Text - only"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  for (const note of ["Calling only", "Call-only", "Only calling"]) for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  for (const note of ["Texting preferred", "Text preferred", "Texts are preferred", "Text is preferable", "Preferably text", "Prefer WhatsApp", "Prefer SMS", "Best to text",
                      "Better to text", "Pls text", "Plz text", "SMS or call"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  // "Text if no answer" is a call first; the Text link is the italics' to give
  for (const note of ["Text if no answer", "If no answer text", "No answer? Text", "No answer text"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  // "only" with a when is said of those hours: by day the ad can be called, and it still asks for a text
  for (const note of ["Text only before 10am", "Text only after 9pm", "After 9pm text only", "Text only on Shabbos", "Texts only until noon", "Only text after 9", "WhatsApp only on weekends"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  for (const note of ["Only call after 7pm", "Calls only after 7pm", "Call only Sun-Thurs", "Before 9pm calls only"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  for (const note of ["Text only 24/7", "Text only x102", "Text only extension 4", "No calls 24/7", "Text only. No calls after 9", "No calls after 9. Text only",
                      "Text only 732-555-0199", "Text only (347)578-4191", "Text only 905-0200", "No calls 732-555-0199", "No calls 347.578.4191 x12"])   // a number in a note is no hour
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  for (const note of ["No texts 732-555-0199", "Call only 732-555-0199", "Calls only (347) 578-4191"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  for (const note of ["Text only 9-5", "Text only 9.30-5", "Text only 10-12"])                          // hours, not a number
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  for (const note of ["No calls 9.30-11.30", "No calls 9.30-11.30 2.30-4.30", "No calls 9.30-11.30, 2.30-4.30"])   // one range of hours or two
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  // a refusal may name what the number does not do
  for (const note of ["Can't take calls", "Cannot take calls", "Can not take calls", "Does not take calls", "Doesn't accept calls", "Text only, can't take calls"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  for (const note of ["Cannot receive texts", "Can't receive texts", "Doesn't get texts", "Does not accept texts", "No WhatsApp or texts", "Can't receive text messages"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  // an extension's figure is no hour
  assert.equal(of("No calls extension 12"), "no call, text, text");
  assert.equal(of("No calls ext. 12"), "no call, text, text");
  assert.equal(of("No calls x12 after 9"), "call, text, call");
  // the note asks for a text and no number is in italics: the Text link goes to the number the note stands beside
  const two = { phones: ["732-555-0101", "848-555-0102"], contact_note: "Prefer text" };
  assert.deepEqual(S.contactOf(Object.assign({ contact_note_for: "848-555-0102" }, two)).texts, ["848-555-0102"]);
  assert.deepEqual(S.contactOf(two).texts, ["732-555-0101"]);                                             // under them both: the first
  assert.deepEqual(S.contactOf(Object.assign({ contact_note_for: "999-555-0000" }, two)).texts, ["732-555-0101"]);
  assert.deepEqual(S.contactOf(Object.assign({ contact_note_for: "848-555-0102", texts: ["732-555-0101"] }, two)).texts, ["732-555-0101"]);   // italics say which
  assert.deepEqual(S.contactOf({ phones: ["732-555-0101"], contact_note: "Prefer text", contact_note_for: "732-555-0101" }).texts, ["732-555-0101"]);
});

test("how an ad asks to be reached: the words that lead up to the next way are that way's, not the refusal's", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  // "No calls - leave text": the refusal says nothing more, and "leave" is the text's word. No call link.
  for (const note of ["No calls - leave text", "No calls, send text", "No calls send a text", "No calls. You can text", "No calls use WhatsApp", "No phone calls - use WhatsApp",
                      "Do not call - via text", "Don't call! Leave text", "No calling or can text", "No voice calls, leave text", "Please no calls - prefer text",
                      "No calls, preferably text", "No calls, best to text", "No calls I prefer text", "No calls kindly text", "No calls just text", "No calls only text",
                      "Please do not call, only texts", "Don't call - only texts", "No calls, ok to text", "No calls, rather text", "No calls. Please send me a text",
                      "No calls, contact by text", "No calls - reach me by WhatsApp", "No calls or SMS. Use WhatsApp", "Don't call - only WhatsApp",
                      // shorthand the tidy-up did not spell out is read all the same
                      "Don't call (txts only)", "No calls only txts", "Please no calls- txts only", "Don't call txts", "Please don't call - only txts", "No calls txting only",
                      // "calls or text preferred" (the paper's "CALLS/TEXT PREFERRED"): the text is asked for, not refused
                      "Does not accept calls or text preferred", "Cannot take calls or text preferred", "Never call or text preferred", "No calls or text instead",
                      "No calls or text me", "No calls or text messages only", "Don't call & text message only", "Cannot call & text msgs only",
                      "No calls or text messages preferred", "No calls. Thank you. Text", "No calls thank you text", "No calls thanks, text",
                      "No calls or text is okay", "No calls or text is better", "No calls or text us", "No calls or texts are preferable",
                      // each word that leads up to the next way
                      "No calls, using WhatsApp", "No calls - through WhatsApp", "No calls, reach us with a text", "No calls u can text", "No calls, may text",
                      "No calls, could text", "No calls - should text", "No calls, must text", "No calls - instead text", "No calls, try text", "No calls, better text",
                      "No calls, okay to text", "No calls, fine to text", "No calls, send an sms", "No calls, we text", "No calls, respond by text",
                      "No calls, reply by text", "No calls, always text", "No calls, strictly text", "No calls, prefers text", "No calls, preferred: text",
                      "No calls plz text", "No calls but text", "No calls and text only", "No calls, the text line"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // what the refusal itself goes on to say still counts: a when keeps the call link, and so do words nobody listed
  for (const note of ["No calls after 9, just text", "No calls on Shabbos - leave text", "No calls agents, you can text", "No calls mid-day - use WhatsApp"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  for (const note of ["No calls mid-day, please text", "No calls after 9 - prefer text"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  // with no way named after them, such words are the refusal's own, and nobody listed them: the call link stays
  for (const note of ["No calls leave", "No calls use email", "No calls preferred"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  // "message me" and "write" ask for words, not a call: the refusal is outright. A telephone call is a call.
  for (const note of ["No calls message me", "No phone calls - msg me", "Can't take calls, message us", "No calls - write", "No voice calls (write me)",
                      "Never call & pm me", "No tel. calls text only", "No telephone calls, text", "Text only no incoming calls",
                      "Please don't call or text is ok", "No calls or text is fine", "Don't call & texts are best"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // ... but "or messages" may refuse the text too, and an e-mail is no text: in doubt the call link stays
  for (const note of ["No calls or message", "No calls or messages", "No calls email me", "No calls pm", "No calls shabb.", "No calls on Shab"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  assert.equal(of("Shabb. only text"), "call, text, text");                                // a day, however short: the call link stays
  // a way the note refuses is never the one way it asks for
  for (const note of ["No texts only", "No WhatsApp only", "Don't text - only if urgent"]) assert.ok(!S.contactOf({ phones: ["732-555-0101"], contact_note: note }).noCall, note);
  // "call - only ..." after a refusal is not "calls only": the Text link stays
  for (const note of ["No calls - only if urgent", "Don't call - only emergencies after 9"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
});

test("how an ad asks to be reached: three ways refused in one breath, words that say nothing more, and SMS", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  // every way an "or" or a slash joins is refused, not only the first two: the call link stays, as for "No calls or texts"
  for (const note of ["No calls or texts or WhatsApp", "No calls/texts/WhatsApp", "No calls nor texts nor WhatsApp", "No calls & texts & SMS"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  // a comma parts the refusal from what the ad asks for: no ad refuses every way to reach it
  for (const italic of [true, false]) assert.equal(of("No calls, texts or WhatsApp", italic), "no call, text, text");
  // words after a refusal that say neither when nor of whom leave it outright
  for (const note of ["No calls just text", "No calls but text", "No calls here", "No calls on this line", "No calls taken",
                      "No calls, just not on this line", "No calls just not here"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // SMS is a text
  for (const note of ["SMS only", "No calls or texts, SMS only", "No calls. SMS", "Only SMS"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  for (const italic of [true, false]) assert.equal(of("SMS or calls only", italic), "call, text, text");
  for (const italic of [true, false]) assert.equal(of("No SMS", italic), "call, no text, call");
  // a text asked for in the middle of a note, not at its beginning
  for (const note of ["Calls ok but texting preferred", "Call or text, texting preferred", "Call, texts preferred"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  // a call that fails, in other words than "no answer"
  for (const note of ["Text if no reply", "No response? Text", "No pickup text", "No pick up - text", "If no reply please text",
                      "Text when no reply", "Text when no pickup", "Text upon no response"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  // more ways to refuse, and the advertiser's own call back said with "you"
  for (const note of ["Will not answer calls", "Will not take calls", "Text only, I\u2019ll call you back", "Text only. Will call you back", "No calls write me", "No calls, write"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  for (const note of ["Text not available", "Texts not possible", "Text not welcome"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
});

test("how an ad asks to be reached: hours in front of a refusal, the advertiser's own call, and a refusal said the other way round", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  // "After 9pm no calls" is "No calls after 9pm": the hours limit the refusal wherever they stand, and the call link stays
  for (const note of ["After 9pm no calls", "Shabbos no calls", "Fri or sat no calls", "Sat. no calls", "Shabb. no calls", "Call 9-5. after 5 no calls", "Evenings - no calls",
                      "On Shabbat no calls", "Weekends: don't call", "After 9 no calls please", "Before 10am do not call", "Agents no calls", "Brokers: no calls",
                      "No calls on Shabbat", "No calls Shabbath"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  for (const note of ["After 9pm no texts", "Shabbos no texts", "Weekends - no text"]) assert.equal(of(note), "call, text, call", note);
  // a way is named in the same breath, and whose the hours are is not known: in doubt the ad can still be called ...
  for (const note of ["Call until 9, then no calls", "Text after 6 no calls", "After 9 text only no calls", "Text only after 9 no calls", "Weekdays call, weekends no calls", "Text 9-5 no calls"])
    assert.ok(!S.contactOf({ phones: ["732-555-0101"], contact_note: note }).noCall, note);
  // ... and a refused text is not offered
  for (const note of ["Call after 6 no texts", "Call 9-5 no texts", "Weekdays call no texts", "Agents no texts"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  // a full stop ends the sentence before: its hours are not the refusal's
  for (const note of ["Text after 6. No calls", "Text 9-5. No calls please", "Prefer text after 6pm. Don't call"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // what stands in front and says no when changes nothing
  for (const note of ["Text only no calls", "Prefer text no calls", "Extension 102 no calls", "Text 732-555-0199 no calls", "Text 24/7 no calls", "Text me no calls", "WhatsApp or text no calls"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // thanks, however short
  for (const note of ["No calls thx", "No calls ty", "No calls tks", "No calls thanx", "No calls thnx", "No calls thx text"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // "Text if interested" asks for a text ...
  for (const note of ["Text if interested", "Text if possible", "Text if u can", "Text if you can", "Text if serious", "WhatsApp if interested", "Texts or WhatsApp", "Texting or WhatsApp",
                      "Prefered text", "Prefer by text", "Preferred by text", "Prefer via WhatsApp",
                      // a note that opens with the word asks for it, whatever it goes on to refuse in words nobody listed
                      "Text don't phone", "Text do not phone", "Text not for calls", "Texts please", "Texting is best"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  for (const note of ["Text don't call me", "Don't call me", "Please do not call us", "Text - never call me"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  // ... but a text for when the call fails is a call first, however it is asked for
  for (const note of ["If no answer please text", "No answer? please text", "Call. if no answer please text", "Text only if no answer", "Text me if no answer", "Text or WhatsApp if no answer",
                      "Text if busy", "Text if I don't answer", "Text if you can't reach me", "If not answered text", "If unavailable pls text", "Please text if no reply", "Text if line is busy",
                      "Text if n/a", "Text when no answer", "If N.A. text"])
    { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); }
  // the advertiser's own call is no way the note offers, and a refusal can be said the other way round
  for (const note of ["Text only, will call back", "Text only - i'll call back", "Text only can't answer calls", "Calls not answered. text only", "Can't answer calls, text only", "Text not call",
                      "Text only (not calls)", "Text only, will not answer calls", "Text only, calls not accepted", "Text only. Calls won't be answered", "Texts only - not calls",
                      "WhatsApp messages only", "Only by text", "Text, not calls", "Not taking calls, text", "Won't answer calls - text", "Unable to take calls. Text", "Calls unanswered, text"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note);
  for (const note of ["Text not accepted", "Texts not seen", "Texts won't be answered", "Call, not text", "Call only, texts not seen", "Texts won't be answered call", "Not text", "Can't read texts",
                      "Texts are not monitored", "Calls only - texts unanswered"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  assert.equal(of("Leave message, will call back"), "call, text, call");
  assert.equal(of("Leave message, will call back", false), "call, no text, call");
  for (const italic of [true, false]) assert.equal(of("Text and I'll call you back", italic), "call, text, text");
  assert.equal(of("No call backs"), "call, text, call");                                   // not the advertiser's call back: words nobody listed
});

test("how an ad asks to be reached: every word of the note reader's lists is asked for by name", () => {
  // The sixth check dropped one word at a time from these lists and every test passed, though the page then gave an
  // ad other links. Each wording here is one such word; the answers are the page's own, as CLAUDE.md gives them.
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  const plain = (note) => { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); };
  const both = (note, want) => { for (const italic of [true, false]) assert.equal(of(note, italic), want, note); };
  // a short day or hour with its full stop, and of whom, in front of a refusal: the call link stays
  for (const note of ["Sun. no calls", "Mon. no calls", "Tue. no calls", "Tues. no calls", "Wed. no calls", "Thu. no calls", "Thur. no calls", "Thurs. no calls", "Fri. no calls",
                      "Sat. no calls", "Shab. no calls", "Shabb. no calls", "Wkend. no calls", "Wkends. no calls", "Eve. no calls", "Eves. no calls",
                      "Realtors no calls", "Agents no calls", "Brokers no calls"]) plain(note);
  // text only, said with "only" in front
  for (const note of ["Only via text", "Only by text", "Only through text", "Only a text", "Only text", "Only texts", "Only texting", "Only sms", "Only whatsapp"]) both(note, "no call, text, text");
  // a text is asked for after a call was named
  for (const note of ["Call or text, text is preferred", "Call, text preferable", "Call or text. texts are preferred", "Call or text, texting preferred", "Call or text, text prefered"])
    both(note, "call, text, text");
  // a text for when the call fails is a call first
  for (const note of ["Text if unanswered", "Text if i cannot get through", "Text if line isn't answered", "Text if we don't answer", "Text if phone is busy", "Text if unavailable",
                      "Text if unable to reach", "Text if you can't reach me", "Text if it doesn't ring", "Text if i didn't answer", "Text if number is n/a", "Text if no pickup",
                      "Text if no pick up", "Text if the line is not answered", "Text if u cannot get through", "Text if we are not in", "Text if i am unavailable"]) plain(note);
  // refusals, said either way round
  for (const note of ["Cannot pick up calls", "Can't pick up calls", "Not answering calls", "Not taking calls", "Not accepting calls", "Not able to take calls", "Unable to take calls",
                      "Will not take calls", "Does not take calls", "Can not take calls", "Calls never answered", "Calls aren't answered", "Calls are not answered", "Calls won't be answered",
                      "Calls will not be answered", "Calls cannot be answered", "Calls can not be taken", "Calls not accepted", "Calls not taken", "Calls go unanswered",
                      "Calls not possible", "Calls not welcome", "Calls not allowed", "Calls get unanswered", "No texts after 9 no calls", "Text after 6; no calls"])
    both(note, "no call, text, text");
  for (const note of ["Don't check texts", "Not checking texts", "Don't read texts", "Not reading texts", "Not receiving texts", "Not getting texts", "Cannot receive texts",
                      "Texts are never read", "Texts not received", "Texts not seen", "Texts not checked", "Texts not monitored", "Texts not read", "Texts not available",
                      "Texts aren't seen", "Texts don't get read", "Texts isn't possible", "Texts can't be received"]) both(note, "call, no text, call");
  // every spelling of "shtiebel" the search knows, typed whole
  const shuls = [{ name: "Mordy's Shtiebel", lat: 40.1186, lng: -74.2567, town: "Lakewood", address: "15 Delaware Trail", aka: [] },
    { name: "Gerrer Shteibel", lat: 40.09, lng: -74.21, town: "Lakewood", address: "1 Fourth St", aka: [] },
    { name: "Belz Shtibel - Toms River", lat: 40.0, lng: -74.2, town: "Toms River", address: "1 Main St", aka: [] }];
  S.enrich([L({ id: "a", location: "Pawnee Area", comments: "Beautiful new short term, not far from Mordy's shteibel. Avoid Route 9." })]);
  const place = (q) => { const r = S.placeIntent(q, [], [], shuls, {}); return r ? r.item.name + (r.typo ? " ?" : "") + (r.rest ? " + " + r.rest : "") : null; };
  for (const w of ["shtiebel", "shteibel", "shtibel", "shtiebl", "shteibl", "shtibl", "shtieble", "shtible"]) {
    assert.equal(place("mordy " + w), "Mordy's Shtiebel", w);
    assert.equal(place("belz " + w), "Belz Shtibel - Toms River", w);
    assert.equal(place(w), "Gerrer Shteibel", w);
  }
});

test("how an ad asks to be reached: every word of the lists the sixth round added is asked for by name", () => {
  // One word at a time was dropped from WAY_FAILS, CALL_FIRST, CALL_IF, CALL_AFTER, TEXT_SECOND, NOTHING_FAILS, NO_WHEN,
  // HEDGED and SAID_OF_ALL (tools/faults.json), and for 128 of the 225 words no test failed. Each wording here holds one.
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  const plain = (note) => { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); };
  const both = (note, want) => { for (const italic of [true, false]) assert.equal(of(note, italic), want, note); };
  // a note that opens with texting and says it fails: no Text link, italics or not (the way, the helping verb, the refusing word, what fails)
  for (const note of ["Text messages don't work", "Text msgs don't work", "SMS doesn't work", "Texting is disabled",
                      "Texts are blocked", "Texts will be ignored", "Texts get blocked", "Text gets blocked",
                      "Texts go to spam", "Texting goes to spam", "Texts didn't go through", "Texts won't go through",
                      "Texts can't get through", "Texting isn't working", "Texts aren't working", "Texts never work",
                      "Texts no longer work", "Texts don't come through", "Texts not coming through", "Texts don't get through",
                      "Texts not getting through", "Texting not enabled", "Texting not supported", "Texting is not an option",
                      "Texts not going through", "Texting fails", "Texts failed", "Texts failing",
                      "Texts fail", "Texting off", "Texts to spam", "Texts do not work",
                      "Texting does not work", "Texts did not go through", "Texts will not go through", "Texts cannot get through",
                      "Texts can not get through", "Texts will not be working"]) both(note, "call, no text, call");
  // WhatsApp failing leaves a plain text possible: the Text link is the italics' to give
  for (const note of ["WhatsApp doesn't work", "WhatsApp does not work", "WhatsApp disabled"]) plain(note);
  // a text for when the call fails is a call first: who does not answer, and how it is said
  for (const note of ["Text if my line is busy", "Text if no one answers", "Text if noone picks up", "Text if the phone does not answer",
                      "Text if I did not answer", "Text if call wasn't answered", "Text if unreachable", "Text if no luck",
                      "Text if the voicemail picks up", "Text if my voicemail picks up", "Text if my mailbox is full", "Text if it goes to mailbox",
                      "Text if you are unable", "Text if your call is missed", "Text if number is busy", "Text if we're busy",
                      "Text if we are unavailable", "Text if I am not answering", "Text if line n/a", "Text if I cannot answer",
                      "Text if it isn't answered", "Text if I didn't answer", "Text if phone doesn't answer", "Text if u can't reach me",
                      "Text if no pickup", "Text if no response", "Text if calls unanswered"]) plain(note);
  // the call is what the note falls back on: it asks for a text, and leads with it
  for (const note of ["Text first - calls only if no reply", "Text first - calling only if no reply", "Text first - call me if no reply",
                      "Text first, call us if no reply", "Text first - call when no reply", "Text first. If no response call",
                      "Text first. If no pickup call", "Text first. If no pick up call", "Text first. If no answer call",
                      "Text first. If not, call", "Text first. If not answered call", "Text first. If no reply then call",
                      "Text first. If no reply please call", "Text first. If no reply pls call", "Text first. If no reply just call",
                      "Text first. If no reply call me", "Text first. If no reply call us", "Text first. If no reply call or text again",
                      "Text first. If no reply call and please text", "Text first if no reply call prefer text", "Text first. If no reply call please",
                      "Text first. If no reply call pls", "Text first. If no reply call plz", "Text first if no reply call best to text",
                      "Text first if no reply call better to text", "Text first if no reply call text preferred", "Text first. If no reply call, thanks",
                      "Text first. If no reply call; thanks", "Text first. If no reply call!", "Text first (if no reply call)",
                      "Text first. If no reply call - thanks"]) both(note, "call, text, text");
  // ... unless the text is itself for when a call fails: then the call comes first, whatever call is named after it
  for (const note of ["Texts if busy. No reply? Call", "Texting if busy. No reply? Call", "WhatsApp if busy. No reply? Call",
                      "SMS if busy. No reply? Call", "Text me if busy. No reply? Call", "Text us if busy. No reply? Call",
                      "Text only if busy. No reply? Call", "Text when busy. No reply? Call", "Text upon no answer. If no reply call",
                      "Text if not answered. No reply? Call", "Text if n/a. No reply? Call", "Text if na. No reply? Call",
                      "Text if unavailable. No reply? Call", "Text if I don't answer. No reply? Call", "Text if we don't answer. No reply? Call",
                      "Text if you get no answer. No reply? Call", "Text if u get no answer. No reply? Call", "Text if line busy. No reply? Call",
                      "Text if phone busy. No reply? Call"]) plain(note);
  // ("no reply" and "no response" are said of a text)
  for (const note of ["Text if no response. No reply? Call", "Text if no reply. No reply? Call"]) both(note, "call, text, text");
  // the reply is the text's own, with its hours, or nothing fails: the note still asks for a text
  for (const note of ["No reply on Shabbos - text only", "Text only. No answer till 9", "Text only. No reply before 9", "Text only, no reply until 9",
                      "Text only - no reply till 9", "Text only. No reply during work", "Text only. No reply from 9-5", "Text only. No reply at night",
                      "Text only. No reply Shabbos", "Text only. No response after 9", "Text only; no reply on Shabbos", "Text only: no reply on Shabbos",
                      "Text only! No reply on Shabbos", "Text only (no reply on Shabbos)", "Text if it is not urgent", "Text if it's not urgent",
                      "Text if not an emergency", "Text if not local", "Text if not a rush", "Please text if not urgent"]) both(note, "call, text, text");
  // words in front of a flat refusal that say neither when nor of whom: no call link
  for (const note of ["No agents, no calls", "No brokers, no calls", "No realtors, no calls", "No solicitors - no calls",
                      "No telemarketers no calls", "We are closed - no calls", "Text 1st - no calls", "Text 2nd line - no calls",
                      "Text 3rd - no calls", "Text 4th - no calls"]) both(note, "no call, text, text");
  // a refusal that is only sometimes one: the call link stays
  for (const note of ["May not answer calls", "Might not answer calls", "Maybe won't answer calls", "Sometimes can't answer calls",
                      "Often can't answer calls", "Usually can't take calls", "Probably won't answer calls"]) plain(note);
  // the words that may stand straight before "calls not answered" where it is said of every call
  for (const note of ["Prefer texting calls not answered", "Send sms calls not answered", "Text msgs calls not answered",
                      "Text me calls not answered", "Text us calls not answered", "Text please calls not answered", "Text pls calls not answered",
                      "Text plz calls not answered", "Text preferred calls not answered", "Text only thanks calls not answered", "Thank you calls not answered",
                      "Text ok but calls not answered", "Busy so calls not answered", "Any calls not answered", "All calls not answered",
                      "Sorry calls not answered", "Text ok calls not answered", "Text okay calls not answered", "Text first calls not answered",
                      "Text anytime calls not answered", "Text for info calls not answered", "WhatsApp too calls not answered", "WhatsApp also calls not answered",
                      "Text is best calls not answered", "Text is better calls not answered", "Ext 4 calls not answered", "x102 calls not answered",
                      "WhatsApp and calls not answered", "Text or calls not answered"]) both(note, "no call, text, text");
  // "when", "unless" and "in case" before it: what happens if, not a refusal
  for (const note of ["Call when texts not answered", "Call unless texts not answered", "Call in case text not answered"]) plain(note);
  // every shorthand of thanks says nothing more
  for (const note of ["No calls thx", "No calls thnx", "No calls thanx", "No calls tnx", "No calls tks", "No calls thks", "No calls thnks", "No calls ty"]) both(note, "no call, text, text");
  // two ways refused together ("Texts and calls not answered" had a Text link and no call link): the call link stays and the Text link goes, as for "No calls or texts"
  for (const note of ["Texts and calls not answered", "Calls and texts not answered", "Texts/calls not answered", "Texts & calls not accepted",
                      "Texting or calls not possible", "Text messages and calls not answered", "Email. Texts and calls not answered", "Texts and calls unanswered",
                      "No late calls/texts not received"]) both(note, "call, no text, call");
  for (const note of ["Text msgs and calls not answered", "Texting and calls not answered", "Texts or calls not answered", "Text messages & calls unanswered"]) both(note, "call, no text, call");
  // the helping words of a refusal said the other way round
  for (const note of ["Texting is not possible", "Text goes unanswered", "Text gets unanswered"]) both(note, "call, no text, call");
  for (const note of ["Calls don't get answered", "Calls won't get answered", "Calls not being answered"]) both(note, "no call, text, text");
  for (const note of ["Both texts and calls not answered", "Sorry, texts and calls not answered", "All texts and calls not answered", "Any texts or calls not answered",
                      "Email only, texts and calls not answered", "No texts/calls not answered", "Texts or WhatsApp not accepted"]) both(note, "call, no text, call");
  // ... with a when, both links stay
  for (const note of ["Texts and calls not answered on Shabbos", "Calls and texts not answered on Shabbos"]) plain(note);
  // ... but a text asked for, and then calls refused, is no such pair
  for (const note of ["Text, calls not answered", "Text and calls not answered", "Only texts, calls not answered", "Sms, calls not answered", "Only texts and calls not answered", "Prefer texts and calls not answered",
                      "Prefer text and calls not answered"]) both(note, "no call, text, text");
  // ... and a question is no statement: what to do when neither is answered
  both("Texts and calls not answered? Email", "call, text, text");
});

test("how an ad asks to be reached: some calls only, a call nobody returns, words in front that say no when, and which way is the fallback", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic === false ? [] : ["732-555-0101"], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  const plain = (note) => { assert.equal(of(note), "call, text, call", note); assert.equal(of(note, false), "call, no text, call", note); };
  const textOnly = (note) => { for (const italic of [true, false]) assert.equal(of(note, italic), "no call, text, text", note); };
  // "Blocked calls not answered" is said of those calls: the others are answered, and the call link stays. "Calls not
  // answered" is a refusal only where no word nobody listed stands straight before it.
  for (const note of ["Blocked calls not answered", "Private calls not answered", "Restricted calls not answered", "Unknown calls not answered", "Spam calls not answered",
                      "Anonymous calls not accepted", "Collect calls not accepted", "Missed calls not returned", "Missed calls won't be returned", "Sales calls not welcome",
                      "Blocked calls unanswered", "Blocked calls not answered. text ok", "Blocked calls not answered - text", "Video calls not accepted",
                      "International calls not accepted", "Picture calls unanswered"]) plain(note);
  for (const note of ["Calls not answered", "Calls unanswered", "All calls unanswered", "Phone calls not answered", "Incoming calls not accepted", "Voice calls not accepted - text",
                      "Calls not accepted, texts only", "Text only calls not answered", "Prefer text calls not answered", "Text me, calls not answered",
                      "Please text - calls not answered", "Texts only. Calls never answered", "Calls aren't answered", "Calls go unanswered", "Calls not taken"]) textOnly(note);
  // one call that is not answered is a call that fails, and a question is no statement: "Call not answered? Text" is a call first
  for (const note of ["Call not answered? Text", "Call not answered - text", "Call not answered", "Calls not answered? Text"]) plain(note);
  plain("Call if text not answered");                       // the text is the one that may fail: nothing is refused
  plain("Call, if not text");
  for (const italic of [true, false]) assert.equal(of("Text not answered? Call", italic), "call, text, text");
  // a call that is not returned, or not always answered, is still a call that can be made
  for (const note of ["Calls not returned", "Calls won't be returned", "Calls will not be returned", "Won't return calls", "Can't return calls", "Cannot return calls",
                      "Don't return calls", "Not returning calls", "Unable to return calls", "Will not return calls", "May not answer calls", "Might not answer calls",
                      "May not pick up calls", "I may not answer calls", "Leave message - calls not returned", "Won't return calls - call again", "Unable to return calls - text",
                      "No calls returned", "No calls will be returned", "No calls returned w/o message"]) plain(note);
  for (const note of ["Won't answer calls", "Not taking calls", "Cannot pick up calls", "Not able to take calls", "Not answering calls"]) textOnly(note);
  for (const note of ["May not get texts", "Don't check texts", "Not receiving texts", "Texts are never read", "Texts not received", "No texts returned"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  // in front of "No calls", words that say neither when nor of whom change nothing: the brokers are refused themselves,
  // "I am" is no hour, and "if interested" / "when ready" / "1st" belong to the text
  for (const note of ["No brokers, no calls", "No agents no calls", "No agents/no calls", "I am deaf - no calls", "Text if interested - no calls", "Text when ready - no calls",
                      "Text 1st - no calls", "If interested text no calls", "Owner. no agents no calls. text", "Moshe - no calls"]) textOnly(note);
  for (const note of ["Work # - no calls", "If late no calls", "Erev Shabbos no calls", "Realtors no calls", "Sun. no calls", "Fri. no calls", "Wkends. no calls", "Eves. no calls"]) plain(note);
  assert.ok(!S.contactOf({ phones: ["732-555-0101"], contact_note: "Call if urgent, otherwise no calls" }).noCall);     // a call offered in front: a doubt
  // the call is what the note falls back on, the reply is the text's own, or nothing fails at all: the ad asks for a text
  for (const note of ["Text first - call if no reply", "Prefer text. Call if no reply", "Text only. Call if no reply", "Text 1st if no answer call", "Text only. No reply on Shabbos",
                      "Text only, no response after 9", "Please text if not urgent", "Prefer text if not urgent", "Text only if not urgent", "Prefer text, call if no reply",
                      "Prefer text - if no reply call", "Prefer text if no reply call", "Please text if no reply call", "Text me if no reply call", "Best to text if no reply call",
                      "Call if no reply, prefer text", "Call if no reply please text", "Call if no response - text preferred", "If no reply call, prefer text",
                      "If no reply call please text", "If no reply call text preferred", "Text first - call if no answer"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, text, text", note);
  // ... and a text for when the call fails is a call first, whoever does not answer
  for (const note of ["Text if I'm busy", "Text if im busy", "Text if I do not answer", "Text if we do not answer", "Text if nobody answers", "Text if nobody picks up",
                      "Text if we're not home", "Text if mailbox full", "Text if voicemail full", "Text if it goes to voicemail", "Text if missed", "Please text if I do not answer",
                      "Text if no answer, call", "Text if unanswered", "Text if we don't answer", "Text if I cannot get through", "Text if line isn't answered", "Text if phone is busy",
                      "Text if the line is busy", "Text if calls not answered", "Text if call not answered", "Text if your call is not answered", "Call if no answer please text",
                      "Call if no answer text", "Call, if no answer text", "Call or text if no answer"]) plain(note);
  for (const italic of [true, false]) assert.equal(of("Text or call if no answer", italic), "call, text, text");       // the call is the one with the "if"
  // a note that opens with the word and says that way fails asks for no text, and a text to such a number is lost unheard
  for (const note of ["Texts don't work", "Texts dont work", "Texts don't work - call", "Texts not working", "Texting doesn't work", "Texts don't go thru", "Texts blocked", "Texts off",
                      "Texting disabled", "Texts not supported", "Texts will be ignored", "Texts go to spam", "Text doesn't work", "Text disabled"])
    for (const italic of [true, false]) assert.equal(of(note, italic), "call, no text, call", note);
  plain("WhatsApp not working");                            // a plain text may still arrive: the italics' Text link stays
  for (const italic of [true, false]) assert.equal(of("Text off hours", italic), "call, text, text");
});

test("how an ad asks to be reached: a listing of another shape is answered, never a throw", () => {
  const P = "732-555-0101";
  for (const x of [null, undefined, {}, { phones: null }, { phones: P, contact_note: "Text only" }, { phones: 7325550101, contact_note: "Text only" }, { phones: [P], texts: 1 },
                   { phones: [P], texts: P }, { phones: [P], texts: true }, { phones: [P], texts: {} }, { phones: [P], texts: null, contact_note: 5 },
                   { phones: [P], contact_note: ["Text only"] }, { phones: [P], contact_note: {} }, { phones: [P, P], contact_note: "x", contact_note_for: 7 }]) {
    const c = S.contactOf(x), said = JSON.stringify(x);
    assert.ok(Array.isArray(c.texts), said);
    assert.equal(typeof c.noCall, "boolean", said);
    assert.ok(c.first === "call" || c.first === "text", said);
    assert.equal(typeof c.note, "string", said);
    assert.equal(typeof c.noteFor, "string", said);
  }
  assert.deepEqual(S.contactOf({ phones: P, contact_note: "Text only" }).texts, []);       // numbers that are no list: no number, no link
  assert.deepEqual(S.contactOf({ phones: [P], texts: P }).texts, []);
  assert.deepEqual(S.contactOf({ phones: [P], texts: [P] }).texts, [P]);
});

test("how an ad asks to be reached: a note beside one of several numbers belongs to that number", () => {
  const two = { phones: ["732-555-0101", "848-555-0102"], texts: ["732-555-0101"], contact_note: "Extension 102" };
  assert.equal(S.contactOf(Object.assign({ contact_note_for: "732-555-0101" }, two)).noteFor, "732-555-0101");
  assert.equal(S.contactOf(Object.assign({ contact_note_for: "848-555-0102" }, two)).noteFor, "848-555-0102");
  assert.equal(S.contactOf(two).noteFor, "");                                                             // under them both
  assert.equal(S.contactOf(Object.assign({ contact_note_for: "999-555-0000" }, two)).noteFor, "");        // not one of its numbers
  assert.equal(S.contactOf({ phones: ["732-555-0101"], contact_note: "Extension 102", contact_note_for: "732-555-0101" }).noteFor, "");   // one number: nothing to tell apart
  assert.equal(S.contactOf({ phones: ["732-555-0101", "848-555-0102"], contact_note_for: "732-555-0101" }).noteFor, "");                  // no note
  // how to reach the ad stays one answer for the whole ad: "Text only" beside one number means no call link on either
  const only = S.contactOf({ phones: ["732-555-0101", "848-555-0102"], contact_note: "Text only", contact_note_for: "732-555-0101" });
  assert.deepEqual([only.noCall, only.texts, only.noteFor], [true, ["732-555-0101", "848-555-0102"], "732-555-0101"]);
});

const mentions = (rows, q) => S.searchAll(rows, Object.assign(S.defaultState(), { q })).matches.map((x) => x.id).sort();

test("search: the note under the number says how to reach the ad, not what the home is, so it is not searched", () => {
  const rows = S.enrich([L({ id: "a", contact_note: "Text or WhatsApp", texts: ["732-555-0101"] }),
    L({ id: "notext", basement: true, comments: "Bright and new.", contact_note: "No text" }),
    L({ id: "prefer", comments: "Large rooms.", contact_note: "Prefer text" }),
    L({ id: "ext", comments: "Quiet block.", contact_note: "Extension 55" }),
    L({ id: "says", type: "House", comments: "No basement. Prefer a single. WhatsApp for pictures." })]);
  assert.deepEqual(mentions(rows, "whatsapp"), ["says"]);
  assert.deepEqual(mentions(rows, "prefer single"), ["says"]);
  assert.deepEqual(mentions(rows, "no basement"), ["says"]);                 // not the basement apartment whose note says "No text"
  assert.deepEqual(mentions(rows, "extension"), []);
  // a note "Extension 55" does not make a 55+ listing, by the word or by the filter
  assert.equal(rows.find((x) => x.id === "ext")._age55, false);
  assert.deepEqual(mentions(rows, "55+"), []);
  assert.deepEqual(mentions(rows, "55"), []);
  assert.deepEqual(S.search(rows, Object.assign(S.defaultState(), { age55: true })), []);
});

test("search: a word of its own is never read as a typo of another (finished is not furnished); an ad's slip is still found", () => {
  const rows = S.enrich([
    L({ id: "finished", type: "House", comments: "Finished basement. Four bedrooms." }),
    L({ id: "furnishedBsmt", comments: "Furnished basement apartment." }),
    L({ id: "furnished", comments: "Fully furnished, one bedroom." }),
    L({ id: "plain", comments: "Large porch. Renovated." }),
    L({ id: "redo", comments: "We renovate every year." })]);
  assert.deepEqual(mentions(rows, "finished basement"), ["finished"]);
  assert.deepEqual(mentions(rows, "finished"), ["finished"]);
  assert.deepEqual(mentions(rows, "furnished"), ["furnished", "furnishedBsmt"]);
  assert.deepEqual(S.relatedWords("finished"), []);                        // and it is not offered as "also matching furnished"
  // a real typo still finds its word, and a word still finds its own other forms
  assert.deepEqual(mentions(rows, "furnishd"), ["furnished", "furnishedBsmt"]);
  assert.deepEqual(mentions(rows, "basment"), ["finished", "furnishedBsmt"]);
  assert.deepEqual(mentions(rows, "bedroom"), ["finished", "furnished"]);
  assert.deepEqual(mentions(rows, "bedrooms"), ["finished", "furnished"]);
  assert.deepEqual(mentions(rows, "renovatd"), ["plain", "redo"]);
  assert.deepEqual(mentions(rows, "renovated"), ["plain", "redo"]);
  assert.deepEqual(mentions(rows, "renovate"), ["plain", "redo"]);
  // whatever a week's list says: here nobody says "finished", and it is still not "furnished" (nor the other way round)
  const other = S.enrich([L({ id: "f", comments: "Fully furnished." }), L({ id: "g", comments: "Unfurnished. Big yard." }),
                          L({ id: "h", type: "House", comments: "Unfinished basement." }),
                          L({ id: "either", comments: "Unfurnished or furnished, as you like." })]);
  assert.deepEqual(mentions(other, "finished"), []);
  // a word that "un" turns round is not said: "unfinished basement" is no "finished basement", "unfurnished" not "furnished"
  assert.deepEqual(mentions(other, "finished basement"), []);
  assert.deepEqual(mentions(other, "unfinished basement"), ["h"]);
  assert.deepEqual(mentions(other, "basement"), ["h"]);
  assert.deepEqual(mentions(other, "unfinished"), ["h"]);
  assert.deepEqual(mentions(other, "unfurnished"), ["either", "g"]);
  assert.deepEqual(mentions(other, "furnished"), ["either", "f"]);
  assert.deepEqual(mentions(other, "furnish"), ["either", "f"]);            // a piece of a word still finds it
  assert.deepEqual(mentions(S.enrich([L({ id: "u", comments: "Sunroom. Laundry." })]), "room"), ["u"]);   // "un" inside a word is no "un-"
  // ... and a listing that says the word both ways does say it
  assert.deepEqual(mentions(S.enrich([L({ id: "both", type: "House", comments: "Unfinished attic, finished basement." })]), "finish"), ["both"]);
  // the first list's words went with its listings: searching it again after another list was read gives the same answer
  assert.deepEqual(mentions(rows, "finished basement"), ["finished"]);
});

test("search: family, minimum and required are words of their own even when one listing says them", () => {
  // The published search read each by its sound as one of its own words: "family" as "female" (ads that say "girl"),
  // "minimum" as "minyan" (19 ads that say "shul", Dec. 23, 2026), "required" as "retired" (a 55+ word).
  const rows = S.enrich([
    L({ id: "fam", comments: "Single family house." }),
    L({ id: "girl", comments: "Prefer single girl." }),
    L({ id: "min", comments: "Short term, minimum 2 months." }),
    L({ id: "shul", comments: "Close to shul and shopping." }),
    L({ id: "req", comments: "References required." }),
    L({ id: "old", comments: "Quiet 55+ community." })]);
  assert.deepEqual(mentions(rows, "family"), ["fam"]);
  assert.deepEqual(mentions(rows, "minimum"), ["min"]);
  assert.deepEqual(mentions(rows, "required"), ["req"]);
  assert.deepEqual(S.relatedWords("family"), []);
  assert.deepEqual(S.relatedWords("minimum"), []);
  assert.deepEqual(S.relatedWords("required"), []);
  // the search's own words still find their ads, and a real slip of one is still read
  assert.deepEqual(mentions(rows, "female"), ["girl"]);
  assert.deepEqual(mentions(rows, "minyan"), ["shul"]);
  assert.deepEqual(mentions(rows, "retired"), ["old"]);
  assert.deepEqual(mentions(rows, "minyon"), ["shul"]);
});

test("search: a word that three or more listings use is a word of its own; one that one or two use may be a slip", () => {
  const many = (word, n, more) => Array.from({ length: n }, (_, i) => L({ id: word + (i + 1), comments: word + " number " + (i + 1) + "." })).concat(more);
  // plurals and other endings are the same word however many listings use each
  const forms = S.enrich(many("Floors", 3, many("Floor", 3, many("Months", 3, many("Month", 3, [])))));
  assert.deepEqual(mentions(forms, "floors"), ["Floor1", "Floor2", "Floor3", "Floors1", "Floors2", "Floors3"]);
  assert.deepEqual(mentions(forms, "months"), ["Month1", "Month2", "Month3", "Months1", "Months2", "Months3"]);
  const endings = S.enrich(many("Upgraded", 3, many("Upgrades", 3, [])));
  assert.deepEqual(mentions(endings, "upgraded"), ["Upgraded1", "Upgraded2", "Upgraded3", "Upgrades1", "Upgrades2", "Upgrades3"]);
  assert.deepEqual(mentions(endings, "upgrades"), ["Upgraded1", "Upgraded2", "Upgraded3", "Upgrades1", "Upgrades2", "Upgrades3"]);
  // two words that sound alike, each used by three listings, are two words ("minute" found every "month")
  assert.deepEqual(mentions(S.enrich(many("Minute", 3, many("Month", 3, []))), "minute"), ["Minute1", "Minute2", "Minute3"]);
  // ... and where only one or two listings use either of them, it may be a slip for the other, as it always was
  assert.deepEqual(mentions(S.enrich(many("Minute", 2, many("Month", 3, []))), "minute"), ["Minute1", "Minute2", "Month1", "Month2", "Month3"]);
  assert.deepEqual(mentions(S.enrich(many("Minute", 3, many("Month", 2, []))), "minute"), ["Minute1", "Minute2", "Minute3", "Month1", "Month2"]);
  // "studio" is one of the search's own words, so it is a word however few listings use it: never a slip for "study"
  assert.deepEqual(mentions(S.enrich(many("Studio", 1, many("Study", 3, []))), "studio"), ["Studio1"]);
  // an advertiser's slip is found by the right spelling and the right spelling by the slip, also when two ads share it
  const slip = S.enrich(many("Separate", 3, [L({ id: "oops1", comments: "Seperate entrance." }), L({ id: "oops2", comments: "Seperate entrance, new." })]));
  assert.deepEqual(mentions(slip, "separate"), ["Separate1", "Separate2", "Separate3", "oops1", "oops2"]);
  assert.deepEqual(mentions(slip, "seperate"), ["Separate1", "Separate2", "Separate3", "oops1", "oops2"]);
  // one of the search's own words (garage) is a word whoever uses it: "garbage", used by three listings, is not it mistyped
  const park = L({ id: "park", comments: "Parking for two cars." }), car = L({ id: "car", comments: "Two car garage." });
  const three = S.enrich(many("Garbage", 3, [Object.assign({}, park), Object.assign({}, car)]));
  assert.deepEqual(mentions(three, "garbage"), ["Garbage1", "Garbage2", "Garbage3"]);
  assert.deepEqual(mentions(three, "garage"), ["car", "park"]);              // parking and garage are one group of words
  // used once, "garbage" may be "garage" mistyped, as before: asked of this list the answer is this list's, not the last one's
  const once = S.enrich(many("Garbage", 1, [Object.assign({}, park), Object.assign({}, car)]));
  assert.deepEqual(mentions(once, "garbage"), ["Garbage1", "car", "park"]);
  assert.deepEqual(mentions(three, "garbage"), ["Garbage1", "Garbage2", "Garbage3"]);
  // a word counts once for a listing, however often the listing says it
  const said = S.enrich([L({ id: "g", comments: "Garbage, garbage and more garbage. Garbage!" }), Object.assign({}, car)]);
  assert.deepEqual(mentions(said, "garbage"), ["car", "g"]);
});

test("search: the paper's marks answer 'basement' and 'furnished', but not a search about a home's own basement or a 'no'", () => {
  const rows = S.enrich([
    L({ id: "skinny", basement: true, comments: "Newly finished. No pets. Full kitchen." }),           // a basement apartment that never says so
    L({ id: "house", type: "House", comments: "Finished basement, full basement kitchen." }),
    L({ id: "none", type: "House", comments: "No basement. Not furnished." }),
    L({ id: "light", furnishing: "furnished", comments: "No smoking. Close to shul." }),               // a light box: furnished, in no words
    L({ id: "split", furnishing: "optional", comments: "Top floor." }),                                // a split box: furnished or not, as the tenant likes
    L({ id: "dark", furnishing: "unfurnished", comments: "New paint." }),                              // a dark box: not furnished
    L({ id: "den", den: true, comments: "Without a porch." })]);
  assert.deepEqual(mentions(rows, "basement"), ["house", "none", "skinny"]);
  assert.deepEqual(mentions(rows, "furnished"), ["light", "none", "split"]);  // the keyword finds the words too; the Furnished filter does not take "Not furnished"
  assert.deepEqual(S.search(rows, Object.assign(S.defaultState(), { furnished: true })).map((x) => x.id).sort(), ["light", "split"]);
  assert.deepEqual(mentions(rows, "den"), ["den"]);
  assert.deepEqual(mentions(rows, "basment"), ["house", "none", "skinny"]);  // a typo of the mark's word
  for (const q of ["finished basement", "full basement", "unfinished basement", "partial basement", "walkout basement", "walk-out basement"])
    assert.ok(!mentions(rows, q).includes("skinny"), q);
  assert.deepEqual(mentions(rows, "finished basement"), ["house"]);
  assert.deepEqual(mentions(rows, "full basement"), ["house"]);
  assert.deepEqual(mentions(rows, "no basement"), ["none"]);
  assert.deepEqual(mentions(rows, "not furnished"), ["none"]);
  assert.deepEqual(mentions(rows, "without furnished"), []);
  assert.deepEqual(mentions(rows, "basement kitchen"), ["house", "skinny"]);  // an ordinary second word: the mark still answers
  // only the word straight after "no" or "full" is set aside: the mark still answers one further on, or one before it
  assert.deepEqual(mentions(rows, "no smoking furnished"), ["light"]);
  assert.deepEqual(mentions(rows, "furnished no smoking"), ["light"]);
  assert.deepEqual(mentions(rows, "full kitchen basement"), ["house", "skinny"]);
  // a mark is found by its word, from the word's beginning on, never by a piece of it as an ad's own words are
  assert.deepEqual(mentions(rows, "basem"), ["house", "none", "skinny"]);
  assert.deepEqual(mentions(rows, "furni"), ["light", "none", "split"]);
  assert.deepEqual(mentions(rows, "ement"), ["house", "none"]);              // in "basement" as the ads wrote it
  assert.deepEqual(mentions(rows, "shed"), ["house", "none", "skinny"]);     // in "finished" and "furnished" as the ads wrote them
  assert.deepEqual(mentions(rows, "bas"), ["house", "none", "skinny"]);      // three letters: the beginning of a word, the mark's too
});

test("search: punctuation typed with a word is not part of the word", () => {
  const rows = S.enrich([
    L({ id: "skinny", basement: true, comments: "Bright and new." }),
    L({ id: "light", furnishing: "furnished", furnished: true, comments: "Two rooms, washer/dryer." }),
    L({ id: "both", basement: true, furnishing: "furnished", furnished: true, comments: "Quiet 55+ community." }),
    L({ id: "says", type: "House", comments: "Furnished basement, $2,000 a month." }),
    L({ id: "plain", type: "House", comments: "Top floor..." }),
    L({ id: "feet", type: "House", comments: "A house of 2,000 square feet" }),
    L({ id: "shul", type: "House", comments: "Next to the shul" })]);
  assert.deepEqual(mentions(rows, "basement."), mentions(rows, "basement"));
  assert.deepEqual(mentions(rows, "basement."), ["both", "says", "skinny"]);
  for (const q of ["furnished, basement", "basement, furnished", "basement,furnished", "furnished; basement", "(furnished) basement!", "\"furnished\" basement",
                   "furnished , basement", "furnished - basement", " ,furnished basement, ", "furnished,,basement", "furnished;basement"])
    assert.deepEqual(mentions(rows, q), ["both", "says"], q);
  assert.deepEqual(mentions(rows, "basement apt."), ["both", "skinny"]);
  // what is inside a word stays: 55+, a slash, a hyphen, a figure with its comma
  assert.deepEqual(mentions(rows, "55+"), ["both"]);
  assert.deepEqual(mentions(rows, "55+,"), ["both"]);
  assert.deepEqual(mentions(rows, "55+,basement"), ["both"]);              // a comma after a sign, or beside one figure, parts two words
  assert.deepEqual(mentions(rows, "basement,55+"), ["both"]);
  assert.deepEqual(mentions(rows, "house,2,000"), ["feet", "says"]);
  assert.deepEqual(S.queryTerms("pool,3 br; $2,000,furnished"), ["pool", "3", "br", "$2,000", "furnished"]);
  assert.deepEqual(mentions(rows, "washer/dryer."), ["light"]);
  assert.deepEqual(mentions(rows, "w/d"), ["light"]);
  assert.deepEqual(mentions(rows, "$2,000"), ["says"]);                    // the dollar sign is part of what was typed
  assert.deepEqual(mentions(rows, "($2,000)"), ["says"]);
  assert.deepEqual(mentions(rows, "2,000"), ["feet", "says"]);
  assert.deepEqual(S.queryTerms(" Furnished,  basement. (55+) w/d walk out "), ["furnished", "basement", "55+", "w/d", "walkout"]);
  assert.deepEqual([S.queryTerms(""), S.queryTerms("   "), S.queryTerms(undefined), S.queryTerms("?? ...")], [[], [], [], ["??", "..."]]);
  assert.match(templateHtml, /LakewoodSearch\.queryTerms\(S\.q\)\.forEach\(function \(w\) \{[^\n]*\n\s*LakewoodSearch\.relatedWords\(w\)/);   // "also matching" reads the same words
  assert.match(templateHtml, /function keywordRows\(text\) \{\s*var t = LakewoodSearch\.queryTerms\(text\)\.join\(" "\);/);                // ... and so do the suggestions
  // a short word that no listing says is read forgivingly ("shull"), with its full stop or comma too
  assert.deepEqual(mentions(rows, "shull"), ["shul"]);
  for (const q of ["shull.", "shull,", "(shull)", "shull, house"]) assert.deepEqual(mentions(rows, q), ["shul"], q);
  // a letter is never punctuation, whatever its alphabet: the word stays a word, and finds nothing here
  assert.deepEqual(S.queryTerms("pool \u05e9\u05d5\u05dc"), ["pool", "\u05e9\u05d5\u05dc"]);
  assert.deepEqual(S.queryTerms("caf\u00e9, \u201cbasement\u201d \u2013 se\u00f1or\u2026 \u00bfqu\u00e9? \u00abnu\u00bb"), ["caf\u00e9", "basement", "se\u00f1or", "qu\u00e9", "nu"]);
  assert.deepEqual(mentions(rows, "basement \u05e9\u05d5\u05dc"), []);
  assert.deepEqual(mentions(rows, "\u05d3\u05d9\u05e8\u05d4 basement"), []);
  assert.deepEqual(mentions(rows, "caf\u00e9"), []);
  assert.deepEqual(S.queryTerms("+basement+ $house$ 55+ $2,000 +55+"), ["basement+", "$house", "55+", "$2,000", "55+"]);   // "$" stays in front, "+" behind
  // punctuation alone is looked for as typed, and never means "everything"
  assert.deepEqual(mentions(rows, "..."), ["plain"]);
  assert.deepEqual(mentions(rows, ","), ["feet", "light", "says"]);
  assert.deepEqual(mentions(rows, "??"), []);
});

test("search: 'not a basement' is no more a basement apartment than 'not basement'", () => {
  const rows = S.enrich([
    L({ id: "skinny", basement: true, comments: "Fully furnished, not far from the shul." }),
    L({ id: "says", comments: "Ground floor, not a basement. Full kitchen." }),
    L({ id: "light", furnishing: "furnished", furnished: true, comments: "The whole floor, no smoking." })]);
  assert.deepEqual(mentions(rows, "not basement"), ["says"]);
  assert.deepEqual(mentions(rows, "not a basement"), ["says"]);
  assert.deepEqual(mentions(rows, "without a basement"), []);
  assert.deepEqual(mentions(rows, "not the basement"), []);
  // only "a", "an" and "the" are stepped over: a word two places back does not set the marks aside
  assert.deepEqual(mentions(rows, "no smoking furnished"), ["light"]);
  assert.deepEqual(mentions(rows, "a basement"), ["says", "skinny"]);
  assert.deepEqual(mentions(rows, "the basement"), ["skinny"]);
});

test("search: an ad that says walkout is found by 'basement', but 'walkout' finds only the ads that say it", () => {
  const rows = S.enrich([
    L({ id: "walk", type: "House", comments: "Walkout with two bedrooms." }),
    L({ id: "walk2", type: "House", comments: "Large walk-out, new kitchen." }),
    L({ id: "bsmt", type: "House", comments: "Finished basement." }),
    L({ id: "skinny", basement: true, comments: "Bright and new." }),
    L({ id: "plain", comments: "Top floor." })]);
  assert.deepEqual(mentions(rows, "basement"), ["bsmt", "skinny", "walk", "walk2"]);
  assert.deepEqual(mentions(rows, "cellar"), ["bsmt", "skinny", "walk", "walk2"]);       // another word for a basement
  assert.deepEqual(mentions(rows, "walkout"), ["walk", "walk2"]);                        // it found every basement
  assert.deepEqual(mentions(rows, "walk-out"), ["walk", "walk2"]);
  assert.deepEqual(mentions(rows, "walkout basement"), ["walk", "walk2"]);
  // typed as two words it is the same word
  for (const q of ["walk out", "walk  out", "walk-out", "walk outs", "walk out basement", "Walk Out"]) assert.deepEqual(mentions(rows, q), ["walk", "walk2"], q);
  assert.equal(S.normalizeQuery("Walk out basement"), "walkout basement");
  assert.equal(S.normalizeQuery("a walk out of town"), "a walk out of town");
  assert.deepEqual(S.relatedWords("walkout"), ["walk-out"]);
  assert.deepEqual(S.relatedWords("basement").filter((w) => /walk/.test(w)), []);
});

test("search: an ad that prints 'walk out' in two words says walkout too, and it is a basement's unless the door leads somewhere", () => {
  const rows = S.enrich([
    L({ id: "one", type: "House", comments: "Walkout with two bedrooms." }),
    L({ id: "two", type: "House", comments: "Finished walk out, new kitchen." }),          // two words, nothing after: a basement's
    L({ id: "end", type: "House", comments: "Lower level, walk out." }),
    L({ id: "outs", type: "House", comments: "Two walk outs." }),
    L({ id: "yard", type: "House", comments: "Lower level with walk out to yard." }),      // says it, and where the door leads
    L({ id: "deck", type: "House", comments: "You can walk out to the deck." }),           // ... which may be a kitchen's door
    L({ id: "onto", type: "House", comments: "Kitchen has a walk out onto the patio." }),
    L({ id: "of", type: "House", comments: "A short walk out of the development to the store." }),
    L({ id: "stop", type: "House", comments: "Five minute walk. Out of town owner." }),
    L({ id: "light", type: "House", furnishing: "furnished", comments: "Walk out to the deck." }),   // a mark beside it changes nothing
    L({ id: "plain", comments: "Top floor." })]);
  const says = ["deck", "end", "light", "one", "onto", "outs", "two", "yard"];
  for (const q of ["walkout", "walk out", "walk-out", "Walk  Out", "walk outs"]) assert.deepEqual(mentions(rows, q), says, q);
  assert.deepEqual(mentions(rows, "basement"), ["end", "one", "outs", "two"]);           // never a basement by a door to the deck
  assert.deepEqual(mentions(rows, "walk out basement"), ["end", "one", "outs", "two"]);
  assert.deepEqual(mentions(rows, "walk out to the deck"), ["deck", "light"]);
  assert.deepEqual(mentions(rows, "walk out to"), ["deck", "light", "yard"]);
  assert.deepEqual(mentions(rows, "furnished walk out"), ["light"]);
  assert.deepEqual(mentions(rows, "walk out furnished"), []);                            // after "walkout" a word is the ad's own, not the paper's mark
  assert.deepEqual(mentions(rows, "walk out of the development"), ["of"]);               // not a walkout: the words as typed
  assert.deepEqual(mentions(rows, "walk"), ["deck", "end", "light", "of", "one", "onto", "outs", "stop", "two", "yard"]);
});

test("search: what cannot be seen, and a sign that is no letter, is no part of a typed word", () => {
  const rows = S.enrich([L({ id: "pool", phones: ["732-905-0200"], comments: "Heated pool." }), L({ id: "yard", comments: "Pool and a yard, 2000 a month." }),
    L({ id: "plain", comments: "Top floor." })]);
  for (const q of ["pool\u200b", "\u200bpool", "\u200epool", "\u200fpool", "pool\u2060", "po\u00adol", "\ufeffpool", "p\u200do\u200col", "\u2068pool\u2069", "po\u2060ol", "po\ufeffol", "po\u202aol",      // unseen
                   "pool\uff0c", "pool\uff0e", "pool\u3002", "\uff08pool\uff09", "pool\u05f3", "\u300cpool\u300d",                                          // other alphabets' marks
                   "pool \ud83c\udfca", "\ud83c\udfca pool", "pool\ud83c\udfca", "pool\u00b0", "pool\u2122", "\u20acpool", "pool\u00b4", "\u00a9pool"])     // signs and pictures
    assert.deepEqual(mentions(rows, q), ["pool", "yard"], JSON.stringify(q));
  // a picture as a phone sends it carries a selector nobody sees (U+FE0F), and a keycap a mark of its own (U+20E3)
  for (const q of ["pool \u2764\ufe0f", "pool\u2764\ufe0f", "\u2b50\ufe0f pool", "pool \u2600\ufe0f", "pool \ud83d\udecf\ufe0f", "pool\ufe0e", "pool \u2721\ufe0f \u2764\ufe0f"])
    assert.deepEqual(mentions(rows, q), ["pool", "yard"], JSON.stringify(q));
  assert.deepEqual(S.queryTerms("pool \u2764\ufe0f"), ["pool"]);
  assert.deepEqual(S.queryTerms("2\ufe0f\u20e3 bedroom"), ["2", "bedroom"]);
  assert.deepEqual(S.queryTerms("\u202a732-905-0200\u202c"), ["732-905-0200"]);            // a number as a phone copies it
  assert.deepEqual(mentions(rows, "\u202a732-905-0200\u202c"), mentions(rows, "732-905-0200"));
  assert.deepEqual(S.queryTerms("pool\uff0c yard"), ["pool", "yard"]);
  assert.deepEqual(mentions(rows, "pool\uff0c yard"), ["yard"]);
  assert.deepEqual(S.queryTerms("\u20ac2000"), ["2000"]);
  assert.deepEqual(mentions(rows, "\u20ac2000"), ["yard"]);
  // a letter or a figure of any alphabet stays, with what is inside the word, a "$" in front and a "+" behind
  for (const [q, want] of [["caf\u00e9", ["caf\u00e9"]], ["\u05e9\u05d5\u05dc", ["\u05e9\u05d5\u05dc"]], ["\u05e8\u05f4\u05d7", ["\u05e8\u05f4\u05d7"]], ["$2,000", ["$2,000"]],
                           ["55+", ["55+"]], ["(55+).", ["55+"]], ["w/d", ["w/d"]], ["c++", ["c++"]], ["+55", ["55"]], ["1\u00bd", ["1\u00bd"]], ["nin\u0303o", ["nin\u0303o"]],
                           ["\u0661\u0662", ["\u0661\u0662"]], ["eat-in", ["eat-in"]], ["cafe\u0301", ["cafe\u0301"]], ["pool$", ["pool"]], ["+pool", ["pool"]], ["\ud83c\udfca", ["\ud83c\udfca"]], ["...", ["..."]]])
    assert.deepEqual(S.queryTerms(q), want, JSON.stringify(q));
  assert.deepEqual(mentions(rows, "pool \u05e9\u05d5\u05dc"), []);                           // a word no listing says is still a word
});

test("placeIntent: a shtiebel is the same shul however the word is spelled, also when an ad spells it its own way", () => {
  // Dec. 16 and 23, 2026: an ad says "not far from Mordy's shteibel", so both typed words were the ads' words and the
  // shul (saved as "Mordy's Shtiebel") was no longer offered for "mordy shteibel"
  const shuls = [{ name: "Mordy's Shtiebel", lat: 40.1186, lng: -74.2567, town: "Lakewood", address: "15 Delaware Trail", aka: [] },
    { name: "Gerrer Shteibel", lat: 40.09, lng: -74.21, town: "Lakewood", address: "1 Fourth St", aka: [] },
    { name: "Belz Shtibel - Toms River", lat: 40.0, lng: -74.2, town: "Toms River", address: "1 Main St", aka: [] }];
  S.enrich([L({ id: "a", location: "Pawnee Area", comments: "Beautiful new short term, not far from Mordy's shteibel. Avoid Route 9." })]);
  const of = (q) => { const r = S.placeIntent(q, [], [], shuls, {}); return r ? r.item.name + (r.typo ? " ?" : "") : null; };
  for (const q of ["mordy shteibel", "mordy shtiebel", "mordy's shteibel", "mordy's shtibel", "Mordy Shteibel.", "mordy shtiebl"])
    assert.equal(of(q), "Mordy's Shtiebel", q);
  assert.equal(of("mordys shtibel"), "Mordy's Shtiebel ?");                                // the name itself misspelt: "Did you mean"
  for (const q of ["gerrer shtiebel", "gerrer shteibel", "gerrer shtibel"]) assert.equal(of(q), "Gerrer Shteibel", q);
  assert.equal(of("belz shtiebel"), "Belz Shtibel - Toms River");
  for (const q of ["shteibel", "shtiebel", "shtibel"])                                    // the word alone offers all three, however each is saved
    assert.deepEqual(S.suggestAll([], [], q, 8, shuls, {}).filter((i) => i.kind === "shul").map((i) => i.name).sort(),
      ["Belz Shtibel - Toms River", "Gerrer Shteibel", "Mordy's Shtiebel"], q);
  // Half-typed, a spelling is still the beginning of the shul's name as that shul writes it. With every spelling made
  // one word first, "shtei" began no name at all: the line said "Did you mean Gerrer Shteibel?" for a beginning typed
  // right, and "belz shtib" was read as a neighbourhood called Belz with a search word.
  for (const [q, name] of [["shte", "Gerrer Shteibel"], ["shtei", "Gerrer Shteibel"], ["shteib", "Gerrer Shteibel"], ["shteibe", "Gerrer Shteibel"],
                           ["gerrer shte", "Gerrer Shteibel"], ["gerrer shtei", "Gerrer Shteibel"], ["gerrer shteibe", "Gerrer Shteibel"],
                           ["shtib", "Belz Shtibel - Toms River"], ["shtibe", "Belz Shtibel - Toms River"], ["belz shtib", "Belz Shtibel - Toms River"],
                           ["belz shtibe", "Belz Shtibel - Toms River"], ["mordy shti", "Mordy's Shtiebel"], ["mordy shtie", "Mordy's Shtiebel"]])
    assert.equal(of(q), name, q);
  assert.deepEqual(S.suggestAll([], [], "shtei", 8, shuls, {}).filter((i) => i.kind === "shul").map((i) => i.name + (i._fuzzy ? " ?" : ""))[0], "Gerrer Shteibel");
  // beside a neighbourhood of the same first name, the shul whose name the typed words begin comes first
  const belz = [{ name: "Belz Shlav Beis", lat: 40.06, lng: -74.2, town: "Lakewood" }];
  assert.equal(S.placeIntent("belz shtib", belz, [], shuls, {}).item.name, "Belz Shtibel - Toms River");
  assert.equal(S.placeIntent("belz shtib", belz, [], shuls, {}).rest, "");
  assert.equal(S.placeIntent("belz", belz, [], shuls, {}).item.name, "Belz Shlav Beis");
});

test("placeIntent: a neighbourhood's own street typed with its suffix is that neighbourhood, with no search word left over", () => {
  // "pawnee road" was read as Pawnee and the search word "road": the list was headed "N listings mention road" and the
  // Pawnee listings came after every ad that says the word; "squankum rd" said that no listing mentions "rd".
  const data = pagePayload(), streets = S.decodeStreets(data.streets), shuls = S.decodeShuls(data);
  const of = (q, printed) => { const r = S.placeIntent(q, data.picker, streets, shuls, data.preferred, printed); return r ? [r.item.name, r.rest] : null; };
  for (const [street, place] of [["Pawnee Road", "Pawnee"], ["Squankum Road", "Squankum"], ["Clover Street", "Clover"]])
    assert.ok(streets.some((st) => st.n === street && st.dup) && data.picker.some((p) => p.name === place), street);
  for (const [q, place] of [["pawnee road", "Pawnee"], ["pawnee rd", "Pawnee"], ["Pawnee Rd.", "Pawnee"], ["squankum rd", "Squankum"], ["squankum road", "Squankum"],
                            ["clover street", "Clover"], ["clover st", "Clover"], ["pawnee roa", "Pawnee"], ["clover stre", "Clover"]])
    assert.deepEqual(of(q), [place, ""], q);
  // a word that is no part of the street's name is still a search word, and so is a word after the whole street
  assert.deepEqual(of("pawnee pool"), ["Pawnee", "pool"]);
  assert.deepEqual(of("clover pool"), ["Clover", "pool"]);
  assert.deepEqual(of("pawnee court"), ["Pawnee", "court"]);                             // Pawnee's street is a road
  // only the street the data flags as the neighbourhood's own: Monterey Court is another street than Monterey (Circle)
  assert.ok(streets.some((st) => st.n === "Monterey Court" && !st.dup) && data.picker.some((p) => p.name === "Monterey"));
  assert.deepEqual(of("monterey court"), ["Monterey", "court"]);
  assert.deepEqual(of("pawnee road pool"), ["Pawnee", "road pool"]);                     // three words: left as it was (CLAUDE.md, Open items)
  // a search word may stand before the street too, as before any other place
  assert.deepEqual(of("basement squankum rd"), ["Squankum", "basement"]);
  assert.deepEqual(of("pool pawnee road"), ["Pawnee", "pool"]);
  assert.deepEqual(of("furnished clover street"), ["Clover", "furnished"]);
  // Clifton Avenue is Clifton's own; the first step took the one street offered that begins so, Clifton Avenue South
  assert.deepEqual(of("clifton avenue"), ["Clifton", ""]);
  assert.deepEqual(of("clifton ave"), ["Clifton", ""]);
  assert.deepEqual(of("clifton avenue south"), ["Clifton Avenue South", ""]);
  // places saved with a one-letter direction, typed either way, with the street word or without
  for (const q of ["w kennedy", "west kennedy", "w kennedy blvd", "west kennedy blvd", "w. kennedy boulevard"]) assert.deepEqual(of(q), ["W Kennedy", ""], q);
  for (const q of ["n apple", "north apple", "n apple st", "north apple street"]) assert.deepEqual(of(q), ["N Apple", ""], q);
  assert.equal(of("jackson pines rd")[0], "Jackson Pines Road");                         // not the town of Jackson and two words
  // a pasted text is no place: every split of it was tried, and 320 words took ten seconds at every key
  const long = ("ridge " + "nice basement apartment near everything ".repeat(60)).trim(), t0 = process.cpuUsage().user;
  assert.equal(of(long), null);
  assert.ok(process.cpuUsage().user - t0 < 500000);
  assert.deepEqual(of("pawnee"), ["Pawnee", ""]);
  assert.equal(of("clover & ocean")[1], "");
  // a place as an ad prints it is read as before, so the Neighborhood and Street lists cannot move
  assert.deepEqual(of("Pawnee Road", true), ["Pawnee", "road"]);
  assert.deepEqual(of("Clover Street", true), ["Clover", "street"]);
});

test("search: a long run of signs in a pasted word is read in one pass, not once over for every sign", () => {
  // "a", 3,000 pictures and "a" took the search 42 seconds: the end of the word was looked for from every sign in turn
  const rows = S.enrich([L({ id: "pool", comments: "Heated pool." }), L({ id: "plain", comments: "Top floor." })]);
  const data = pagePayload(), streets = S.decodeStreets(data.streets);
  const started = Date.now();
  for (const sign of [".", "!", "$", "\u00b0", "\ud83c\udfca", "-", "\u2026"]) {
    const inside = "a" + sign.repeat(40000) + "a", after = "pool" + sign.repeat(40000), before = (sign === "$" ? "." : sign).repeat(40000) + "pool";
    assert.deepEqual(S.queryTerms(inside), [inside]);                                    // what is inside a word stays
    assert.deepEqual(S.queryTerms(after), ["pool"]);
    assert.deepEqual(S.queryTerms(before), ["pool"]);
    assert.deepEqual(mentions(rows, after), ["pool"]);
    assert.deepEqual(mentions(rows, inside), []);
    assert.equal(S.placeIntent(inside, data.picker, streets, [], data.preferred), null);
  }
  assert.deepEqual(S.queryTerms(".".repeat(40000)), [".".repeat(40000)]);                // signs alone stay as typed
  assert.ok(Date.now() - started < 8000, "took " + (Date.now() - started) + " ms");
});

test("search: a browser too old to know a letter of every alphabet still takes the marks of English off a word", () => {
  function Old(pattern, flags) {                                                         // RegExp as it was before 2018: no "u" flag with \p{L}
    if (/u/.test(flags || "")) throw new SyntaxError("Invalid flags supplied to RegExp constructor 'u'");
    return new RegExp(pattern, flags);
  }
  Old.prototype = RegExp.prototype;
  const ctx = { RegExp: Old };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "site", "search-core.js"), "utf8") + "\nthis.LS = LakewoodSearch;", ctx);
  for (const [q, want] of [["basement.", ["basement"]], ["\u201cpool\u201d", ["pool"]], ["(55+).", ["55+"]], ["($2,000)", ["$2,000"]], ["furnished, basement", ["furnished", "basement"]],
                           ["pool\u2026", ["pool"]], ["pool\u200b", ["pool"]], ["\u202a732-905-0200\u202c", ["732-905-0200"]], ["caf\u00e9", ["caf\u00e9"]], ["w/d.", ["w/d"]],
                           ["+pool", ["pool"]], ["pool$", ["pool"]], ["po\u00adol", ["pool"]], ["\u00a1pool!", ["pool"]], ["pool\u00bb", ["pool"]]])
    assert.deepEqual(Array.from(ctx.LS.queryTerms(q)), want, JSON.stringify(q));
  const rows = ctx.LS.enrich([L({ id: "pool", comments: "Heated pool." }), L({ id: "plain", comments: "Top floor." })]);
  const found = (q) => ctx.LS.searchAll(rows, Object.assign(ctx.LS.defaultState(), { q })).matches.map((x) => x.id);
  assert.deepEqual(Array.from(found("pool.")), ["pool"]);
  assert.equal(ctx.LS.contactOf({ phones: ["732-555-0101"], contact_note: "No calls on Shabbos" }).noCall, false);
  // One pass here too. Code that looks for the end of a word again from every sign needs four times as long for twice
  // the signs: about six seconds for these, against a hundredth of a second in one pass. (With 40,000 signs and four
  // seconds allowed, the slow code passed.)
  const long = "a" + "!".repeat(100000) + "a", t0 = Date.now();
  assert.deepEqual(Array.from(ctx.LS.queryTerms(long)), [long]);
  assert.deepEqual(Array.from(ctx.LS.queryTerms("pool" + ".".repeat(100000))), ["pool"]);
  assert.deepEqual(Array.from(ctx.LS.queryTerms("...")), ["..."]);
  assert.ok(Date.now() - t0 < 1000, "took " + (Date.now() - t0) + " ms");
  // ... and this test's own browser does know one: the page's rule is the wide one
  assert.deepEqual(S.queryTerms("pool\uff0c"), ["pool"]);
});

test("placeIntent: a typed word is the same word with a mark after it, and a word the ads say is no misspelt street", () => {
  const data = pagePayload();
  const streets = S.decodeStreets(data.streets);
  const shuls = (data.shuls || []).map((a) => ({ name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }));
  const picker = data.picker.concat([{ name: "School House Court", lat: 40.09, lng: -74.21 }, { name: "Deck Court", lat: 40.08, lng: -74.2 },
    { name: "Rena Lane", lat: 40.07, lng: -74.2 }, { name: "Marc Drive", lat: 40.06, lng: -74.2 }, { name: "Ner Dovid", lat: 40.05, lng: -74.2 },
    { name: "Texas Drive", lat: 40.04, lng: -74.2 }, { name: "Moses Milch Drive", lat: 40.03, lng: -74.2 }, { name: "Ladys Lane", lat: 40.02, lng: -74.2 }]);
  const of = (q, printed) => { const r = S.placeIntent(q, picker, streets, shuls, data.preferred, printed); return r ? r.item.name + (r.typo ? " ?" : "") + (r.rest ? " +" + r.rest : "") : null; };
  S.enrich([L({ id: "a", type: "House", location: "Renna / Ridge", comments: "House for rent with a deck, new kitchen near shul. Available March. Call or text. Move in ready. Ladies only." }),
    L({ id: "b", location: "School House Court", comments: "Basement apartment, quiet street." })]);
  // one word with a mark typed after it (a phone writes a full stop for two spaces) is still the listings' word
  for (const w of ["house", "deck", "apartment", "basement", "quiet", "shul", "minyan"])
    for (const q of [w, w + ".", w + ". ", w + ",", w + "?", w + "!", "(" + w + ")", "\u201c" + w + "\u201d", w + " \ud83c\udfe0", w + "\u200b", " " + w + " . ",
                     w + " \u2764\ufe0f", w + "\u2764\ufe0f", w + " \u2721\ufe0f"])
      assert.equal(of(q), null, JSON.stringify(q));
  // ... a place is still that place, and the owner's words still mean what the owner said
  for (const [q, want] of [["raintree.", "Raintree"], ["(raintree)", "Raintree"], ["forest.", "Forest Avenue"], ["forest,", "Forest Avenue"], ["birch.", "Birch Street"],
                           ["yeshiva.", "BMG"], ["\u201cyeshiva\u201d", "BMG"], ["school house court.", "School House Court"], ["school house.", "School House Court"],
                           ["forest \u2764\ufe0f", "Forest Avenue"], ["yeshiva \u2764\ufe0f", "BMG"], ["raintree\u2b50\ufe0f", "Raintree"],
                           ["raintree, pool.", "Raintree +pool"], ["spruce st.", "Spruce Street"], ["kol aryeh!", "Kol Aryeh"], ["foreset.", "Forest Avenue ?"]])
    assert.equal(of(q), want, JSON.stringify(q));
  // a sign that joins two streets stays where it was typed
  for (const q of ["clover & ocean", "clover &ocean", "clover& ocean", "clover&ocean", "clover / ocean", "clover & ocean.", "(clover & ocean)"])
    assert.equal(of(q), "Clover Street & Ocean Avenue", q);
  assert.equal(of("clover ocean"), "Clover +ocean");                                       // without the sign: Clover, and a word
  assert.equal(of("rain\u200btree"), "Raintree");                                         // what cannot be seen is not in the word
  assert.equal(S.suggestAll(picker, streets, "forest.", 8, shuls, data.preferred)[0].name, "Forest Avenue");
  assert.deepEqual(S.suggestAll(picker, streets, "house.", 8, shuls, data.preferred).map((i) => i.name), S.suggestAll(picker, streets, "house", 8, shuls, data.preferred).map((i) => i.name));
  assert.equal(S.suggestAll(picker, streets, "shul.", 8, shuls, data.preferred)[0].kind, "hint");
  assert.deepEqual(S.suggestAll(picker, streets, "\ud83c\udfe0", 8, shuls, data.preferred), []);
  // words every one of which stands in an ad's text are the ads' words, however near a street's name they come
  for (const q of ["rent", "march", "new near", "rent."]) assert.equal(of(q), null, q);
  // The word must be the one an ad prints. Another form of it that no ad prints is read as before, as a slip of a
  // place's name ("texts" is Texas Drive, "moves" Moses Milch Drive, Dec. 23, 2026): counted by its stem, "jacksons"
  // would be the ads' "Jackson" too, and no longer "Did you mean Jackson?". Which of the two is the owner's to choose.
  for (const q of ["text", "move", "text.", "new move"]) assert.equal(of(q), null, q);
  assert.equal(of("texts"), "Texas Drive ?");
  assert.equal(of("moves"), "Moses Milch Drive ?");
  assert.equal(of("texa"), "Texas Drive");                                                 // the street's own beginning is still the street
  assert.equal(of("texes"), "Texas Drive ?");                                              // and a slip of it that no ad says
  // ... one word that no ad says is enough for a misspelt place, and the ads' places are not their text
  assert.equal(of("renna"), "Rena Lane ?");
  assert.equal(of("marc driv"), "Marc Drive");
  assert.equal(of("marcc"), "Marc Drive ?");
  assert.equal(of("ner dovd"), "Ner Dovid ?");
  assert.equal(of("spruse street"), "Spruce Street ?");
  // ... words that no one ad says together would find no listing: they are the place they come near
  S.enrich([L({ id: "new", comments: "Brand new kitchen." }), L({ id: "near", comments: "Near shul." })]);
  assert.equal(of("new near"), "Ner Dovid ?");
  assert.equal(of("near new"), "Ner Dovid ?");
  S.enrich([L({ id: "new", comments: "Brand new kitchen." }), L({ id: "both", comments: "Near shul. New paint, new floors." })]);
  assert.equal(of("new near"), null);
  assert.equal(of("near new"), null);
  // a name the ads spell their own way is saved as another spelling of the place: "Bais Sholom" is Beis Shalom, and no search word
  S.enrich([L({ id: "s", location: "10th & Lexington", comments: "Brand new apartment, Bais Sholom area." }), L({ id: "t", comments: "Renna model, near Etz Chaim shul." })]);
  for (const q of ["sholom", "bais sholom", "beis sholom", "Bais Sholom.", "shalom", "bais shalom"]) assert.equal(of(q), "Beis Shalom", q);
  assert.equal(of("renna"), null);                                                         // said in an ad's own text now: the ad's word
  S.enrich([L({ id: "a", type: "House", location: "Renna / Ridge", comments: "House for rent with a deck, new kitchen near shul. Available March." })]);
  // a place as an ad prints it is read by its spelling alone (the lists are made this way)
  assert.equal(of("rent", true), "Rena Lane ?");
  assert.equal(of("march", true), "Marc Drive ?");
  assert.equal(of("Howl.", true), null);                                                   // ... as it stands: the lists do not change with the rules for typing
  assert.equal(of("Howl."), "Howell ?");
  assert.equal(of("Forest.", true), "Forest Park");                                        // (typed, the full stop is no part of the owner's word "forest")
  assert.equal(of("Forest."), "Forest Avenue");
  const rows = S.enrich([L({ id: "typo", location: "Rainttree", comments: "Nice basement for rent, by the Rainttree school bus." })]);
  const groups = S.listGroups(Object.assign({}, data, { picker }), rows, streets, shuls);
  assert.deepEqual(groups.nb.filter((g) => g.ids.typo).map((g) => g.name), ["Raintree"]);
  assert.deepEqual(S.unlisted(rows, groups), []);
  // a list of other ads: the same typed word is read by what those ads say
  S.enrich([L({ id: "c", comments: "Top floor." })]);
  assert.equal(of("rent"), "Rena Lane ?");
});

test("search: no word typed or printed is read as one of JavaScript's own", () => {
  const words = ["constructor", "constructors", "__proto__", "prototype", "tostring", "valueof", "hasownproperty", "watch", "length"];
  const rows = S.enrich([L({ id: "says", type: "House", comments: "Built by a constructor. __proto__ toString valueOf hasOwnProperty." }),
    L({ id: "plain", comments: "Top floor." })]);                                         // an ad that says the word does not stop the page
  for (const q of words.concat(["constructor.", "(constructor)", "constructor basement", "basement constructor"])) {
    const got = mentions(rows, q);                                                        // and typing it does not stop the search
    assert.ok(Array.isArray(got) && !got.includes("plain"), q);
    assert.ok(Array.isArray(S.relatedWords(q)) && S.relatedWords(q).length === 0, q);
  }
  assert.deepEqual(mentions(rows, "constructor"), ["says"]);
  for (const q of words) assert.equal(S.placeIntent(q, [], [], [], {}), null, q);
  assert.deepEqual(S.contactOf({ phones: ["732-555-0101"], contact_note: "constructor" }).texts, []);
  // a place printed as one of those words does not stop the lists, and the owner's list of street words is asked for its own words only
  const odd = S.enrich(["constructor", "hasOwnProperty", "toString", "__proto__", "valueOf"].map((w, i) => L({ id: "odd" + i, location: w, comments: "Top floor." })));
  assert.doesNotThrow(() => S.listGroups({ picker: [], preferred: {}, area_streets: {} }, odd, [], []));
  for (const q of words) assert.deepEqual(S.suggestAll([], [], q, 8, [], { forest: "Forest Avenue" }), [], q);
  // ... so that such a word, mistyped for one of the owner's, still finds the owner's street
  assert.deepEqual(S.suggestAll([], STREETS, "constructor", 8, [], { constructors: "Clover Street" }).map((it) => it.name + (it._fuzzy ? " ?" : "")), ["Clover Street ?"]);
  assert.deepEqual(S.suggestAll([], STREETS, "constructors", 8, [], { constructors: "Clover Street" }).map((it) => it.name + (it._fuzzy ? " ?" : "")), ["Clover Street"]);
  assert.deepEqual(S.unlisted(odd, S.listGroups({ picker: [], preferred: {}, area_streets: {} }, odd, [], [])).map((x) => x.id), ["odd0", "odd1", "odd2", "odd3", "odd4"]);
  // a shul may be named by one of them, and it is no word that every shul's name has
  const named = [{ name: "Constructor Beis Medrash", lat: 40.09, lng: -74.21, town: "Lakewood" }];
  assert.deepEqual(S.suggestShuls(named, "constructor", 5).map((s) => s.name), ["Constructor Beis Medrash"]);
  assert.deepEqual(S.suggestShuls(named, "constructor shul", 5).map((s) => s.name), ["Constructor Beis Medrash"]);
  assert.deepEqual(S.suggestShuls(named, "construct", 5).map((s) => s.name), ["Constructor Beis Medrash"]);
});

test("the page: a word typed in the search box is offered as a search word, whatever the word", () => {
  const page = openPage(false, onePinAndAnother().concat([L(Object.assign({ id: "e", location: "Westgate", comments: "Built by a constructor, with a heated pool. For rent." }, ALONE))]));
  assert.deepEqual(page.typeSearch("pool"), ["pool | keyword \u00b7 1 listing"]);
  assert.deepEqual(page.typeSearch("pool."), ["pool | keyword \u00b7 1 listing"]);                 // its full stop is no part of the word
  assert.deepEqual(page.typeSearch("constructor"), ["constructor | keyword \u00b7 1 listing"]);    // one of JavaScript's own words is a word like any other
  assert.deepEqual(page.typeSearch("rent"), ["rent | keyword \u00b7 1 listing"]);                  // the ads' own word: no street that sounds like it
  assert.equal(page.typeSearch("forest.")[0], "Forest Avenue | Lakewood");                       // a place is the place with a mark after it
  assert.deepEqual(page.typeSearch("house."), ["house | keyword \u00b7 1 listing", "School House Court | Lakewood"]);
  assert.deepEqual(page.typeSearch("house."), page.typeSearch("house"));
  // ... and the page itself reads the word that way: the line under the box, and how many listings are counted
  const typed = (text) => { page.typeSearch(text); return [page.under(), String(page.el("count").textContent)]; };
  const all = typed("")[1];
  assert.deepEqual(typed("rent"), ["", "1"]);                                          // was "Did you mean Rena Lane? Nearest first ..."
  assert.deepEqual(typed("house."), typed("house"));                                   // was "Nearest first to School House Court ..."
  assert.equal(typed("house.")[0], "");
  assert.deepEqual(typed("pool."), ["", "1"]);
  assert.deepEqual(typed("constructor"), ["", "1"]);
  assert.deepEqual(typed("forest."), ["Nearest first to Forest Avenue \u00b7 press Enter to keep it \u00b7 search the word instead", all]);
  assert.deepEqual(typed("forest"), typed("forest."));                                 // the same place: the line stays as it stood
  assert.deepEqual(typed("foreset"), ["Did you mean Forest Avenue? Nearest first \u00b7 press Enter to keep it \u00b7 search the word instead", all]);
  assert.deepEqual(typed("rent"), ["", "1"]);                                          // and back to a word: the line is gone
  assert.deepEqual(typed(""), ["", all]);
});

test("the page: Enter keeps the place the line under the search box names, and leaves the words typed beside it in the box", () => {
  // The line says "Nearest first to X . press Enter to keep it", and Enter took the drop-down's first row: Shannon Court
  // in Howell for "shonny court" (the line named Shonny), Ohel Ahron for "beis aharno" (Beis Aharon), and nothing at
  // all where the drop-down had no row ("raintree pool", "pawnee road").
  const page = openPage(false, onePinAndAnother());
  const kept = (text, keys) => {
    if (page.near()) page.clearNear();
    page.typeSearch("");
    const rows = page.typeSearch(text), line = page.under();
    (keys || []).forEach((k) => page.pressKey(k));
    page.pressKey("Enter");
    return { line: line.split(" \u00b7 ")[0], first: rows.length ? rows[0].split(" | ")[0] : "", near: page.near(), box: String(page.el("q").value),
             count: String(page.el("count").textContent) };
  };
  const all = "4";
  // the first row is another place than the one the line names
  assert.deepEqual(kept("shonny court"), { line: "Nearest first to Shonny", first: "Shannon Court", near: "Shonny", box: "", count: all });
  assert.deepEqual(kept("bruec street"), { line: "Did you mean Bruce Street? Nearest first", first: "Brook Road / Ridge Avenue / E 7th Street", near: "Bruce Street", box: "", count: all });
  assert.deepEqual(kept("beis aharno"), { line: "Did you mean Beis Aharon? Nearest first", first: "Ohel Ahron", near: "Beis Aharon", box: "", count: all });
  assert.deepEqual(kept("twin oaks drive"), { line: "Nearest first to Twin Oaks", first: "Twin Oak Drive", near: "Twin Oaks", box: "", count: all });
  assert.deepEqual(kept("shtei"), { line: "Nearest first to Gerrer Shteibel", first: "Gerrer Shteibel", near: "Gerrer Shteibel", box: "", count: all });
  // no row at all: the place and a word. The place is kept and the word stays in the box as the search
  assert.deepEqual(kept("raintree basement"), { line: "Nearest first to Raintree", first: "", near: "Raintree", box: "basement", count: "1" });
  assert.deepEqual(kept("westgate basement"), { line: "Nearest first to Westgate", first: "", near: "Westgate", box: "basement", count: "1" });
  assert.equal(page.under(), "Nearest first \u00b7 distances are to the middle of each neighborhood");
  assert.deepEqual(kept("pawnee road"), { line: "Nearest first to Pawnee", first: "", near: "Pawnee", box: "", count: all });
  assert.deepEqual(kept("squankum rd"), { line: "Nearest first to Squankum", first: "", near: "Squankum", box: "", count: all });
  // where the first row is the place the line names, nothing changes
  assert.deepEqual(kept("raintree"), { line: "Nearest first to Raintree", first: "Raintree", near: "Raintree", box: "", count: all });
  assert.deepEqual(kept("forest"), { line: "Nearest first to Forest Avenue", first: "Forest Avenue", near: "Forest Avenue", box: "", count: all });
  assert.equal(kept("clover & ocean").near, "Clover Street & Ocean Avenue");
  // a row the visitor walked to with the arrow keys is the one kept
  assert.equal(kept("shonny court", ["ArrowDown"]).near, "Shannon Court");
  assert.equal(kept("raintree", ["ArrowDown", "ArrowDown"]).near, "Khal Yaakov Akiva- Raintree Community Shul");
  // a word that names no place stays a word search: Enter keeps nothing
  assert.deepEqual(kept("basement"), { line: "", first: "basement", near: "", box: "basement", count: "1" });
  assert.deepEqual(kept("zzzz"), { line: "", first: "", near: "", box: "zzzz", count: "0" });
  // and with a place kept, typing is a word search again: Enter keeps the chip as it is
  kept("raintree");
  page.typeSearch("westgate");
  page.pressKey("Enter");
  assert.equal(page.near(), "Raintree");
});

test("what the landlord pays: the legend's letters, and a word the We-pay cell names beside them (HOA)", () => {
  const rows = S.enrich([L({ id: "hoa", location: "Fairways", type: "House", utilities_included: [], landlord_pays_also: ["HOA"], comments: "Two bedroom ranch." }),
    L({ id: "heat", utilities_included: ["Heat", "Water"] }), L({ id: "both", utilities_included: ["Gas", "Electric"], landlord_pays_also: ["HOA"] }), L({ id: "none" })]);
  assert.deepEqual(rows.map((x) => S.paysList(x)), [["HOA"], ["Heat", "Water"], ["Gas", "Electric", "HOA"], []]);
  assert.deepEqual(rows.map((x) => S.paysList(x, true)), [["HOA"], ["HW"], ["GE", "HOA"], []]);
  assert.deepEqual(S.paysList({}), []);
  // HOA is not Heat: the Landlord pays filter does not take it for one
  assert.deepEqual(S.search(rows, Object.assign(S.defaultState(), { utils: new Set(["Heat"]) })).map((x) => x.id), ["heat"]);
  assert.deepEqual(mentions(rows, "hoa"), ["both", "hoa"]);                  // and the word finds the ads whose landlord pays it
  // typed in the search box it is that word, not a misspelt street (it was taken for Howard Drive)
  const data = pagePayload(), streets = S.decodeStreets(data.streets), shuls = S.decodeShuls(data);
  assert.ok(streets.some((st) => st.n === "Howard Drive"));
  assert.equal(S.placeIntent("hoa", data.picker, streets, shuls, data.preferred), null);
  assert.equal(S.placeIntent("howard", data.picker, streets, shuls, data.preferred).item.name, "Howard Drive");
});

test("notes: a note saved under an id the site once misread moves to the ad's right id, once, and only for the same ad", () => {
  const store = S.parseNotes(null);
  const was = AD({ id: "U1AA179_1059:52", location: "Raintree / Alamitos", location_printed: "Raintree / Alamitos", phones: ["732-555-0160"] });
  S.setNote(store, was, { note: "asked about January", star: true }, "Wednesday, Dec. 16, 2026", 4);
  const now = S.enrich([AD({ id: "U1AA179_1059:5", id_was: ["U1AA179_1059:52"], location: "Raintree / Alamitos", location_printed: "Raintree / Alamitos",
                             phones: ["732-555-0160"], bedrooms: "2–3", bedrooms_num: 2, bedrooms_max: 3 })]);
  assert.equal(S.markNotes(store, now, LIST), true);
  assert.deepEqual(Object.keys(store.items), ["U1AA179_1059:5"]);
  assert.deepEqual([now[0]._note, now[0]._star, store.items["U1AA179_1059:5"].t], ["asked about January", true, 4]);
  assert.equal(store.items["U1AA179_1059:5"].seen.bedrooms, "2–3");
  assert.deepEqual(S.goneNotes(store, now), []);                                           // not left behind as "No longer listed"
  assert.equal(S.markNotes(store, now, LIST), false);                                      // nothing more to move
  // a different ad at the old id (no phone, no printed place in common) keeps its own note: nothing moves
  const other = S.parseNotes(null);
  S.setNote(other, AD({ id: "U1AA179_1059:52", location: "Westgate", location_printed: "Westgate", phones: ["848-555-0199"] }), { note: "someone else's" }, LIST, 1);
  const fresh = S.enrich([AD({ id: "U1AA179_1059:5", id_was: ["U1AA179_1059:52"], location: "Raintree / Alamitos", location_printed: "Raintree / Alamitos", phones: ["732-555-0160"] })]);
  S.markNotes(other, fresh, LIST);
  assert.deepEqual(Object.keys(other.items), ["U1AA179_1059:52"]);
  assert.equal(fresh[0]._mine, false);
  // a note already written under the right id is never overwritten by the old one
  const both = S.parseNotes(null);
  S.setNote(both, was, { note: "old" }, LIST, 1);
  S.setNote(both, now[0], { note: "new" }, LIST, 2);
  S.markNotes(both, now, LIST);
  assert.equal(both.items["U1AA179_1059:5"].note, "new");
  assert.equal(both.items["U1AA179_1059:52"].note, "old");
  // and while the old id is itself on the list, its note stays with it
  const listed = S.parseNotes(null);
  S.setNote(listed, was, { note: "mine" }, LIST, 1);
  S.markNotes(listed, S.enrich([was, now[0]]), LIST);
  assert.deepEqual(Object.keys(listed.items), ["U1AA179_1059:52"]);
});

test("notes: what is remembered of a listing says how to reach it, so a gone 'Text only' ad offers no call", () => {
  const store = S.parseNotes(null);
  const x = AD({ type: "Apartment", basement: true, baths: "3", half_baths: 2, texts: ["732-555-0101"], contact_note: "Text only" });
  const seen = S.setNote(store, x, { star: true }, LIST, 1).seen;
  assert.deepEqual(seen, { location: "Ridge Avenue, Lakewood", printed: "ridge ave.", type: "Basement apartment", bedrooms: "2", baths: "3 + 2 half",
                           rent: "$1,800/mo", phones: ["732-555-0101"], list: LIST, contact: "Text only", texts: ["732-555-0101"] });
  assert.deepEqual(S.seenContact(seen), { note: "Text only", noCall: true, texts: ["732-555-0101"], first: "text", noteFor: "" });
  assert.deepEqual(S.seenContact(S.parseNotes(JSON.stringify(store)).items[S.noteKey(x)].seen), S.seenContact(seen));      // through storage and back
  assert.match(S.notesText(store, [], LIST), /Basement apartment, 2 bd, 3 \+ 2 half ba, \$1,800\/mo - 732-555-0101 \(Text only\)/);
  // what an older visit saved (no contact, no texts) still reads: a plain call
  assert.deepEqual(S.seenContact({ phones: ["732-555-0101"] }), { note: "", noCall: false, texts: [], first: "call", noteFor: "" });
  for (const junk of [null, undefined, {}, { phones: "x", texts: 7, contact: ["a"], contactFor: 5 }]) assert.deepEqual(S.seenContact(junk), { note: "", noCall: false, texts: [], first: "call", noteFor: "" });
});

test("notes: what is remembered keeps a note with the number it was printed beside", () => {
  const store = S.parseNotes(null);
  const x = AD({ phones: ["732-555-0101", "848-555-0102"], texts: ["732-555-0101"], contact_note: "Extension 102", contact_note_for: "732-555-0101" });
  const seen = S.setNote(store, x, { note: "ask for the office" }, LIST, 1).seen;
  assert.equal(seen.contactFor, "732-555-0101");
  assert.equal(S.seenContact(seen).noteFor, "732-555-0101");
  assert.equal(S.seenContact(S.parseNotes(JSON.stringify(store)).items[S.noteKey(x)].seen).noteFor, "732-555-0101");      // through storage and back
  assert.match(S.notesText(store, [], LIST), / - 732-555-0101 \(Extension 102\), 848-555-0102 \(last on the list of Dec\. 9\)\n/);
  // a note under the numbers is about them all, as before
  const both = S.setNote(S.parseNotes(null), AD({ phones: ["732-555-0101", "848-555-0102"], contact_note: "Prefer text" }), { star: true }, LIST, 1).seen;
  assert.equal("contactFor" in both, false);
  assert.match(S.seenLine(both), / - 732-555-0101, 848-555-0102 \(Prefer text\)$/);
  // a kept copy whose number is no longer among its numbers reads as a note about them all
  assert.equal(S.seenContact({ phones: ["848-555-0102", "848-555-0103"], contact: "Extension 102", contactFor: "732-555-0101" }).noteFor, "");
  assert.match(S.seenLine({ location: "Ridge", phones: ["848-555-0102", "848-555-0103"], contact: "Extension 102", contactFor: "732-555-0101" }), /848-555-0102, 848-555-0103 \(Extension 102\)$/);
  // the visit after the ad gained the mark: the kept copy is brought up to date, once
  const old = S.parseNotes(null), row = [S.enrich([x])[0]];
  S.setNote(old, AD({ phones: ["732-555-0101", "848-555-0102"], contact_note: "Extension 102" }), { star: true }, LIST, 1);
  assert.equal(S.markNotes(old, row, LIST), true);
  assert.equal(old.items[S.noteKey(x)].seen.contactFor, "732-555-0101");
  assert.equal(S.markNotes(old, row, LIST), false);
});

// four listings on pins of their own, one for each way of being reached
const HOW = { lat: 40.2, lng: -74.3 };
function howToReach() {
  const at = (n) => ({ lat: HOW.lat + n / 100, lng: HOW.lng });
  return [
    L(Object.assign({ id: "italic", location: "Raintree", phones: ["732-555-0111"], texts: ["732-555-0111"] }, at(0))),
    L(Object.assign({ id: "textonly", location: "Westgate", phones: ["732-555-0122"], texts: ["732-555-0122"], contact_note: "Text only" }, at(1))),
    L(Object.assign({ id: "callonly", location: "Arlington", phones: ["732-555-0133"], contact_note: "Call only" }, at(2))),
    L(Object.assign({ id: "prefer", location: "Brook Hill", phones: ["732-555-0144", "848-555-0155"], texts: ["732-555-0144"], contact_note: "Prefer text",
                      basement: true, baths: "3", half_baths: 2 }, at(3))),
    L(Object.assign({ id: "plain", location: "Ridge", phones: ["732-555-0166"] }, at(4))),
    L(Object.assign({ id: "second", location: "Clifton", phones: ["732-555-0177", "848-555-0188"], texts: ["848-555-0188"], contact_note: "Prefer text" }, at(5)))
  ];
}
const rowOf = (html, id) => { const m = new RegExp('<tr class="r[^"]*"[^>]*data-id="' + id + '">[\\s\\S]*?</tr>').exec(html); assert.ok(m, "no row for " + id); return m[0]; };

test("page, table: a number in italics gets a Text link beside its call link; 'Text only' gets no call link; 'Call only' no Text", () => {
  for (const phone of [false, true]) {
    const html = openPage(phone, howToReach()).el("tablewrap").innerHTML;
    assert.deepEqual([numbersIn(rowOf(html, "italic")), textsIn(rowOf(html, "italic"))], phone ? [["7325550111"], []] : [["7325550111"], ["7325550111"]]);
    assert.deepEqual([numbersIn(rowOf(html, "textonly")), textsIn(rowOf(html, "textonly"))], [[], ["7325550122"]], "Text only: never a call link");
    assert.deepEqual([numbersIn(rowOf(html, "callonly")), textsIn(rowOf(html, "callonly"))], [["7325550133"], []]);
    assert.deepEqual([numbersIn(rowOf(html, "plain")), textsIn(rowOf(html, "plain"))], [["7325550166"], []]);
    // "Prefer text": the phone's one round button texts; a computer shows both numbers, the first with Text beside it
    assert.deepEqual([numbersIn(rowOf(html, "prefer")), textsIn(rowOf(html, "prefer"))], phone ? [[], ["7325550144"]] : [["7325550144", "8485550155"], ["7325550144"]]);
    // only the second number is in italics: that is the one a text goes to, never the first
    assert.deepEqual([numbersIn(rowOf(html, "second")), textsIn(rowOf(html, "second"))], phone ? [[], ["8485550188"]] : [["7325550177", "8485550188"], ["8485550188"]]);
    if (!phone) for (const note of ["Text only", "Call only", "Prefer text"]) assert.ok(html.includes('<span class="cnote">' + note + "</span>"), note);
    assert.match(rowOf(html, "prefer"), phone ? /Basement apt\./ : />Basement apt\.</);
    assert.match(rowOf(html, "prefer"), /3\u2009\u00b2\u2044\u2082/);                                   // "3 2/2", as the paper prints it
    for (const a of html.match(/<a [^>]*href="sms:[^>]*>/g)) {
      assert.match(a, / data-text="1" /, a);
      assert.match(a, / data-area="/, a);                                                                // what its tap is filed under
    }
  }
});

test("page, map pop-up: a tap on a Text link is a text tap, on a number a call tap; 'Text only' offers no number to call", () => {
  for (const phone of [true, false]) {
    const rows = howToReach(), page = mapOf(phone, rows), start = page.counted.length;
    const pin = (id) => page.pin(rows.find((x) => x.id === id));
    pin("textonly").tap();
    assertOurMarkup(page.popup().html);
    assert.deepEqual([numbersIn(page.popup().html), textsIn(page.popup().html)], [[], ["7325550122"]]);
    assert.match(page.popup().html, /Text only/);
    page.tapText("7325550122");
    assert.deepEqual(page.counted.slice(start), ["text: Westgate"], "a text is not a call tap");
    assert.ok(page.popup(), "the pop-up stays");
    pin("prefer").tap();
    assertOurMarkup(page.popup().html);
    assert.match(page.popup().html, /Basement apt\. · 2 bd/);
    if (phone) {                                                   // the phone's pop-up has every number, the way the ad asks
      assert.deepEqual([numbersIn(page.popup().html), textsIn(page.popup().html)], [["7325550144", "8485550155"], ["7325550144"]]);
      assert.match(page.popup().html, /Prefer text<\/span> · 3 ba · 2 half ba/);
      page.tapText("7325550144");
      page.tapCall("8485550155");
      assert.deepEqual(page.counted.slice(start), ["text: Westgate", "text: Brook Hill", "call: Brook Hill"]);
    } else {                                                       // a computer's short pop-up: the one number to try first
      assert.deepEqual([numbersIn(page.popup().html), textsIn(page.popup().html)], [[], ["7325550144"]]);
      page.tapText("7325550144");
      assert.deepEqual(page.counted.slice(start), ["text: Westgate", "text: Brook Hill"]);
    }
    pin("callonly").tap();
    assert.deepEqual([numbersIn(page.popup().html), textsIn(page.popup().html)], [["7325550133"], []]);
    pin("italic").tap();
    assert.deepEqual([numbersIn(page.popup().html), textsIn(page.popup().html)], phone ? [["7325550111"], ["7325550111"]] : [["7325550111"], []]);
    assert.doesNotMatch(page.counted.join(" "), /sms|\d{3}/i);                 // never a number
  }
});

test("page, phone map: for 0.8 s after a row jumped, its Text link takes no tap either (a double tap never starts a text)", () => {
  const at = { lat: 40.3, lng: -74.4 };
  const page = mapOf(true, [L(Object.assign({ id: "a", location: "Raintree", phones: ["732-555-0111"] }, at)),
                            L(Object.assign({ id: "b", location: "Raintree", phones: ["732-555-0122"], texts: ["732-555-0122"], contact_note: "Text only" }, at))]);
  const has = (cls) => page.popup().box.classList.contains(cls), reached = () => page.focused() && page.focused().getAttribute("href");
  page.pin(at).tap();
  page.rowsAt(-60);                                                 // no room: the opened row ends 60px higher, its Text link where the finger is
  page.tapRow("b", 0);                                              // the clock stands still at the pick
  assert.deepEqual([has("mpop--wait"), has("mpop--moved")], [true, true]);
  page.tapText("7325550122", 0, 100);                               // the second tap of a double tap: it reaches nothing
  assert.equal(reached(), null);
  page.tapText("7325550122", 0, 400);                               // half a second after the pick the rows answer again; the Text link still does not
  assert.deepEqual([has("mpop--wait"), has("mpop--moved")], [false, true]);
  assert.equal(reached(), null);
  assert.deepEqual(textsIn(page.popup().html), ["7325550122"]);
  page.tapText("7325550122", 0, 400);                               // 0.9 s after the pick the visitor means it
  assert.equal(has("mpop--moved"), false);
  assert.equal(reached(), "sms:+17325550122");
  assert.deepEqual(page.counted.filter((c) => /^(call|text)/.test(c)), ["text: Raintree"]);      // one text tap: those that reached nothing are not counted
});

test("page: a saved note on a 'Text only' ad that left the list offers a Text link and no call link", () => {
  const store = S.parseNotes(null);
  S.setNote(store, AD({ id: "9A199_1001:1", location: "Westgate", location_printed: "Westgate", phones: ["732-555-0122"], texts: ["732-555-0122"], contact_note: "Text only" }),
            { note: "wanted it" }, "Wednesday, Dec. 2, 2026", 1);
  S.setNote(store, AD({ id: "9A199_1001:2", location: "Arlington", location_printed: "Arlington", phones: ["732-555-0133"] }), { star: true }, "Wednesday, Dec. 2, 2026", 2);
  const page = openPage(false, onePinAndAnother(), { "lr-notes": JSON.stringify(store) });
  assert.equal(page.goneHtml(), "");                                                                    // only while "My notes" is on
  page.pressMine();
  const gone = page.goneHtml();
  assert.match(gone, /No longer listed \(2\)/);
  assert.deepEqual([numbersIn(gone), textsIn(gone)], [["7325550133"], ["7325550122"]]);
  assert.match(gone, /<span class="cnote">Text only<\/span>/);
  for (const a of gone.match(/<a [^>]*href="(?:tel|sms):[^>]*>/g)) assert.match(a, /data-nocount="1"/);  // a gone listing is never counted
});

test("the page's data says nothing about HUD: the column is not read, and the page has no word for it", () => {
  const data = pagePayload();
  assert.deepEqual(data.listings.flatMap((x) => Object.keys(x)).filter((k) => /hud/i.test(k)), []);
  for (const file of ["site/template.html", "site/search-core.js", "site/pages.js", "pages.py", "tools/page_groups.js"])
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), "utf8"), /hud/i, file);
});

test("template: the Type filter has 'No basement apartments', it resets with the rest, and the phone chip shows it", () => {
  assert.match(templateHtml, /<label class="check" id="noBasementBox"><input type="checkbox" id="noBasement"> No basement apartments<\/label>/);
  assert.match(templateHtml, /\[hidden\] \{ display: none !important; \}/);            // the label is a flex box: hidden must still hide it
  const rows = () => [L({ id: "skinny", location: "Raintree", basement: true }), L({ id: "bold", location: "Westgate", basement: false }),
                      L({ id: "house", location: "Arlington", type: "House", comments: "Finished basement." })];
  for (const phone of [false, true]) {
    // offered only when the paper's mark was read: a list with no apartment marked either way could promise nothing
    assert.equal(openPage(phone, rows()).el("noBasementBox").hidden, false);
    assert.equal(openPage(phone, [rows()[1], rows()[2]]).el("noBasementBox").hidden, false);       // a bold A alone
    assert.equal(openPage(phone, [rows()[0], rows()[2]]).el("noBasementBox").hidden, false);       // a skinny A alone
    assert.equal(openPage(phone, [L({ id: "old", location: "Raintree" }), rows()[2]]).el("noBasementBox").hidden, true);
    const page = openPage(phone, rows()), listed = () => ["skinny", "bold", "house"].filter((id) => page.el("tablewrap").innerHTML.includes('data-id="' + id + '"'));
    assert.deepEqual([listed(), page.dropSays("type"), page.chipSays("type")], [["skinny", "bold", "house"], "", "Type"]);
    page.check("noBasement", true);
    assert.deepEqual(listed(), ["bold", "house"]);
    assert.equal(page.el("count").textContent, "2");
    assert.deepEqual([page.dropSays("type"), page.chipSays("type")], ["no basements", "No bsmt."]);      // the button and the phone's chip say so
    page.pressReset();                                                                                     // "Reset all filters"
    assert.deepEqual([listed(), page.dropSays("type"), page.chipSays("type")], [["skinny", "bold", "house"], "", "Type"]);
    assert.equal(page.el("noBasement").checked, false);
    page.check("noBasement", true); page.check("noBasement", false);
    assert.deepEqual(listed(), ["skinny", "bold", "house"]);
  }
});

// one ad for each thing the cards and rows say beyond the ad's words
function whatThePaperMarks() {
  const at = (n) => ({ lat: 40.4 + n / 100, lng: -74.5 });
  return [
    L(Object.assign({ id: "ext", location: "Jackson 21", phones: ["732-555-0144", "848-555-0155"], texts: ["732-555-0144"],
                      contact_note: "Extension 102", contact_note_for: "732-555-0144" }, at(0))),
    L(Object.assign({ id: "ext2", location: "Arlington", phones: ["732-555-0111", "848-555-0122"], contact_note: "Extension 5", contact_note_for: "848-555-0122" }, at(1))),
    L(Object.assign({ id: "under", location: "Westgate", phones: ["732-555-0177", "848-555-0188"], contact_note: "Prefer text" }, at(2))),
    L(Object.assign({ id: "hoa", location: "Fairways", type: "House", utilities_included: [], landlord_pays_also: ["HOA"], phones: ["732-555-0166"] }, at(3))),
    L(Object.assign({ id: "both", location: "Enclave", type: "House", utilities_included: ["Gas", "Electric"], landlord_pays_also: ["HOA"], phones: ["732-555-0133"] }, at(4))),
    L(Object.assign({ id: "light", location: "Brook Hill", basement: true, baths: "3", half_baths: 2, furnishing: "furnished", phones: ["732-555-0199"] }, at(5))),
    L(Object.assign({ id: "split", location: "Clifton", basement: false, furnishing: "optional", phones: ["732-555-0100"] }, at(6))),
    L(Object.assign({ id: "dark", location: "Ridge", furnishing: "unfurnished", comments: "Partly furnished.", phones: ["732-555-0105"] }, at(7)))
  ];
}
const inOrder = (html, ...parts) => { let at = -1; for (const part of parts) { const i = html.indexOf(part, at + 1); assert.ok(i > at, "missing, or out of order: " + part + " in " + html); at = i; } };

test("page, table: a note beside one of two numbers is drawn with that number, a note under them after both", () => {
  const html = openPage(false, whatThePaperMarks()).el("tablewrap").innerHTML;
  const ext = rowOf(html, "ext"), ext2 = rowOf(html, "ext2"), under = rowOf(html, "under");
  // "364-1850 x102" over a second number: the extension is the first number's (it was drawn after the second)
  inOrder(ext, 'href="tel:+17325550144"', 'href="sms:+17325550144"', '<span class="cnote">Extension 102</span>', 'href="tel:+18485550155"');
  assert.equal(count(ext, "Extension 102"), 1);
  assert.doesNotMatch(ext, /<\/span><br>/);                       // the note is a line of its own: no empty line after it
  inOrder(ext2, 'href="tel:+17325550111"', "<br>", 'href="tel:+18485550122"', '<span class="cnote">Extension 5</span>');
  assert.equal(count(ext2, "<br>"), 1);
  inOrder(under, 'href="tel:+17325550177"', "<br>", 'href="tel:+18485550188"', '<span class="cnote">Prefer text</span>');
  assert.equal(count(under, "Prefer text"), 1);
});

test("page, cards and a phone's List: the note beside its number, what the landlord pays, and what the paper marks", () => {
  for (const phone of [false, true]) {
    const page = openPage(phone, whatThePaperMarks());
    page.showList();
    const card = (name) => page.card('<h3 class="card__loc">' + name + "</h3>");
    inOrder(card("Jackson 21"), 'class="call" href="tel:+17325550144"', '<span class="cnote">Extension 102</span>', 'class="call" href="tel:+18485550155"');
    assert.equal(count(card("Jackson 21"), "Extension 102"), 1);
    inOrder(card("Arlington"), 'class="call" href="tel:+17325550111"', 'class="call" href="tel:+18485550122"', '<span class="cnote">Extension 5</span>');
    inOrder(card("Westgate"), 'class="call" href="tel:+17325550177"', 'class="call" href="tel:+18485550188"', '<span class="cnote">Prefer text</span>');
    assert.match(card("Fairways"), /<span><b>HOA<\/b> included<\/span>/);                    // not "H included", which read as Heat
    assert.match(card("Enclave"), /<span><b>GE<\/b>, <b>HOA<\/b> included<\/span>/);
    assert.doesNotMatch(card("Westgate"), /included/);
    // a skinny A, two half baths and a light box; a split box; a dark box whose words say "Partly furnished" gets no tag
    assert.match(card("Brook Hill"), phone ? /<b>3<\/b> ba \u00b7 <b>2<\/b> half ba \u00b7 Basement apt\./ : /3<small>ba<\/small>2<small>half ba<\/small>/);
    if (!phone) assert.match(card("Brook Hill"), /<\/h3> \u00b7 Basement apartment<\/div>/);
    assert.match(card("Brook Hill"), /<span class="tag">Furnished<\/span>/);
    assert.match(card("Clifton"), /<span class="tag">Furnished or unfurnished<\/span>/);
    assert.match(card("Clifton"), phone ? / \u00b7 Apartment(?! \()/ : /<\/h3> \u00b7 Apartment \(not basement\)<\/div>/);
    assert.doesNotMatch(card("Ridge"), /<span class="tag">Furnished/);
  }
});

test("page, cards and a phone's List: each ad is reached the way it asks", () => {
  for (const phone of [false, true]) {
    const page = openPage(phone, howToReach());
    page.showList();
    const card = (name) => page.card('<h3 class="card__loc">' + name + "</h3>"), links = (name) => [numbersIn(card(name)), textsIn(card(name))];
    // a phone's row has its one round button first, then every number when the row is open
    assert.deepEqual(links("Raintree"), phone ? [["7325550111", "7325550111"], ["7325550111"]] : [["7325550111"], ["7325550111"]]);
    assert.deepEqual(links("Westgate"), phone ? [[], ["7325550122", "7325550122"]] : [[], ["7325550122"]], "Text only: never a call link");
    assert.deepEqual(links("Arlington"), phone ? [["7325550133", "7325550133"], []] : [["7325550133"], []], "Call only: never a Text link");
    assert.deepEqual(links("Brook Hill"), phone ? [["7325550144", "8485550155"], ["7325550144", "7325550144"]] : [["7325550144", "8485550155"], ["7325550144"]]);
    assert.deepEqual(links("Ridge"), phone ? [["7325550166", "7325550166"], []] : [["7325550166"], []]);
    assert.deepEqual(links("Clifton"), phone ? [["7325550177", "8485550188"], ["8485550188", "8485550188"]] : [["7325550177", "8485550188"], ["8485550188"]]);
    if (phone) {                                                   // the round button texts where the ad asks for a text, and calls otherwise
      assert.match(card("Westgate"), /<a class="prow__call" data-text="1" href="sms:\+17325550122"/);
      assert.match(card("Brook Hill"), /<a class="prow__call" data-text="1" href="sms:\+17325550144"/);
      assert.match(card("Clifton"), /<a class="prow__call" data-text="1" href="sms:\+18485550188"/);
      assert.match(card("Arlington"), /<a class="prow__call" href="tel:\+17325550133" data-area=/);
      assert.match(card("Raintree"), /<a class="prow__call" href="tel:\+17325550111" data-area=/);
    }
    for (const [name, note] of [["Westgate", "Text only"], ["Arlington", "Call only"], ["Brook Hill", "Prefer text"]]) assert.ok(card(name).includes('<span class="cnote">' + note + "</span>"), note);
    for (const name of ["Raintree", "Westgate", "Arlington", "Brook Hill", "Ridge", "Clifton"])
      for (const a of card(name).match(/<a [^>]*href="sms:[^>]*>/g) || []) { assert.match(a, / data-text="1" /, a); assert.match(a, / data-area="/, a); }
  }
});

test("page, table: an opened row says the half baths and the furnished mark, and on a phone has every number and what the landlord pays", () => {
  for (const phone of [false, true]) {
    const page = openPage(phone, whatThePaperMarks());
    const light = page.openRow("light");
    assert.match(light, /<div class="range__val">3 baths and 2 half baths \u00b7 Furnished<\/div>/);
    assert.match(page.el("tablewrap").innerHTML, /<tr class="r on" tabindex="0" data-id="light">/);
    assert.match(page.openRow("split"), /<div class="range__val">Furnished or unfurnished<\/div>/);
    assert.doesNotMatch(page.openRow("dark"), /range__val">[^<]*Furnished/);                   // a dark box: the ad's words say how much
    const ext = page.openRow("ext"), hoa = page.openRow("hoa"), both = page.openRow("both");
    if (phone) {
      inOrder(ext, 'href="tel:+17325550144"', 'href="sms:+17325550144"', '<span class="cnote">Extension 102</span>', 'href="tel:+18485550155"');
      assert.doesNotMatch(ext, /<br>/);
      assert.match(hoa, /<div class="range__val">House \u00b7 HOA included<\/div>/);
      assert.match(both, /<div class="range__val">House \u00b7 Gas, Electric, HOA included<\/div>/);
      assert.match(light, /<div class="range__val">Basement apt\.<\/div>/);
    } else {
      assert.deepEqual(numbersIn(ext), []);                         // a computer's row already has the numbers in its last column
    }
  }
});

test("page, map pop-up: a note beside one of two numbers stays with it, and HOA is said in full", () => {
  for (const phone of [true, false]) {
    const rows = whatThePaperMarks(), page = mapOf(phone, rows), pin = (id) => page.pin(rows.find((x) => x.id === id));
    pin("ext").tap();
    assertOurMarkup(page.popup().html);
    assert.equal(count(page.popup().html, "Extension 102"), 1);
    if (phone) {
      inOrder(page.popup().html, 'href="tel:+17325550144"', 'href="sms:+17325550144"', '<div class="mpop__facts mpop__own"><span class="mpop__how">Extension 102</span></div>', 'href="tel:+18485550155"');
    } else {
      inOrder(page.popup().html, 'href="tel:+17325550144"', "Extension 102");      // the one number a computer's pop-up shows is the note's
    }
    pin("ext2").tap();
    assertOurMarkup(page.popup().html);
    if (phone) inOrder(page.popup().html, 'href="tel:+17325550111"', 'href="tel:+18485550122"', '<span class="mpop__how">Extension 5</span>');
    else assert.equal(count(page.popup().html, "Extension 5"), 0);                 // the first number is shown: the extension is not its
    pin("under").tap();
    assert.equal(count(page.popup().html, "Prefer text"), 1);
    assert.doesNotMatch(page.popup().html, /mpop__own/);
    if (phone) {
      inOrder(page.popup().html, 'href="tel:+17325550177"', 'href="tel:+18485550188"', '<div class="mpop__facts"><span class="mpop__how">Prefer text</span>');
      pin("hoa").tap();
      assert.match(page.popup().html, /<div class="mpop__facts">1 ba \u00b7 HOA included<\/div>/);
      pin("both").tap();
      assert.match(page.popup().html, /<div class="mpop__facts">1 ba \u00b7 Gas, Electric, HOA included<\/div>/);
    }
  }
});

test("page: a saved note on an ad that left the list keeps an extension with its own number", () => {
  const store = S.parseNotes(null);
  S.setNote(store, AD({ id: "9A199_1001:3", location: "Jackson 21", location_printed: "Jackson 21", phones: ["732-555-0144", "848-555-0155"], texts: ["732-555-0144"],
                        contact_note: "Extension 102", contact_note_for: "732-555-0144" }), { note: "office hours" }, "Wednesday, Dec. 2, 2026", 1);
  const page = openPage(false, onePinAndAnother(), { "lr-notes": JSON.stringify(store) });
  page.pressMine();
  const gone = page.goneHtml();
  inOrder(gone, 'href="tel:+17325550144"', 'href="sms:+17325550144"', '<span class="cnote">Extension 102</span>', 'href="tel:+18485550155"');
  assert.equal(count(gone, "Extension 102"), 1);
});

test("template: in a phone's map pop-up a number is never broken in two beside its Text link", () => {
  // Seen in a browser at 320 px: "732-503-" over "9640". The pair wraps as a whole, and the narrowest phones drop the handset.
  assert.match(templateHtml, /\.mpop \.callpair \{ display: flex; flex-wrap: wrap;/);
  assert.match(templateHtml, /\.mpop \.callpair a\.mpop__call \{ flex: 1 1 auto; margin-top: 0; white-space: nowrap; \}/);
  assert.match(templateHtml, /@media \(max-width: 359px\) \{\s*\.mpop \.callpair \{ gap: 6px; \}\s*\.mpop \.callpair a\.mpop__call:first-child svg \{ display: none; \}/);
});

// ---- the neighbourhood and topic pages' own script (site/pages.js): "Show phone" ----
/** site/pages.js run against a stand-in for the browser. `button(number, how)` is a "Show phone" button as pages.py
 *  writes it; `click(el)` is a tap on an element; what the counter was handed is in `counted`. */
function pagesScript(host) {
  const heard = [], counted = [];
  const el = (tag) => {
    const e = { tagName: tag.toUpperCase(), attrs: {}, className: "", textContent: "", href: "", focus() {},
      setAttribute: (k, v) => { e.attrs[k] = String(v); }, getAttribute: (k) => (k in e.attrs ? e.attrs[k] : null),
      replaceWith: (n) => { e.became = n; }, after: (...more) => { e.then = more; },
      closest: (sel) => (sel === ".phone, .textto" && /(^| )(phone|textto)( |$)/.test(e.className) ? e : null) };
    return e;
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "site", "pages.js"), "utf8"), {
    document: { currentScript: { getAttribute: () => "sitecode" }, getElementById: () => ({ hidden: false }), createElement: el,
                head: { appendChild: () => {} }, addEventListener: (type, fn) => { if (type === "click") heard.push(fn); } },
    window: { addEventListener() {}, goatcounter: { count: (o) => counted.push(o.path) } },
    location: { hash: "", hostname: host || "lakewoodnjrentals.com", pathname: "/rooms/", search: "" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, history: { replaceState() {} },
    atob: (s) => Buffer.from(s, "base64").toString("latin1")
  });
  assert.equal(heard.length, 1);
  return {
    counted,
    click: (target) => heard.forEach((fn) => fn({ target })),
    button: (number, how) => {
      const b = el("button");
      b.className = "phone";
      b.setAttribute("data-p", Buffer.from(number.split("").reverse().join("")).toString("base64"));
      b.setAttribute("data-area", "Raintree");
      if (how) b.setAttribute("data-how", how);
      return b;
    }
  };
}

test("pages.js: Show phone gives a call link; a number that takes texts a Text link beside it; 'Text only' a Text link alone", () => {
  const page = pagesScript();
  const plain = page.button("732-555-0122");
  page.click(plain);
  assert.deepEqual([plain.became.tagName, plain.became.className, plain.became.href, plain.became.textContent, plain.became.then],
                   ["A", "phone", "tel:7325550122", "732-555-0122", undefined]);
  const both = page.button("732-555-0122", "both");
  page.click(both);
  assert.deepEqual([both.became.className, both.became.href], ["phone", "tel:7325550122"]);
  const beside = both.became.then[1];
  assert.deepEqual([beside.className, beside.href, beside.textContent, beside.attrs["aria-label"]], ["textto", "sms:+17325550122", "Text", "Text 732-555-0122"]);
  const only = page.button("732-555-0122", "text");
  page.click(only);
  assert.deepEqual([only.became.className, only.became.href, only.became.textContent, only.became.then], ["textto", "sms:+17325550122", "Text 732-555-0122", undefined]);
  assert.deepEqual(page.counted, []);                                   // showing a number is not a call
});

test("pages.js: a tap on the shown call link is one call tap under its area; a tap on a Text link one text tap", () => {
  const page = pagesScript(), both = page.button("732-555-0122", "both"), only = page.button("848-555-0133", "text");
  page.click(both); page.click(only);
  page.click(both.became.then[1]);                                      // Text, beside the number
  page.click(only.became);                                              // Text only
  assert.deepEqual(page.counted, ["text: Raintree", "text: Raintree"]);
  page.click(both.became);
  assert.deepEqual(page.counted.slice(2), ["call: Raintree"]);
  assert.doesNotMatch(page.counted.join(" "), /\d{3}/);
});

test("how an ad asks to be reached: what the seventh check found", () => {
  const of = (note, italic) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: italic ? ["732-555-0101"] : [], contact_note: note }); return [c.noCall ? "no call" : "call", c.texts.length ? "text" : "no text", c.first].join(", "); };
  const say = (want, notes) => notes.forEach((n) => assert.deepEqual([of(n, true), of(n, false)], want, n));
  const PLAIN = ["call, text, call", "call, no text, call"], NO_TEXT = ["call, no text, call", "call, no text, call"];
  const TEXTS = ["no call, text, text", "no call, text, text"], ASKED = ["call, text, text", "call, text, text"];
  // what to do if the call fails is no refusal of calls
  say(PLAIN, ["Text if i don't answer calls", "Leave message if i don't answer calls", "If i don't answer call landline", "If i don't answer text",
              "If he doesn't answer text", "When we can't take calls text"]);
  say(TEXTS, ["Text if interested - no calls", "Text when ready - no calls"]);
  // a way that fails, with a second line under it
  say(NO_TEXT, ["Texting disabled call only", "Texts blocked please call", "Texts go to spam please call", "Texts will be ignored call only",
                "Texts disabled on this line", "Texts unreliable", "Texting isn't reliable", "Texts not delivered", "Texts don't arrive", "Texts bounce", "Texting off"]);
  say(NO_TEXT, ["Texts not returned", "Texts won't be returned", "Texts and calls not returned", "Texts or calls not returned", "Texts/calls not returned", "Text gets blocked", "Texts will be blocked"]);
  say(ASKED, ["Text off-hours", "Text off hours", "Text off-hours only"]);
  say(ASKED, ["WhatsApp not working please text", "WhatsApp not working - text me", "WhatsApp doesn't work prefer text"]);
  say(PLAIN, ["WhatsApp not working"]);
  // ways refused together
  say(NO_TEXT, ["No brokers texts and calls not answered", "Landline texts and calls not answered", "Texts/WhatsApp/calls not answered", "SMS and calls not answered",
                "Texts + calls not answered", "Texts and calls do not get answered", "Texts and calls ignored", "Texts and calls both not answered",
                "Sorry texts and calls not answered", "Email only - texts and calls not answered"]);
  say(TEXTS, ["Only texts and calls not answered", "Please texts and calls not answered", "Text and calls not answered"]);
  // a text for when the call fails is a call first
  say(PLAIN, ["Text if i miss your call", "Text if you get voicemail", "Text if you get my machine", "Text if call goes to voicemail", "Text if phone is off", "Text if line is out",
              "Text when busy", "Text when i don't answer", "Text when i'm unavailable"]);
  // a refusal that is only sometimes one
  say(PLAIN, ["Generally don't answer calls", "Typically don't answer calls", "Mostly don't answer calls", "Normally don't answer calls",
              "May be unable to answer calls", "Might be unable to take calls", "Rarely answer calls", "Don't always answer calls"]);
  // a message is left with a call
  say(PLAIN, ["Leave message calls not answered", "Leave a message - calls not answered", "Voicemail only calls not answered", "Calls not answered - leave message"]);
  say(TEXTS, ["No agents or brokers - no calls", "No agents/brokers no calls", "No real estate agents - no calls", "No brokers, no agents, no calls"]);
});

test("how an ad asks to be reached: every way of saying that the call fails is a call first", () => {
  const first = (note) => assert.equal(S.contactOf({ phones: ["732-555-0101"], texts: ["732-555-0101"], contact_note: note }).first, "call", note);
  for (const who of ["you", "u", "i", "we", "it", "the phone", "my phone", "your call", "line", "phone", "call"]) for (const w of ["if", "when"]) first("Text " + w + " " + who + " goes to voicemail");
  for (const did of ["go to", "went to", "went straight to", "get", "gets", "got", "reach", "hit", "get my", "get the", "get a"]) for (const w of ["if", "when"]) first("Text " + w + " you " + did + " voicemail");
  for (const box of ["mailbox", "voicemail", "voice mail", "machine"]) first("Text if you get " + box);
  for (const who of ["i ", "we ", "you ", "u ", ""]) for (const w of ["if", "when"]) for (const m of ["miss", "missed"]) first("Text " + w + " " + who + m + " your call");
  for (const c of ["your", "the", "my", "a"]) first("Text if i miss " + c + " call");
  for (const l of ["phone", "line"]) for (const the of ["the ", "my ", ""]) for (const is of [" is", "'s", ""]) for (const off of ["off", "out", "dead"]) for (const w of ["if", "when"]) first("Text " + w + " " + the + l + is + " " + off);
  for (const who of ["i am", "we are", "he is", "she is", "line is", "phone is", "it is", "i'm", "we're", ""]) for (const b of ["busy", "unavailable", "unreachable", "unanswered"]) first(("Text when " + who + " " + b).replace("  ", " "));
  for (const who of ["i don't", "we don't", "he doesn't", "she doesn't", "i can't", "we won't"]) for (const a of ["answer", "pick up"]) first("Text when " + who + " " + a);
  const none = (note) => assert.equal(S.contactOf({ phones: ["732-555-0101"], texts: ["732-555-0101"], contact_note: note }).texts.length, 0, note);
  ["Texts not arriving", "Texts undelivered"].forEach(none);
});

test("how an ad asks to be reached: every word of the lists that say what is refused, asked for and left", () => {
  const of = (n) => { const c = S.contactOf({ phones: ["732-555-0101"], texts: ["732-555-0101"], contact_note: n }); return (c.noCall ? "no call" : "call") + ", " + (c.texts.length ? "text, " : "no text, ") + c.first; };
  const say = (want, notes) => notes.forEach((n) => assert.equal(of(n), want, n));
  const BOTH = "call, no text, call", TEXT = "no call, text, text", CALL = "call, text, call";
  // two ways refused together, whatever stands before; not where the texts are asked for
  say(BOTH, ["texts", "texting", "text messages", "text msgs", "sms"].map((w) => "Landline " + w + " and calls not answered"));
  say(TEXT, ["only", "just", "prefer", "prefers", "preferred", "preferably", "please", "pls", "plz"].map((w) => "Landline " + w + " texts and calls not answered"));
  // how a way is said not to be taken
  say(BOTH, ["not answered", "not be answered", "will not be answered", "do not get answered", "does not get answered", "all not answered", "both not answered", "never answered", "are ignored",
             "will be ignored", "being ignored", "get ignored", "can not be answered", "not being answered", "go unanswered"].map((w) => "Texts and calls " + w));
  // what to do if one call fails
  ["i", "we", "he", "she", "they", "you", "u", "nobody", "no one", "somebody", "someone", "owner", "it", "i just", "i still"].forEach((w) => assert.equal(of("Text if " + w + " don't answer calls").slice(0, 10), "call, text", w));
  say(CALL, ["If", "When", "Whenever", "In case"].map((w) => w + " i don't answer calls leave message"));
  say(TEXT, ["Calls do not get answered", "Calls does not get answered", "Calls will be ignored"]);
  say("call, text, text", ["Text whenever i don't answer calls", "Text in case i don't answer calls"]);
  say(CALL, ["Leave a vm - calls not answered", "Leave a msg - calls not answered"]);
  // a message is left with a call
  say(CALL, ["Leave message", "Leave a message", "Leave me a message", "Leave msg", "Leave a msg", "Leave voicemail", "Leave a voice mail", "Leave vm", "Voicemail only", "Voice mail"].map((w) => w + " calls not answered"));
  // callers who are refused themselves say nothing about when
  for (const j of ["/", " & ", ", ", " or ", " and "]) for (const w of ["agents", "brokers", "realtors", "solicitors", "telemarketers"]) say(TEXT, ["No " + w + j + "agents - no calls", "No agents" + j + w + " - no calls"]);
  say(TEXT, ["Text messages calls not answered", "Text message calls not answered"]);
});

test("how an ad asks to be reached: every when-word and every kind of caller keeps the call link", () => {
  const call = (note) => assert.equal(S.contactOf({ phones: ["732-555-0101"], texts: [], contact_note: note }).noCall, false, note);
  for (const w of ["after", "before", "past", "until", "till", "between", "during", "from", "unless", "except", "if", "when", "while", "late", "early", "noon", "midnight", "tonight",
                   "today", "tomorrow", "overnight", "shabbos", "shabbat", "sabbath", "yom tov", "yontif", "yuntif", "holidays", "chol hamoed", "motzei", "motzai", "weekends",
                   "weekdays", "night", "nite", "mornings", "evenings", "eves", "afternoons", "hours", "hrs", "lunch", "supper", "dinner", "work",
                   "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "fri", "sat"]) call(w + " no calls");
  for (const w of ["agents", "brokers", "realtors", "solicitors", "telemarketers"]) call(w + " no calls");
});

test("a spelling of shtiebel half typed is the beginning of the name, however the shul writes it", () => {
  const data = pagePayload(), streets = S.decodeStreets(data.streets), shuls = S.decodeShuls(data);
  const place = (q) => { const r = S.placeIntent(q, data.picker, streets, shuls, data.preferred); return r && r.item.name; };
  for (const q of ["belz shte", "belz shtei", "belz shteib", "belz shteibe", "belz shtib", "belz shtie"]) assert.equal(place(q), "Belz Shtibel - Toms River", q);
  for (const q of ["gerrer shtib", "gerrer shtibe", "gerrer shtei"]) assert.equal(place(q), "Gerrer Shteibel", q);
});

// ---- "My notes" for a signed-in visitor who has saved nothing yet (2026-12-27: it told them to sign in again) ----
test("my notes: signed in with nothing saved, the box says who is signed in and how to leave", () => {
  const box = (saved) => { const p = openPage(false, S.enrich([]), saved); p.pressMine(); return String(p.el("ndlgBody").innerHTML); };
  const inside = box({ "lr-account": JSON.stringify({ session: "s", email: "dina@example.com", news: false }) });
  assert.match(inside, /Signed in as dina@example\.com/); assert.doesNotMatch(inside, /data-n="signin"/);
  for (const act of ["devices", "out", "forget"]) assert.ok(inside.includes('data-n="' + act + '"'), act);
  const outside = box({});
  assert.match(outside, /Saved notes on another device/); assert.doesNotMatch(outside, /Signed in as|data-n="out"/);
});

test("an ad with a weekly and a monthly rent shows the month's, with the week's as a tag", () => {
  const [both, week, month] = S.enrich([L({ id: "both", rent: 1750, rent_display: "$1,750/mo", rent_week: 700 }),
    L({ id: "week", rent: null, rent_display: "$500/week" }), L({ id: "month", rent: 1750, rent_display: "$1,750/mo" })]);
  const tags = (x) => x._tags.map((t) => t[0]).filter((t) => /week/.test(t));
  assert.deepEqual([tags(both), tags(week), tags(month)], [["Or $700 a week"], [], []]);
  assert.equal(S.rentLabel(week), "$500/wk");
});

test("a rent the paper gives as the unfurnished price says so, on an ad that is offered furnished too", () => {
  const ad = (more) => S.enrich([L(Object.assign({ id: "a", rent: 3900, rent_display: "$3,900/mo" }, more))])[0]._tags.map((t) => t[0]);
  const TAG = "Rent is for unfurnished";
  assert.ok(ad({ rent_for: "unfurnished", furnishing: "optional" }).includes(TAG));
  assert.ok(ad({ rent_for: "unfurnished" }).includes(TAG));                                  // the paper's box could not be read
  assert.ok(!ad({ rent_for: "unfurnished", furnishing: "unfurnished" }).includes(TAG));      // offered one way only: nothing to tell apart
  assert.ok(!ad({ furnishing: "optional" }).includes(TAG));
});
