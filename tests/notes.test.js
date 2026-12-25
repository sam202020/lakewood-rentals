// Syncing, sharing and signing in (site/notes-sync.js, notes-service/): several "devices", each with its own storage, against the
// real service code on Node's SQLite. The page's own drawing of it is not covered here.
const test = require("node:test"), assert = require("node:assert/strict");
const N = require("../site/notes-sync.js"), S = require("../site/search-core.js");
const ORIGIN = "https://lakewoodnjrentals.com", DAY = 86400000, T0 = Date.UTC(2026, 11, 24);
let worker, LIMITS, database;
test.before(async () => { ({ default: worker, LIMITS } = await import("../notes-service/worker.mjs")); ({ database } = await import("../notes-service/local.mjs")); });

function online(more) {
  const mails = [], clock = { now: T0 };
  const env = Object.assign({ DB: database(), ORIGINS: ORIGIN + " https://www.lakewoodnjrentals.com", ACCOUNT_KEY: "k", MAIL_FROM: "a@b.c", EMAIL: { send: async (m) => { mails.push(m); } } }, more);
  const asked = [];
  const raw = (id, body, how) => worker.fetch(new Request("https://notes.test/v1/" + id, Object.assign({ method: "POST", headers: { Origin: ORIGIN }, body: typeof body === "string" ? body : JSON.stringify(body) }, how)), env, null, clock.now);
  const post = async (id, body, how) => { asked.push({ id, body }); const r = await raw(id, body, how); return { status: r.status, body: await r.json() }; };
  return { env, clock, mails, asked, post, raw, rows: (sql) => env.DB.sql.prepare(sql).all() };
}
let tick = 0;
function device(net, notes) {
  const d = { store: null, items: Object.assign({}, notes), told: [], typing: null, down: false, before: null };
  d.sync = N.create({
    load: () => d.store, save: (t) => { d.store = t; }, notes: () => d.items, saved: () => { d.disk = JSON.stringify(d.items); }, typing: () => d.typing,
    post: async (id, body) => { if (d.down) throw new TypeError("no connection"); if (d.before) { const f = d.before; d.before = null; await f(); } return net.post(id, body); },
    now: () => net.clock.now + ++tick, changed: () => {}, told: (what, title) => d.told.push([what, title])
  });
  d.write = (key, text, star) => { d.items[key] = note(text, star); };
  d.remove = (key) => { delete d.items[key]; d.sync.forget(key); };
  d.texts = () => Object.fromEntries(Object.entries(d.items).map(([k, e]) => [k, (e.star ? "*" : "") + e.note]).sort());
  return d;
}
const note = (text, star) => ({ note: text, star: !!star, t: ++tick, seen: { location: "Ridge Avenue, Lakewood", printed: "ridge ave.", phones: ["732-555-0101"] } });
async function pair(net, a, b) { const x = device(net, a), y = device(net, b); x.sync.start(); await x.sync.run(); assert.equal(await y.sync.connect(x.sync.secret()), "ok"); await y.sync.run(); await x.sync.run(); return [x, y]; }
const both = (x, y, want) => { assert.deepEqual(x.texts(), want); assert.deepEqual(y.texts(), want); };

test("sync: a second device gets the notes, and what it already had is added", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("called"), b: note("", true) }, { c: note("mine at home"), b: note("nice porch") });
  both(x, y, { a: "called", b: "*nice porch", c: "mine at home" });
  assert.equal(await y.sync.connect(x.sync.secret()), "have");
  assert.ok(x.sync.settled() && y.sync.settled());
});

test("sync: edits, stars and deletions reach the other device", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("one"), b: note("two") }, {});
  y.write("a", "one, changed", true); y.remove("b");
  assert.equal(y.sync.settled(), false);
  await y.sync.run(); await x.sync.run();
  both(x, y, { a: "*one, changed" });
  x.write("b", "back again"); await x.sync.run(); await y.sync.run();
  both(x, y, { a: "*one, changed", b: "back again" });
});

test("sync: two edits of one note keep both texts, an edit beats a deletion, and the devices end up the same", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("start"), b: note("start") }, {});
  x.write("a", "x says"); y.write("a", "y says", true); x.remove("b"); y.write("b", "still want it");
  for (const d of [x, y, x, y]) await d.sync.run();
  assert.deepEqual(x.texts(), y.texts());
  assert.match(x.items.a.note, /x says/); assert.match(x.items.a.note, /y says/); assert.equal(x.items.a.star, true);
  assert.equal(x.items.b.note, "still want it");
  const sent = net.asked.length; await x.sync.run(); await y.sync.run();
  assert.ok(net.asked.slice(sent).every((q) => !q.body.changes), "nothing goes back and forth once they agree");
});

