-- One row per online copy ("book"): a visitor's own notes, or a shared list. Nothing here says whose it is.
CREATE TABLE IF NOT EXISTS books (
  id    TEXT PRIMARY KEY,            -- worked out from the link's key by the browser; says nothing about the key
  write TEXT NOT NULL,               -- SHA-256 of the token that may change notes
  erase TEXT NOT NULL,               -- SHA-256 of the token that may delete the whole copy
  rev   INTEGER NOT NULL DEFAULT 0,  -- goes up by one with every change
  gone  INTEGER NOT NULL DEFAULT 0,  -- 1 = deleted by its owner: the other devices are told, and it is not made again
  made  INTEGER NOT NULL,            -- day it was made, and day it was last used (days since 1970)
  used  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS books_used ON books (used);
CREATE INDEX IF NOT EXISTS books_made ON books (made);

-- One row per note, locked in the visitor's browser: k and d mean nothing without the link's key.
CREATE TABLE IF NOT EXISTS items (
  book TEXT NOT NULL,
  k    TEXT NOT NULL,
  rev  INTEGER NOT NULL,
  d    TEXT NOT NULL,
  PRIMARY KEY (book, k)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS items_rev ON items (book, rev);

-- Optional sign-in by email (accounts.mjs). `secret` is the visitor's link key, locked with the service's ACCOUNT_KEY.
-- `news` = 1 only where the visitor ticked the separate box for emails other than the sign-in code.
CREATE TABLE IF NOT EXISTS accounts (
  email TEXT PRIMARY KEY, made INTEGER NOT NULL, used INTEGER NOT NULL, news INTEGER NOT NULL DEFAULT 0, news_day INTEGER, secret TEXT
);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, until INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_email ON sessions (email);
CREATE TABLE IF NOT EXISTS codes (
  email TEXT PRIMARY KEY, hash TEXT NOT NULL, until INTEGER NOT NULL, tries INTEGER NOT NULL,
  hour INTEGER NOT NULL, inhour INTEGER NOT NULL, day INTEGER NOT NULL, inday INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mails (day INTEGER PRIMARY KEY, n INTEGER NOT NULL);
