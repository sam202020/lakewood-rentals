// The notes service: keeps locked copies of visitors' notes so they can be opened on another device or shared by link.
// It cannot read them. The browser locks every note with a key that is only in the visitor's link (site/notes-sync.js).
//
// One address, POST /v1/<book id>, one JSON body:
//   {since, token?, changes?: [{k, base, d}], create?: <hash of the erase token>}   read what is new, and write
//   {erase: <erase token>}                                                          delete the whole copy
// Signing in by email (optional) is POST /v1/account: see accounts.mjs.
// A change is taken only if the note is still at revision `base`; otherwise the browser gets the newer one and combines them.

import { account, sha256, tidyAccounts } from "./accounts.mjs";

export const LIMITS = { changes: 25, note: 16384, items: 2000, bytes: 2000000, body: 450000, newPerDay: 2000, keepDays: 365 };
const ID = /^[A-Za-z0-9_-]{22}$/, HASH = /^[0-9a-f]{64}$/, SEALED = /^[A-Za-z0-9_-]+$/;
const day = (ms) => Math.floor(ms / 86400000);
const whole = (n) => Number.isInteger(n) && n >= 0;

function originOf(request, env) {
  const origin = request.headers.get("Origin") || "";
  return String(env.ORIGINS || "").split(/[\s,]+/).filter(Boolean).includes(origin) ? origin : null;
}

function valid(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return false;
  if (b.erase !== undefined) return typeof b.erase === "string" && b.erase.length <= 100;
  if (!whole(b.since)) return false;
  if (b.token !== undefined && (typeof b.token !== "string" || b.token.length > 100)) return false;
  if (b.create !== undefined && !(typeof b.create === "string" && HASH.test(b.create) && b.token)) return false;
  if (b.changes === undefined) return true;
  const seen = new Set();
  return Array.isArray(b.changes) && b.changes.length <= LIMITS.changes && b.changes.every((c) => {
    if (!c || !ID.test(c.k) || seen.has(c.k) || !whole(c.base) || typeof c.d !== "string" || c.d.length > LIMITS.note || !SEALED.test(c.d)) return false;
    seen.add(c.k);
    return true;
  });
}

async function answer(id, b, env, today) {
  const db = env.DB;
  let book = await db.prepare("SELECT write, erase, rev, gone, used FROM books WHERE id = ?").bind(id).first();
  if (b.erase !== undefined) {
    if (!book) return [404, { error: "none" }];
    if (book.gone) return [200, { erased: true }];
    if (book.erase !== (await sha256(b.erase))) return [403, { error: "not allowed" }];
    await db.batch([
      db.prepare("UPDATE books SET gone = 1, used = ? WHERE id = ?").bind(today, id),
      db.prepare("DELETE FROM items WHERE book = ?").bind(id)
    ]);
    return [200, { erased: true }];
  }
  if (!book && b.create) {
    const made = await db.prepare("SELECT COUNT(*) AS n FROM books WHERE made = ?").bind(today).first();
    if (made.n >= LIMITS.newPerDay) return [429, { error: "busy" }];
    await db.prepare("INSERT OR IGNORE INTO books (id, write, erase, made, used) VALUES (?, ?, ?, ?, ?)")
      .bind(id, await sha256(b.token), b.create, today, today).run();
    book = await db.prepare("SELECT write, erase, rev, gone, used FROM books WHERE id = ?").bind(id).first();
  }
  if (!book) return [404, { error: "none" }];
  if (book.gone) return [410, { error: "deleted" }];

  const changes = b.changes || [], steps = [];
  if (changes.length) {
    if (!b.token || book.write !== (await sha256(b.token))) return [403, { error: "not allowed" }];
    const size = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(d)), 0) AS bytes FROM items WHERE book = ?").bind(id).first();
    if (size.n + changes.length > LIMITS.items || size.bytes + changes.reduce((n, c) => n + c.d.length, 0) > LIMITS.bytes) return [413, { error: "full" }];
    steps.push(db.prepare("UPDATE books SET rev = rev + 1, used = ? WHERE id = ? AND gone = 0").bind(today, id));
    for (const c of changes) {
      steps.push(db.prepare(
        "INSERT INTO items (book, k, rev, d) SELECT id, ?, rev, ? FROM books WHERE id = ? AND gone = 0 " +
        "ON CONFLICT (book, k) DO UPDATE SET rev = excluded.rev, d = excluded.d WHERE items.rev = ?").bind(c.k, c.d, id, c.base));
    }
  } else if (book.used !== today) {
    steps.push(db.prepare("UPDATE books SET used = ? WHERE id = ?").bind(today, id));
  }
  // one transaction, so the revision and the notes that are read belong together
  steps.push(db.prepare("SELECT rev, gone FROM books WHERE id = ?").bind(id));
  steps.push(db.prepare("SELECT k, rev AS r, d FROM items WHERE book = ? AND rev > ? ORDER BY rev").bind(id, b.since));
  const done = await db.batch(steps), now = done[done.length - 2].results[0];
  if (!now) return [404, { error: "none" }];
  if (now.gone) return [410, { error: "deleted" }];
  const took = changes.filter((c, i) => done[i + 1].meta.changes > 0).map((c) => c.k);
  const mine = new Set(took);                             // the browser has just sent these: no need to send them back
  return [200, { rev: now.rev, took, items: done[done.length - 1].results.filter((x) => !mine.has(x.k)) }];
}

export default {
  async fetch(request, env, ctx, now = Date.now()) {
    const origin = originOf(request, env);
    const reply = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin",
                         ...(origin ? { "Access-Control-Allow-Origin": origin } : {}) } });
    const id = (/^\/v1\/([^/]+)$/.exec(new URL(request.url).pathname) || [])[1];
    if (!origin) return reply(403, { error: "not allowed" });
    if (request.method !== "POST") return reply(405, { error: "POST only" });
    if (id !== "account" && !ID.test(id || "")) return reply(404, { error: "none" });
    if (env.LIMIT) {                                      // by internet address, which is not stored
      const { success } = await env.LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "none" });
      if (!success) return reply(429, { error: "busy" });
    }
    if (Number(request.headers.get("Content-Length") || 0) > LIMITS.body) return reply(413, { error: "too big" });
    const text = await request.text();
    if (text.length > LIMITS.body) return reply(413, { error: "too big" });
    let body = null;
    try { body = JSON.parse(text); } catch (e) { /* not JSON: refused below */ }
    if (id !== "account" && !valid(body)) return reply(400, { error: "bad request" });
    try {
      if (id === "account") return reply(...(await account(body, env, now)));
      return reply(...(await answer(id, body, env, day(now))));
    } catch (e) {
      return reply(503, { error: "try later" });          // the day's free allowance is used up, or the database is down
    }
  },

  // once a day: copies nobody has opened for a year are deleted
  async scheduled(event, env, ctx, now = Date.now()) {
    const before = day(now) - LIMITS.keepDays;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM items WHERE book IN (SELECT id FROM books WHERE used < ?)").bind(before),
      env.DB.prepare("DELETE FROM books WHERE used < ?").bind(before),
      ...tidyAccounts(env.DB, day(now), now)
    ]);
  }
};