test("sync: two long texts that do not fit together are both kept", () => {
  const c = N.combine({ note: "", star: false }, note("a".repeat(1500)), note("b".repeat(1500)));
  assert.equal(c.entry.note.length, 1500); assert.equal(c.extra.note, "b".repeat(1500));
});

test("sync: a change made while an exchange is under way is not lost", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("start") }, {});
  x.write("a", "first");
  x.before = async () => { x.write("a", "first and second"); };
  await x.sync.run(); await y.sync.run();
  both(x, y, { a: "first and second" });
  // and when the other device got in between the reading and the writing
  x.write("a", "from x"); y.write("a", "from y");
  x.before = () => y.sync.run();
  await x.sync.run(); await y.sync.run();
  assert.deepEqual(x.texts(), y.texts()); assert.match(x.items.a.note, /from x/); assert.match(x.items.a.note, /from y/);
});

test("sync: the note being typed in is not changed under the visitor's hands", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("start"), b: note("b") }, {});
  y.write("a", "from y"); y.write("b", "b from y"); await y.sync.run();
  x.typing = "a"; await x.sync.run();
  assert.deepEqual(x.texts(), { a: "start", b: "b from y" });
  x.typing = null; await x.sync.run();
  both(x, y, { a: "from y", b: "b from y" });
});

test("sync: with no connection notes stay here and go later; a note another tab overwrote comes back, and is not deleted elsewhere", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("one") }, {});
  x.down = true; x.write("b", "offline"); await x.sync.run();
  assert.equal(x.sync.status(), "offline"); assert.equal(x.sync.settled(), false);
  x.down = false; delete x.items.a; await x.sync.run(); await y.sync.run();
  both(x, y, { a: "one", b: "offline" }); assert.equal(JSON.parse(x.disk).a.note, "one");
});

test("sync: with two tabs open, a slow answer does not put an older note back over a newer one", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("one") }, {});
  y.write("a", "two"); await y.sync.run();
  let slow = null;                                                                       // this tab's answer is made now and arrives after the other tab's
  const late = N.create({ load: () => x.store, save: (t) => { x.store = t; }, notes: () => x.items, saved: () => {}, typing: () => null, now: () => net.clock.now + ++tick, changed: () => {}, told: () => {},
    post: async (id, body) => { const r = await net.post(id, body); if (!slow) { slow = true; y.write("a", "three"); await y.sync.run(); await x.sync.run(); assert.equal(x.items.a.note, "three"); } return r; } });
  await late.run(); await x.sync.run(); await y.sync.run();
  both(x, y, { a: "three" });
});

test("sync: more notes than fit one request", async () => {
  const many = {}; for (let i = 0; i < 90; i++) many["k" + i] = note("n" + i);
  const net = online(), [x, y] = await pair(net, many, {});
  assert.equal(Object.keys(y.items).length, 90); assert.deepEqual(x.texts(), y.texts());
  assert.ok(net.asked.every((q) => !q.body.changes || q.body.changes.length <= LIMITS.changes));
});

test("sync: deleting the online copy leaves every device its notes and does not come back", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("one") }, {}), secret = x.sync.secret();
  await x.sync.erase(); await y.sync.run(); await y.sync.run();
  both(x, y, { a: "one" });
  assert.deepEqual(y.told, [["erased", ""]]); assert.equal(y.sync.on(), false);
  assert.equal(net.rows("SELECT * FROM items").length, 0);
  assert.equal(await device(net, {}).sync.connect(secret), "none");
});

test("sync: a copy deleted after a year unused is made again by a device that still has the notes; one put back in time catches up", async () => {
  const net = online(), [x, y] = await pair(net, { a: note("one") }, {}), secret = x.sync.secret();
  await worker.scheduled(null, net.env, null, T0 + 364 * DAY); assert.equal(net.rows("SELECT * FROM books").length, 1);
  await worker.scheduled(null, net.env, null, T0 + 367 * DAY); assert.equal(net.rows("SELECT * FROM books").length + net.rows("SELECT * FROM items").length, 0);
  assert.equal(await device(net, {}).sync.connect(secret), "none");
  await x.sync.run(); y.write("b", "two"); await y.sync.run(); await x.sync.run();
  both(x, y, { a: "one", b: "two" });
  net.env.DB.sql.exec("UPDATE books SET rev = 1; DELETE FROM items WHERE rev > 1");
  await x.sync.run(); await y.sync.run(); await x.sync.run();
  both(x, y, { a: "one", b: "two" });
});

