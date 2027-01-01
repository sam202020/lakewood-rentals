// Signing in with an email address: optional, and only so a visitor can reach their own notes from any computer.
// Everything else (syncing and sharing by link) works without it.
//
// A signed-in visitor's link key is kept here, locked with ACCOUNT_KEY (a secret of the service). So, unlike a link on its own,
// whoever runs the service could open a signed-in visitor's notes; the page says so before they sign in.
//
// POST /v1/account, one JSON body:
//   {do: "send", email}                    email a 6-digit code
//   {do: "check", email, code, news}       sign in: {session, email, news, secret}
//   {do: "me", session}                    who is signed in
//   {do: "keep", session, secret}          keep the link key with the account (the first one stays); null forgets it
//   {do: "news", session, news}            the separate yes or no to other emails
//   {do: "out", session}                   sign this device out
//   {do: "forget", session}                delete the account

export const MAIL = { minutes: 10, tries: 5, perHour: 3, perDay: 8, sessionDays: 180 };
const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/, SECRET = /^[A-Za-z0-9_-]{22}$/;
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sha256(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export const canSignIn = (env) => !!(env.ACCOUNT_KEY && env.MAIL_FROM && (env.EMAIL || env.RESEND_KEY));

async function lockKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("lock " + env.ACCOUNT_KEY));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function lock(env, email, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), aad = new TextEncoder().encode(email);
  const d = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, await lockKey(env), new TextEncoder().encode(secret));
  return b64(iv) + "." + b64(new Uint8Array(d));
}
async function unlock(env, email, locked) {
  if (!locked) return null;
  const [iv, d] = locked.split(".").map(unb64), aad = new TextEncoder().encode(email);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, await lockKey(env), d));
}

function sixDigits() {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4294000000);            // so that every code is equally likely
  return String(n[0] % 1000000).padStart(6, "0");
}

async function mail(env, to, code) {
  const subject = code + " is your code for Lakewood NJ Area Rentals";
  const text = "Your sign-in code is " + code + "\n\nType it on lakewoodnjrentals.com within " + MAIL.minutes + " minutes to open your saved notes.\n\n" +
    "If you did not ask for this, ignore this email. Do not give the code to anyone.\n";
  if (env.EMAIL) { await env.EMAIL.send({ to, from: env.MAIL_FROM, subject, text }); return; }      // Cloudflare Email Service (paid plan)
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + env.RESEND_KEY, "Content-Type": "application/json" },
                                                           body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text }) });
  if (!r.ok) throw new Error("the email service answered " + r.status);
}

