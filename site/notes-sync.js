/* Syncing and sharing a visitor's stars and notes (owner, 2026-12-24). build.py puts this file in the page.
 *
 * Off until a visitor turns it on: until then nothing here sends anything. A copy online ("book") holds either the visitor's own
 * notes or a list they share. Every note is locked in the browser (AES-GCM) with a key made from the secret in the visitor's link, so
 * the service (notes-service/) keeps text it cannot read. The secret is in the part of the address after "#", which browsers never send.
 *
 * One secret makes the others, in one direction only: owner -> may edit -> may read.
 * No page parts are touched here: the template draws, this file keeps, combines and exchanges. */
var LakewoodNotes = (function () {
  "use strict";
  var NOTE_MAX = 2000, AT_ONCE = 20;
  var enc = new TextEncoder(), dec = new TextDecoder();

  // ---- bytes and keys ----
  function b64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function unb64(text) {
    var s = atob(text.replace(/-/g, "+").replace(/_/g, "/")), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function newSecret() { return b64(crypto.getRandomValues(new Uint8Array(16))); }
  async function hmac(secret, label) {
    var key = await crypto.subtle.importKey("raw", unb64(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(label)));
  }
  async function child(secret, label) { return b64((await hmac(secret, "lakewood-notes " + label)).slice(0, 16)); }
  async function sha256(text) {
    return [].map.call(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }

  /** Everything a secret opens. `level`: "o" the owner's, "e" may edit, "r" may read. */
  async function keyring(level, secret) {
    var ring = { level: level };
    if (level === "o") { ring.erase = await child(secret, "erase"); ring.edit = await child(secret, "edit"); }
    if (level === "e") ring.edit = secret;
    if (ring.edit) { ring.token = await child(ring.edit, "write"); ring.read = await child(ring.edit, "read"); }
    else ring.read = secret;
    ring.id = await child(ring.read, "id");
    ring.names = await child(ring.read, "names");
    ring.key = await crypto.subtle.importKey("raw", await hmac(ring.read, "lakewood-notes key"), "AES-GCM", false, ["encrypt", "decrypt"]);
    return ring;
  }

  /** One record, locked: {k, d}. The text is padded, so its length says little about the note. */
  async function seal(ring, name, entry) {
    var k = await child(ring.names, name), text = JSON.stringify({ k: name, e: entry }), iv = crypto.getRandomValues(new Uint8Array(12));
    var plain = enc.encode(text), padded = new Uint8Array(Math.ceil(plain.length / 256) * 256).fill(32);
    padded.set(plain);
    var d = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv, additionalData: enc.encode(ring.id + k) }, ring.key, padded));
    var all = new Uint8Array(12 + d.length);
    all.set(iv); all.set(d, 12);
    return { k: k, d: b64(all) };
  }
  /** The record back as {name, entry}, or null when it was not locked with this key. */
  async function unseal(ring, item) {
    try {
      var all = unb64(item.d);
      var plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: enc.encode(ring.id + item.k) }, ring.key, all.slice(12));
      var o = JSON.parse(dec.decode(plain));
      return /^[nmw]:/.test(o.k) && (await child(ring.names, o.k)) === item.k ? { name: o.k, entry: tidy(o.k, o.e) } : null;
    } catch (e) { return null; }
  }
  /** Only the shapes this page writes. What others share is drawn on the page, so nothing else gets through. */
  function tidy(name, e) {
    if (!e || typeof e !== "object") return null;
    if (name.slice(0, 2) === "m:") return { v: e.v === undefined ? null : e.v, t: +e.t || 0 };
    var s = e.seen && typeof e.seen === "object" ? e.seen : {}, seen = {};
    ["location", "printed", "type", "bedrooms", "baths", "rent", "list", "contact", "contactFor"].forEach(function (f) { if (typeof s[f] === "string" || typeof s[f] === "number") seen[f] = String(s[f]).slice(0, 300); });
    function numbers(v) { return (Array.isArray(v) ? v : []).filter(function (p) { return typeof p === "string" && /^[\d\s().+-]{7,20}$/.test(p); }).slice(0, 3); }
    seen.phones = numbers(s.phones);
    if (numbers(s.texts).length) seen.texts = numbers(s.texts);          // the numbers that take texts; with `contact` ("Text only") they say how to reach the ad
    var out = { note: typeof e.note === "string" ? e.note.slice(0, NOTE_MAX) : "", star: e.star === true, t: +e.t || 0, seen: seen };
    if (name.slice(0, 2) === "w:") out.by = typeof e.by === "string" ? e.by.slice(0, 40) : "";
    return out;
  }

  // ---- combining ----
  function same(a, b) {
    if (!a || !b) return !a && !b;
    if ("v" in a || "v" in b) return a.t === b.t && JSON.stringify(a.v) === JSON.stringify(b.v);
    return a.note === b.note && a.star === b.star && (a.by || "") === (b.by || "");
  }
  /** One listing's note changed here (`mine`) and elsewhere (`theirs`) since both were `base` (null = no note).
   *  Returns {entry, extra}: nobody's text is dropped, and a changed note wins over a deleted one. `extra` is a second
   *  note to keep when the two together would be too long. */
  function combine(base, mine, theirs) {
    if (same(mine, theirs) || same(base, mine)) return { entry: theirs };
    if (same(base, theirs) || !theirs) return { entry: mine };
    if (!mine) return { entry: theirs };
    var was = base || { note: "", star: false }, a = mine.note, b = theirs.note, note, extra = null;
    if (a === b || b === was.note || a.indexOf(b) !== -1) note = a;
    else if (a === was.note || b.indexOf(a) !== -1) note = b;
    else {
      note = b.replace(/\s+$/, "") + "\n" + a;
      if (note.length > NOTE_MAX) { note = a; extra = theirs; }
    }
    return { entry: { note: note, star: mine.star !== was.star ? mine.star : theirs.star, t: Math.max(mine.t, theirs.t), seen: mine.seen }, extra: extra };
  }

  // ---- links ----
  var LINK = /^#(notes|list)=([oer])([A-Za-z0-9_-]{22})$/;
  function linkHash(kind, level, secret) { return "#" + kind + "=" + level + secret; }
  function readLink(hash) {
    var m = LINK.exec(hash || "");
    return m && (m[1] === "list" ? m[2] !== "o" : m[2] === "o") ? { kind: m[1], level: m[2], secret: m[3] } : null;
  }

  // ---- what is kept in this browser about syncing and sharing ----
  // {v: 1, book: {secret, rev, items, del} | null, meta: {<field>: {v, t}}, lists: {<id>: {rev, items}}}
  // items: {<record name>: {r: its revision online, e: the entry as last exchanged}}. `meta` travels with the visitor's own notes, so
  // their name and shared lists reach their other devices too: "name", "list|<id>" {s, l, w}, "title|<id>", "all|<id>",
  // "pick|<id>|<note key>" and "left|<id>". `w` is a made-up name for this writer on that list.
  function parseState(text) {
    var o = null;
    try { o = JSON.parse(text); } catch (e) { o = null; }
    if (!o || typeof o !== "object" || o.v !== 1) o = {};
    function box(b) { return { rev: +b.rev || 0, items: b.items && typeof b.items === "object" ? b.items : {} }; }
    var st = { v: 1, book: null, meta: o.meta && typeof o.meta === "object" ? o.meta : {}, lists: {} };
    if (o.book && /^[A-Za-z0-9_-]{22}$/.test(o.book.secret)) {
      st.book = box(o.book); st.book.secret = o.book.secret; st.book.del = o.book.del && typeof o.book.del === "object" ? o.book.del : {};
    }
    Object.keys(o.lists && typeof o.lists === "object" ? o.lists : {}).forEach(function (id) { st.lists[id] = box(o.lists[id] || {}); });
    return st;
  }

  /** The engine. `io` is the page's side:
   *   load() / save(text)       the kept state above, as text (localStorage)
   *   notes()                   the visitor's own entries, {<key>: {note, star, t, seen}}: changed in place
   *   saved()                   those entries were changed here: store them
   *   typing()                  the key of the note being typed in right now, or null: that one is not changed under the visitor's hands
   *   post(id, body)            the service: resolves to {status, body}, rejects when it cannot be reached
   *   now(), changed(), told(what, title)   the time; something to draw again; something to say ("erased", "ended") */
  function create(io) {
    var rings = {}, busy = null, again = false, status = "ok";
    function load() { return parseState(io.load()); }
    function save(st) { io.save(st.book || Object.keys(st.meta).length ? JSON.stringify(st) : null); }
    function ringOf(level, secret) { return rings[level + secret] || (rings[level + secret] = keyring(level, secret)); }
    function meta(st, field) { return st.meta[field] ? st.meta[field].v : undefined; }
    function setMeta(st, field, v) { st.meta[field] = { v: v, t: Math.max(io.now(), (st.meta[field] ? st.meta[field].t : 0) + 1) }; }
    function listIds(st) {
      return Object.keys(st.meta).filter(function (f) { return f.slice(0, 5) === "list|" && meta(st, f) && !meta(st, "left|" + f.slice(5)); }).map(function (f) { return f.slice(5); });
    }
    function titleOf(st, id) {
      var t = meta(st, "title|" + id), item = st.lists[id] && st.lists[id].items["m:title"];
      return String(t || (item && item.e && item.e.v) || "Shared list").slice(0, 60);
    }
    function isPicked(st, id, key) { return !!meta(st, "all|" + id) || !!meta(st, "pick|" + id + "|" + key); }

    // what the online copy should hold, by record name
    function wantBook(st) {
      var want = {}, own = io.notes();
      Object.keys(own).forEach(function (k) { want["n:" + k] = own[k]; });
      Object.keys(st.meta).forEach(function (f) { want["m:" + f] = st.meta[f]; });
      Object.keys(st.book.items).forEach(function (n) { if (!(n in want) && st.book.items[n].e) want[n] = null; });
      return want;
    }
    function wantList(st, id) {
      var want = {}, about = meta(st, "list|" + id), own = io.notes(), items = st.lists[id].items, pre = "w:" + about.w + "|";
      if (about.l === "r") return want;
      if (about.l === "o" && st.meta["title|" + id]) want["m:title"] = st.meta["title|" + id];
      Object.keys(own).forEach(function (k) {
        if (isPicked(st, id, k)) want[pre + k] = { note: own[k].note, star: own[k].star, t: own[k].t, seen: own[k].seen, by: String(meta(st, "name") || "").slice(0, 40) };
      });
      Object.keys(items).forEach(function (n) { if (n.indexOf(pre) === 0 && !(n in want) && items[n].e) want[n] = null; });
      return want;
    }
    /** An own note that is not here, though nobody deleted it here, comes back from what was last exchanged: another tab may have
     *  written an older copy over it. Only a deletion made on purpose (`forget`) is passed on. */
    function mend(st) {
      var own = io.notes(), put = false;
      Object.keys(st.book.items).forEach(function (n) {
        var k = n.slice(2), e = st.book.items[n].e;
        if (n.slice(0, 2) === "n:" && e && !own[k] && !st.book.del[k]) { own[k] = e; put = true; }
      });
      Object.keys(st.book.del).forEach(function (k) { if (own[k]) delete st.book.del[k]; });
      if (put) io.saved();
      return put;
    }

    /** Send what changed here and take what changed elsewhere, for the visitor's own notes ("book") or one list. */
    async function exchange(which) {
      var own = which === "book", redraw = false, stuck = 0;
      for (var round = 0; round < 60; round++) {
        var st = load(), about = own ? null : meta(st, "list|" + which);
        if (own ? !st.book : listIds(st).indexOf(which) === -1) return redraw;
        if (!own && !st.lists[which]) st.lists[which] = { rev: 0, items: {} };
        var box = own ? st.book : st.lists[which], ring = await ringOf(own ? "o" : about.l, own ? box.secret : about.s);
        if (own && mend(st)) { save(st); redraw = true; }
        var want = own ? wantBook(st) : wantList(st, which), sent = {}, changes = [];
        var names = Object.keys(want).filter(function (n) { return !same(want[n], box.items[n] ? box.items[n].e : null); });
        for (var i = 0; i < names.length && i < AT_ONCE; i++) {
          var s = await seal(ring, names[i], want[names[i]]);
          sent[s.k] = { name: names[i], entry: want[names[i]] && JSON.parse(JSON.stringify(want[names[i]])) };
          changes.push({ k: s.k, base: box.items[names[i]] ? box.items[names[i]].r : 0, d: s.d });
        }
        var ask = { since: box.rev };
        if (changes.length) { ask.changes = changes; ask.token = ring.token; }
        if (ring.erase && !box.rev) { ask.create = await sha256(ring.erase); ask.token = ring.token; }
        var got = await io.post(ring.id, ask), opened = [];
        if (got.status === 200) for (i = 0; i < got.body.items.length; i++) {
          var u = await unseal(ring, got.body.items[i]);
          if (u) opened.push({ name: u.name, entry: u.entry, r: got.body.items[i].r });
        }
        // from here to save() nothing waits, so what is kept is read, changed and written in one go (another tab may be at it too)
        st = load(); box = own ? st.book : st.lists[which] || { rev: 0, items: {} };
        if (own ? !box || box.secret !== load().book.secret : listIds(st).indexOf(which) === -1) return redraw;
        if (!own) st.lists[which] = box;
        if (got.status === 410 || (got.status === 404 && !ring.erase)) {                      // deleted by its owner
          var title = own ? "" : titleOf(st, which);
          if (own) { st.book = null; st.meta = {}; st.lists = {}; } else { setMeta(st, "left|" + which, true); delete st.lists[which]; }
          save(st); io.told(own ? "erased" : "ended", title);
          return true;
        }
        if (got.status === 404 || (got.status === 200 && got.body.rev < box.rev)) {            // it is not there any more, or went back in time: start over
          if (stuck++ > 1) throw new Error("again");
          box.rev = 0; box.items = {}; save(st);
          continue;
        }
        if (got.status !== 200) throw new Error(got.status === 413 ? "full" : "later");
        var held = false, moved = false, notes = io.notes(), wrote = false;
        got.body.took.forEach(function (k) {
          var s = sent[k];
          if (!s) return;
          box.items[s.name] = { r: got.body.rev, e: s.entry }; moved = true;
          if (own && !s.entry && s.name.slice(0, 2) === "n:") delete box.del[s.name.slice(2)];
        });
        opened.forEach(function (o) {
          var had = box.items[o.name], base = had ? had.e : null, key = o.name.slice(2);
          if (had && had.r >= o.r) return;
          if (own && o.name.slice(0, 2) === "n:") {
            var mine = notes[key] || null, c = combine(base, mine, o.entry);
            if (!same(c.entry, mine)) {
              if (io.typing() === key) { held = true; return; }
              if (c.entry) notes[key] = c.entry; else delete notes[key];
              if (c.extra) notes[key + " ~" + c.extra.t] = c.extra;
              wrote = true;
            }
          } else if (own && o.name.slice(0, 2) === "m:" && o.entry) {
            var f = o.name.slice(2), old = st.meta[f];
            if (!old || o.entry.t > old.t || (o.entry.t === old.t && JSON.stringify(o.entry.v) > JSON.stringify(old.v))) st.meta[f] = o.entry;
          }
          box.items[o.name] = { r: o.r, e: o.entry }; moved = true; redraw = true;
        });
        if (!held) box.rev = got.body.rev;
        if (wrote) io.saved();
        save(st);
        if (held || !changes.length) return redraw;
        if (!moved && stuck++ > 1) throw new Error("later");
      }
      return redraw;
    }

    async function all() {
      var redraw = false;
      try {
        if (load().book) redraw = (await exchange("book")) || redraw;                // the own notes first: the lists are made from them
        var ids = listIds(load());
        for (var i = 0; i < ids.length; i++) redraw = (await exchange(ids[i])) || redraw;
        status = "ok";
      } catch (e) { status = /^(full|later|again)$/.test(e && e.message) ? (e.message === "full" ? "full" : "later") : "offline"; }
      io.changed(redraw);
      return redraw;
    }
    /** Exchange everything now. A call while one is running makes one more run after it. */
    function run() {
      if (busy) { again = true; return busy; }
      busy = (async function () {
        var redraw = false;
        try { do { again = false; redraw = (await all()) || redraw; } while (again); } finally { busy = null; }
        return redraw;
      })();
      return busy;
    }

    async function probe(level, secret) {
      var ring = await ringOf(level, secret), got = await io.post(ring.id, { since: 0 });
      return { ring: ring, got: got };
    }
    var api = {
      run: run,
      status: function () { return status; },
      on: function () { return !!load().book; },
      any: function () { var st = load(); return !!st.book || !!listIds(st).length; },
      secret: function () { var b = load().book; return b ? b.secret : null; },
      name: function () { return String(meta(load(), "name") || ""); },
      setName: function (name) { var st = load(); setMeta(st, "name", String(name).trim().slice(0, 40)); save(st); },
      /** Everything here is online: nothing waits to be sent. */
      settled: function () {
        var st = load(), want = st.book ? wantBook(st) : {};
        if (Object.keys(want).some(function (n) { return !same(want[n], st.book.items[n] ? st.book.items[n].e : null); })) return false;
        return status === "ok";
      },
      /** Turn syncing on: make the online copy. Returns the secret for the link. */
      start: function () {
        var st = load();
        if (!st.book) { st.book = { secret: newSecret(), rev: 0, items: {}, del: {} }; save(st); }
        return st.book.secret;
      },
      /** Join this device to the notes a link opens: "ok", "have" (already joined) or "none" (the link does not work). What is on this device is added to them. */
      connect: async function (secret) {
        var st = load();
        if (st.book && st.book.secret === secret) return "have";
        var p = await probe("o", secret);
        if (p.got.status === 404 || p.got.status === 410) return "none";
        if (p.got.status !== 200) throw new Error("later");
        st = load();
        st.book = { secret: secret, rev: 0, items: {}, del: {} };
        save(st);
        return "ok";
      },
      /** A visitor deleted this note on purpose. */
      forget: function (key) { var st = load(); if (st.book) { st.book.del[key] = io.now(); save(st); } },
      /** This device stops syncing; the online copy and the other devices stay as they are. */
      disconnect: function () { io.save(null); },
      /** Delete the online copy of the visitor's own notes. */
      erase: async function () {
        var st = load();
        if (!st.book) return;
        var ring = await ringOf("o", st.book.secret), got = await io.post(ring.id, { erase: ring.erase });
        if (got.status !== 200 && got.status !== 404) throw new Error("later");
        st = load(); st.book = null; save(st);
      },

      /** Share a list. `keys`: the notes to put on it, or null for all of them, later ones too. Returns its id. */
      share: async function (title, keys) {
        var secret = newSecret(), ring = await ringOf("o", secret), st = load();
        setMeta(st, "list|" + ring.id, { s: secret, l: "o", w: newSecret().slice(0, 8) });
        setMeta(st, "title|" + ring.id, String(title).trim().slice(0, 60) || "Shared list");
        if (keys) keys.forEach(function (k) { setMeta(st, "pick|" + ring.id + "|" + k, true); }); else setMeta(st, "all|" + ring.id, true);
        st.lists[ring.id] = { rev: 0, items: {} };
        save(st);
        return ring.id;
      },
      /** The two links of a list of one's own. */
      links: async function (id) {
        var about = meta(load(), "list|" + id);
        if (!about || about.l !== "o") return null;
        var ring = await ringOf("o", about.s);
        return { edit: linkHash("list", "e", ring.edit), read: linkHash("list", "r", ring.read) };
      },
      /** Open a list someone shared: {state: "ok" | "have" | "none", id}. */
      join: async function (level, secret) {
        var p = await probe(level, secret), st = load(), id = p.ring.id, had = meta(st, "list|" + id);
        if (p.got.status === 404 || p.got.status === 410) return { state: "none" };
        if (p.got.status !== 200) throw new Error("later");
        if (had && !meta(st, "left|" + id) && (had.l !== "r" || level === "r")) return { state: "have", id: id };
        setMeta(st, "list|" + id, { s: secret, l: level, w: had ? had.w : newSecret().slice(0, 8) });
        if (meta(st, "left|" + id)) setMeta(st, "left|" + id, false);
        st.lists[id] = { rev: 0, items: {} };
        save(st);
        return { state: "ok", id: id };
      },
      /** Leave a list someone shared; one's own notes are taken off it first. */
      leave: async function (id) {
        var st = load();
        Object.keys(st.meta).forEach(function (f) { if (f === "all|" + id || f.indexOf("pick|" + id + "|") === 0) setMeta(st, f, false); });
        save(st);
        if (meta(st, "list|" + id).l !== "r") { await run(); if (status !== "ok") throw new Error("later"); }
        st = load(); setMeta(st, "left|" + id, true); delete st.lists[id]; save(st);
      },
      /** Stop sharing a list of one's own: it is deleted online, and goes from the others' pages the next time they open them. */
      stop: async function (id) {
        var st = load(), about = meta(st, "list|" + id), ring = await ringOf("o", about.s), got = await io.post(ring.id, { erase: ring.erase });
        if (got.status !== 200 && got.status !== 404) throw new Error("later");
        st = load(); setMeta(st, "left|" + id, true); delete st.lists[id]; save(st);
      },
      pick: function (id, key, on) { var st = load(); setMeta(st, "pick|" + id + "|" + key, !!on); save(st); },
      /** [{id, title, level, all, mine, others}] */
      lists: function () {
        var st = load();
        return listIds(st).map(function (id) {
          var about = meta(st, "list|" + id), items = st.lists[id] ? st.lists[id].items : {}, pre = "w:" + about.w + "|", n = { mine: 0, others: 0 };
          Object.keys(items).forEach(function (k) { if (k.slice(0, 2) === "w:" && items[k].e) n[k.indexOf(pre) === 0 ? "mine" : "others"]++; });
          return { id: id, title: titleOf(st, id), level: about.l, all: !!meta(st, "all|" + id), mine: n.mine, others: n.others };
        });
      },
      picked: function (id, key) { return isPicked(load(), id, key); },
      /** What other people put on the lists, by writer: [{list, title, by, items: {<key>: {note, star, t, seen}}}] */
      others: function () {
        var st = load(), out = [];
        listIds(st).forEach(function (id) {
          var items = st.lists[id] ? st.lists[id].items : {}, own = "w:" + meta(st, "list|" + id).w + "|", by = {};
          Object.keys(items).forEach(function (n) {
            var e = items[n].e, m = /^w:([^|]*)\|([\s\S]*)$/.exec(n);
            if (!e || !m || n.indexOf(own) === 0 || m[2] === "__proto__") return;
            var w = by["w" + m[1]] || (by["w" + m[1]] = { list: id, title: titleOf(st, id), by: e.by || "Someone", items: {} });
            w.items[m[2]] = e;
          });
          Object.keys(by).forEach(function (w) { out.push(by[w]); });
        });
        return out;
      }
    };
    return api;
  }

  // ---- a QR code of the link (version 5, level M: up to 84 characters), as rows of true/false ----
  function qr(text) {
    var bytes = enc.encode(text), N = 37, bits = [], i, j;
    if (bytes.length > 84) return null;
    function put(v, n) { for (var b = n - 1; b >= 0; b--) bits.push((v >> b) & 1); }
    put(4, 4); put(bytes.length, 8); [].forEach.call(bytes, function (b) { put(b, 8); });
    put(0, Math.min(4, 688 - bits.length)); while (bits.length % 8) bits.push(0);
    for (i = 0; bits.length < 688; i++) put(i % 2 ? 0x11 : 0xEC, 8);
    var data = [];
    for (i = 0; i < 86; i++) data.push(parseInt(bits.slice(i * 8, i * 8 + 8).join(""), 2));
    function mul(a, b) { var r = 0; for (var k = 7; k >= 0; k--) { r = (r << 1) ^ ((r >> 7) * 0x11D); r ^= ((b >> k) & 1) * a; } return r; }
    var gen = [], root = 1;                                        // the error-correction divisor, 24 long
    for (i = 0; i < 24; i++) gen.push(i === 23 ? 1 : 0);
    for (i = 0; i < 24; i++) { for (j = 0; j < 24; j++) { gen[j] = mul(gen[j], root); if (j + 1 < 24) gen[j] ^= gen[j + 1]; } root = mul(root, 2); }
    function ecc(block) {
      var rem = gen.map(function () { return 0; });
      block.forEach(function (b) { var f = b ^ rem.shift(); rem.push(0); gen.forEach(function (g, n) { rem[n] ^= mul(g, f); }); });
      return rem;
    }
    var A = data.slice(0, 43), B = data.slice(43), eA = ecc(A), eB = ecc(B), out = [];
    for (i = 0; i < 43; i++) out.push(A[i], B[i]);
    for (i = 0; i < 24; i++) out.push(eA[i], eB[i]);
    var m = [], fixed = [];
    for (i = 0; i < N; i++) { m.push(new Array(N).fill(false)); fixed.push(new Array(N).fill(false)); }
    function set(x, y, on) { if (x >= 0 && y >= 0 && x < N && y < N) { m[y][x] = !!on; fixed[y][x] = true; } }
    for (i = 0; i < N; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [N - 4, 3], [3, N - 4]].forEach(function (c) {
      for (var y = -4; y <= 4; y++) for (var x = -4; x <= 4; x++) { var d = Math.max(Math.abs(x), Math.abs(y)); set(c[0] + x, c[1] + y, d !== 2 && d !== 4); }
    });
    for (i = -2; i <= 2; i++) for (j = -2; j <= 2; j++) set(30 + i, 30 + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
    var fmt = 0, rem = 0;                                          // level M = 0, mask 0
    for (i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    fmt = ((fmt << 10) | rem) ^ 0x5412;
    function f(n) { return (fmt >> n) & 1; }
    for (i = 0; i <= 5; i++) set(8, i, f(i));
    set(8, 7, f(6)); set(8, 8, f(7)); set(7, 8, f(8));
    for (i = 9; i < 15; i++) set(14 - i, 8, f(i));
    for (i = 0; i < 8; i++) set(N - 1 - i, 8, f(i));
    for (i = 8; i < 15; i++) set(8, N - 15 + i, f(i));
    set(8, N - 8, true);
    var at = 0;
    for (var right = N - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var v = 0; v < N; v++) for (j = 0; j < 2; j++) {
        var x = right - j, y = ((right + 1) & 2) === 0 ? N - 1 - v : v;
        if (fixed[y][x]) continue;
        var bit = at < out.length * 8 ? (out[at >> 3] >> (7 - (at & 7))) & 1 : 0;
        at++;
        m[y][x] = !!(bit ^ ((x + y) % 2 === 0 ? 1 : 0));
      }
    }
    return m;
  }
  function qrSvg(text) {
    var m = qr(text), d = "";
    if (!m) return "";
    m.forEach(function (row, y) { row.forEach(function (on, x) { if (on) d += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z"; }); });
    return '<svg viewBox="0 0 45 45" role="img" aria-label="QR code of the link" shape-rendering="crispEdges"><rect width="45" height="45" fill="#fff"></rect><path d="' + d + '" fill="#000"></path></svg>';
  }

  return { create: create, combine: combine, same: same, keyring: keyring, seal: seal, unseal: unseal, readLink: readLink, linkHash: linkHash, parseState: parseState, qr: qr, qrSvg: qrSvg };
})();

if (typeof module !== "undefined" && module.exports) module.exports = LakewoodNotes;