test("privacy: nothing is sent before it is turned on, and the service never gets a note, an ad code, a name or a key", async () => {
  const net = online(), quiet = device(net, { "1A151_1008:9": note("secret text") });
  await quiet.sync.run(); assert.equal(net.asked.length, 0); assert.equal(quiet.store, null);
  quiet.sync.start(); quiet.sync.setName("Dina"); await quiet.sync.run();
  const id = await quiet.sync.share("Dina's list", null); await quiet.sync.run();
  const links = await quiet.sync.links(id), wire = JSON.stringify(net.asked) + JSON.stringify(net.rows("SELECT * FROM books")) + JSON.stringify(net.rows("SELECT * FROM items"));
  for (const s of ["secret text", "1A151", "Dina", "Ridge", "732", quiet.sync.secret(), links.edit.slice(7), links.read.slice(7)]) assert.ok(!wire.includes(s), s);
  const ring = await N.keyring("o", quiet.sync.secret()), long = await N.seal(ring, "n:a", note("a much longer note than the other one")), short = await N.seal(ring, "n:b", note("ok"));
  assert.equal(long.d.length, short.d.length);                                         // a note's length does not show
});

test("links: only whole, well-formed links are read; the owner's key of a shared list is never a link", () => {
  const s = "AbCdEfGhIjKlMnOpQrSt_-";
  assert.deepEqual(N.readLink("#notes=o" + s), { kind: "notes", level: "o", secret: s });
  assert.deepEqual(N.readLink("#list=r" + s), { kind: "list", level: "r", secret: s });
  for (const bad of ["", "#nocount", "#notes=e" + s, "#list=o" + s, "#notes=o" + s + "x", "#notes=o" + s.slice(1), "x#notes=o" + s]) assert.equal(N.readLink(bad), null, bad);
});

async function shared(net, keys, mine) {
  const owner = device(net, mine || { a: note("too small"), b: note("private thought") });
  owner.sync.setName("Dina"); const id = await owner.sync.share("Dina's list", keys === undefined ? ["a"] : keys); await owner.sync.run();
  return { owner, id, links: await owner.sync.links(id) };
}
const open = async (net, link, name, notes) => { const d = device(net, notes), l = N.readLink(link); if (name) d.sync.setName(name); d.joined = await d.sync.join(l.level, l.secret); await d.sync.run(); return d; };
const seen = (d) => d.sync.others().map((w) => [w.by, Object.fromEntries(Object.entries(w.items).map(([k, e]) => [k, e.note]))]);

test("sharing: the other person sees only what was chosen, keeps their own notes private, and can add to it", async () => {
  const net = online(), { owner, id, links } = await shared(net), friend = await open(net, links.edit, "Moshe", { a: note("my own view"), z: note("private too") });
  assert.deepEqual(seen(friend), [["Dina", { a: "too small" }]]);
  assert.deepEqual(friend.texts(), { a: "my own view", z: "private too" });
  await owner.sync.run(); assert.deepEqual(seen(owner), []);
  friend.sync.pick(id, "a", true); await friend.sync.run(); await owner.sync.run();
  assert.deepEqual(seen(owner), [["Moshe", { a: "my own view" }]]);
  owner.write("a", "ok, maybe"); await owner.sync.run(); await friend.sync.run();
  assert.deepEqual(seen(friend), [["Dina", { a: "ok, maybe" }]]);
  owner.sync.pick(id, "a", false); await owner.sync.run(); await friend.sync.run();
  assert.deepEqual(seen(friend), []);
  assert.deepEqual(friend.sync.lists().map((l) => [l.title, l.level]), [["Dina's list", "e"]]);
});

test("sharing: 'all my notes' takes in later ones and drops deleted ones", async () => {
  const net = online(), { owner, links } = await shared(net, null), friend = await open(net, links.read);
  owner.write("c", "new"); owner.remove("b"); await owner.sync.run(); await friend.sync.run();
  assert.deepEqual(seen(friend), [["Dina", { a: "too small", c: "new" }]]);
});

