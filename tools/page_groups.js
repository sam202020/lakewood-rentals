#!/usr/bin/env node
// What pages.py needs to know about each listing, decided by the page's own script so that the neighbourhood pages
// and the main page always agree. Reads the page data (JSON) on standard input, prints JSON.
const S = require("../site/search-core.js");
const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
const listings = S.enrich(data.listings || []);
const groups = S.listGroups(data, listings, S.decodeStreets(data.streets), S.decodeShuls(data));

const info = {};
listings.forEach((x) => {
  info[x.id] = { tags: x._tags.map((t) => t[0]), isNew: x._new, age55: x._age55, furnished: x._furnished,
                 short: x._short, area: S.callArea(x) };
});
process.stdout.write(JSON.stringify({
  order: S.sortRows(listings.slice(), "default").map((x) => x.id),      // newest first, as on the main page
  info,
  neighborhoods: groups.nb.map((g) => ({ name: g.name, town: g.town || "", lat: g.item.lat, lng: g.item.lng,
                                         ids: Object.keys(g.ids) })),
}));
