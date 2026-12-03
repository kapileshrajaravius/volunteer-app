// SQLite, built into Node 22.13+ (no extra install).
// Passwords are stored encrypted; session tokens are stored as hashes.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(file = process.env.DB_FILE || "./data/app.db") {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,         -- MyImpactPage username, lowercased
      password_cipher TEXT NOT NULL,         -- AES-256-GCM, see crypto.js
      password_iv TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_checked_at TEXT,
      disconnected_at TEXT,                  -- set when the saved login stops working
      tz TEXT                                -- IANA timezone, for "which day is it"
    );

    -- Per weekday alert level: how loud notifications are on each day of week.
    --   push   = re-alert every check until the shift is gone; tap -> MyImpactPage
    --   normal = one alert; tap -> opens the app
    --   none   = no phone alert (still recorded in the in-app feed)
    -- Absence of a row means the default, 'normal'.
    CREATE TABLE IF NOT EXISTS notify_schedule (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      dow INTEGER NOT NULL,                  -- 0 = Sunday .. 6 = Saturday
      level TEXT NOT NULL DEFAULT 'normal',  -- 'push' | 'normal' | 'none'
      PRIMARY KEY (user_id, dow)
    );

    -- Opportunities a push-day alert is still nagging about, until they're gone.
    CREATE TABLE IF NOT EXISTS nag (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      guid TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,      -- how many times re-alerted
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_pushed_at TEXT,
      PRIMARY KEY (user_id, guid)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- What each user saw last time, so new things can be spotted per person.
    CREATE TABLE IF NOT EXISTS seen (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      guid TEXT NOT NULL,
      name TEXT NOT NULL,
      org TEXT,
      category TEXT,
      shifts INTEGER,
      start_date TEXT,
      end_date TEXT,
      first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, guid)
    );

    -- An hours goal: a target number of hours within a date range.
    CREATE TABLE IF NOT EXISTS goals (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      target_hours REAL NOT NULL,
      from_date TEXT,                        -- YYYY-MM-DD, or null for "any time"
      to_date TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Cached activity type (flexible vs scheduled), per user+activity, so the
    -- detail page is read once rather than on every list load. Survives the
    -- rebuilds of the "seen" table.
    CREATE TABLE IF NOT EXISTS activity_meta (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      guid TEXT NOT NULL,
      flexible INTEGER,                      -- 1 flexible, 0 scheduled, null unknown
      can_sign_up INTEGER,                   -- 1 if a Sign Up button is present
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, guid)
    );

    CREATE TABLE IF NOT EXISTS push_subs (
      endpoint TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Recent alerts, shown in the app as a feed.
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      guid TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Migration for databases created before the tz column existed.
  try {
    const cols = db.prepare("PRAGMA table_info(users)").all();
    if (!cols.some((c) => c.name === "tz")) db.exec("ALTER TABLE users ADD COLUMN tz TEXT");
  } catch {
    /* fresh DBs already have it */
  }
  try {
    const cols = db.prepare("PRAGMA table_info(nag)").all();
    if (!cols.some((c) => c.name === "booked_base")) db.exec("ALTER TABLE nag ADD COLUMN booked_base INTEGER");
  } catch {
    /* ignore */
  }

  return db;
}
