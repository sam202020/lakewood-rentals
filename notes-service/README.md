# The notes service

Keeps locked copies of visitors' stars and notes, so they can be opened on another device, shared by link, or (optional) reached by
signing in with an email address. A Cloudflare Worker (`worker.mjs`, `accounts.mjs`) with a D1 database (`schema.sql`).
The page's side is `site/notes-sync.js`. **On when `data/notes.json` names the service.**
All steps below are done: 1 to 5 on 2026-12-24, 6 to 8 (email sign-in) on 2026-12-27.

## What it holds

| | Private or shared link only | Signed in as well |
|---|---|---|
| Notes | locked in the browser; the service cannot read them | the same |
| The key | only in the visitor's link | also kept here, locked with `ACCOUNT_KEY`: whoever runs the service could open the notes |
| Who | nothing | email address, day made, day last used, and the yes or no to other emails |

Not stored: internet addresses, names, ad codes. Copies and accounts unused for a year are deleted (daily job); D1 can restore the last 7 days
(free plan). Emails other than the sign-in code may only go to people who ticked that box (`news = 1`).

## Try it on this computer

    node notes-service/local.mjs 8790 http://127.0.0.1:8781

It uses the same code and tables on Node's own SQLite, and prints sign-in emails instead of sending them. Build a page with
`"service": "http://127.0.0.1:8790"` into a scratch folder and serve it on port 8781.

## Put it online (once)

Run these in this folder (versions after 4.172.1 need Node 22.19 or newer). The owner signs in and types the secrets; they never go in a file here.

1. `npx wrangler@4.172.1 login`
2. `npx wrangler@4.172.1 d1 create lakewood-notes`, and put the `database_id` it prints in `wrangler.toml`.
3. `npx wrangler@4.172.1 d1 execute lakewood-notes --remote --file schema.sql`
4. `npx wrangler@4.172.1 deploy` (makes `notes.lakewoodnjrentals.com`; the site itself stays on GitHub Pages).
5. Set `"service": "https://notes.lakewoodnjrentals.com"` in `data/notes.json`, build, try it on real phones, then publish.

Email sign-in (done 2026-12-27, with Resend):

6. An email service, with the domain verified there (it gives DNS records to add at Cloudflare). Either Resend (free: 100 emails a day) and
   `npx wrangler@4.172.1 secret put RESEND_KEY`; or Cloudflare Email Service (needs the $5 a month Workers plan) by adding
   `[[send_email]]` with `name = "EMAIL"` to `wrangler.toml`.
7. `npx wrangler@4.172.1 secret put ACCOUNT_KEY`: a long random text (`openssl rand -base64 32`). Keep a copy in a password manager. If it is lost or
   changed, signing in no longer opens saved notes; private links still do.
8. `npx wrangler@4.172.1 deploy`, then `"signin": true` in `data/notes.json`, build and publish.

People who said yes to other emails:
`npx wrangler@4.172.1 d1 execute lakewood-notes --remote --command "SELECT email FROM accounts WHERE news = 1"`. Such emails need a way to unsubscribe
and a postal address in them (US CAN-SPAM law).

To switch it all off: empty `service` in `data/notes.json` and build. Notes stay on every device.
