// The notes service on this computer, for the tests and for trying the page: the real worker.mjs and schema.sql, with Node's
// own SQLite in place of Cloudflare's D1 (which is SQLite too). Nothing is kept after it stops.
//   node notes-service/local.mjs [port] [page address ...]
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import worker from "./worker.mjs";

export function database() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const run = (text, values) => {
    const s = sql.prepare(text);
    if (/^\s*SELECT|\bRETURNING\b/i.test(text)) return { results: s.all(...values).map((r) => ({ ...r })), meta: { changes: 0 } };
    return { results: [], meta: { changes: Number(s.run(...values).changes) } };
  };
  const statement = (text, values = []) => ({
    bind: (...v) => statement(text, v), now: () => run(text, values),
    first: async () => run(text, values).results[0] || null, all: async () => run(text, values), run: async () => run(text, values)
  });
  return {
    sql, prepare: (text) => statement(text),
    batch: async (list) => {
      sql.exec("BEGIN");
      try { const out = list.map((s) => s.now()); sql.exec("COMMIT"); return out; } catch (e) { sql.exec("ROLLBACK"); throw e; }
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 8790), env = { DB: database(), ORIGINS: process.argv.slice(3).join(" "), ACCOUNT_KEY: "local", MAIL_FROM: "local",
                                                             EMAIL: { send: async (m) => console.log("EMAIL to " + m.to + ": " + m.subject) } };
  createServer(async (req, res) => {
    const parts = [];
    for await (const p of req) parts.push(p);
    const body = Buffer.concat(parts), hasBody = !["GET", "HEAD"].includes(req.method);
    const r = await worker.fetch(new Request("http://127.0.0.1:" + port + req.url, { method: req.method, headers: req.headers, ...(hasBody ? { body } : {}) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(await r.text());
  }).listen(port, "127.0.0.1", () => console.log("notes service on http://127.0.0.1:" + port + " for " + env.ORIGINS));
}