export async function account(b, env, now) {
  if (!canSignIn(env)) return [501, { error: "off" }];
  const db = env.DB, today = Math.floor(now / 86400000), hour = Math.floor(now / 3600000);
  if (!b || typeof b !== "object") return [400, { error: "bad request" }];

  if (b.do === "send" || b.do === "check") {
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (email.length > 254 || !EMAIL.test(email)) return [400, { error: "email" }];
    const hash = (code) => sha256([env.ACCOUNT_KEY, email, code].join("\n"));

    if (b.do === "send") {
      const old = await db.prepare("SELECT hour, inhour, day, inday FROM codes WHERE email = ?").bind(email).first();
      const inhour = old && old.hour === hour ? old.inhour + 1 : 1, inday = old && old.day === today ? old.inday + 1 : 1;
      if (inhour > MAIL.perHour || inday > MAIL.perDay) return [429, { error: "often" }];
      const all = await db.prepare("INSERT INTO mails (day, n) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1 RETURNING n").bind(today).first();
      if (all.n > Number(env.MAILS_PER_DAY || 90)) return [429, { error: "busy" }];
      const code = sixDigits();
      await db.prepare("INSERT INTO codes (email, hash, until, tries, hour, inhour, day, inday) VALUES (?, ?, ?, 0, ?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET " +
        "hash = excluded.hash, until = excluded.until, tries = 0, hour = excluded.hour, inhour = excluded.inhour, day = excluded.day, inday = excluded.inday")
        .bind(email, await hash(code), now + MAIL.minutes * 60000, hour, inhour, today, inday).run();
      try { await mail(env, email, code); } catch (e) { return [502, { error: "mail" }]; }
      return [200, { sent: true }];
    }

    // the try is counted before the code is looked at, so guesses sent at the same moment cannot get past the limit
    const want = await db.prepare("UPDATE codes SET tries = tries + 1 WHERE email = ? AND until > ? AND tries < ? RETURNING hash").bind(email, now, MAIL.tries).first();
    if (!want || typeof b.code !== "string" || want.hash !== (await hash(b.code.replace(/\D/g, "")))) return [403, { error: want ? "code" : "old" }];
    const used = await db.prepare("UPDATE codes SET until = 0 WHERE email = ? AND hash = ? AND until > 0").bind(email, want.hash).run();
    if (!used.meta.changes) return [403, { error: "old" }];                        // a code works once
    const session = b64(crypto.getRandomValues(new Uint8Array(32))), news = b.news === true ? 1 : 0;
    await db.batch([
      db.prepare("INSERT INTO accounts (email, made, used, news, news_day) VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET used = excluded.used, " +
        "news_day = CASE WHEN excluded.news > accounts.news THEN excluded.news_day ELSE accounts.news_day END, news = MAX(accounts.news, excluded.news)")
        .bind(email, today, today, news, news ? today : null),
      db.prepare("INSERT INTO sessions (hash, email, until) VALUES (?, ?, ?)").bind(await sha256(session), email, today + MAIL.sessionDays)
    ]);
    const a = await db.prepare("SELECT news, secret FROM accounts WHERE email = ?").bind(email).first();
    return [200, { session, email, news: !!a.news, secret: await unlock(env, email, a.secret) }];
  }

  if (typeof b.session !== "string" || b.session.length > 60) return [400, { error: "bad request" }];
  const session = await sha256(b.session);
  const a = await db.prepare("SELECT a.email, a.news, a.secret, a.used FROM sessions s JOIN accounts a ON a.email = s.email WHERE s.hash = ? AND s.until > ?").bind(session, today).first();
  if (!a) return [401, { error: "signed out" }];
  if (b.do === "me") {
    if (a.used !== today) {
      await db.batch([db.prepare("UPDATE accounts SET used = ? WHERE email = ?").bind(today, a.email),
                      db.prepare("UPDATE sessions SET until = ? WHERE hash = ?").bind(today + MAIL.sessionDays, session)]);
    }
    return [200, { email: a.email, news: !!a.news, secret: await unlock(env, a.email, a.secret) }];
  }
  if (b.do === "keep") {
    if (b.secret === null) { await db.prepare("UPDATE accounts SET secret = NULL WHERE email = ?").bind(a.email).run(); return [200, { secret: null }]; }
    if (typeof b.secret !== "string" || !SECRET.test(b.secret)) return [400, { error: "bad request" }];
    await db.prepare("UPDATE accounts SET secret = ? WHERE email = ? AND secret IS NULL").bind(await lock(env, a.email, b.secret), a.email).run();
    const kept = await db.prepare("SELECT secret FROM accounts WHERE email = ?").bind(a.email).first();
    return [200, { secret: await unlock(env, a.email, kept.secret) }];
  }
  if (b.do === "news") {
    await db.prepare("UPDATE accounts SET news = ?, news_day = ? WHERE email = ?").bind(b.news === true ? 1 : 0, today, a.email).run();
    return [200, { news: b.news === true }];
  }
  if (b.do === "out") { await db.prepare("DELETE FROM sessions WHERE hash = ?").bind(session).run(); return [200, { out: true }]; }
  if (b.do === "forget") {
    await db.batch(["accounts", "sessions", "codes"].map((t) => db.prepare("DELETE FROM " + t + " WHERE email = ?").bind(a.email)));
    return [200, { forgotten: true }];
  }
  return [400, { error: "bad request" }];
}

export function tidyAccounts(db, today, now) {
  return [
    db.prepare("DELETE FROM accounts WHERE used < ?").bind(today - 365),
    db.prepare("DELETE FROM sessions WHERE until < ? OR email NOT IN (SELECT email FROM accounts)").bind(today),
    db.prepare("DELETE FROM codes WHERE until < ? AND day < ?").bind(now, today),
    db.prepare("DELETE FROM mails WHERE day < ?").bind(today)
  ];
}
