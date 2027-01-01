/* Search + filter logic for the Lakewood NJ Area Rentals page.
 *
 * Pure functions with no DOM access, so they can be unit-tested in Node
 * (tests/search.test.js). build.py inlines this file into the page at the
 * /*__SEARCH_CORE__*\/ marker in site/template.html.
 */
var LakewoodSearch = (function () {
  "use strict";

  var NO_RENT_CAP = 7000; // slider maximum: "Any"

  function bathNum(s) {
    if (!s) return null;
    var m = String(s).match(/(\d+)/);
    var n = m ? +m[1] : 0;
    if (/[½]/.test(s)) n += 0.5;
    if (/[¼]/.test(s)) n += 0.25;
    if (/[¾]/.test(s)) n += 0.75;
    return n || null;
  }

  /** Great-circle distance in miles. */
  function distanceMiles(lat1, lng1, lat2, lng2) {
    var rad = Math.PI / 180, R = 3958.8;
    var dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function hasCoords(x) { return typeof x.lat === "number" && typeof x.lng === "number"; }

  // ---- streets: a street is a set of lines, and "near it" means near the nearest point of any line ----

  /** Distance in miles from (lat, lng) to the segment a-b, each [lat, lng]. Flat-earth maths is exact
   *  enough over a few miles. */
  function segmentMiles(lat, lng, a, b) {
    var rad = Math.PI / 180, kx = Math.cos(lat * rad) * 69.172, ky = 69.0;
    var ax = (a[1] - lng) * kx, ay = (a[0] - lat) * ky, bx = (b[1] - lng) * kx, by = (b[0] - lat) * ky;
    var dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    var t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    return Math.sqrt(Math.pow(ax + t * dx, 2) + Math.pow(ay + t * dy, 2));
  }

  /** Shortest distance in miles from a point to any of `paths` (a list of [[lat, lng], ...] lines). */
  function pathMiles(lat, lng, paths) {
    var best = Infinity;
    for (var i = 0; i < paths.length; i++) {
      var p = paths[i];
      if (p.length === 1) best = Math.min(best, distanceMiles(lat, lng, p[0][0], p[0][1]));
      for (var k = 0; k + 1 < p.length; k++) best = Math.min(best, segmentMiles(lat, lng, p[k], p[k + 1]));
    }
    return best;
  }

  /** Miles from where the visitor is "near" (a point, or a street's lines) to listing x. */
  /** Does the listing belong to the neighbourhood called `name` because of a shared area (Albert Run = Sims = Albert)? */
  function inArea(x, name) {
    var n = String(name || "").toLowerCase();
    return !!n && (x.areas || []).some(function (a) { return a.toLowerCase() === n; });
  }

  /** How a listing relates to a place it is listed under (set by markListed): {rel: "on" | "at" | "area" | "in", name}, or null. */
  function listedAt(x, name) {
    return (x._at && x._at[String(name || "").toLowerCase()]) || null;
  }

  /** What a card says about a listing that is listed under the picked place (owner, 2026-12-09): "On Ridge Avenue" when the
   *  listing is on the street, "Ridge Avenue area" when it says area, "In Brook Hill" for a neighbourhood. "" if not listed there. */
  function placeLabel(x, originName) {
    var a = listedAt(x, originName);
    if (!a) return "";
    return a.rel === "on" ? "On " + a.name : a.rel === "at" ? "At " + a.name : a.rel === "area" ? a.name + " area" : "In " + a.name;
  }

  function originMiles(origin, x) {
    if (inArea(x, origin.name) || listedAt(x, origin.name)) return 0;   // it is listed under that place, wherever its pin is
    return origin.paths && origin.paths.length
      ? pathMiles(x.lat, x.lng, origin.paths)
      : distanceMiles(origin.lat, origin.lng, x.lat, x.lng);
  }

  // ---- smarter word matching: related words, spelling variants and small typos -------------------
  //
  // People type "boy" for "bochur", "bachur" for "bocher", "synagogue" for "shul", "bsmt" for "basement".
  // Each CONCEPT is a group of words that mean (nearly) the same thing in these listings; a search word
  // matches a listing that uses ANY word of its group. Add a line here to teach the search a new group.
  // Words are compared as whole words (so "men" does not match "women" or "apartment").
  // The first three groups are words for who a tenant is. They are here only so that a visitor's own typed word finds the
  // ads that use another spelling of it: the site never offers these words itself, as a tag, a page or a suggested keyword
  // in the empty search box (owner, 2026-12-23).
  var CONCEPTS = [
    // single men / yeshiva boys
    ["bochur", "bochurim", "bachur", "bachurim", "bocher", "bocherim", "bochor", "bocur", "boy", "boys", "yeshiva boy",
     "yeshiva boys", "bachelor", "bachelors", "guy", "guys", "man", "men", "male", "males", "single man", "single men",
     "single guy", "single guys", "single male", "learning guys", "working guys", "learning men", "yungerman", "yungeleit"],
    // women / girls
    ["girl", "girls", "woman", "women", "female", "females", "lady", "ladies", "single girl", "single girls", "seminary",
     "bais yaakov", "bais yaakov girls"],
    // newlyweds
    ["choson", "chosson", "chasan", "chassan", "chosen", "kallah", "kalla", "kalah", "choson kallah", "chosson kallah",
     "newlywed", "newlyweds", "newly married", "couple", "couples", "young couple", "young couples"],
    ["shul", "shuls", "shule", "shules", "synagogue", "synagogues", "minyan", "minyanim", "beis medrash", "bais medrash",
     "beit midrash"],
    ["yeshiva", "yeshivah", "yeshivas", "yeshivos", "yeshivot", "kollel", "kollelim", "bmg", "beth medrash govoha",
     "bais medrash govoha"],
    ["shabbos", "shabbosim", "shabbat", "shabbath", "shabbes", "sabbath"],
    ["mikvah", "mikveh", "mikva", "mikvaos", "mikvahs", "mikvos"],
    ["basement", "basements", "bsmt", "bsmnt", "basemt", "bsment", "cellar"],
    ["walkout", "walk-out"],                                // an ad that says so is found by "basement" too: see below
    ["yard", "yards", "backyard", "back yard", "bkyd", "bkyard", "garden", "lawn"],
    ["bedroom", "bedrooms", "bdrm", "bdrms", "bedrm", "bedrms", "bdr", "bd", "br"],
    ["bathroom", "bathrooms", "bath", "baths", "bth", "ba"],
    ["kitchen", "kitchens", "kitchenette", "kitchenettes", "eik", "eat-in kitchen"],
    ["furnished", "furn", "furnish", "furnishing", "furnishings"],
    ["apartment", "apartments", "apt", "apts", "flat"],
    ["house", "houses", "home", "homes"],
    ["washer", "dryer", "laundry", "wd", "w/d", "washer dryer", "washer/dryer"],
    ["parking", "driveway", "driveways", "garage", "garages", "car garage"],
    ["immediately", "imm", "available now", "avail now", "available immediately", "av imm"],
    ["shortterm", "short term", "short-term", "short/long", "nightly", "per night", "weekly"],
    ["pool", "pools", "swimming pool", "heated pool", "inground pool"],
    ["hoa", "homeowners", "homeowner"],                     // what the landlord pays in some 55+ communities ("HOA" in the We-pay cell)
    ["studio", "studios", "efficiency"],
    ["porch", "deck", "patio", "balcony", "terrace"],
    ["renovated", "renovation", "remodeled", "remodelled", "redone"],
    ["quiet", "peaceful", "tranquil"],
    ["tenant", "tenants", "renter", "renters"],
    // 55+ communities (age-restricted): "55+", "55 plus", "over 55", "senior", ...
    ["55+", "55plus", "55 plus", "over 55", "55 and over", "55 and older", "senior", "seniors", "retirement", "retired",
     "active adult", "adult community", "age restricted"]
  ];
  var AGE55 = CONCEPTS.length - 1;               // the id of that group

  /** Lower-case word with a plural "s" removed ("shuls" -> "shul", "ladies" -> "lady"). */
  function stem(w) {
    w = String(w || "").toLowerCase();
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + "y";
    if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
    return w;
  }

  // These tables are asked for words that visitors type and advertisers print. They have no parent object, so that
  // the word "constructor" finds nothing in them: in a plain object it finds JavaScript's own, and the search, or the
  // whole page when an ad says the word, stopped on it.
  var WORD_CONCEPTS = Object.create(null);       // stemmed single word -> [concept ids]
  var PHRASES = [];                  // [{concept, text}] for the multi-word variants
  var CONCEPT_WORDS = [];            // [{w, id}] every single-word variant, for matching typos and spellings
  CONCEPTS.forEach(function (group, id) {
    group.forEach(function (item) {
      item = glueSlashes(item);
      if (item.indexOf("+") !== -1) {                // "55+": found by its text, and typed as a word
        PHRASES.push({ concept: id, text: item });
        (WORD_CONCEPTS[item] = WORD_CONCEPTS[item] || []).push(id);
      } else if (item.indexOf(" ") !== -1) PHRASES.push({ concept: id, text: item });
      else {
        (WORD_CONCEPTS[stem(item)] = WORD_CONCEPTS[stem(item)] || []).push(id);
        CONCEPT_WORDS.push({ w: stem(item), id: id });
      }
    });
  });

  // A walkout is a basement, but a basement is not a walkout: an ad that says "walkout" or "walk-out" is found by the
  // word "basement", while typing "walkout" finds only the ads that say it. (As one of the basement group's words it
  // found every basement: 30 listings for the one that says it, Dec. 23, 2026.)
  ["walkout", "walk-out"].forEach(function (t) {
    PHRASES.push({ concept: WORD_CONCEPTS.basement[0], text: t }, { concept: WORD_CONCEPTS.walkout[0], text: t });
  });

  /** "W/D" and "A/C" are one word: wd, ac. */
  function glueSlashes(s) { return String(s || "").toLowerCase().replace(/\b([a-z])\/([a-z])\b/g, "$1$2"); }

  function wordsOf(text) { return glueSlashes(text).match(/[a-z0-9]+/g) || []; }

  /** Say the same thing the same way before searching: "55 plus", "over 55", "55 and over", "senior community"
   *  all become "55+". */
  function normalizeQuery(q) {
    return String(q || "").toLowerCase()
      .replace(/\b(?:over\s*)?55\s*(?:\+|plus\b|and\s+(?:over|older|up)\b)/g, "55+")
      .replace(/\bover\s*55\b/g, "55+")
      .replace(/\bfifty[\s-]*five\s*(?:\+|plus\b)?/g, "55+")
      .replace(/\b(?:active|adult|senior|retirement|age[\s-]*restricted)\s+(?:communit(?:y|ies)|living|housing)\b/g, "55+")
      .replace(/\bactive\s+adults?\b/g, "55+")
      // "walk out basement", typed as two words, is the ads' "walkout" / "walk-out" (not "a walk out of town")
      .replace(/\bwalk[\s-]+outs?\b(?!\s+of\b)/g, "walkout");
  }
  // An ad that prints it in two words says "walkout" too: "walk out basement", "walk out to the yard"; not "a short walk
  // out of the development". It is surely a basement's only where the words do not go on to say where the door leads:
  // "walk out to the deck" may be a kitchen's, so the word "basement" does not find that ad.
  var WALK_OUT_SAID = /\bwalk\s+outs?\b(?!\s+of\b)/g, WALK_OUT_SURE = /\bwalk\s+outs?\b(?!\s+(?:of|to|onto|on|into)\b)/g;
  /** The words of a typed search: split at spaces, and at a comma or semicolon that is not inside a figure, with the
   *  punctuation at a word's two ends taken off. "basement." and "furnished,basement" are those words; "55+", "w/d",
   *  "walk-out" and "$2,000" keep what is inside them. Typed with its full stop, a word was looked for letter for letter
   *  and found neither the word groups nor what the paper marks ("basement." 20 listings for 107). Punctuation alone
   *  stays as typed. */
  function queryTerms(q) {
    var typed = normalizeQuery(String(q || "").replace(UNSEEN, "")).trim();
    if (!typed) return [];
    // a comma with a figure on both sides stays ("2,000"); any other comma or semicolon parts two words
    var terms = typed.replace(/(^|\D)[,;]+/g, "$1 ").replace(/[,;]+(?=\D|$)/g, " ").split(/\s+/)
      .map(edgesOff).filter(Boolean);
    return terms.length ? terms : typed.split(/\s+/);
  }
  /** A typed word without what stands at its two ends. */
  function edgesOff(word) {
    var kept = EDGE_AFTER.exec(word.replace(EDGE_BEFORE, ""));
    return kept && kept[1] || "";
  }
  // What is taken off a word's two ends: whatever is no letter and no figure, of any alphabet. A full stop, a bracket
  // or a quotation mark, and also what was not meant or cannot be seen: a full-width comma, an emoji, a degree sign.
  // "café" stays that word and a word in Hebrew stays a word that no listing says (cut down to a-z, "pool" beside a
  // Hebrew word was the search "pool", and the page said the listings mention both). A dollar sign stays in front of
  // a word and a plus sign behind it ("$2,000", "55+").
  // EDGE_AFTER reads the word once, from its end back to the last letter or figure, and keeps what stands before
  // (its first group). Written as "signs up to the end", it was tried from every sign of a word in turn: a pasted
  // "a", 3,000 pictures and "a" held the search up for 42 seconds.
  var EDGE_BEFORE, EDGE_AFTER;
  try {
    EDGE_BEFORE = new RegExp("^[^\\p{L}\\p{M}\\p{N}$]+", "u");
    EDGE_AFTER = new RegExp("^(.*[\\p{L}\\p{M}\\p{N}+])?[^\\p{L}\\p{M}\\p{N}+]*$", "u");
  } catch (e) {            // a browser from before 2018 does not know \p{L}: there, the marks English is written with
    var EDGE = "\\s!-#%-*,-\\/:-@\\[-`{-~\\u00a0\\u00a1\\u00a7\\u00ab\\u00b6\\u00b7\\u00bb\\u00bf\\u2010-\\u2027\\u2030-\\u205e";
    EDGE_BEFORE = new RegExp("^[" + EDGE + "+]+");
    EDGE_AFTER = new RegExp("^(.*[^" + EDGE + "$])?[" + EDGE + "$]*$");
  }
  // What takes no room and says nothing is taken out of a typed search wherever it stands: a soft hyphen, zero-width
  // spaces and joiners, the marks that say which way the writing runs (a phone puts them round a copied number), and
  // what a phone sends with a picture: the selector that says "draw this as a picture" and a keycap's frame.
  var UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufe00-\ufe0f\u20e3]/g;

  // How many of the listings use each word (in their places and descriptions): set by enrich() and carried by every
  // listing (x._vocab). A word that three or more listings use is spelled right, and so is one of the search's own
  // words (CONCEPTS). Two such words are never typos of each other: "finished" was two letters from "furnished", so
  // "finished basement" found every furnished basement and the keyword "furnished" every home with a finished one
  // (Dec. 23, 2026 list: 62 for 18, and 89 for 71). A word that one or two listings use may be an advertiser's slip
  // ("seperate entrance", "basment"), so it is still matched both ways, as a typed word no listing uses is.
  var termConceptCache = Object.create(null), VOCAB = Object.create(null), USED_BY = 3;
  // The words of the ads' own text (not of their places), each with the listings that say it (their places in the
  // list): set by enrich() too. placeIntent asks it whether what was typed is something an ad says. The word must be
  // the one the ad prints: counted by its stem, "texts" would be the ads' "text", but "jacksons" would be the ads'
  // "Jackson" too and no longer "Did you mean Jackson?" (tried 2026-12-23; the owner's to choose).
  var SAID = Object.create(null);
  /** Does one ad's own text say every one of these words? */
  function saidTogether(words) {
    return (SAID[words[0]] || []).some(function (n) { return words.every(function (w) { return (SAID[w] || []).indexOf(n) !== -1; }); });
  }
  // Whatever a week's list happens to say, these are words of their own: a basement is finished or unfinished, a home
  // unfurnished ("furnished" is one of the search's own words already). And three everyday words that sound like one
  // of the search's own: "family" was read as "female" and found the ads that say "girl", "minimum" as "minyan" and
  // found 19 that say "shul" (two to four listings a week say "minimum", so the count alone would let it slip back),
  // "required" as "retired", a 55+ word.
  var OWN_WORDS = { finished: true, unfinished: true, unfurnished: true, family: true, minimum: true, required: true };
  /** Is `w` surely a word of its own, and no misspelling of another? `vocab`: word -> how many listings use it. */
  function ownWord(w, vocab) {
    return (vocab || VOCAB)[w] >= USED_BY || OWN_WORDS[w] === true || !!WORD_CONCEPTS[stem(w)];
  }
  /** Is `b` another form of the word `a`: its plural, or the same beginning with another ending ("renovated" /
   *  "renovate", "beautifully" / "beautiful")? Words of their own still find their other forms. */
  function sameWordForm(a, b) {
    if (stem(a) === stem(b)) return true;                   // "months" / "month", "floors" / "floor"
    var n = Math.min(a.length, b.length) - 2;
    return n >= 4 && a.slice(0, n) === b.slice(0, n);
  }
  /** Concept ids a typed word belongs to: by its exact word, or (6+ letters) a typo / another spelling of one
   *  of the group's words ("basment" -> basement, "bacher" -> bochur). */
  function conceptsOfTerm(term, vocab) {
    term = glueSlashes(term);
    var real = ownWord(term, vocab), slot = term + (real ? " " : "");      // a word of its own is judged apart
    if (termConceptCache[slot]) return termConceptCache[slot];
    var ids = (WORD_CONCEPTS[stem(term)] || []).slice();
    if (!ids.length && /^[a-z]+$/.test(term) && term.length >= 6) {
      var k = typoBudget(term.length), key = soundKey(term), t = stem(term);
      CONCEPT_WORDS.forEach(function (cw) {
        // only longer concept words are fuzzed: "horse" must not become "house", "pole" must not become "pool"
        if (cw.w.length < 6 || cw.w.charAt(0) !== t.charAt(0) || ids.indexOf(cw.id) !== -1) return;
        if (real && !sameWordForm(t, cw.w)) return;         // a word of its own is not a typo of another word
        if (editDistance(t, cw.w, k) <= k ||
            (key.length >= 3 && Math.abs(cw.w.length - t.length) <= 1 && soundKey(cw.w) === key)) ids.push(cw.id);
      });
    }
    termConceptCache[slot] = ids;
    return ids;
  }

  /** The other words a typed word also stands for ("boy" -> bochur, guys, men ...), for showing to the visitor. */
  function relatedWords(term) {
    var out = [], seen = {};
    conceptsOfTerm(term).forEach(function (id) {
      CONCEPTS[id].forEach(function (w) {
        if (stem(w) !== stem(term) && !seen[w]) { seen[w] = true; out.push(w); }
      });
    });
    return out;
  }

  /** Damerau-Levenshtein distance, giving up (returning max + 1) once it must exceed `max`. */
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j, best;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i]; best = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < best) best = v;
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }

  /** A rough "how it sounds" key so Hebrew/Yiddish spellings meet: bochur = bachur = bocher; chosson = chasan. */
  function soundKey(w) {
    var s = String(w || "").toLowerCase()
      .replace(/tsch|tch|sch|ch|kh/g, "H").replace(/sh/g, "S").replace(/ph/g, "f").replace(/tz|ts/g, "Z")
      .replace(/ck|q/g, "k").replace(/c(?=[eiy])/g, "s").replace(/c/g, "k").replace(/w/g, "v");
    var out = s.charAt(0);
    for (var i = 1; i < s.length; i++) {
      var ch = s.charAt(i);
      if (/[aeiouyh]/.test(ch) || ch === out.charAt(out.length - 1)) continue;
      out += ch;
    }
    return out;
  }

  function typoBudget(len) { return len >= 8 ? 2 : len >= 6 ? 1 : 0; }

  /** Does `text` say `term`, anywhere but at the end of a word that "un" turns round? "Unfinished basement" does not
   *  say "finished basement" (4 of the 18 it found in the Dec. 23, 2026 list), nor "unfurnished" "furnished". */
  function saysPiece(text, term) {
    for (var i = text.indexOf(term); i !== -1; i = text.indexOf(term, i + 1)) {
      if (i < 2 || text.slice(i - 2, i) !== "un" || /[a-z0-9]/.test(text.charAt(i - 3))) return true;
    }
    return false;
  }

  /** Does listing `x` (enriched) match the typed word `term`? Exact text first, then related words,
   *  then spelling variants / small typos. `plain`: only the ad's own words answer, not what the paper marks with its
   *  type (a basement apartment, a furnished home, a den: see MARKS_ASIDE). */
  function termMatches(x, term, loose, plain) {
    term = glueSlashes(term);
    var v = plain || !x._marks ? x : x._marks;              // the ad's own words, or those and the paper's marks
    // a small bare number ("55") is a whole word, not a piece of a phone number like 732-555-0101
    if (/^\d{1,6}$/.test(term)) return v._words.indexOf(term) !== -1;
    var letters = /^[a-z]+$/.test(term);
    // a piece of the ad's own words ("yard" in "backyard"). What the paper marks is found by its word, from the word's
    // beginning on ("basem", as "basement" is typed), never by a piece of it: "shed" is not in a furnished mark.
    if ((term.length > 3 || !letters) && saysPiece(x._text, term)) return true;
    if (letters && term.length <= 3 && v._words.some(function (w) { return w.indexOf(term) === 0; })) return true;
    if (letters && term.length > 3 && v !== x && v._mark.some(function (w) { return w.indexOf(term) === 0; })) return true;
    var ids = conceptsOfTerm(term, x._vocab);
    for (var i = 0; i < ids.length; i++) if (v._concepts[ids[i]]) return true;
    if (ids.indexOf(AGE55) !== -1 && x._age55) return true;      // in the Fairways / Enclave counts as 55+
    // a short word (3-5 letters) that matches nothing anywhere is probably a typo or a spelling variant ("jak"):
    // only then, accept words that start like it or sound like it
    if (loose && letters && term.length >= 3 && term.length <= 5) {
      for (var u = 0; u < v._words.length; u++) if (closeWord(term, v._words[u])) return true;
    }
    if (letters && term.length >= 6) {
      var k = typoBudget(term.length), key = soundKey(term), real = ownWord(term, x._vocab);
      for (var w = 0; w < v._words.length; w++) {
        var word = v._words[w];
        if (word.length < 4 || word.charAt(0) !== term.charAt(0)) continue;
        // "finished" is a word of its own, not "furnished" mistyped; a word that one or two ads use may be a slip
        if (real && ownWord(word, x._vocab) && !sameWordForm(term, word)) continue;
        if (editDistance(term, word, k) <= k) return true;
        if (key.length >= 3 && soundKey(word) === key && Math.abs(word.length - term.length) <= 1) return true;
      }
    }
    return false;
  }

  var SHORT_RE = /short[\s-]?term|short\/long|weekly|nightly|\/night|per night/i;

  // [label, pattern, highlight]
  // A tag is the site's own wording, so it says something about the home or the lease and never who the tenant should be
  // (owner, 2026-12-23: the "Choson / Kallah" tag was taken out). The ad's own words still show, and typing them finds the ad.
  var TAGRULES = [
    ["Short-term OK", /short[\s-]?term|short\/long|weekly|nightly|per night|\/night/i, false],
    ["Long-term", /long[\s-]?term|long\/short|\byear\b|10[\s-]?month|annual/i, false],
    ["Available now", /available imm|av\.? ?imm|immediately|avail\. now/i, false],
    ["Pool", /\bpool\b/i, false],
    ["Office use", /\boffice\b/i, false],
    ["Basement", /basement|bsmt/i, false],
    ["Backyard", /back ?yard|bkyd|\byard\b/i, false]
  ];

  // ---- which listings are new ----
  // An ad's code has two numbers that say when it was placed, as in "11TT81_1061:7" and "U1AA181_1062:13".
  //  - The digits before the underscore, letters left out (1181 in both), are the issue of the paper the ad was placed for.
  //  - The number before the colon (1061, 1062) is the batch the ad was entered in: batches fill up in order, about twenty
  //    ads each, so a week's new ads sit in one, two or three batches, and a batch can begin with a few ads that still
  //    carry last week's issue number: they were entered after last week's list was made, and nearly all of them are
  //    renewals, an ad that ran before, entered again under a new code.
  // The build works out each ad's date and says which are new (`new_this_week`, listed.py). The rule here is for data without
  // that word. "New this week" is therefore every ad placed for the newest issue, in the batches that issue's ads are in (checked on
  // the lists of Nov. 25 to Dec. 23, 2026: no ad so marked was in the list of the week before, by its code or by what it
  // says). An ad of last week's issue in those batches is not new. Until 2026-12-23 the page took the batch for the
  // issue and marked only the highest batch, which left out a week's earlier batches: 11 of 28 new ads on Dec. 2, 10
  // of 29 on Dec. 16, 14 of 27 on Dec. 23. The order "newest first" goes by batch, which is the order the ads came in.
  function issueNumber(x) {
    var m = /(\d{3,4}):\d+$/.exec(String(x.id || ""));
    return m ? +m[1] : null;
  }
  /** The issue of the paper an ad was placed for: "11TT81_1061:7" and "U1AA181_1062:13" are both 1181. null if unreadable. */
  function paperIssue(x) {
    var m = /^([^_]*)_+\d+:\d+$/.exec(String(x.id || "")), d = m ? m[1].replace(/\D/g, "") : "";
    return d.length >= 3 && d.length <= 5 ? +d : null;
  }
  /** The highest value of `number(x)` that at least 3 listings share (a single garbled code must not count), or null. */
  function highestShared(listings, number) {
    var best = null;
    Object.keys(sharedBy(listings, number)).forEach(function (k) { if (best === null || +k > best) best = +k; });
    return best;
  }
  /** The values of `number(x)` that at least 3 listings share, as {value: true}. */
  function sharedBy(listings, number) {
    var count = {}, out = {};
    listings.forEach(function (x) { var n = number(x); if (n !== null) count[n] = (count[n] || 0) + 1; });
    Object.keys(count).forEach(function (k) { if (count[k] >= 3) out[k] = true; });
    return out;
  }
  /** The highest batch number that at least 3 listings share. Only the fallback for codes that show no issue. */
  function newestIssue(listings) { return highestShared(listings, issueNumber); }
  /** The batches this week's new ads are in, as {batch: true}, or null when the codes show no issue of the paper. A batch
   *  counts when it holds an ad of the newest issue and lies within 3 of the batch that the middle one of those ads is in:
   *  one misread code, far from the others, never makes an old batch new. */
  function newBatches(listings) {
    var issue = highestShared(listings, paperIssue), per = {}, total = 0;
    if (issue === null) return null;
    listings.forEach(function (x) {
      var b = issueNumber(x);
      if (b !== null && paperIssue(x) === issue) { per[b] = (per[b] || 0) + 1; total++; }
    });
    var batches = Object.keys(per).map(Number).sort(function (a, b) { return a - b; }), seen = 0, middle = null, out = {};
    batches.forEach(function (b) { if (middle === null && (seen += per[b]) * 2 >= total) middle = b; });
    batches.forEach(function (b) { if (Math.abs(b - middle) <= 3) out[b] = true; });
    return out;
  }
  /** "Listed since Dec. 9, 2026", "Back in the list since ..." for an ad that was out of the paper for a while, or "" for
   *  an ad whose date is not known (listed.py). */
  function listedSince(x) { return x.listed_since ? (x.back === true ? "Back in the list since " : "Listed since ") + x.listed_since : ""; }
  /** Newest first: later batch first, then the list's own order; a listing without a code number goes last. */
  function newestFirst(a, b) { return (b._issue || 0) - (a._issue || 0) || a._i - b._i; }

  // ---- the page's own order: the newest list first, and within one list nearest first (owner, 2026-12-31) ----
  // Nearest to the picked place or the visitor's own location when there is one, else to the middle of Lakewood.
  // Not by rent: about two new ads in three give none.
  var LAKEWOOD_CENTER = [40.0979, -74.2179];
  /** Which list each ad was placed for, higher is newer, as a function of the ad. The issue in its code; for a code whose issue
   *  does not read (or reads higher than the newest one) the issue of the nearest batch before it; null when neither is known.
   *  With no issue in the codes at all, the batch stands in for it. */
  function weekOf(listings) {
    var newest = highestShared(listings, paperIssue);
    if (newest === null) return issueNumber;
    function sound(x) { var p = paperIssue(x); return p !== null && p <= newest ? p : null; }
    var known = listings.filter(function (x) { return sound(x) !== null; });
    return function (x) {
      var own = sound(x), b = issueNumber(x), best = null;
      if (own !== null || b === null) return own;
      known.forEach(function (k) { var kb = issueNumber(k); if (kb !== null && kb <= b && (best === null || kb > issueNumber(best))) best = k; });
      return best && sound(best);
    };
  }
  function newestThenNearest(a, b) {
    var da = typeof a._dist === "number" ? a._dist : a._mid, db = typeof b._dist === "number" ? b._dist : b._mid;
    var pa = typeof da === "number", pb = typeof db === "number";
    return (b._new ? 1 : 0) - (a._new ? 1 : 0) || (b._week || 0) - (a._week || 0) ||
      (pa !== pb ? (pa ? -1 : 1) : pa ? da - db : 0) || newestFirst(a, b);
  }

  // ---- what the paper says with its type, not its words (parse.py row_marks) ----
  /** The kind of home, as a visitor reads it. The paper prints a skinny A for a basement apartment and a bold A for an
   *  apartment that is not one. `short` is for the table's narrow column. */
  function typeLabel(x, short) {
    if (x.type === "Apartment" && x.basement === true) return short ? "Basement apt." : "Basement apartment";
    if (x.type === "Apartment" && x.basement === false) return short ? "Apartment" : "Apartment (not basement)";
    return String(x.type || "").replace(" / Attached", "");
  }
  var NOT_FURNISHED = /\b(?:not|non|un)[\s-]+furnish\w*/gi;
  /** Do an ad's own words say it is furnished: wholly, partly ("Partly furnished") or as an option ("Option to be
   *  furnished", "furnished/unfurnished")? "(not furnished)" and a bare "unfurnished" do not (parse.says_furnished). */
  function saysFurnished(text) { return /\bfurnish(?:ed|ings?)?\b/i.test(String(text || "").replace(NOT_FURNISHED, " ")); }
  /** The tag a listing shows: "Furnished" or "Furnished or unfurnished" from the paper's grey box where the parser read
   *  it, from the ad's words where it did not. A dark (unfurnished) box gets no tag even when the ad says "Partly
   *  furnished": the ad's own words say how much, and the Furnished filter still finds it (x._furnished). */
  function furnishedLabel(x) {
    if (x.furnishing === "optional") return "Furnished or unfurnished";
    if (x.furnishing === "unfurnished") return "";
    return x._furnished ? "Furnished" : "";
  }
  /** The bath count as a visitor reads it. Nearly always the paper's own figure ("2\u00bd"). A few ads have two half
   *  baths, which the paper draws as "3 2/2" (parse.read_drawn_baths): that is "3 + 2 half", or, with `short`, the
   *  paper's own form for the table's narrow column ("3 \u00b2\u2044\u2082"). "" when the ad gives none. */
  function bathsLabel(x, short) {
    var full = String(x.baths || ""), n = x.half_baths | 0;
    if (!n) return full;
    if (short) return (full ? full + "\u2009" : "") + (["", "\u00b9", "\u00b2", "\u00b3", "\u2074"][n] || n) + "\u2044\u2082";
    return (full ? full + " + " : "") + n + " half";
  }
  /** Baths as a number, for sorting: "2\u00bd" is 2.5, and "3 2/2" (3 baths and 2 half baths) is 4. null when the ad gives none. */
  function bathCount(x) { return (bathNum(x.baths) || 0) + 0.5 * (x.half_baths || 0) || null; }
  /** What the landlord pays, as a list to show: the legend's utilities ("Gas", "Heat") and anything else the We-pay cell
   *  names ("HOA", parse.WEPAY_ALSO). `short`: the utilities as their letters run together ("GEW"), as the paper prints them. */
  function paysList(x, short) {
    var u = (x.utilities_included || []).map(String), also = (x.landlord_pays_also || []).map(String);
    return (short ? (u.length ? [u.map(function (n) { return n.charAt(0); }).join("")] : []) : u).concat(also);
  }
  /** The most bedrooms a listing may have: 3 for one printed "2 or 3" (shown as "2\u20133"). */
  function mostBedrooms(x) { return x.bedrooms_max || x.bedrooms_num || 0; }
  /** How an ad asks to be reached: {note, noCall, texts, first, noteFor}. `texts` are the numbers to offer a text link for:
   *  the ones the paper prints in italics ("can receive texts"), none when the note says "Call only" or "No text", every
   *  number when it says "Text only" or "No calls" (`noCall`: no call link at all). `first` is "text" when the ad asks for a
   *  text ("Prefer text", "Text or WhatsApp", "Text only") and there is a number to text, otherwise "call". `noteFor` is the
   *  one number the note is printed beside, when the ad has several ("364-1850 x102" over a second number: the extension
   *  is the first number's), and "" when the note is about them all. How to reach the ad stays one answer for the whole
   *  ad: a "Text only" beside one of two numbers still means no call link on either. */
  function contactOf(x) {
    x = x || {};                              // a listing of another shape (a file made by hand) is answered, never a throw
    var note = typeof x.contact_note === "string" ? x.contact_note : "", phones = Array.isArray(x.phones) ? x.phones : [];
    var italics = Array.isArray(x.texts) ? x.texts : [];
    var low = note.toLowerCase().replace(/\b([ap])\.\s?m\b\.?/g, "$1m")      // "a.m." is "am": its full stops end nothing,
      .replace(/\b(sun|mon|tues?|wed|thu|thurs?|fri|sat|shab+|hrs?|wkends?|eves?)\./g, "$1")       // and neither does a short day's
      .replace(/\btxt(s|ing)?\b/g, "text$1")                                 // shorthand the parser's tidy-up left as printed
      .replace(/\b(?:thx|thnx|thanx|tnx|tks|thks|thnks|ty)\b/g, "thanks")
      .replace(CALL_BACK, " ")                                               // "will call back" is the advertiser's own call
      .replace(NOT_TAKEN, function (all, lead, way, at, whole) {      // "calls not answered" is "no calls"
        var before = whole.slice(0, at), after = whole.slice(at + all.length);
        // "Texts and calls not answered", "Texts/WhatsApp/calls ...": refused together, so none is a way the note asks for
        var others = (lead || "").split(new RegExp(JOINED)).filter(Boolean);
        if (others.some(function (w) { return TWO_WAYS.test(w); }) && !ASKED_FOR.test(before) && !/^\s*\?/.test(after))
          return "no " + others.concat(way).join(" or ");
        lead = lead || "";
        if (wayOf(way) === "call" && LEAVE_WORD.test(before)) return " ";    // "Leave message - calls not answered": it is a call that leaves one
        return saidOfAll(way, before + lead, after) ? lead + "no " + way : all;
      });
    var said = refusals(low), offers = said.offers;                         // `offers`: the note without what it refuses
    var saysCall = /\bcall(?:s|ing)?\b/.test(offers), saysText = /\btext(?:s|ing)?\b|\bsms\b|\bwhatsapp\b/.test(offers);
    var sometimes = WHEN.test(plain(offers));                               // it says when, of something it does not refuse
    // A refused call counts only where the note leaves no doubt ("No calls", "No calls please", "No calls, text"). Where
    // it goes on in words this does not know ("No calls agents", an hour or a day spelled its own way) the call link
    // stays, with the note beside it. A refused text is taken at its word unless the note says when: a text to a
    // number that takes none is lost unheard, and the call link is still there.
    var callRefused = said.call === "outright", textRefused = said.text === "outright" || said.text === "unknown";
    // "No calls or texts", "No calls, no texts": the ad refuses both and names no other way to write to it. It must
    // still be reached, and of the two a call is the one that is not lost unheard, so the call link stays and the
    // Text link goes. ("No calls or texts, WhatsApp only" is an ad to write to: no call link.)
    var neither = callRefused && textRefused && !saysText;
    // No call link: the ad wants texts only ("Text only", "Texts only", "Texting only", "Only text", "Text or WhatsApp
    // only"; not "Call or text only"), or no calls at all ("No calls", "No phone calls", "Don't call", "No calls (text only)").
    // "Text only after 9" and "Before 10 text only" say when: at other hours the ad can be called, so the call link
    // stays, and the ad still asks for a text (`wantsText`).
    var wantsText = saysText && !saysCall && /\b(?:text(?:s|ing)?|sms|whatsapp)(?: messages?| msgs?)?[\s-]+only\b|\bonly (?:by |via |through |a )?(?:text(?:s|ing)?|sms|whatsapp)\b/.test(low);
    var textOnly = wantsText && !sometimes;
    var noCall = !neither && (textOnly || callRefused);
    // No Text link: calls only ("Call only", "Calls only, no WhatsApp"; not "Only call after 7", which says when), or no
    // texts ("No text", "No texting", "No text messages", "Don't text", "No text (landline)", "No text or WhatsApp").
    // The call must be one the note offers: "Don't call - only if urgent" refuses it, and is not "call only".
    var callOnly = saysCall && !saysText && !sometimes && /\bcall(?:s|ing)?[\s-]+only\b|\bonly call(?:s|ing)?\b/.test(low);
    // "Texts don't work", "Texting disabled": the note opens with the way and says it fails. No Text link, italics or
    // not (a plain text may still arrive where only WhatsApp fails).
    var fails = WAY_FAILS.test(low);
    var noText = !noCall && (neither || callOnly || textRefused || (fails && !/^whatsapp/.test(low)));
    // "Text if no answer", "If no answer please text": a call first, however the text is then asked for. Not where the
    // call is what the note falls back on ("Text first - call if no reply"), where the reply is the text's own ("Text
    // only. No reply on Shabbos") or where nothing fails ("Please text if not urgent").
    var callFirst = CALL_FIRST.test(low) && !NOTHING_FAILS.test(low) && !(callIsFallback(low) && !TEXT_SECOND.test(low));
    // ("WhatsApp not working - text me" asks for a plain text all the same: `asked` is what the note says after that.)
    var asked = fails ? (/^whatsapp/.test(low) ? low.replace(WAY_FAILS, "").replace(/^[^a-z]+/, "") : "") : low;
    var asks = noCall || (!noText && !callFirst && ((wantsText && !fails) || ASKS.test(asked)));
    var texts = noText ? [] : noCall ? phones.slice() : italics.filter(function (p) { return phones.indexOf(p) !== -1; });
    var own = String(x.contact_note_for || ""), beside = note && phones.length > 1 && phones.indexOf(own) !== -1 ? own : "";
    // the note asks for a text and no number is in italics: the number the note stands beside, or the first one
    if (asks && !texts.length) texts = beside ? [beside] : phones.slice(0, 1);
    return { note: note, noCall: noCall && phones.length > 0, texts: texts, first: asks && texts.length ? "text" : "call", noteFor: beside };
  }

  var APOS = "['\u2018\u2019\u02bc\u00b4\u2032`]?";               // whatever stands for an apostrophe, or nothing
  // A note asks for a text: "Prefer text", "Prefer WhatsApp", "Prefer by text", "Please text", "Pls text", "Texting
  // preferred", or a note that opens with the word ("Text or WhatsApp", "Texts or WhatsApp", "WhatsApp or text", "Text,
  // leave message", "Text if interested", "Text don't phone").
  var ASKS = new RegExp("\\bprefer+(?:s|e?d|ably)? (?:to |by |via )?(?:a )?(?:text|whatsapp|sms)" +
    "|^(?:text(?:s|ing)?|whatsapp|sms)\\b" +
    "|\\b(?:please|pls|plz|best to|better to) text\\b|\\btext(?:s|ing)? (?:is |are )?prefer+(?:e?d|able)\\b");
  // A note that opens with the way and says that way fails: "Texts don't work", "Texting disabled", "Texts go to
  // spam", "Texts will be ignored". It asks for no text. ("Text off hours" says when.)
  var WAY_FAILS = new RegExp("^(?:text(?:s|ing)?(?: messages?| msgs?)?|whatsapp|sms)(?:\\s*(?:[\\/&+]|\\b(?:and|or)\\b)\\s*calls?)?\\s+(?:(?:is|are|will be|get|gets|go|goes)\\s+)?" +
    "(?:(?:(?:do|does|did|wo|ca|is|are)n" + APOS + "t|(?:do|does|did|will|can) ?not|not|never|no longer)\\s+(?:be\\s+)?(?:work(?:ing)?|go(?:ing)?|come|coming|get(?:ting)?|supported|enabled|an option|delivered|arrive|arriving|reliable|returned)\\b" +
    "|(?:blocked|disabled|fail(?:s|ed|ing)?|ignored|unreliable|undelivered|bounced?|(?:to )?spam)\\b|off\\b(?![\\s-]*[a-z0-9#]))");
  // A text for when the call fails is a call first: "Text if no answer", "If no answer please text", "No answer? Text",
  // "Text if busy", "Text if I don't answer", "Text if I'm busy", "Text if nobody answers", "Text if it goes to
  // voicemail", "Text only if no answer".
  var CALL_FIRST = new RegExp("\\bno (?:answer|reply|response|pick ?up)\\b" +
    "|\\bif (?:(?:i|we|you|u|it|the|my|your|line|phone|number|calls?|nobody|no ?one|i" + APOS + "m|we" + APOS + "re)\\s+)*(?:(?:is|am|are|do|does|did)\\s+)?" +
    "(?:busy|unavailable|unreachable|unanswered|unable|missed|answers|picks up|not|no|n\\.?\\/?a|cannot|(?:do|did|ca|does|is|was)n" + APOS + "t)\\b" +
    "|\\b(?:if|when) (?:(?:you|u|i|we|it|the|my|your|line|phone|call)\\s+)*(?:(?:goes|go|went) (?:straight )?to |(?:get|gets|got|reach|hit) (?:my |the |a )?)?(?:mailbox|voicemail|voice mail|machine)\\b" +
    "|\\b(?:if|when) (?:(?:i|we|you|u)\\s+)?(?:miss|missed) (?:your|the|my|a) call\\b" +
    "|\\b(?:if|when) (?:the |my )?(?:phone|line)(?: is|" + APOS + "s)? (?:off|out|dead)\\b" +
    "|\\bwhen (?:(?:i|we|he|she|line|phone|it|i" + APOS + "m|we" + APOS + "re)\\s+)*(?:(?:is|am|are)\\s+)?(?:busy|unavailable|unreachable|unanswered|(?:do|does|ca|wo)n" + APOS + "t (?:answer|pick))\\b");
  // ... but not where the call is what the note falls back on: it comes with the "if" ("Text first - call if no
  // reply") or after it ("Prefer text. If no reply call"). "No reply" and "no response" are said of a text, "no
  // answer" of a call: "Call if no reply, prefer text" and "Prefer text if no reply call" fall back on the call, "Call
  // if no answer please text" and "Text if no answer, call" on the text ...
  var CALL_IF = /\bcall(?:s|ing)?(?: me| us)?\s+(?:only\s+)?(?:if|when)\b([^.;!?]*)/;
  var CALL_AFTER = new RegExp("\\b(?:answer|reply|response|pick ?up|not|answered)[^a-z0-9]+(?:then |please |pls |just )?call(?: me| us)?\\s*" +
    "(?:$|[.,;!?)\\-]|(?:or |and )?(?:prefer|please|pls|plz|best to|better to|text))");
  var TEXT_SECOND = /\b(?:text(?:s|ing)?|whatsapp|sms)(?: me| us)?\s+(?:only\s+)?(?:if|when|upon)\s+(?:no(?!\s+(?:reply|response)\b)|not|busy|n\.?\/?a|unavailable|i|we|you|u|line|phone)\b/;
  function callIsFallback(low) {
    var m = CALL_IF.exec(low);
    if (m && (!/\b(?:text|whatsapp|sms)/.test(m[1]) || /^\s+no (?:reply|response)\b/.test(m[1]))) return true;
    return CALL_AFTER.test(low);
  }
  // ... where the reply is the text's own, with its hours ("Text only. No reply on Shabbos"), or where nothing fails
  // ("Please text if not urgent").
  var NOTHING_FAILS = new RegExp("(?:^|[.,;:!?(\\-]\\s*)no (?:answer|reply|response)\\s+(?:(?:on|after|before|until|till|during|from|at)\\b|shab)" +
    "|\\bif (?:it is )?not (?:urgent|an emergency|local|a )");
  // The ways a note names, and how it refuses one: "No calls", "No phone calls", "Never text", "Don't call" (with
  // whatever stands for the apostrophe, or none), "Do not text", "Cannot text", "Can't take calls", "Won't answer
  // calls", "Not taking calls", "Does not receive texts", "No text messages", "No WhatsApp", and a bare "not" before
  // the way ("Text, not calls", "Call not text").
  var WAYS = "(?:(?:tele)?phone |tel\\.? |voice |incoming )?call(?:s|ing)?|text(?:s|ing)?(?: messages?| msgs?)?|sms|whatsapp";
  var TAKES = "tak(?:e|ing)|receiv(?:e|ing)|accept(?:ing)?|get(?:ting)?|answer(?:ing)?|pick(?:ing)? up|read(?:ing)?|check(?:ing)?";
  // ("No" takes no such word after it: "No answer text" is a call that fails, not a text nobody answers.)
  var REFUSES = "\\b(?:no\\s+|(?:not|never|(?:do|ca|does|wo)n" + APOS + "t|do not|does not|will not|cannot|can not|unable to|not able to)\\s+(?:(?:" + TAKES + ")\\s+)?)(" + WAYS + ")\\b";
  // The same said the other way round: "Calls not answered", "Text not accepted", "Texts won't be seen", "Calls
  // unanswered". contactOf reads it as "no calls" / "no texts".
  // Two ways joined are refused together: "Texts and calls not answered", "Texts/calls not accepted" (read as the
  // second way alone, the first was a way the note asks for: such an ad had a Text link and no call link). Only where
  // the first is texts in the plural ("texts", "texting", "text messages", `TWO_WAYS`), joined to the second
  // by "and", "or", "&", "+" or a slash, however many there are, and nothing straight before asks for them (`ASKED_FOR`):
  // "Text and calls not answered", "Only texts and calls not answered" and "Only texts, calls not answered" ask for a
  // text, and "No late calls/texts not received" is two refusals.
  var TWO_WAYS = /(?:texts|texting|messages|msgs|sms)$/;     // a call named first reads the same either way
  var ASKED_FOR = /\b(?:only|just|prefer(?:s|red|ably)?|please|pls|plz)\s*$/;      // "Only texts and calls not answered": the texts are asked for
  var JOINED = "\\s*(?:[\\/&+]|\\b(?:and|or)\\b)\\s*";
  var NOT_TAKEN = new RegExp("\\b((?:(?:" + WAYS + ")" + JOINED + ")+)?(" + WAYS + ")\\s+(?:(?:both|all)\\s+)?(?:(?:are|is|will|can|get|gets|go|goes|do|does)\\s+)?(?:(?:be\\s+|being\\s+)?ignored\\b|(?:not|never|(?:wo|ca|are|is|do)n" + APOS + "t|cannot|un)\\s*" +
    "(?:(?:be|get|being)\\s+)?(?:answered|accepted|taken|received|seen|read|monitored|checked|welcome|allowed|possible|available)\\b)", "g");
  // ... where it is a statement about that way: not a question ("Calls not answered? Text"), nor what happens if
  // ("Call if text not answered"). And a call is refused only where no doubt is left: "Blocked calls not answered"
  // is said of those calls only, and so may be any word nobody listed that stands straight before "calls" (it may
  // also end the line above: the paper's line ends are gone by now, so in doubt the note is left as it is and the
  // call link stays). One call that is not answered is a call that fails ("Call not answered - text"). A call that
  // is not returned can still be made: "returned" is not among the words above.
  var SAID_OF_ALL = new RegExp("(?:^|[.,;:!?()\\[\\]\\/&\\u2013\\u2014-]|\\d|\\b(?:only|texts?|texting|sms|messages?|msgs?|me|us|please|pls|plz|" +
    "preferred|thanks|you|and|but|so|or|all|any|sorry|ok|okay|first|anytime|info|too|also|best|better))\\s*$");
  var LEAVE_WORD = /\b(?:leave (?:a |me a )?(?:message|msg|voice ?mail|vm)|voice ?mail(?: only)?)[^a-z0-9]*$/;
  function saidOfAll(way, before, after) {
    if (/^\s*\?/.test(after) || /\b(?:if|when|unless|in case)\s*$/.test(before)) return false;
    if (wayOf(way) !== "call") return true;                 // a text that may be refused is not offered
    return /(?:s|ing)$/.test(way) && SAID_OF_ALL.test(before);
  }
  // "Text only, will call back", "Text and I'll call you back": that call is the advertiser's own, not a way the note
  // offers (a call offered beside "Text only" keeps the call link, as in "Call or text only").
  var CALL_BACK = new RegExp("\\b(?:(?:(?:i|we)(?: will|" + APOS + "ll)?|will|shall|to|can|could|may|might)\\s+)?call(?:s|ing)?(?: you| u)? back\\b", "g");
  // "No calls or texts", "No calls/texts", "Don't call or text": the refusal goes on to a second way. Not "No calls
  // or text only", "No calls or text preferred" (the paper's "NO CALLS/TEXT PREFERRED") or "No calls or text me",
  // which refuse the call and ask for the text.
  var CHAIN = new RegExp("^\\s*(?:(?:or|and|nor)\\s+|[&\\/]\\s*)(?:no\\s+)?(" + WAYS + ")\\b(?!(?: messages?| msgs?)?\\s+(?:(?:is |are )?(?:ok|okay|fine|best|better|prefer(?:red|able))|only|instead|me|us)\\b)");
  // Where a refusal's own words end: at the next way the note names ("No calls text after 6": the hour is the
  // text's), or at the next refusal. Punctuation does not end them ("No calls (after 9)" is about the hour), and a
  // full stop the paper printed at a line's end is gone by the time the note gets here.
  var NEXT_WAY = new RegExp(REFUSES + "|\\b(?:" + WAYS + ")\\b");
  var NAMED = new RegExp("\\b(?:" + WAYS + ")\\b");
  // Of whom a refusal is said, when that stands in front of it: "Agents no calls".
  var WHO = /\b(?:agents?|brokers?|realtors?|solicitors?|telemarketers?)\b/;
  // The words that lead up to that next way are its own, not the refusal's: "No calls - leave text", "No calls, send
  // a text", "No calls. You can text", "No calls use WhatsApp", "No calls - prefer text". Read as the refusal's, they
  // were words nobody listed, and an ad that says "No calls" kept its call link, and led with it.
  var LEAD_IN = new RegExp("(?:\\b(?:send|leave|use|using|via|by|through|with|you|u|can|may|could|should|must|just|only|please|pls|plz|kindly|" +
    "instead|rather|but|or|and|try|prefer(?:s|red|ably)?|best|better|ok|okay|fine|to|a|an|the|me|us|i|we|contact|reach|respond|reply|write|" +
    "always|strictly|thanks?)\\b[^a-z0-9]*)+$");
  // "No calls" and "No text" are said of every hour and everyone, unless the words that follow say when, or of whom:
  // "No calls after 9", "No texts on Shabbos", "No calls from agents", "No calls 9-5".
  var WHEN = new RegExp("\\b(?:after|before|past|until|till?|between|during|from|unless|except|if|when|while|late|early|" +
    "am|pm|noon|midnight|tonight|today|tomorrow|overnight|shab+(?:[aeo]s|ath?)?|sabbath|yom ?tov|yontif|yuntif|y\\.?t|" +
    "holidays?|chol hamoed|motzei|motzai|weekends?|wkends?|weekdays?|nights?|nite|mornings?|evenings?|eves?|afternoons?|" +
    "hours?|hrs?|lunch|supper|dinner|work|(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?)\\b|\\d");
  // Words after a refusal that say nothing of when or of whom: "No calls please", "No texts at all", "No texts will
  // be answered", "No text on this number", "No text (landline)".
  // "message me" and "write" are no call either; "or messages" may refuse the text too, so it is not among them.
  var FILLER = /\b(?:please|pls|plz|thanks|thank you|at all|ever|whatsoever|period|or|and|nor|but|no|not|just|only|accepted|taken|answered|will|be|to|on|this|number|line|phone|here|landline|it'?s|is|a|the|me|us|(?:message|msg) (?:me|us)|write)\b/g;
  // In front of a refusal these say neither when nor of whom: "No brokers, no calls" (they are refused themselves),
  // "I am deaf - no calls" (no hour), "Text if interested - no calls", "Text when ready - no calls" and "Text 1st - no
  // calls" (the text's own words). "If" and "when" straight before an hour stay ("If after 9 no calls").
  var NO_WHEN = /\bno\s+(?:real estate\s+)?(?:agents?|brokers?|realtors?|solicitors?|telemarketers?)\b(?:\s*(?:\/|&|,|\bor\b|\band\b)\s*(?:no\s+)?(?:real estate\s+)?(?:agents?|brokers?|realtors?|solicitors?|telemarketers?)\b)*|\bi am\b|\b(?:if|when)\b(?=\s+[a-z])|\b\d+(?:st|nd|rd|th)\b/g;
  // A refusal that is only sometimes one: "May not answer calls", "Might not get texts".
  var HEDGED = /\b(?:(?:may|might)(?:\s+be)?|maybe|sometimes|often|usually|probably|generally|typically|mostly|normally)\s*$/;
  // The refusal is what happens if, not what the note says of every call: "Text if I don't answer calls", "If I don't
  // answer text" (a line end stood before "text").
  var ON_CONDITION = /\b(?:if|when|whenever|in case)\s+(?:(?:i|we|he|she|they|you|u|nobody|no ?one|somebody|someone|owner|it|just|still)\s+)*$/;
  var RANK = { when: 1, unknown: 2, outright: 3 };
  function wayOf(word) { return /call/.test(word) ? "call" : /whatsapp/.test(word) ? "whatsapp" : "text"; }
  /** A note's words without what looks like an hour and is none: a phone number, an extension ("x102"), "24/7",
   *  and "PM me". */
  function plain(words) {
    return words.replace(/(?:\(?\d{3}\)?[\s.-]?)?\d{3}[.-]\d{4}(?!\d)/g, " ").replace(/\b(?:extension|ext|x)\.?\s*\d+/g, " ").replace(/\b24\s?\/\s?7\b/g, " ")
      .replace(/\b[pd]m (?:me|us)\b/g, " ");
  }
  /** What a note (lower-cased) refuses: {call, text, whatsapp, offers}. Each way is "outright" (refused, and the words
   *  after it say nothing more: "No calls", "No calls please", "No calls, text only"), "when" (only at some hours or
   *  from some people: "No calls after 9"), "unknown" (refused, and it goes on in words this does not know: "No calls
   *  agents") or undefined (not refused). Said twice, the firmer one counts ("No calls after 9. No calls please").
   *  `offers` is the note without its refusals and their own words, so that "no calls" is not read as naming the call
   *  as a way, nor "No calls after 9" as saying when the ad takes texts. */
  function refusals(low) {
    var re = new RegExp(REFUSES, "g"), out = { offers: "" }, last = 0, m, c;
    while ((m = re.exec(low))) {
      // "Call, if not text" says what to do when the call cannot be made: a bare "not" after "if" refuses nothing
      if (!/^no\s/.test(m[0]) && ON_CONDITION.test(low.slice(0, m.index))) continue;
      var kinds = [wayOf(m[1])], end = m.index + m[0].length;
      while ((c = CHAIN.exec(low.slice(end)))) { kinds.push(wayOf(c[1])); end += c[0].length; }
      var own = low.slice(end).split(NEXT_WAY)[0];
      if (end + own.length < low.length) own = own.replace(LEAD_IN, "");    // a way follows: what leads up to it is that way's
      var words = plain(own);
      var verdict = WHEN.test(words) ? "when" : /[^\s!-\/:-@\[-`{-~\u00a0-\u00bf\u2010-\u205e]/.test(words.replace(FILLER, " ")) ? "unknown" : "outright";
      // The hours may stand in front: "After 9pm no calls", "Shabbos no calls", "Call 9-5. After 5 no calls". They are
      // the refusal's when nothing else in their sentence could own them. With a way named beside them ("Text after 6
      // no calls") whose they are is not known, and neither is it of "Agents no calls": a doubt like any other.
      // A call offered in front ("Call if urgent, otherwise no calls") and a refusal that is only sometimes one ("May
      // not answer calls") are doubts too.
      var front = plain(low.slice(last, m.index).split(/[.;!?](?=\s|$)/).pop()).replace(NO_WHEN, " ");
      var fronted = WHEN.test(front) ? (NAMED.test(front) ? "unknown" : "when")
        : WHO.test(front) || /\bcall(?:s|ing)?\b/.test(front) || HEDGED.test(front) ? "unknown" : "outright";
      if (RANK[fronted] < RANK[verdict]) verdict = fronted;
      kinds.forEach(function (k) { if (!out[k] || RANK[verdict] > RANK[out[k]]) out[k] = verdict; });
      out.offers += low.slice(last, m.index) + " ";
      last = re.lastIndex = end + own.length;
    }
    out.offers += low.slice(last);
    return out;
  }

  /** Add the derived (_-prefixed) fields the filters rely on. Mutates and returns the list. */
  function enrich(listings) {
    var batches = newBatches(listings), newest = batches ? null : newestIssue(listings), vocab = Object.create(null);
    var said = Object.create(null);
    var issue = batches ? highestShared(listings, paperIssue) : null;        // the issue of the paper this list is
    var issues = batches ? sharedBy(listings, paperIssue) : {};              // every issue that three ads or more carry
    listings.forEach(function (x, n) {                           // how many listings use each word (ownWord)
      var own = {};
      wordsOf([x.location, x.comments].join(" ")).forEach(function (w) { own[w] = true; });
      Object.keys(own).forEach(function (w) { vocab[w] = (vocab[w] || 0) + 1; });
      wordsOf(x.comments).forEach(function (w) { var by = said[w] || (said[w] = []); if (by[by.length - 1] !== n) by.push(n); });
    });
    VOCAB = vocab;
    SAID = said;
    /** What termMatches reads: the text, its words (each once) and the groups of related words it touches. */
    function searched(text) {
      var sure = text.replace(WALK_OUT_SURE, "walkout");            // "walk out" in two words: a basement's, for sure
      text = text.replace(WALK_OUT_SAID, "walkout");                // ... and the word itself, wherever the door leads
      var out = { _text: text, _words: wordsOf(text).filter(function (w, i, a) { return a.indexOf(w) === i; }), _concepts: {} };
      var stems = Object.create(null);
      out._words.forEach(function (w) { stems[stem(w)] = true; });
      Object.keys(stems).forEach(function (s) { (WORD_CONCEPTS[s] || []).forEach(function (id) { out._concepts[id] = true; }); });
      PHRASES.forEach(function (p) { if (sure.indexOf(p.text) !== -1) out._concepts[p.concept] = true; });
      return out;
    }
    var week = weekOf(listings);
    listings.forEach(function (x, i) {
      x._i = i;
      x._week = week(x);
      x._issue = issueNumber(x);
      // New by its code: in one of the batches this week's issue is in, and not placed for another issue of the paper.
      // An ad in those batches that still carries last week's issue is not new: on the lists of Nov. 25 to Dec. 23,
      // 2026 every one of them (6 ads) was a renewal, in last week's list word for word under an older code. Another
      // issue is one that three ads or more carry: a code whose issue does not read, or reads as a number of its own
      // (a digit lost: 182 for 1182), is a garbled code and no renewal, and keeps the tag its batch gives it.
      var placed = paperIssue(x);
      var byCode = batches ? x._issue !== null && batches[x._issue] === true && (placed === issue || issues[placed] !== true)
                           : newest !== null && x._issue !== null && x._issue >= newest;
      // The build knows more than the code says: which ads were in the list before (listed.py). Its word goes first.
      x._new = typeof x.new_this_week === "boolean" ? x.new_this_week : byCode;
      x._mid = hasCoords(x) ? distanceMiles(LAKEWOOD_CENTER[0], LAKEWOOD_CENTER[1], x.lat, x.lng) : null;
      x._baths = bathCount(x);
      x._vocab = vocab;
      // The words to search: the ad's own, and what else its We-pay cell names ("HOA"). The note under the number ("No
      // text", "Prefer text") says how to reach the advertiser, not what the home is, so it is not searched: its "no" and
      // "prefer" made "no basement" and "prefer single" find the wrong ads.
      var said = glueSlashes([x.location, x.comments, (x.phones || []).join(" "), x.type, (x.landlord_pays_also || []).join(" ")].join(" "));
      var own = searched(said);
      x._text = own._text; x._words = own._words; x._concepts = own._concepts;
      // ... and, kept apart, the same with what the paper marks by its type: a basement apartment (skinny A), a furnished
      // home (the grey box), a den ("2+ DEN"). A search reads these too, except for a word after one of MARKS_ASIDE.
      var marked = [x.basement === true ? "basement" : "",
                    x.furnishing === "furnished" || x.furnishing === "optional" ? "furnished" : "", x.den ? "den" : ""].filter(Boolean);
      x._marks = marked.length ? searched(said + " " + marked.join(" ")) : null;
      if (x._marks) x._marks._mark = marked;
      // a listing is a 55+ one if it says so, or if it is in one of the 55+ communities (Fairways, Enclave, Horizons: owner 2026-12-16)
      x._age55 = !!x._concepts[AGE55] || /\b(fairways|enclave|horizons)\b/.test(x._text);
      // furnished, for the filter: the paper's grey box (light, or split for "furnished or unfurnished") or the ad's own
      // words ("Partly furnished" in a dark box counts; "(not furnished)" and "unfurnished" do not)
      x._furnished = x.furnishing === "furnished" || x.furnishing === "optional" || saysFurnished(x.comments) ||
                     (!!x.furnished && !x.furnishing && !/furnish/i.test(x.comments || ""));
      x._short = SHORT_RE.test(x.comments || "");
      x._tags = [];
      TAGRULES.forEach(function (r) {
        if (r[0] === "Basement" && x.basement === true) return;    // its type already says "Basement apartment"
        if (r[1].test(x.comments || "")) x._tags.push([r[0], r[2]]);
      });
      if (x.den) x._tags.push(["Den", false]);                     // the bedrooms cell says "2+ DEN"
      if (x.rent != null && x.rent_week) x._tags.push(["Or $" + x.rent_week.toLocaleString("en-US") + " a week", false]);   // "700/wk 1750/Mo"
      // "3900 Unfurnished" on an ad that is offered furnished too: furnished, it may cost more
      if (x.rent_for === "unfurnished" && x.furnishing !== "unfurnished") x._tags.push(["Rent is for unfurnished", false]);
    });
    return listings;
  }

  function defaultState() {
    return {
      q: "", types: new Set(), beds: 0, rent: NO_RENT_CAP, inclCall: true,
      utils: new Set(), furnished: false, shortterm: false, age55: false, sort: "default",
      noBasement: false,   // leave out the basement apartments (the paper's skinny A)
      mine: false,    // only the listings the visitor starred or wrote a note on
      origin: null,   // {lat, lng}: where the visitor is, or a place they picked
      maxMiles: 0     // 0 = no distance limit
    };
  }

  // A typed word that comes straight after one of these is answered by the ads' own words only, not by what the paper
  // marks with its type: "finished basement" and "full basement" describe a home's own basement, which a basement
  // apartment (skinny A) is not, and "no basement" / "not furnished" ask for the opposite of the mark.
  var MARKS_ASIDE = /^(?:(?:un)?finished|full|partial|walk-?out|no|not|non|without)$/;

  /** True when listing `x` passes every active filter in state `S`. */
  function match(x, S) {
    var terms = queryTerms(S.q), loose = S._loose || {};
    for (var i = 0; i < terms.length; i++) {
      // the word before it, or the one before "a" / "an" / "the" ("not a basement")
      var before = i > 1 && /^(?:a|an|the)$/.test(terms[i - 1]) ? terms[i - 2] : i > 0 ? terms[i - 1] : "";
      if (!termMatches(x, terms[i], loose[terms[i]], MARKS_ASIDE.test(before))) return false;
    }
    if (S.types.size && !S.types.has(x.type)) return false;
    if (S.beds && mostBedrooms(x) < S.beds) return false;          // "2 or 3" bedrooms passes "3+"
    if (S.utils.size) {
      for (var u of S.utils) if ((x.utilities_included || []).indexOf(u) === -1) return false;
    }
    // "No basement apartments": an apartment the paper does not mark either way (its letter's font was not read) is
    // left out too, since nothing says it is not a basement (13 apartments in 14 are)
    if (S.noBasement && x.type === "Apartment" && x.basement !== false) return false;
    if (S.furnished && !x._furnished) return false;
    if (S.shortterm && !x._short) return false;
    if (S.age55 && !x._age55) return false;
    if (S.mine && !x._mine && !(x._others && x._others.length)) return false;
    if (x.rent == null) { if (!S.inclCall) return false; }
    else if (S.rent < NO_RENT_CAP && x.rent > S.rent) return false;
    // Distance limit: needs search() to have set _dist; listings we could not
    // place on the map never pass a distance limit.
    if (S.origin && S.maxMiles > 0 && !(typeof x._dist === "number" && x._dist <= S.maxMiles)) return false;
    return true;
  }

  // what each column sorts by; a listing without the value (no rent, no bath count) always goes last
  var SORT_KEYS = {
    price: function (x) { return x.rent; },
    // "3+" comes just after 3 and "2 or 3" between 2 and 3
    beds: function (x) { return x.bedrooms_num ? x.bedrooms_num + (x.bedrooms_max ? 0.5 : /\+/.test(x.bedrooms || "") ? 0.25 : 0) : null; },
    baths: bathCount,
    loc: function (x) { return x.location || null; }
  };
  // The Type column stacks one kind of home on top, then the others in alphabetical order, wrapping round.
  var TYPE_ORDER = ["Apartment", "House", "Room", "Townhouse / Attached"];
  var TYPE_MODES = ["type-apartment", "type-house", "type-room", "type-townhouse"];
  function typeRank(x, first) {
    var i = TYPE_ORDER.indexOf(x.type), n = TYPE_ORDER.length;
    return i < 0 ? n : (i - first + n) % n;                       // anything else ("Other") goes last
  }

  /** Sort rows in place by `mode` and return them. Modes: "default" (newest list first, nearest first within it), "distance", a column with a direction
   *  ("price-asc", "beds-desc", "baths-desc", "loc" / "loc-desc"), or a type on top ("type-house"). Ties are newest first. */
  function sortRows(rows, mode) {
    var m = /^(price|beds|baths|loc)(?:-(asc|desc))?$/.exec(mode || ""), t = TYPE_MODES.indexOf(mode);
    rows.sort(function (a, b) {
      if (mode === "distance") {
        var ad = typeof a._dist === "number", bd = typeof b._dist === "number";
        if (ad !== bd) return ad ? -1 : 1;
        return (ad ? a._dist - b._dist : 0) || (b._own ? 1 : 0) - (a._own ? 1 : 0) || newestFirst(a, b);   // same spot: the place's own listings, then newest
      }
      if (t >= 0) return typeRank(a, t) - typeRank(b, t) || newestFirst(a, b);
      if (m) {
        var va = SORT_KEYS[m[1]](a), vb = SORT_KEYS[m[1]](b);
        var na = va === null || va === undefined, nb = vb === null || vb === undefined;
        if (na || nb) return (na ? 1 : 0) - (nb ? 1 : 0) || newestFirst(a, b);
        var d = typeof va === "string" ? va.localeCompare(vb, undefined, { numeric: true, sensitivity: "base" }) : va - vb;
        return (m[2] === "desc" ? -d : d) || newestFirst(a, b);
      }
      return newestThenNearest(a, b);
    });
    return rows;
  }

  // The Table view's column headers. Each click moves to the column's next order (the first is what people usually want:
  // cheapest rent, most bedrooms and bathrooms, A to Z, apartments on top); after the last one it goes back to normal.
  var COLUMN_SORTS = { loc: ["loc", "loc-desc"], type: TYPE_MODES, beds: ["beds-desc", "beds-asc"],
    baths: ["baths-desc", "baths-asc"], price: ["price-asc", "price-desc"] };
  function nextColumnSort(column, current, hasOrigin) {
    var modes = COLUMN_SORTS[column];
    if (!modes) return current;
    var i = modes.indexOf(current);
    if (i === modes.length - 1) return hasOrigin ? "distance" : "default";
    return modes[i + 1];
  }

  /** Filter then sort. Sets `_dist` (miles from S.origin) on every listing first. */
  function search(listings, S) {
    // short words that match no listing at all get the forgiving (typo / sounds-like) treatment
    var loose = Object.create(null);
    queryTerms(S.q).forEach(function (t) {
      if (/^[a-z]{3,5}$/.test(t) && !listings.some(function (x) { return termMatches(x, t, false); })) loose[t] = true;
    });
    S._loose = loose;
    var near = String(S.origin && S.origin.name || "").toLowerCase();
    listings.forEach(function (x) {
      x._dist = S.origin && hasCoords(x) ? originMiles(S.origin, x) : null;
      x._own = !!near && (inArea(x, near) || !!listedAt(x, near) || String(x.location || "").toLowerCase().indexOf(near) !== -1);   // it names the picked place
    });
    return sortRows(listings.filter(function (x) { return match(x, S); }), S.sort);
  }

  /** Keyword search that never hides the rest (owner, 2026-11-24): `matches` are the listings that pass every filter and
   *  mention the typed words; `others` pass every filter but not the words. Each group is sorted by S.sort. With no words,
   *  everything that passes the filters is a match. Sets `_kw` (true / false) on each listing. */
  function searchAll(listings, S) {
    var strict = search(listings, S), others = [];
    if (normalizeQuery(S.q).trim()) {
      var inStrict = new Set(strict), noWords = Object.assign({}, S, { q: "" });
      others = sortRows(listings.filter(function (x) { return !inStrict.has(x) && match(x, noWords); }), S.sort);
    }
    strict.forEach(function (x) { x._kw = true; });
    others.forEach(function (x) { x._kw = false; });
    return { matches: strict, others: others };
  }

  // ---- neighborhood suggestions for the combined search box ----------------------

  // Abbreviations that are not the start of the word they stand for, so matching by word start would miss them.
  // The list writes "County Ln" for County Line Road, so that one is not "lane".
  var PLACE_ABBR = { rd: "road", ct: "court", ln: "lane", rt: "route" };

  function placeTokens(s) {
    return String(s || "").toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9+ ]/g, " ")
      .replace(/\b(county|cnty)\s+ln\b/g, "county line").replace(/\brt(?=\d)/g, "route ")
      .split(/\s+/).filter(Boolean)
      .map(function (w) { return PLACE_ABBR.hasOwnProperty(w) ? PLACE_ABBR[w] : w; });
  }

  /** Up to `limit` places from `picker` ([{name, lat, lng}]) that match what the visitor has typed.
   *  Best first: the name starts with the text, then every typed word starts a word of the name
   *  ("e 7" -> "E 7th Street"), then the text appears somewhere inside the name. */
  function suggestPlaces(picker, text, limit) {
    var qt = placeTokens(text);
    if (!qt.length) return [];
    var qs = qt.join(" "), out = [];
    function rank(names) {                      // best score over a place's name and its other spellings
      var best = null;
      names.forEach(function (n) {
        var lt = placeTokens(n), score = rankTokens(lt, qt);
        if (score < 0) return;
        var len = lt.join(" ").length;
        if (!best || score < best.score || (score === best.score && len < best.len)) best = { score: score, len: len };   // another spelling that is shorter wins a tie ("Brook" for Brook Road)
      });
      return best;
    }
    (picker || []).forEach(function (p) {
      if (p.list_only) return;                  // a row in the neighbourhood list only (55+: typing it offers the filter)
      var r = rank([p.name].concat(p.aka || []));
      if (r) out.push({ p: p, score: r.score, len: r.len });
    });
    out.sort(function (a, b) { return a.score - b.score || a.len - b.len || a.p.name.localeCompare(b.p.name); });
    if (out.length && out[0].score < 3) out = out.filter(function (o) { return o.score < 3; });   // typos only when nothing matches properly
    return out.slice(0, limit || 8).map(function (o) { return o.p; });
  }


  // ---- shuls ("near this shul"): names come from Google Maps, spelled many ways ----
  var SHUL_SPELL = { bais: "beis", beit: "beis", bes: "beis", bet: "beis", beth: "beis", medrash: "medrash", midrash: "medrash",
    medrish: "medrash", midrish: "medrash", hamedrash: "medrash", cong: "congregation", kehilas: "kehillas",
    kehilla: "kehillas", khal: "kehillas", sinagogue: "synagogue", shule: "shul" };
  // "shtiebel" is spelled many ways too. A whole word is folded; half-typed, "shtei" is still the beginning of "Shteibel"
  // as that shul's name is written, so rankShuls also ranks a name with these words left as they are.
  var SHTIEBEL = { shteibel: "shtiebel", shtibel: "shtiebel", shtiebl: "shtiebel", shteibl: "shtiebel", shtibl: "shtiebel", shtieble: "shtiebel", shtible: "shtiebel" };
  // Words every shul name has; they only help when they are all the visitor typed.
  var SHUL_GENERIC = { shul: 1, shuls: 1, synagogue: 1, synagogues: 1, minyan: 1, minyanim: 1, congregation: 1, beis: 1,
    medrash: 1, of: 1, the: 1, and: 1, "d": 1, "l": 1, bnei: 1, bnai: 1 };
  function shulTokens(s, asWritten) {
    return placeTokens(s).map(function (w) { return SHUL_SPELL.hasOwnProperty(w) ? SHUL_SPELL[w] : !asWritten && SHTIEBEL.hasOwnProperty(w) ? SHTIEBEL[w] : w; });
  }

  /** Shuls ([{name, lat, lng, town, address, aka}]) matching what was typed, Lakewood first.
   *  "beis medrash" = "bais midrash"; "chabad shul" looks for Chabad. */
  function rankShuls(shuls, text, limit) {
    var qt = shulTokens(text);
    if (!qt.length || qt.join("").length < 2) return [];
    var core = qt.filter(function (w) { return SHUL_GENERIC[w] !== 1; });
    var query = core.length ? core : qt, out = [];
    var typed = shulTokens(text, true), written = core.length ? typed.filter(function (w, i) { return SHUL_GENERIC[qt[i]] !== 1; }) : typed;
    // "belz shtei": the beginning of any spelling of "shtiebel" is the beginning of that word, however the shul writes it
    var half = query.map(function (w) {
      return w.length >= 4 && Object.keys(SHTIEBEL).some(function (s) { return s.indexOf(w) === 0; }) ? "shtiebel" : w;
    });
    (shuls || []).forEach(function (sh) {
      var best = -1;
      [sh.name].concat(sh.aka || []).forEach(function (n) {
        [rankTokens(shulTokens(n), query), rankTokens(shulTokens(n, true), written), rankTokens(shulTokens(n), half)].forEach(function (r, i) {
          if (r >= 0 && i === 2) r += 0.5;                    // the spelling as typed comes first ("shtib": Belz Shtibel)
          if (r >= 0 && (best < 0 || r < best)) best = r;
        });
      });
      if (best >= 0) out.push({ s: sh, score: best });
    });
    function whole(sh) {          // every typed word is a whole word of the name ("kol" in "Kol Aryeh", not in "Kollel")
      var ws = shulTokens(sh.name);
      return query.every(function (t) { return ws.indexOf(t) !== -1; }) ? 0 : 1;
    }
    out.sort(function (a, b) {
      return a.score - b.score || whole(a.s) - whole(b.s) || (a.s.town === "Lakewood" ? 0 : 1) - (b.s.town === "Lakewood" ? 0 : 1) ||
        a.s.name.length - b.s.name.length || a.s.name.localeCompare(b.s.name);
    });
    if (out.length && out[0].score < 3) out = out.filter(function (o) { return o.score < 3; });
    return out.slice(0, limit || 8);
  }
  function suggestShuls(shuls, text, limit) {
    return rankShuls(shuls, text, limit).map(function (o) { return o.s; });
  }


  // ---- the map: one pin per spot, how unsure a spot is, a short price for the pin ----
  /** How big the "somewhere around here" circle is, in miles: a listing that only names the town could be anywhere in
   *  it (1 mi); one that names two places (averaged) is somewhere between them; a neighbourhood is a few blocks. */
  function uncertaintyMiles(x) {
    if (x.geo === "town") return x.geo_area_miles ? Math.min(1.5, Math.max(0.5, x.geo_area_miles)) : 1;   // the Jewish area of that town, as wide as the places named there
    return Math.max(0.15, (x.geo_spread || 0) / 2 + 0.1);
  }

  /** Does the list show a rent (a monthly or weekly figure) rather than "call to discuss"? */
  function hasPrice(x) {
    return x.rent != null || /^\$[\d,]+\/week$/.test(x.rent_display || "");
  }

  // Written with the slash escaped: Google's crawler reads a quoted slash-word in a page's script as a link and tried
  // the "wk" and "mo" suffixes as pages (Search Console listed both as "Not found (404)", Dec. 2026). A test guards
  // this, comments included, so don't quote them with their slash here either.
  var PER_WEEK = "\u002Fwk", PER_MONTH = "\u002Fmo";

  /** "$1,800" -> "$1.8k", "$450/week" -> "$450/wk", call-for-price -> "Call". */
  function rentLabel(x) {
    if (x.rent != null) {
      var k = x.rent / 1000;
      return x.rent >= 1000 ? "$" + (Math.round(k * 10) / 10) + "k" : "$" + x.rent;
    }
    var wk = /^\$([\d,]+)\/week$/.exec(x.rent_display || "");
    return wk ? "$" + wk[1] + PER_WEEK : "Call";
  }

  /** Listings with a point, grouped by that point: [{lat, lng, rows: [...]}]. Neighbourhood pins are shared by many listings. */
  function groupByPoint(rows) {
    var by = {}, out = [];
    rows.forEach(function (x) {
      if (!hasCoords(x)) return;
      var key = x.lat.toFixed(5) + "," + x.lng.toFixed(5);
      if (!by[key]) { by[key] = { lat: x.lat, lng: x.lng, rows: [] }; out.push(by[key]); }
      by[key].rows.push(x);
    });
    return out;
  }

  // ---- every street in the area (streets.json): decoding, suggestions, intersections ----

  /** The point halfway along the longest piece of a street. */
  function middleOf(paths) {
    var best = null;
    paths.forEach(function (p) {
      var len = 0;
      for (var i = 0; i + 1 < p.length; i++) len += distanceMiles(p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]);
      if (!best || len > best.len) best = { p: p, len: len };
    });
    var p = best.p, half = best.len / 2, run = 0;
    for (var i = 0; i + 1 < p.length; i++) {
      var seg = distanceMiles(p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]);
      if (run + seg >= half && seg > 0) {
        var f = (half - run) / seg;
        return [p[i][0] + f * (p[i + 1][0] - p[i][0]), p[i][1] + f * (p[i + 1][1] - p[i][1])];
      }
      run += seg;
    }
    return p[0];
  }

  /** Turn the compact payload ({base, unit, towns, streets:[[name, townIndex, [path, ...]], ...]}, each path
   *  a flat list: first point, then steps) into [{n, t, paths:[[[lat, lng], ...]], lat, lng, tokens}]. */
  function decodeStreets(data) {
    if (!data || !data.streets) return [];
    var b = data.base, u = data.unit;
    return data.streets.map(function (s) {
      var paths = s[2].map(function (flat) {
        var pts = [], la = 0, ln = 0;
        for (var i = 0; i + 1 < flat.length; i += 2) {
          la += flat[i]; ln += flat[i + 1];
          pts.push([b[0] + la * u, b[1] + ln * u]);
        }
        return pts;
      });
      var mid = middleOf(paths);
      return { n: s[0], t: data.towns[s[1]], paths: paths, lat: mid[0], lng: mid[1], tokens: placeTokens(s[0]),
               dup: s[3] === 1 };
    });
  }

  function stripHouseNumber(text) {
    var m = /^\s*\d+[a-z]?\s+(?=\D)/i.exec(String(text || ""));
    return m ? String(text).slice(m[0].length) : text;
  }

  /** Is the typed word `t` (3+ letters) a typo of the start of `w`, or does it sound like the start of `w`?
   *  "jak" -> jackson (one letter off, and j-k is the start of j-k-s-n), "raintre" -> raintree, "luzk" -> lutzk. */
  function closeWord(t, w) {
    if (w.charAt(0) !== t.charAt(0)) return false;
    var k = t.length >= 7 ? 2 : t.length >= 4 ? 1 : 1;
    if (editDistance(t, w.slice(0, t.length + 1), k) <= k || editDistance(t, w, k) <= k) return true;
    var key = soundKey(t);
    return key.length >= 2 && soundKey(w).indexOf(key) === 0;
  }

  /** Spelling only (no "sounds like"): is the typed word `t` a small typo of `w`, or of the start of `w`? */
  function editClose(t, w) {
    if (w.charAt(0) !== t.charAt(0)) return false;
    var k = t.length >= 7 ? 2 : 1;
    return editDistance(t, w.slice(0, t.length + 1), k) <= k || editDistance(t, w, k) <= k;
  }

  function rankTokens(tokens, qt) {
    var label = tokens.join(" "), qs = qt.join(" ");
    if (label.indexOf(qs) === 0) return 0;
    if (qt.every(function (t) { return tokens.some(function (w) { return w.indexOf(t) === 0; }); })) return 1;
    if ((" " + label).indexOf(" " + qs) !== -1) return 2;               // typed words start a word of the name (not the middle of one: "pool" is not Liverpool)
    // a small typo or another spelling ("raintre", "luzk", "clifto", "jak" for Jackson): every typed word is close
    // to a word of the name, in spelling or in sound. Numbers ("13th") are never "corrected".
    if (qt.every(function (t) {
      if (/\d/.test(t) || t.length < 3) return false;
      return tokens.some(function (w) { return closeWord(t, w); });
    })) return closeWord(qt[0], tokens[0]) ? 3 : 3.5;                    // the name's own first word beats a word in the middle
    return -1;
  }

  /** Best rankTokens over a place's name and its other spellings (-1 = no match). */
  function bestRank(names, qt) {
    var best = -1;
    names.forEach(function (n) {
      var r = rankTokens(placeTokens(n), qt);
      if (r >= 0 && (best < 0 || r < best)) best = r;
    });
    return best;
  }

  /** Streets matching what was typed (a leading house number is ignored: "415 laurel ave" -> laurel ave). */
  function suggestStreets(streets, text, limit, withDuplicates) {
    var qt = placeTokens(stripHouseNumber(text));
    if (!qt.length || qt.join("").length < 2) return [];
    var out = [];
    (streets || []).forEach(function (s) {
      if (s.dup && !withDuplicates) return;        // already offered as an owner-defined neighborhood
      var r = rankTokens(s.tokens, qt);
      if (r >= 0) out.push({ s: s, score: r, len: s.tokens.join(" ").length });
    });
    // best match first; among equally good matches Lakewood's own streets come first, then the nearest to Lakewood
    var core = [40.0979, -74.2179];
    function away(s) { return distanceMiles(core[0], core[1], s.lat, s.lng); }
    function home(s) { return s.t === "Lakewood" ? 0 : 1; }
    out.sort(function (a, b) {
      return a.score - b.score || home(a.s) - home(b.s) || a.len - b.len || away(a.s) - away(b.s) || a.s.n.localeCompare(b.s.n);
    });
    if (out.length && out[0].score < 3) out = out.filter(function (o) { return o.score < 3; });
    return out.slice(0, limit || 8).map(function (o) { return o.s; });
  }

  /** Closest approach of two segments (each [[lat, lng], [lat, lng]]): where they cross, else the nearest end. */
  function segmentPair(a, b) {
    var rad = Math.PI / 180, lat0 = a[0][0], kx = Math.cos(lat0 * rad) * 69.172, ky = 69.0;
    function xy(p) { return [(p[1] - a[0][1]) * kx, (p[0] - lat0) * ky]; }
    var p = xy(a[0]), r = xy(a[1]), q = xy(b[0]), s = xy(b[1]);
    var rx = r[0] - p[0], ry = r[1] - p[1], sx = s[0] - q[0], sy = s[1] - q[1];
    var den = rx * sy - ry * sx;
    if (den) {
      var t = ((q[0] - p[0]) * sy - (q[1] - p[1]) * sx) / den, u = ((q[0] - p[0]) * ry - (q[1] - p[1]) * rx) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        return { d: 0, lat: a[0][0] + t * (a[1][0] - a[0][0]), lng: a[0][1] + t * (a[1][1] - a[0][1]) };
      }
    }
    var best = null;
    [[a[0], b], [a[1], b], [b[0], a], [b[1], a]].forEach(function (c) {
      var d = segmentMiles(c[0][0], c[0][1], c[1][0], c[1][1]);
      if (!best || d < best.d) best = { d: d, lat: c[0][0], lng: c[0][1] };
    });
    return best;
  }

  /** Where two streets cross (or nearly): the closest approach between their lines, or null if > maxMiles. */
  function crossing(a, b, maxMiles) {
    var best = null;
    a.paths.forEach(function (pa) {
      for (var i = 0; i + 1 < pa.length; i++) {
        b.paths.forEach(function (pb) {
          for (var k = 0; k + 1 < pb.length; k++) {
            var c = segmentPair([pa[i], pa[i + 1]], [pb[k], pb[k + 1]]);
            if (!best || c.d < best.d) best = c;
          }
        });
      }
    });
    return best && best.d <= (maxMiles || 0.12) ? best : null;
  }

  /** "Clover & Ocean", "ridge and nowlan", "oak / vine": the intersections of the streets named. */
  function suggestCrossings(streets, text, limit) {
    var parts = String(text || "").split(/\s*(?:&|\/|@|\band\b)\s*/i).filter(function (p) { return p.trim(); });
    if (parts.length !== 2) return [];
    var as = suggestStreets(streets, parts[0], 6, true), bs = suggestStreets(streets, parts[1], 6, true), out = [];
    as.forEach(function (a) {
      bs.forEach(function (b) {
        if (a === b) return;
        var c = crossing(a, b);
        if (c) out.push({ name: a.n + " & " + b.n, town: a.t, lat: c.lat, lng: c.lng, d: c.d });
      });
    });
    out.sort(function (x, y) { return x.d - y.d || x.name.localeCompare(y.name); });
    return out.slice(0, limit || 3);
  }

  /** The suggestion list for the search box: [{kind: "place"|"street"|"cross", ...}], best first.
   *  Neighborhoods the owner defined come before streets with an equally good match. */
  function suggestAll(picker, streets, text, limit, shuls, preferred, printed) {
    limit = limit || 8;
    text = printed ? String(text || "").trim() : typedPlace(text);     // `printed`: a place as an ad prints it, read as it stands
    var typed = text.toLowerCase();
    text = canonicalText(text);
    var items = [];
    // "55", "55+", "55 plus", "senior", "over 55" ... offer the 55+ communities as a topic, not a place
    var norm = normalizeQuery(text).trim();
    if (norm && (/^(55\+?|sen|ret|adu|age)/.test(norm) || norm === "55+")) {
      items.push({ kind: "topic", name: "55+ communities", topic: "age55", note: "show only 55+ listings" });
    }
    // "shul", "synagogue", "minyan" ... : the visitor has the right idea, tell them to type a shul's name
    if (/^(shuls?|shules?|synagogues?|minyan(im)?|beis medrash|bais medrash|beit midrash|beis midrash)$/.test(String(text || "").trim().toLowerCase())) {
      items.push({ kind: "hint", name: "Type a shul\u2019s name", note: "e.g. Kol Aryeh, BMG, Spruce Street", fill: "Kol Aryeh" });
    }
    suggestCrossings(streets, text, 2).forEach(function (c) { items.push({ kind: "cross", name: c.name, town: c.town, lat: c.lat, lng: c.lng }); });
    var qt = placeTokens(text), places = suggestPlaces(picker, text, limit);
    places.forEach(function (p) { items.push({ kind: "place", name: p.name, town: p.town, lat: p.lat, lng: p.lng, score: 0, shul: !!p.shul, aka: p.aka || [] }); });
    var seen = {};
    items.forEach(function (it) { seen[it.name.toLowerCase()] = true; });
    suggestStreets(streets, text, limit).forEach(function (s) {
      if (seen[(s.n + " " + s.t).toLowerCase()]) return;
      items.push({ kind: "street", name: s.n, town: s.t, lat: s.lat, lng: s.lng, paths: s.paths });
    });
    rankShuls(shuls, text, limit).forEach(function (o) {
      items.push({ kind: "shul", name: o.s.name, town: o.s.town, address: o.s.address, lat: o.s.lat, lng: o.s.lng, aka: o.s.aka || [], _shulRank: o.score });
    });
    // keep places ahead of streets only as a tie-break: re-rank everything by match quality
    if (qt.length) {
      items.forEach(function (it, i) {
        var r = it.kind === "cross" || it.kind === "topic" || it.kind === "hint" ? -1 : it.kind === "shul" ? it._shulRank : bestRank([it.name].concat(it.aka || []), qt);
        it._r = it.kind === "cross" || it.kind === "topic" || it.kind === "hint" ? -1 : (r < 0 ? 3 : r);       // topics and intersections lead
        it._o = i;
      });
      items.sort(function (a, b) { return a._r - b._r || a._o - b._o; });
      if (items.length && items[0]._r < 3) items = items.filter(function (it) { return it._r < 3; });   // typo matches only as a last resort
    }
    // a street word that fits many streets: the one people mean goes first ("forest" -> Forest Avenue, Lakewood)
    var prefKey = preferred && Object.prototype.hasOwnProperty.call(preferred, typed) ? typed : null, fuzzyPref = false;
    if (!prefKey && preferred && /^[a-z]{4,}$/.test(typed) && !items.some(function (it) { return it._r >= 0 && it._r < 3; })) {
      Object.keys(preferred).forEach(function (k) { if (!prefKey && editClose(typed, k)) { prefKey = k; fuzzyPref = true; } });   // "foreset" -> forest
    }
    var want = prefKey && preferred[prefKey];
    if (want) {
      var pick = null;
      (streets || []).forEach(function (s) { if (!pick && s.n === want && s.t === "Lakewood") pick = s; });
      if (pick) {
        items = items.filter(function (it) { return !(it.kind === "street" && it.name === pick.n && it.town === pick.t); });
        items.unshift({ kind: "street", name: pick.n, town: pick.t, lat: pick.lat, lng: pick.lng, paths: pick.paths, _r: 0, _pref: true, _fuzzy: fuzzyPref });
      }
    }
    return items.slice(0, limit);
  }

    // ---- what does the typed text mean? A place (sort by distance) or a word (filter the listings) ----
  var GENERIC_ONLY = /^(shuls?|shules?|synagogues?|minyan(im)?|beis medrash|bais medrash|beit midrash|beis midrash)$/;

  /** Words that people use for one place: "yeshiva" on its own means BMG (owner, 2026-11-24). */
  var WORD_FOR_PLACE = /^yeshiv(a|ah|as|os)$/;
  function canonicalText(text) {
    var t = String(text || "").trim();
    return WORD_FOR_PLACE.test(t.toLowerCase()) ? "bmg" : text;
  }
  /** What was typed, as a place is read from it: each word without the punctuation at its two ends, as queryTerms
   *  reads a typed word. With a full stop after it (a phone writes one for two spaces) "house" was no longer the
   *  listings' word but a place with House in its name, "forest" not the street the owner's list names, "shul" a
   *  place and "yeshiva" not BMG. A sign that joins two streets stays where it was typed ("clover & ocean",
   *  "clover &ocean"); any other sign typed alone is no word at all ("house" and a picture of one is "house"). */
  function typedPlace(text) {
    return String(text || "").replace(UNSEEN, "").trim().split(/\s+/).map(function (w) {
      return /^[&\/@]|[&\/@]$/.test(w) ? w : edgesOff(w);
    }).filter(Boolean).join(" ");
  }

  /** Every place a location names, "Area" dropped: the listing is listed under each (as geo.listed_names). A town written
   *  after a name ("Whitewater Ct. / Toms River") only says where that place is. */
  var LATER_TOWN = /^(lakewood|jackson|toms river|howell|manchester|brick)$/i;
  function namedParts(location) {
    return String(location || "").split(/\s*\/\s*|,\s*/).map(function (p) { return { name: p.replace(/\s+Area$/i, "").trim(), area: /\s+Area$/i.test(p) }; })
      .filter(function (p, i) { return p.name && (i === 0 || !LATER_TOWN.test(p.name)); });
  }
  function namedPlaces(location) {
    return namedParts(location).map(function (p) { return p.name; });
  }

  var STREET_NAME = /\b(street|st|avenue|ave|drive|dr|road|rd|lane|ln|court|ct|boulevard|blvd|place|pl|way|terrace|circle|route|rt)\.?$/i;

  /** The neighbourhood and street lists (drop-down browse lists and the Table view's side list, which must agree).
   *  Only places with a current listing appear. resolve(name) = the place a name stands for, or null; areaStreets =
   *  {street name: area name} for streets people also mean as an area, which go in both lists. Names meaning the same
   *  place merge; a listing counts once under every place it names and every area it also belongs to.
   *  -> { nb: [{name, town, item, n, ids}], st: [...] }, each sorted by name. ids[listing id] = {rel, name}: how that
   *  listing relates to the place: "on" a street, "at" a corner, in its "area" (the printed text says Area, or "Between"), or "in" a
   *  neighbourhood (name = what a card says: the street's own name for a street, the row's name otherwise). */
  function placeGroups(listings, resolve, areaStreets) {
    var byName = Object.create(null), groups = { nb: {}, st: {} };
    function groupsFor(raw) {
      if (raw in byName) return byName[raw];
      var it = resolve(raw), found = [];
      function add(cls, item, streetLike) {
        var key = item.name + "|" + (item.town || "");
        var g = groups[cls][key] || (groups[cls][key] = { name: item.name, town: item.town, item: item, n: 0, ids: {} });
        found.push({ g: g, street: streetLike ? it.name : "", cross: it.kind === "cross" || /&/.test(raw) });
      }
      if (it) {
        var area = areaStreets && (it.town || "Lakewood") === "Lakewood" && areaStreets.hasOwnProperty(it.name) && areaStreets[it.name];
        var cls = it.kind === "street" || it.kind === "cross" || /&/.test(raw) || STREET_NAME.test(it.name) || /^\d+(st|nd|rd|th)\b/i.test(it.name) ? "st" : it.kind === "place" ? "nb" : "";
        if (area) {
          var asArea = {};
          Object.keys(it).forEach(function (k) { asArea[k] = it[k]; });
          asArea.name = area;
          add("st", it, true);
          add("nb", asArea, true);
        } else if (cls) add(cls, it, cls === "st");
      }
      return (byName[raw] = found);
    }
    (listings || []).forEach(function (x) {
      var between = /^between\b/i.test(x.location || "");           // "Between Ridge Avenue & Bergen Avenue": in the area of both
      var parts = namedParts(x.location_printed || x.location).concat((x.areas || []).map(function (a) { return { name: a, area: false }; }));
      parts.forEach(function (p) {
        (p.name ? groupsFor(p.name) : []).forEach(function (f) {
          if (f.g.ids[x.id]) return;
          var rel = p.area || between ? "area" : f.street ? (f.cross ? "at" : "on") : "in";
          f.g.ids[x.id] = { rel: rel, name: f.street || f.g.name };
          f.g.n++;
        });
      });
    });
    function sorted(o) { return Object.keys(o).map(function (k) { return o[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); }); }
    return { nb: sorted(groups.nb), st: sorted(groups.st) };
  }

  /** The shuls embedded in the page, as objects. */
  function decodeShuls(data) {
    return ((data && data.shuls) || []).map(function (a) { return { name: a[0], lat: a[1], lng: a[2], town: a[3], address: a[4], aka: a[5] || [] }; });
  }

  /** The lists as the page shows them, from the page data (`streets` and `shuls` already decoded). */
  function listGroups(data, listings, streets, shuls) {
    return placeGroups(listings, function (name) { return placeForName(name, data.picker, streets, shuls, data.preferred || {}); },
      data.area_streets || {});
  }

  /** Tell every listing which places it is listed under (x._at, by lower-case row name), so picking a row puts its own listings
   *  first as "right here" (owner, 2026-12-09). Call once with the groups from listGroups. */
  function markListed(listings, groups) {
    var byId = {};
    (listings || []).forEach(function (x) { byId[x.id] = x; x._at = {}; });
    groups.nb.concat(groups.st).forEach(function (g) {
      Object.keys(g.ids).forEach(function (id) { if (byId[id]) byId[id]._at[g.name.toLowerCase()] = g.ids[id]; });
    });
  }

  /** Listings that are in neither list (the build warns about them). */
  function unlisted(listings, groups) {
    var counted = {};
    groups.nb.concat(groups.st).forEach(function (g) { Object.keys(g.ids).forEach(function (id) { counted[id] = true; }); });
    return listings.filter(function (x) { return !counted[x.id]; });
  }

  /** The place a listing's location name stands for, for the browse lists. The PDF adds words that say where the
   *  place is, not what it is ("New Prospect Jackson", "Mackenzie Area Toms River", "Off Chestnut"): when the name as
   *  written is not a place, try it without them. A trailing town is dropped only if a name remains. */
  var AROUND_WORDS = /\b(area|near|off|outside)\b/gi, TRAILING_TOWN = /[\s,]+(lakewood|jackson|toms river|howell|manchester|brick)\s*$/i;
  function placeForName(name, picker, streets, shuls, preferred) {
    function full(words) {                      // "Spruce St." is Spruce Street
      return placeTokens(canonicalText(words)).map(function (w) { return w === "st" ? "street" : w === "ave" ? "avenue" : w; }).join(" ");
    }
    function isCalled(item, words) {
      var want = full(words);
      return [item.name].concat(item.aka || []).some(function (n) { return full(n) === want; });
    }
    var listed = (picker || []).filter(function (p) { return p.list_only && isCalled(p, name); })[0];
    if (listed) return { kind: "place", name: listed.name, town: listed.town, lat: listed.lat, lng: listed.lng, aka: listed.aka || [] };
    var bare = String(name || "").replace(AROUND_WORDS, " ").replace(/\s+/g, " ").trim();
    var tries = [String(name || ""), bare, bare.replace(TRAILING_TOWN, "")];
    var first = String(name || "").split(/\s+near\s+/i);       // "Lutzk near Westgate" is Lutzk (geo.resolve pins it there too)
    if (first.length === 2 && first[0].trim()) tries.push(first[0].trim());
    for (var i = 0; i < tries.length; i++) {
      if (i && tries[i] === tries[i - 1]) continue;
      var r = placeIntent(tries[i], picker, streets, shuls, preferred, true);
      if (r && !r.rest && (i === 0 || isCalled(r.item, tries[i]))) return r.item;     // trimmed names must match exactly ("Prime" is not Prime Lane)
    }
    return null;
  }

  /** The best place for `text` if the text (a prefix of) names one: {item, rest} where rest is leftover keyword words
   *  ("raintree pool" -> Raintree + "pool"), else null. Needs 3+ letters. Streets, neighborhoods, shuls and intersections count;
   *  typo matches, "55+", the bare words shul/yeshiva and single words that mean something in a listing (pool, boy, basement)
   *  do not. The dropdown offers the same kinds of place, but its first row is not always this one ("shonny court" is
   *  Shonny here and Shannon Court there): the page keeps the item itself for Enter.
   *  `printed`: the text is a place as an ad prints it (placeForName), not what a visitor typed: it is read as it
   *  stands, so that the lists do not change with the rules for typing ("Howl." after a street is not a row of its own). */
  var MOST_WORDS = 12;
  function placeIntent(text, picker, streets, shuls, preferred, printed) {
    var t = canonicalText(printed ? text : typedPlace(text)).trim().toLowerCase();
    if (t.replace(/[^a-z0-9]/g, "").length < 3 || GENERIC_ONLY.test(t)) return null;
    if (!printed && t.split(/\s+/).length > MOST_WORDS) return null;       // a pasted text is no place, and every split of it took seconds
    function best(s, exact) {
      var qt = placeTokens(s);
      if (!qt.length) return null;
      var items = suggestAll(picker, streets, s, 8, shuls, s === t ? preferred : null, printed);
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.kind === "topic" || it.kind === "hint") return null;
        if (it.kind === "cross") return it;
        if (it._pref) return it;                                         // the street people mean by that word (also for a typo of it)
        if (it._r > 1) return null;                                      // typo / sounds-like matches are not a place
        if (it.kind === "street" || (it.kind === "shul" && !exact)) {    // "forest" could be Forest Avenue, Drive, Hills ...: a street (or a shul the street names compete with) needs words that single it out
          var names = {};
          items.forEach(function (o) { if (o.kind === "street" && o._r <= it._r) names[o.name.toLowerCase()] = true; });   // streets as good a match as this one
          if (Object.keys(names).length > 1) return null;
        }
        if (exact) {
          var labels = [it.name].concat(it.aka || []).map(function (n) { return placeTokens(n).join(" "); });
          if (labels.indexOf(qt.join(" ")) === -1) return null;
        }
        return it;
      }
      return null;
    }
    // A neighbourhood's own street typed with its suffix ("pawnee road", "clover st", "squankum rd"): the street data
    // flags that street as the neighbourhood (it is not offered a second time), so what follows the neighbourhood's
    // name is the rest of the street's name, not a search word. `ws` are the words typed for it; null when they are not that.
    function ownStreetPlace(ws) {
      if (printed || ws.length < 2) return null;
      var qt = pointed(placeTokens(ws.join(" "))), full = (streets || []).filter(function (s) {
        return s.dup && s.tokens.length === qt.length && rankTokens(pointed(s.tokens), qt) === 0;
      }).map(function (s) { return pointed(s.tokens).join(" "); });
      if (!full.length) return null;                          // the last word is the suffix, what stands before it the place
      var lead = ws.slice(0, -1).join(" "), p = best(lead, true), start = pointed(placeTokens(lead)).join(" ") + " ";
      return p && p.kind !== "street" && full.some(function (s) { return s.indexOf(start) === 0; }) ? p : null;
    }
    /** A name's words with a one-letter direction in front written out, and "blvd": "w kennedy blvd" is "west kennedy boulevard". */
    function pointed(tokens) {
      tokens = tokens.map(function (w) { return w === "blvd" ? "boulevard" : w; });
      var way = { n: "north", s: "south", e: "east", w: "west" }[tokens[0]];
      return way ? [way].concat(tokens.slice(1)) : tokens;
    }
    var words = t.split(/\s+/), whole = ownStreetPlace(words), it = whole || best(t, false);
    if (it) {
      // a single word that also means something in a listing (pool, boy, basement ...) stays a keyword unless it is a place's exact name
      if (words.length === 1 && conceptsOfTerm(words[0]).length && !(words[0].length >= 6 && it._r === 0)) {
        var exact = best(t, true);
        return exact ? { item: exact, rest: "" } : null;
      }
      return { item: it, rest: "", typo: !!it._fuzzy };
    }
    for (var k = words.length - 1; k >= 1; k--) {                          // leading words that exactly name a place + keyword words
      var head = words.slice(0, k).join(" "), h = best(head, true);
      if (h) return { item: h, rest: words.slice(k).join(" ") };
    }
    for (var j = 1; j < words.length; j++) {                               // ... or keyword words + the place at the end
      var tail = words.slice(j).join(" "), g = best(tail, true) || ownStreetPlace(words.slice(j));
      if (g) return { item: g, rest: words.slice(0, j).join(" ") };
    }
    // a typo of a place ("raintre", "spruse street", "kol aryeh" spelt oddly) is that place, unless the words are ones the
    // listings use: a word of the search's word groups, or words that one ad's own text says, all of them. "rent" is
    // the ads' word, not Rena Lane misspelt, "march" is not Marc Drive, and "new near" is not Ner Dovid while an ad
    // says "new" and "near". One word that no ad says is enough for a place ("spruse street"), and so are words that
    // no one ad says together: the search would find nothing for them. The ads' places do not count as their text (a
    // location printed "Renna" does not make "renna" a word), and a place as an ad prints it (`printed`) is read by
    // its spelling alone.
    var theirs = !printed && saidTogether(words);
    if (!theirs && words.every(function (w) { return !/\d/.test(w) && w.length >= 3 && !conceptsOfTerm(w).length; })) {
      var items = suggestAll(picker, streets, t, 8, shuls, preferred, printed);
      for (var m = 0; m < items.length; m++) {
        var ty = items[m];
        if (ty.kind === "topic" || ty.kind === "hint" || ty.kind === "keyword" || ty.kind === "cross" || ty._r < 3) return null;
        var tyWords = placeTokens([ty.name].concat(ty.aka || []).join(" "));
        var spelt = words.every(function (w) { return tyWords.some(function (n) { return n === w || editClose(w, n); }); });   // a real misspelling, not just a similar sound
        if (!spelt) continue;
        if (ty.kind === "street") {
          var nm = {};
          items.forEach(function (o) { if (o.kind === "street" && o._r <= ty._r) nm[o.name.toLowerCase()] = true; });
          if (Object.keys(nm).length > 1) return null;
        }
        return { item: ty, rest: "", typo: true };
      }
    }
    return null;
  }

  // ---- anonymous counts: visits and call taps, the public site only ----
  var PUBLIC_HOSTS = ["lakewoodnjrentals.com", "www.lakewoodnjrentals.com"];

  /** Count this visit? Only on the public site (not local copies, previews or the private page), and never on a device
   *  that was switched off (`flag` is what localStorage "skipgc" holds: "t" means do not count). */
  function countsHere(host, flag) { return PUBLIC_HOSTS.indexOf(String(host || "").toLowerCase()) !== -1 && flag !== "t"; }

  /** May this copy of the page sync and share notes? The public site, or a copy on one's own computer with the service there too. */
  function syncsHere(host, url) {
    host = String(host || "").toLowerCase();
    if (/^https:/.test(url || "")) return PUBLIC_HOSTS.indexOf(host) !== -1;
    return /^http:/.test(url || "") && (host === "localhost" || host === "127.0.0.1");
  }

  /** "#nocount" switches this device off, "#count" back on. */
  function countSwitch(hash) { return hash === "#nocount" ? "off" : hash === "#count" ? "on" : null; }

  /** A date as "2026-12-11", on the visitor's own clock. */
  function dayOf(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }

  /** "returning" if this browser first came on an earlier day (`firstDay` is what localStorage "lr-first" holds). Only the
   *  word is sent, never the date. Going by days keeps a reload from counting one visit as both. */
  function visitKind(firstDay, today) { return firstDay && firstDay < today ? "returning" : "new"; }

  /** What a call tap is filed under: the listing's area. Never a phone number, and a street address is not passed on. */
  function callArea(x) {
    if (x.geo_neighborhood) return String(x.geo_neighborhood);
    var loc = String(x.location || "").trim();
    if (!loc) return "unknown";
    return /^\d+[a-z]?\s/i.test(loc) ? "street address" : loc;
  }

  /** How many filter groups (not counting the search box, the distance chip or the visible 55+ chip) are switched on. */
  function activeFilterCount(S) {
    return (S.types.size ? 1 : 0) + (S.noBasement ? 1 : 0) + (S.beds ? 1 : 0) + (S.rent < NO_RENT_CAP ? 1 : 0) +
      (S.inclCall ? 0 : 1) + (S.utils.size ? 1 : 0) + (S.furnished ? 1 : 0) + (S.shortterm ? 1 : 0) + (S.mine ? 1 : 0);
  }

  // ---- the visitor's own notes and stars (owner, 2026-12-09) ----
  // Kept in the visitor's browser, and sent nowhere unless they turn on syncing or sharing (notes-sync.js). The page reads and writes one stored text; everything
  // here works on the parsed `store`: {v: 1, items: {<key>: {note, star, t, seen}}}.
  var NOTE_MAX = 2000;

  function digits(p) { return String(p || "").replace(/\D/g, ""); }
  function printedPlace(x) { return String(x.location_printed || x.location || "").toLowerCase().replace(/\s+/g, " ").trim(); }

  /** What a note is filed under: the ad's printed code ("1A151_1008:9"), which stays the same for as long as the ad runs.
   *  An ad whose code could not be read has a made-up id that changes every week ("p2r27"), so that one is filed under
   *  its first phone number and the location as printed. */
  function noteKey(x) {
    var id = String(x.id || "");
    if (/\d[_:]\d/.test(id)) return id;
    return "ph:" + digits((x.phones || [])[0]) + "|" + printedPlace(x);
  }

  /** The stored text as a store. Anything unreadable or of the wrong shape is left out, never an error. */
  function parseNotes(text) {
    var out = { v: 1, items: {} }, raw = null;
    try { raw = typeof text === "string" ? JSON.parse(text) : text; } catch (e) { raw = null; }
    var items = raw && typeof raw === "object" && raw.items && typeof raw.items === "object" && !Array.isArray(raw.items) ? raw.items : {};
    Object.keys(items).forEach(function (k) {
      var e = items[k];
      if (k === "__proto__" || !e || typeof e !== "object") return;
      var note = typeof e.note === "string" ? e.note.slice(0, NOTE_MAX) : "", star = e.star === true;
      if (!note.trim() && !star) return;
      out.items[k] = { note: note, star: star, t: typeof e.t === "number" ? e.t : 0, seen: e.seen && typeof e.seen === "object" ? e.seen : {} };
    });
    return out;
  }

  /** What is remembered about a listing, so its note can still be shown after the listing has left the list. */
  function seenOf(x, listDate) {
    var wk = /^\$([\d,]+)\/week$/.exec(x.rent_display || "");
    var s = {
      location: x.location || "", printed: printedPlace(x), type: typeLabel(x),
      bedrooms: x.bedrooms || "", baths: bathsLabel(x),
      rent: x.rent != null ? "$" + x.rent.toLocaleString("en-US") + PER_MONTH : wk ? "$" + wk[1] + PER_WEEK : "",
      phones: (x.phones || []).slice(0, 3), list: listDate || ""
    };
    // how the ad asks to be reached, so a listing that has left the list is still not called when it said "Text only"
    if (x.contact_note) s.contact = String(x.contact_note).slice(0, 60);
    if (x.contact_note && x.contact_note_for) s.contactFor = String(x.contact_note_for).slice(0, 20);     // the one number the note is beside
    if ((x.texts || []).length) s.texts = x.texts.slice(0, 3);
    return s;
  }
  /** contactOf for a remembered listing (`seen`, as seenOf wrote it; an older one has no contact note and no texts). */
  function seenContact(s) {
    s = s || {};
    var list = function (v) { return (Array.isArray(v) ? v : []).map(String); };
    return contactOf({ phones: list(s.phones), texts: list(s.texts), contact_note: typeof s.contact === "string" ? s.contact : "",
                       contact_note_for: typeof s.contactFor === "string" ? s.contactFor : "" });
  }

  /** A code can come round again on a different ad. It is the same ad when a phone number or the printed location still agrees. */
  function sameAd(e, x) {
    var s = e.seen || {}, had = (s.phones || []).map(digits), now = (x.phones || []).map(digits);
    if (!had.length && !s.printed) return true;
    if (had.some(function (p) { return p && now.indexOf(p) !== -1; })) return true;
    return !!s.printed && s.printed === printedPlace(x);
  }

  /** The visitor's entry for listing `x`: {note, star, t, seen}, or null. */
  function noteFor(store, x) {
    var k = noteKey(x), e = Object.prototype.hasOwnProperty.call(store.items, k) ? store.items[k] : null;
    return e && sameAd(e, x) ? e : null;
  }

  /** Write a note and/or a star on listing `x` (`change` holds `note`, `star` or both). An entry left with no text and no
   *  star is removed. Returns the entry, or null when there is none any more. */
  function setNote(store, x, change, listDate, now) {
    var k = noteKey(x), old = noteFor(store, x);
    if (!old && Object.prototype.hasOwnProperty.call(store.items, k)) {       // an earlier, different ad had this code: keep its note
      store.items[k + " ~" + store.items[k].t] = store.items[k];
      delete store.items[k];
    }
    var note = change.note != null ? String(change.note).slice(0, NOTE_MAX) : old ? old.note : "";
    var star = change.star != null ? !!change.star : old ? old.star : false;
    if (!note.trim() && !star) { delete store.items[k]; return null; }
    return (store.items[k] = { note: note, star: star, t: now || 0, seen: seenOf(x, listDate) });
  }

  /** Mark every listing with the visitor's note and star (`_mine`, `_note`, `_star`) and refresh what is remembered about
   *  the ones still listed. Returns true when the store changed and should be written back. `moved` is told the old key of
   *  every note that went to another one, so that syncing does not bring it back. */
  function markNotes(store, listings, listDate, moved) {
    var changed = false, has = function (k) { return Object.prototype.hasOwnProperty.call(store.items, k); }, here = {};
    listings.forEach(function (x) { here[noteKey(x)] = true; });
    // An ad whose code an earlier version of the site read wrongly (`id_was`, from parse.py): the note a visitor saved under
    // the old id moves to the right one, once, so it is not left behind as "No longer listed".
    listings.forEach(function (x) {
      var k = noteKey(x);
      (x.id_was || []).forEach(function (was) {
        was = String(was);
        if (was === k || here[was] || has(k) || !has(was) || !sameAd(store.items[was], x)) return;
        store.items[k] = store.items[was]; delete store.items[was]; changed = true;
        if (moved) moved(was);
      });
    });
    listings.forEach(function (x) {
      var e = noteFor(store, x);
      x._mine = !!e; x._note = e ? e.note.trim() : ""; x._star = !!(e && e.star);
      if (!e) return;
      var s = seenOf(x, listDate);
      if (JSON.stringify(s) !== JSON.stringify(e.seen)) { e.seen = s; changed = true; }
    });
    return changed;
  }

  /** Give each listing the notes and stars other people put on it in a shared list (`_others`: [{by, title, note, star}]).
   *  `writers`: [{title, by, items}] (LakewoodNotes others()). Returns the ones whose listing is no longer on the list. */
  function markOthers(writers, listings) {
    listings.forEach(function (x) { x._others = []; });
    var gone = [];
    writers.forEach(function (w) {
      listings.forEach(function (x) {
        var e = noteFor(w, x);
        if (e) x._others.push({ by: w.by, title: w.title, note: e.note.trim(), star: e.star });
      });
      goneNotes(w, listings).forEach(function (g) { g.by = w.by; g.title = w.title; gone.push(g); });
    });
    return gone;
  }

  /** Entries whose listing is no longer on the list, newest first: [{key, note, star, t, seen}]. */
  function goneNotes(store, listings) {
    var here = {};
    listings.forEach(function (x) { if (noteFor(store, x)) here[noteKey(x)] = true; });
    return Object.keys(store.items).filter(function (k) { return !here[k]; }).map(function (k) {
      var e = store.items[k];
      return { key: k, note: e.note.trim(), star: e.star, t: e.t, seen: e.seen || {} };
    }).sort(function (a, b) { return b.t - a.t; });
  }

  /** One line about a remembered listing: "Ridge Avenue, Lakewood - Apartment, 2 bd, $1,800/mo - 732-555-0101". */
  function seenLine(s) {
    var facts = [s.type, s.bedrooms ? s.bedrooms + " bd" : "", s.baths ? s.baths + " ba" : "", s.rent].filter(Boolean).join(", ");
    var ct = seenContact(s), how = ct.note ? " (" + ct.note + ")" : "";
    var numbers = (Array.isArray(s.phones) ? s.phones : []).map(function (p) { return String(p) + (ct.noteFor === String(p) ? how : ""); });
    return [s.location || "Listing", facts, numbers.join(", ") + (ct.noteFor ? "" : how)].filter(Boolean).join(" - ");
  }

  /** "Wednesday, Dec. 9, 2026" as "Dec. 9". */
  function shortListDate(d) { return String(d || "").replace(/^[A-Za-z]+day,\s*/, "").replace(/,\s*\d{4}$/, ""); }

  /** Every note as plain text, for "Copy all my notes": the listings still on the list in the given order, then the rest. */
  function notesText(store, listings, listDate) {
    var out = ["My notes - Lakewood NJ Area Rentals" + (listDate ? ", list of " + shortListDate(listDate) : "")];
    function add(e, tail) {
      out.push("", (e.star ? "★ " : "") + seenLine(e.seen || {}) + (tail || ""));
      if (e.note.trim()) out.push("  " + e.note.trim().replace(/\n/g, "\n  "));
    }
    listings.forEach(function (x) { var e = noteFor(store, x); if (e) add(e); });
    var gone = goneNotes(store, listings);
    if (gone.length) out.push("", "No longer listed:");
    gone.forEach(function (g) { add(g, g.seen.list ? " (last on the list of " + shortListDate(g.seen.list) + ")" : ""); });
    return out.join("\n");
  }

  return {
    NO_RENT_CAP: NO_RENT_CAP,
    suggestPlaces: suggestPlaces,
    normalizeQuery: normalizeQuery,
    queryTerms: queryTerms,
    closeWord: closeWord,
    CONCEPTS: CONCEPTS,
    relatedWords: relatedWords,
    editDistance: editDistance,
    soundKey: soundKey,
    termMatches: termMatches,
    suggestStreets: suggestStreets,
    suggestShuls: suggestShuls,
    suggestCrossings: suggestCrossings,
    suggestAll: suggestAll,
    placeIntent: placeIntent,
    placeForName: placeForName,
    placeGroups: placeGroups,
    namedPlaces: namedPlaces,
    markListed: markListed,
    placeLabel: placeLabel,
    decodeStreets: decodeStreets,
    decodeShuls: decodeShuls,
    listGroups: listGroups,
    unlisted: unlisted,
    uncertaintyMiles: uncertaintyMiles,
    rentLabel: rentLabel,
    PER_WEEK: PER_WEEK,
    PER_MONTH: PER_MONTH,
    hasPrice: hasPrice,
    groupByPoint: groupByPoint,
    pathMiles: pathMiles,
    originMiles: originMiles,
    LAKEWOOD_CENTER: LAKEWOOD_CENTER,
    crossing: crossing,
    activeFilterCount: activeFilterCount,
    TAGRULES: TAGRULES,
    bathNum: bathNum,
    distanceMiles: distanceMiles,
    enrich: enrich,
    defaultState: defaultState,
    match: match,
    sortRows: sortRows,
    nextColumnSort: nextColumnSort,
    issueNumber: issueNumber,
    paperIssue: paperIssue,
    newBatches: newBatches,
    listedSince: listedSince,
    newestIssue: newestIssue,
    paperIssue: paperIssue,
    newBatches: newBatches,
    paysList: paysList,
    typeLabel: typeLabel,
    furnishedLabel: furnishedLabel,
    saysFurnished: saysFurnished,
    mostBedrooms: mostBedrooms,
    bathsLabel: bathsLabel,
    contactOf: contactOf,
    seenContact: seenContact,
    TYPE_ORDER: TYPE_ORDER,
    COLUMN_SORTS: COLUMN_SORTS,
    countsHere: countsHere,
    syncsHere: syncsHere,
    markOthers: markOthers,
    dayOf: dayOf,
    visitKind: visitKind,
    countSwitch: countSwitch,
    callArea: callArea,
    NOTE_MAX: NOTE_MAX,
    noteKey: noteKey,
    parseNotes: parseNotes,
    noteFor: noteFor,
    setNote: setNote,
    markNotes: markNotes,
    goneNotes: goneNotes,
    seenLine: seenLine,
    shortListDate: shortListDate,
    notesText: notesText,
    search: search,
    searchAll: searchAll
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = LakewoodSearch;