test("sharing: a read-only link cannot write or delete, and a link that may add cannot delete the list", async () => {
  const net = online(), { id, links } = await shared(net);
  const reader = await N.keyring("r", links.read.slice(7)), editor = await N.keyring("e", links.edit.slice(7));
  assert.equal(reader.token, undefined); assert.equal(editor.erase, undefined); assert.equal(reader.id, id); assert.equal(editor.id, id);
  const change = await N.seal(reader, "w:x|a", note("forged"));
  for (const token of [undefined, "", "guess", reader.read]) assert.equal((await net.post(id, { since: 0, token, changes: [Object.assign({ base: 0 }, change)] })).status, 403);
  for (const erase of ["guess", editor.token, editor.edit]) assert.equal((await net.post(id, { erase })).status, 403);
  const watcher = await open(net, links.read, null, { a: note("x") });
  watcher.sync.pick(id, "a", true); await watcher.sync.run(); assert.equal(watcher.sync.status(), "ok");
  assert.equal(net.rows("SELECT * FROM items").length, 2);                              // the title and Dina's one note
});

test("sharing: stopping it takes the list from everyone; leaving takes one's own notes off it", async () => {
  const net = online(), { owner, id, links } = await shared(net), friend = await open(net, links.edit, "Moshe", { q: note("hi") });
  friend.sync.pick(id, "q", true); await friend.sync.run(); await owner.sync.run(); assert.equal(seen(owner).length, 1);
  await friend.sync.leave(id); await owner.sync.run(); assert.deepEqual(seen(owner), []); assert.equal(friend.sync.lists().length, 0);
  assert.deepEqual(friend.texts(), { q: "hi" });
  const back = await open(net, links.edit, "Rina"); await owner.sync.stop(id); await back.sync.run();
  assert.deepEqual(back.told, [["ended", "Dina's list"]]); assert.deepEqual(seen(back), []);
  assert.equal((await open(net, links.edit, "Late")).joined.state, "none");
});

test("sharing: a shared list is on the visitor's other devices too, and they write on it as the same person", async () => {
  const net = online(), { owner, id, links } = await shared(net), friend = await open(net, links.edit, "Moshe");
  owner.sync.start(); await owner.sync.run();
  const phone = device(net, {}); await phone.sync.connect(owner.sync.secret()); await phone.sync.run();
  assert.deepEqual(phone.sync.lists().map((l) => [l.title, l.level, l.mine]), [["Dina's list", "o", 1]]);
  assert.deepEqual(seen(phone), []);
  phone.write("a", "from the phone"); await phone.sync.run(); await friend.sync.run();
  assert.deepEqual(seen(friend), [["Dina", { a: "from the phone" }]]);
  await phone.sync.stop(id); await phone.sync.run(); await owner.sync.run(); assert.equal(owner.sync.lists().length, 0);
});

test("sharing: only the shapes the page writes get through from others", async () => {
  const net = online(), { id, links } = await shared(net), ring = await N.keyring("e", links.edit.slice(7));
  const bad = [["w:evil|a", { note: { x: 1 }, star: "yes", by: ["<b>"], seen: { location: { y: 1 }, phones: ["javascript:alert(1)", "732-555-0199"] } }], ["__proto__", { note: "p" }], ["w:evil|__proto__", { note: "p" }]];
  for (const [name, e] of bad) assert.equal((await net.post(id, { since: 0, token: ring.token, changes: [Object.assign({ base: 0 }, await N.seal(ring, name, e))] })).status, 200);
  const d = await open(net, links.read), evil = d.sync.others().find((w) => w.by === "Someone");
  assert.deepEqual(evil.items, { a: { note: "", star: false, t: 0, seen: { phones: ["732-555-0199"] }, by: "" } });
});

test("sync: how an ad asks to be reached goes along, so a gone 'Text only' ad gets no call link on the other device", async () => {
  const net = online(), a = device(net), b = device(net);
  a.items.k = Object.assign(note("small"), { seen: { location: "Ridge", phones: ["732-555-0101", "732-555-0102"], contact: "Text only", contactFor: "732-555-0102", texts: ["732-555-0102", "<b>"], list: "x" } });
  a.sync.start(); await a.sync.run(); await b.sync.connect(a.sync.secret()); await b.sync.run();
  assert.deepEqual(b.items.k.seen, { location: "Ridge", list: "x", contact: "Text only", contactFor: "732-555-0102", phones: ["732-555-0101", "732-555-0102"], texts: ["732-555-0102"] });
  assert.equal(S.seenContact(b.items.k.seen).noCall, true);
});

