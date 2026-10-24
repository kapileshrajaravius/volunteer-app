// The 5-minute checker.
//
// Each connected user is checked with THEIR OWN saved login only. One person's
// credentials are never used to read anything for anyone else. A short gap
// between users keeps the request rate to MyImpactPage gentle.

import { BIError, detailsUrl, readList, readOpportunityMeta, signIn } from "./betterimpact.js";
import { decryptSecret } from "./crypto.js";
import { describe, findChanges } from "./diff.js";
import { sendToUser } from "./push.js";

// Signed-in sessions, in memory only (never saved to disk). Reused across
// ticks so a working session avoids a fresh login every 5 minutes.
const sessions = new Map();

let running = false;
let pausedUntil = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function forgetSession(userId) {
  sessions.delete(userId);
}

export function rememberSession(userId, jar) {
  sessions.set(userId, jar);
}

// Runs a read against a user's own session, signing in again if it expired.
// `reader(jar)` returns the data, or null to mean "session no longer valid".
// Shared by the checker and the on-demand schedule/hours endpoints so one login
// is reused instead of a fresh login per request.
export async function withSession(user, reader) {
  let jar = sessions.get(user.id);
  if (jar) {
    const data = await reader(jar);
    if (data !== null) return data;
  }
  const password = decryptSecret(user.password_cipher, user.password_iv);
  jar = await signIn(user.username, password);
  sessions.set(user.id, jar);
  const data = await reader(jar);
  if (data === null) throw new BIError("UNREACHABLE");
  return data;
}

const listForUser = (user) => withSession(user, readList);

// Reads each unknown activity's detail page once to learn its true type
// (flexible vs scheduled) and caches it. Throttled, one user at a time.
const metaInFlight = new Set();
export async function populateMeta(db, user, guids) {
  if (metaInFlight.has(user.id)) return;
  metaInFlight.add(user.id);
  try {
    for (const guid of guids) {
      try {
        const meta = await withSession(user, (jar) => readOpportunityMeta(jar, guid));
        if (meta) {
          db.prepare(
            `INSERT INTO activity_meta (user_id, guid, flexible, can_sign_up, updated_at)
             VALUES (?, ?, ?, ?, datetime('now'))
             ON CONFLICT(user_id, guid) DO UPDATE SET flexible = excluded.flexible,
               can_sign_up = excluded.can_sign_up, updated_at = datetime('now')`,
          ).run(user.id, guid, meta.flexible ? 1 : 0, meta.canSignUp ? 1 : 0);
        }
      } catch {
        /* one activity failing shouldn't stop the rest */
      }
      await sleep(1500);
    }
  } finally {
    metaInFlight.delete(user.id);
  }
}

// Saves a user's new list and alerts them about anything new. Exported so the
// connect endpoint can store the first list right away (notify: false).
export async function applyList(db, userId, list, { notify = true } = {}) {
  const previous = db.prepare("SELECT guid, shifts FROM seen WHERE user_id = ?").all(userId);
  const changes = findChanges(previous, list);

  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM seen WHERE user_id = ?").run(userId);
    const insert = db.prepare(
      `INSERT INTO seen (user_id, guid, name, org, category, shifts, start_date, end_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of list) {
      insert.run(userId, r.guid, r.name, r.org, r.category, r.shifts, r.startDate, r.endDate);
    }
    db.prepare(
      "UPDATE users SET last_checked_at = datetime('now'), disconnected_at = NULL WHERE id = ?",
    ).run(userId);
    for (const c of changes) {
      const { title, body } = describe(c);
      db.prepare("INSERT INTO alerts (user_id, guid, title, body) VALUES (?, ?, ?, ?)").run(
        userId, c.item.guid, title, body,
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  if (notify) {
    for (const c of changes) {
      const { title, body } = describe(c);
      await sendToUser(db, userId, { title, body, url: detailsUrl(c.item.guid), tag: c.item.guid });
    }
  }
  return changes;
}

export async function runCheck(db, { gapMs = 3000 } = {}) {
  if (running) return { skipped: "already running" };
  if (Date.now() < pausedUntil) return { skipped: "paused" };
  running = true;
  const summary = { users: 0, alerts: 0, disconnected: 0, errors: 0 };

  try {
    const users = db.prepare("SELECT * FROM users WHERE disconnected_at IS NULL ORDER BY id").all();

    for (const user of users) {
      summary.users++;
      try {
        const list = await listForUser(user);
        const changes = await applyList(db, user.id, list);
        summary.alerts += changes.length;
      } catch (err) {
        if (err instanceof BIError && err.code === "BAD_CREDENTIALS") {
          // The saved login stopped working (password changed). Mark it so the
          // app shows "reconnect" instead of going quiet, and stop using it.
          db.prepare("UPDATE users SET disconnected_at = datetime('now') WHERE id = ?").run(user.id);
          sessions.delete(user.id);
          summary.disconnected++;
          await sendToUser(db, user.id, {
            title: "Reconnect MyImpactPage",
            body: "Your saved login stopped working, so alerts are paused. Open the app to reconnect.",
            url: "/",
            tag: "reconnect",
          });
        } else if (err instanceof BIError && err.code === "BLOCKED") {
          // Back off hard rather than hammering the site.
          pausedUntil = Date.now() + 30 * 60 * 1000;
          console.warn("[check] site returned blocked/rate-limited, pausing 30 minutes");
          return summary;
        } else {
          summary.errors++;
          console.warn(`[check] user check failed: ${err.code || "error"}`);
        }
      }
      await sleep(gapMs);
    }
  } finally {
    running = false;
  }
  return summary;
}

export function startChecker(db) {
  const minutes = Math.max(5, Number(process.env.CHECK_MINUTES || 5));
  const tick = async () => {
    try {
      const s = await runCheck(db);
      console.log(`[check] ${new Date().toISOString()} ${JSON.stringify(s)}`);
    } catch (err) {
      console.warn(`[check] crashed: ${err.code || err.message}`);
    }
    // A little jitter so requests don't all land on the same second.
    setTimeout(tick, minutes * 60 * 1000 + Math.floor(Math.random() * 20_000));
  };
  setTimeout(tick, 10_000);
}
