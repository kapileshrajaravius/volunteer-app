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
      disconnected_at TEXT                   -- set when the saved login stops working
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
  return db;
}