test("sync: a note that moved to its ad's right code does not come back under the old one", async () => {
  const net = online(), a = device(net, { "1A1_1:52": note("small") }), x = { id: "1A1_1:5", id_was: ["1A1_1:52"], location: "Ridge", phones: ["732-555-0101"] };
  a.sync.start(); await a.sync.run();
  const store = { v: 1, items: a.items };
  assert.equal(S.markNotes(store, [x], "", a.sync.forget), true);
  await a.sync.run(); await a.sync.run();
  assert.deepEqual(a.texts(), { "1A1_1:5": "small" });
});

test("sharing: others' notes are put on this week's listings, and the rest go under 'No longer listed'", () => {
  const x = { id: "1A151_1008:9", location: "Ridge", phones: ["732-555-0101"] }, other = Object.assign({}, x, { phones: ["848-555-0000"], location: "Elsewhere" });
  const w = () => [{ title: "L", by: "Dina", items: { "1A151_1008:9": note("small"), "2B_1:1": note("gone") } }];
  let gone = S.markOthers(w(), [x]);
  assert.deepEqual(x._others, [{ by: "Dina", title: "L", note: "small", star: false }]); assert.deepEqual(gone.map((g) => [g.by, g.note]), [["Dina", "gone"]]);
  gone = S.markOthers(w(), [other]); assert.deepEqual(other._others, []); assert.equal(gone.length, 2);          // the code came back on another ad
});

