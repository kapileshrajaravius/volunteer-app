// The 5-minute checker.
//
// Each connected user is checked with THEIR OWN saved login only. One person's
// credentials are never used to read anything for anyone else. A short gap
// between users keeps the request rate to MyImpactPage gentle.

import { BIError, detailsUrl, readList, readOpportunityMeta, signIn } from "./betterimpact.js";
import { decryptSecret } from "./crypto.js";
import { describe, findChanges } from "./diff.js";
import { sendToUser } from "./push.js";

// Where the web app lives, so a "normal" alert can open the app instead of
// MyImpactPage. Falls back to the first allowed origin, then to "/".
const APP_ORIGIN = (
  process.env.APP_ORIGIN ||
  (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)[0] ||
  ""
).replace(/\/$/, "");
const appUrl = (guid) => (APP_ORIGIN ? `${APP_ORIGIN}/?opp=${encodeURIComponent(guid)}` : "/");

// A push day keeps re-alerting every check until the shift is gone. This caps
// how many times, so an always-open (flexible) activity can't nag forever.
const PUSH_NAG_MAX = Number(process.env.PUSH_NAG_MAX || 24); // ~2h at 5-min checks
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Today's weekday (0=Sun..6=Sat) in the user's own timezone, so "Saturday"
// means their Saturday, not the server's.
function todayDow(tz) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/Chicago", weekday: "short" }).format(new Date());
    return DOW[name] ?? new Date().getDay();
  } catch {
    return new Date().getDay();
  }
}

// The alert level for a user right now: 'push' | 'normal' | 'none'. Defaults to
// 'normal' for any day they haven't set.
export function levelForToday(db, user) {
  const row = db.prepare("SELECT level FROM notify_schedule WHERE user_id = ? AND dow = ?").get(user.id, todayDow(user.tz));
  return row?.level || "normal";
}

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

// Saves a user's new list and alerts them about anything new. `user` may be a
// full row or just an id (the connect endpoint passes an id with notify:false).
// Exported so the connect endpoint can store the first list right away.
export async function applyList(db, user, list, { notify = true } = {}) {
  const userId = typeof user === "object" ? user.id : user;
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
    // The in-app feed always records what's new, whatever the alert level.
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
    const row = typeof user === "object" && "tz" in user ? user : db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    await notifyAndNag(db, row, list, changes);
  }
  return changes;
}

// Delivers phone alerts for this check according to the user's level for today,
// and keeps the "nag until gone" list in sync on push days.
// The alert level for a shift follows the day(s) the shift is on. An activity
// that spans several days uses the loudest of those days. Flexible activities
// (no dates) use today's setting.
const RANK = { none: 0, normal: 1, push: 2 };
function parseMDY(s) {
  const m = String(s || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2])) : null;
}
export function levelForItem(db, user, item) {
  const rows = db.prepare("SELECT dow, level FROM notify_schedule WHERE user_id = ?").all(user.id);
  const byDow = new Map(rows.map((r) => [r.dow, r.level]));
  const levelOf = (dow) => byDow.get(dow) || "normal";
  const start = parseMDY(item?.startDate);
  if (!start) return levelOf(todayDow(user.tz));
  const end = parseMDY(item?.endDate) || start;
  let best = "none";
  for (let i = 0, d = new Date(start); d <= end && i < 7; i++, d.setDate(d.getDate() + 1)) {
    const lv = levelOf(d.getDay());
    if (RANK[lv] > RANK[best]) best = lv;
  }
  return best;
}

// Delivers phone alerts for this check. Each new shift is judged by its own
// day: Push nags until it's gone (tap -> MyImpactPage), Normal alerts once
// (tap -> the app), Off sends nothing.
async function notifyAndNag(db, user, list, changes) {
  const byGuid = new Map(list.map((r) => [r.guid, r]));

  // Stop tracking anything that's no longer open.
  for (const n of db.prepare("SELECT guid FROM nag WHERE user_id = ?").all(user.id)) {
    if (!byGuid.has(n.guid)) db.prepare("DELETE FROM nag WHERE user_id = ? AND guid = ?").run(user.id, n.guid);
  }

  for (const c of changes) {
    const level = levelForItem(db, user, c.item);
    const { title, body } = describe(c);
    if (level === "normal") {
      await sendToUser(db, user.id, { title, body, url: appUrl(c.item.guid), tag: c.item.guid });
    } else if (level === "push") {
      db.prepare(
        `INSERT INTO nag (user_id, guid, title, body, count) VALUES (?, ?, ?, ?, 0)
         ON CONFLICT(user_id, guid) DO UPDATE SET title = excluded.title, body = excluded.body`,
      ).run(user.id, c.item.guid, title, body);
    }
  }

  // Re-alert every open Push shift (including ones that just appeared).
  const active = db.prepare("SELECT guid, title, body, count FROM nag WHERE user_id = ? ORDER BY created_at LIMIT 10").all(user.id);
  for (const n of active) {
    const item = byGuid.get(n.guid);
    if (!item || levelForItem(db, user, item) !== "push") {
      // The day's setting changed away from Push: stop nagging.
      db.prepare("DELETE FROM nag WHERE user_id = ? AND guid = ?").run(user.id, n.guid);
      continue;
    }
    if (n.count >= PUSH_NAG_MAX) continue; // hit the cap; leave the row until it's gone
    const more = n.count > 0 ? " — still open, tap to grab it." : "";
    await sendToUser(db, user.id, { title: n.title, body: n.body + more, url: detailsUrl(n.guid), tag: n.guid, renotify: true });
    db.prepare("UPDATE nag SET count = count + 1, last_pushed_at = datetime('now') WHERE user_id = ? AND guid = ?").run(user.id, n.guid);
  }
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
        const changes = await applyList(db, user, list);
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