test("service: refuses other sites, odd requests and too much", async () => {
  const net = online(), id = "A".repeat(22), k = "B".repeat(22);
  for (const origin of ["https://evil.example", "null", ""]) { const r = await net.raw(id, { since: 0 }, { headers: { Origin: origin } }); assert.equal(r.status, 403); assert.equal(r.headers.get("Access-Control-Allow-Origin"), null); }
  assert.equal((await net.raw(id, undefined, { method: "GET", body: undefined })).status, 405);
  for (const bad of ["{", "[]", "null", {}, { since: -1 }, { since: 0, changes: [{ k: "x", base: 0, d: "a" }] }, { since: 0, changes: [{ k, base: 0, d: "<b>" }] }, { since: 0, changes: [{ k, base: 0, d: "a" }, { k, base: 0, d: "a" }] },
                     { since: 0, changes: [{ k, base: 0, d: "a".repeat(LIMITS.note + 1) }] }, { since: 0, create: "x", token: "t" }]) assert.equal((await net.post(id, bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  assert.equal((await net.post(id, "x".repeat(LIMITS.body + 1))).status, 413);
  assert.equal((await net.post("short", { since: 0 })).status, 404); assert.equal((await net.post(id, { since: 0 })).status, 404);
  const busy = online({ LIMIT: { limit: async () => ({ success: false }) } }); assert.equal((await busy.post(id, { since: 0 })).status, 429);
  const broken = online({ DB: { prepare: () => { throw new Error("quota"); } } }); assert.equal((await broken.post(id, { since: 0 })).status, 503);
});

// ---- signing in ----
const codeIn = (net) => /\b(\d{6})\b/.exec(net.mails.at(-1).text)[1];
const acct = (net, body) => net.post("account", body);
async function signIn(net, email, news) { assert.equal((await acct(net, { do: "send", email })).status, 200); const r = await acct(net, { do: "check", email, code: codeIn(net), news }); assert.equal(r.status, 200); return r.body; }

test("sign-in: a code by email opens the same notes on another computer", async () => {
  const net = online(), work = device(net, { a: note("from work") }), one = await signIn(net, " Dina@Example.com ");
  assert.equal(one.email, "dina@example.com"); assert.equal(one.secret, null); assert.equal(net.mails[0].to, "dina@example.com");
  assert.equal((await acct(net, { do: "keep", session: one.session, secret: work.sync.start() })).body.secret, work.sync.secret()); await work.sync.run();
  const two = await signIn(net, "dina@example.com"), home = device(net, {});
  await home.sync.connect(two.secret); await home.sync.run(); assert.deepEqual(home.texts(), { a: "from work" });
  assert.equal((await acct(net, { do: "keep", session: two.session, secret: "Z".repeat(22) })).body.secret, work.sync.secret(), "the first key stays");
  const kept = JSON.stringify(net.rows("SELECT * FROM accounts")) + JSON.stringify(net.rows("SELECT * FROM sessions")) + JSON.stringify(net.rows("SELECT * FROM codes"));
  for (const s of [work.sync.secret(), one.session, two.session]) assert.ok(!kept.includes(s));
});

test("sign-in: a code works once, for ten minutes, for five tries, and only for its own address", async () => {
  const net = online(), email = "a@b.co";
  await acct(net, { do: "send", email }); const code = codeIn(net), wrong = code === "000000" ? "000001" : "000000";
  assert.equal((await acct(net, { do: "check", email: "c@d.co", code })).status, 403);
  for (let i = 0; i < 5; i++) assert.equal((await acct(net, { do: "check", email, code: wrong })).body.error, "code");
  assert.equal((await acct(net, { do: "check", email, code })).body.error, "old");
  await acct(net, { do: "send", email }); const late = codeIn(net); net.clock.now += 11 * 60000;
  assert.equal((await acct(net, { do: "check", email, code: late })).body.error, "old");
  await acct(net, { do: "send", email }); const good = codeIn(net);
  const twice = await Promise.all([1, 2].map(() => acct(net, { do: "check", email, code: good })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 403]);
  assert.equal((await acct(net, { do: "send", email })).status, 429); net.clock.now += 3600000; assert.equal((await acct(net, { do: "send", email })).status, 200);
});

test("sign-in: a daily limit on emails; bad addresses and a failing email service are said; off until it is set up", async () => {
  const net = online({ MAILS_PER_DAY: "2" });
  for (const bad of ["", "x", "a@b", "a b@c.co", "a@b.co, d@e.co", "<a@b.co>", "a@b.co\nBcc: x@y.co", null]) assert.equal((await acct(net, { do: "send", email: bad })).body.error, "email", String(bad));
  assert.deepEqual([(await acct(net, { do: "send", email: "1@b.co" })).status, (await acct(net, { do: "send", email: "2@b.co" })).status, (await acct(net, { do: "send", email: "3@b.co" })).status], [200, 200, 429]);
  assert.equal((await acct(online({ EMAIL: { send: async () => { throw new Error("down"); } } }), { do: "send", email: "a@b.co" })).status, 502);
  for (const off of [{ ACCOUNT_KEY: "" }, { MAIL_FROM: "" }, { EMAIL: null }]) assert.equal((await acct(online(off), { do: "send", email: "a@b.co" })).status, 501);
});

test("sign-in: other emails need their own yes; signing out and deleting the account take effect", async () => {
  const net = online(), a = await signIn(net, "a@b.co");
  assert.equal(a.news, false); assert.equal((await acct(net, { do: "me", session: a.session })).body.news, false);
  const b = await signIn(net, "a@b.co", true); assert.equal(b.news, true);
  net.clock.now += 3600000; assert.equal((await signIn(net, "a@b.co", false)).news, true, "signing in again without the tick does not take the yes back");
  assert.equal((await acct(net, { do: "news", session: b.session, news: false })).body.news, false);
  await acct(net, { do: "out", session: a.session }); assert.equal((await acct(net, { do: "me", session: a.session })).status, 401);
  assert.equal((await acct(net, { do: "me", session: b.session })).status, 200);
  await acct(net, { do: "forget", session: b.session }); assert.equal((await acct(net, { do: "me", session: b.session })).status, 401);
  assert.equal(["accounts", "sessions", "codes"].reduce((n, t) => n + net.rows("SELECT * FROM " + t).length, 0), 0);
});

test("page: syncing is offered on the public site only, or with everything on one's own computer", () => {
  assert.ok(S.syncsHere("lakewoodnjrentals.com", "https://notes.x.com")); assert.ok(S.syncsHere("127.0.0.1", "http://127.0.0.1:8790"));
  for (const [h, u] of [["claude.ai", "https://notes.x.com"], ["127.0.0.1", "https://notes.x.com"], ["lakewoodnjrentals.com", ""], ["lakewoodnjrentals.com", undefined], ["lakewoodnjrentals.com", "http://127.0.0.1:1"]]) assert.ok(!S.syncsHere(h, u), h + " " + u);
});

test("qr: the picture of a link is the one Apple's reader decoded (2026-12-24)", () => {
  const h = require("node:crypto").createHash("sha256").update(N.qr("https://lakewoodnjrentals.com/#notes=oAbCdEfGhIjKlMnOpQrStUv").map((r) => r.map(Number).join("")).join("\n")).digest("hex");
  assert.equal(h.slice(0, 16), "25976aad67c93b07"); assert.equal(N.qr("x".repeat(85)), null);
});
