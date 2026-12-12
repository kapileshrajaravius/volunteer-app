// The API the website talks to.
// Never log request bodies: they can contain a password.

import express from "express";
import { BIError, changeAssignment, detailsUrl, readHours, readList, readOpportunityMeta, readSchedule, readShiftSlots, signIn, signUpForShift, signUpUnscheduled } from "./betterimpact.js";
import { encryptSecret, hashToken, newSessionToken } from "./crypto.js";
import { applyList, forgetSession, markBooked, populateMeta, rememberSession, withSession } from "./checker.js";
import { publicKey, sendToUser } from "./push.js";
import { mountStarLaunch } from "./starlaunch.js";

const MESSAGES = {
  BAD_CREDENTIALS: "MyImpactPage didn't accept that username and password.",
  UNREACHABLE: "Couldn't reach MyImpactPage. Try again in a minute.",
  BLOCKED: "MyImpactPage is limiting requests right now. Try again later.",
  NOT_LIST: "Signed in, but couldn't find your opportunity list.",
  TOO_MANY: "Too many tries. Wait 15 minutes and try again.",
  INVALID: "Enter your MyImpactPage username and password.",
  UNAUTHORIZED: "Please connect your account again.",
};

const fail = (res, status, code, detail) =>
  res.status(status).json({ ok: false, code, error: MESSAGES[code] || "Something went wrong.", detail: detail || undefined });

// Simple in-memory limit on connect attempts, per IP.
const attempts = new Map();
const CONNECT_LIMIT = Number(process.env.CONNECT_LIMIT || 5);
function tooMany(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > CONNECT_LIMIT;
}

export function createApi(db, opts = {}) {
  // Booked in the app: end that shift's Push alert right away.
  const stopNag = async (userId, guid) => {
    try {
      const name = db.prepare("SELECT name FROM seen WHERE user_id = ? AND guid = ?").get(userId, guid)?.name;
      await markBooked(db, userId, guid, name);
    } catch { /* the booking still worked */ }
  };
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  app.use(express.json({ limit: "10kb" }));

  const auth = (req, res, next) => {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return fail(res, 401, "UNAUTHORIZED");
    const row = db
      .prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?")
      .get(hashToken(token));
    if (!row) return fail(res, 401, "UNAUTHORIZED");
    req.user = row;
    req.tokenHash = hashToken(token);
    next();
  };

  app.get("/health", (_req, res) => res.json({ ok: true }));

  const newSession = (userId) => {
    const t = newSessionToken();
    db.prepare("INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)").run(hashToken(t), userId);
    return t;
  };
  // Real dated shifts first, then flexible ones, so a few "Flexible Schedule" rows never hide the next shift.
  const bookedList = (items, max = 10) => [...items.filter((i) => i.date && !/flexible/i.test(i.date)), ...items.filter((i) => !i.date || /flexible/i.test(i.date))]
    .slice(0, max).map(({ org, activity, date, start, end, pending }) => ({ org, activity, date, start, end, pending: Boolean(pending) }));
  // For other StarLaunch apps (Sidekick): just the dated shifts.
  const shiftsFor = async (user) => bookedList(await withSession(user, readSchedule)).filter((i) => i.date && !/flexible/i.test(i.date));
  // What the StarLaunch portal's "Today" panel shows for a linked user.
  const summarize = async (user) => {
    const out = { username: user.username, disconnected: Boolean(user.disconnected_at) };
    out.openCount = db.prepare("SELECT COUNT(*) AS n FROM seen WHERE user_id = ?").get(user.id).n;
    out.newToday = db.prepare("SELECT COUNT(*) AS n FROM seen WHERE user_id = ? AND first_seen_at >= datetime('now', '-1 day')").get(user.id).n;
    const [sched, hours] = await Promise.allSettled([withSession(user, readSchedule), withSession(user, readHours)]);
    if (sched.status === "fulfilled") out.booked = bookedList(sched.value);
    if (hours.status === "fulfilled") out.hours = hours.value.map(({ hours, dateVolunteered, status }) => ({ hours, dateVolunteered, status }));
    return out;
  };
  const sl = mountStarLaunch(app, db, { auth, fail, newSession, summarize, shiftsFor, appKey: opts.slAppKey ?? process.env.SL_APP_KEY, ...(opts.verifyIdToken ? { verify: opts.verifyIdToken } : {}) });

  // Sign in with a MyImpactPage login. The login is tested first and only
  // saved if it works, so a typo never gets stored.
  app.post("/api/connect", async (req, res) => {
    if (tooMany(req.ip)) return fail(res, 429, "TOO_MANY");

    const username = typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const tz = typeof req.body?.tz === "string" ? req.body.tz.slice(0, 64) : null;
    if (!username || !password || username.length > 200 || password.length > 200) {
      return fail(res, 400, "INVALID");
    }

    let jar, list;
    try {
      jar = await signIn(username, password);
      list = await readList(jar);
      if (!list) throw new BIError("NOT_LIST");
    } catch (err) {
      if (err instanceof BIError) {
        return fail(res, err.code === "BAD_CREDENTIALS" ? 401 : 502, err.code, err.detail);
      }
      console.warn(`[connect] failed: ${err.code || err.name}`);
      return fail(res, 500, "UNREACHABLE");
    }

    const sealed = encryptSecret(password);
    db.prepare(
      `INSERT INTO users (username, password_cipher, password_iv, tz) VALUES (?, ?, ?, ?)
       ON CONFLICT(username) DO UPDATE SET password_cipher = excluded.password_cipher,
         password_iv = excluded.password_iv, disconnected_at = NULL,
         tz = COALESCE(excluded.tz, users.tz)`,
    ).run(username, sealed.cipher, sealed.iv, tz);
    const user = db.prepare("SELECT id FROM users WHERE username = ?").get(username);

    rememberSession(user.id, jar);
    await applyList(db, user.id, list, { notify: false });

    const slEmail = typeof req.body?.linkToken === "string" ? sl.linkAfterConnect(user.id, req.body.linkToken) : null;
    const token = newSession(user.id);
    res.json({ ok: true, token, username, count: list.length, slEmail });
  });

  app.get("/api/me", auth, (req, res) => {
    const subs = db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?").get(req.user.id).n;
    res.json({
      ok: true,
      username: req.user.username,
      disconnected: Boolean(req.user.disconnected_at),
      lastCheckedAt: req.user.last_checked_at ? req.user.last_checked_at + "Z" : null,
      devices: subs,
      slEmail: sl.emailFor(req.user.id),
    });
  });

  app.get("/api/opportunities", auth, (req, res) => {
    const rows = db
      .prepare(
        `SELECT s.guid, s.name, s.org, s.category, s.shifts, s.start_date AS startDate, s.end_date AS endDate,
                s.first_seen_at AS firstSeenAt, m.flexible AS flexible, m.can_sign_up AS canSignUp
         FROM seen s LEFT JOIN activity_meta m ON m.user_id = s.user_id AND m.guid = s.guid
         WHERE s.user_id = ? ORDER BY s.org, s.category, s.name`,
      )
      .all(req.user.id)
      .map((r) => ({
        ...r,
        flexible: r.flexible == null ? null : Boolean(r.flexible),
        canSignUp: r.canSignUp == null ? null : Boolean(r.canSignUp),
        firstSeenAt: r.firstSeenAt + "Z",
        url: detailsUrl(r.guid),
      }));
    res.json({ ok: true, items: rows });

    // In the background: learn the type of any unknown activity, AND re-verify
    // the ones that still show a Sign Up button, so the button drops off once
    // you've joined (including when you joined on MyImpactPage directly).
    // Fire-and-forget; the next load reflects it. Capped so it stays light.
    const refresh = rows.filter((r) => r.flexible == null || r.canSignUp === true).map((r) => r.guid);
    if (refresh.length) populateMeta(db, req.user, refresh.slice(0, 12)).catch(() => {});
  });

  // Join a flexible activity. User-initiated only (the app asks first).
  app.post("/api/book", auth, async (req, res) => {
    const guid = typeof req.body?.guid === "string" ? req.body.guid : "";
    if (!guid) return res.status(400).json({ ok: false, error: "Missing activity." });
    try {
      const result = await withSession(req.user, (jar) => signUpUnscheduled(jar, guid).then((r) => (r.reason === "SESSION" ? null : r)));
      if (!result) throw new BIError("UNREACHABLE");
      if (result.ok) {
        db.prepare(
          `INSERT INTO activity_meta (user_id, guid, flexible, can_sign_up, updated_at)
           VALUES (?, ?, 1, 0, datetime('now'))
           ON CONFLICT(user_id, guid) DO UPDATE SET can_sign_up = 0, updated_at = datetime('now')`,
        ).run(req.user.id, guid);
        await stopNag(req.user.id, guid);
        return res.json({ ok: true });
      }
      const msg = {
        ALREADY: "You're already signed up for this one.",
        NOT_FLEXIBLE: "This activity uses scheduled shifts — book it on MyImpactPage.",
        UNCONFIRMED: "Couldn't confirm the sign-up. Check MyImpactPage.",
      }[result.reason] || "Couldn't sign up.";
      return res.status(409).json({ ok: false, error: msg, reason: result.reason });
    } catch (err) {
      const code = err instanceof BIError ? err.code : "UNREACHABLE";
      fail(res, 502, code === "BAD_CREDENTIALS" ? "UNAUTHORIZED" : "UNREACHABLE");
    }
  });

  // The time slots of a scheduled activity, for booking in the app.
  // The sign-up IDs stay on the server; the app only sees each slot's id.
  app.get("/api/slots", auth, async (req, res) => {
    const guid = typeof req.query.guid === "string" ? req.query.guid : "";
    if (!guid) return res.status(400).json({ ok: false, error: "Missing activity." });
    try {
      const data = await withSession(req.user, (jar) => readShiftSlots(jar, guid));
      res.json({
        ok: true,
        flexible: data.flexible,
        slots: data.slots.map(({ signup, ...s }) => s),
      });
    } catch (err) {
      const code = err instanceof BIError ? err.code : "UNREACHABLE";
      fail(res, 502, code === "BAD_CREDENTIALS" ? "UNAUTHORIZED" : "UNREACHABLE");
    }
  });

  // Book one time slot. User-initiated only (the app asks you to confirm).
  app.post("/api/book-shift", auth, async (req, res) => {
    const guid = typeof req.body?.guid === "string" ? req.body.guid : "";
    const shiftId = typeof req.body?.shiftId === "string" ? req.body.shiftId : "";
    if (!guid || !/^\d+$/.test(shiftId)) return res.status(400).json({ ok: false, error: "Missing shift." });
    try {
      const result = await withSession(req.user, (jar) => signUpForShift(jar, guid, shiftId).then((r) => (r.reason === "SESSION" ? null : r)));
      if (result.ok) {
        await stopNag(req.user.id, guid);
        return res.json({ ok: true, slot: result.slot });
      }
      const msg = {
        ALREADY: "You're already signed up for this shift.",
        FULL: "That shift just filled up.",
        NO_SLOT: "That shift isn't listed anymore.",
        UNAVAILABLE: "That shift can't be booked right now.",
        UNCONFIRMED: "Couldn't confirm the sign-up. Check MyImpactPage.",
      }[result.reason] || "Couldn't sign up.";
      return res.status(409).json({ ok: false, error: msg, reason: result.reason });
    } catch (err) {
      const code = err instanceof BIError ? err.code : "UNREACHABLE";
      fail(res, 502, code === "BAD_CREDENTIALS" ? "UNAUTHORIZED" : "UNREACHABLE");
    }
  });

  // Confirm, decline or cancel a booked shift. User-initiated only (the app
  // asks you to tap twice).
  app.post("/api/shift-action", auth, async (req, res) => {
    const id = typeof req.body?.assignmentId === "string" ? req.body.assignmentId : "";
    const action = req.body?.action;
    if (!/^\d+$/.test(id) || !["confirm", "cancel"].includes(action)) return res.status(400).json({ ok: false, error: "Missing shift." });
    try {
      const result = await withSession(req.user, (jar) => changeAssignment(jar, id, action).then((r) => (r.reason === "SESSION" ? null : r)));
      if (result.ok) return res.json({ ok: true });
      const msg = {
        GONE: "That shift isn't on your schedule anymore.",
        ALREADY: "That shift is already confirmed.",
        LOCKED: "MyImpactPage doesn't let you drop this one. Contact the organizer.",
        REFUSED: "MyImpactPage said no. Try on MyImpactPage.",
        UNCONFIRMED: "Couldn't confirm the change. Check MyImpactPage.",
      }[result.reason] || "Couldn't change that shift.";
      return res.status(409).json({ ok: false, error: msg, reason: result.reason });
    } catch (err) {
      const code = err instanceof BIError ? err.code : "UNREACHABLE";
      fail(res, 502, code === "BAD_CREDENTIALS" ? "UNAUTHORIZED" : "UNREACHABLE");
    }
  });

  // Shifts booked but not done yet. Fetched live from the user's own session.
  app.get("/api/schedule", auth, async (req, res) => {
    try {
      const items = await withSession(req.user, readSchedule);
      res.json({ ok: true, items: items.map(({ confirmUrl, cancelUrl, ...s }) => s) });
    } catch (err) {
      const code = err instanceof BIError ? err.code : "UNREACHABLE";
      if (code === "BAD_CREDENTIALS") {
        db.prepare("UPDATE users SET disconnected_at = datetime('now') WHERE id = ?").run(req.user.id);
        forgetSession(req.user.id);
      }
      fail(res, 502, code === "BAD_CREDENTIALS" ? "UNAUTHORIZED" : "UNREACHABLE");
    }
  });

  // Past logged hours with their approval status.
  app.get("/api/hours", auth, async (req, res) => {
    try {
      const items = await withSession(req.user, readHours);
      const approved = items.filter((h) => (h.status || "").toLowerCase() === "approved");
      res.json({ ok: true, items, approved });
    } catch (err) {
      const code = err instanceof BIError ? err.code : "UNREACHABLE";
      if (code === "BAD_CREDENTIALS") {
        db.prepare("UPDATE users SET disconnected_at = datetime('now') WHERE id = ?").run(req.user.id);
        forgetSession(req.user.id);
      }
      fail(res, 502, code === "BAD_CREDENTIALS" ? "UNAUTHORIZED" : "UNREACHABLE");
    }
  });

  // Hours goal: target hours within an optional date range. Progress is worked
  // out on the client from the hours list, so this just stores the target.
  app.get("/api/goal", auth, (req, res) => {
    const g = db
      .prepare("SELECT target_hours AS targetHours, from_date AS fromDate, to_date AS toDate FROM goals WHERE user_id = ?")
      .get(req.user.id);
    res.json({ ok: true, goal: g || null });
  });

  app.put("/api/goal", auth, (req, res) => {
    const target = Number(req.body?.targetHours);
    if (!Number.isFinite(target) || target <= 0 || target > 100000) {
      return res.status(400).json({ ok: false, error: "Enter a target number of hours." });
    }
    const clean = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    db.prepare(
      `INSERT INTO goals (user_id, target_hours, from_date, to_date, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET target_hours = excluded.target_hours,
         from_date = excluded.from_date, to_date = excluded.to_date, updated_at = datetime('now')`,
    ).run(req.user.id, target, clean(req.body?.fromDate), clean(req.body?.toDate));
    res.json({ ok: true });
  });

  app.delete("/api/goal", auth, (req, res) => {
    db.prepare("DELETE FROM goals WHERE user_id = ?").run(req.user.id);
    res.json({ ok: true });
  });

  app.get("/api/alerts", auth, (req, res) => {
    const rows = db
      .prepare("SELECT guid, title, body, created_at AS createdAt FROM alerts WHERE user_id = ? ORDER BY id DESC LIMIT 50")
      .all(req.user.id)
      .map((r) => ({ ...r, createdAt: r.createdAt + "Z", url: detailsUrl(r.guid) }));
    res.json({ ok: true, items: rows });
  });

  // Per-weekday alert levels. Defaults to 'normal' for any day not set.
  const LEVELS = new Set(["push", "normal", "none"]);
  app.get("/api/alert-days", auth, (req, res) => {
    const rows = db.prepare("SELECT dow, level FROM notify_schedule WHERE user_id = ?").all(req.user.id);
    const byDow = new Map(rows.map((r) => [r.dow, r.level]));
    const days = Array.from({ length: 7 }, (_, dow) => ({ dow, level: byDow.get(dow) || "normal" }));
    res.json({ ok: true, days, tz: req.user.tz || null });
  });

  app.put("/api/alert-days", auth, (req, res) => {
    const days = Array.isArray(req.body?.days) ? req.body.days : null;
    if (!days) return res.status(400).json({ ok: false, error: "Send the seven days." });
    const tz = typeof req.body?.tz === "string" ? req.body.tz.slice(0, 64) : null;
    db.exec("BEGIN");
    try {
      const up = db.prepare(
        `INSERT INTO notify_schedule (user_id, dow, level) VALUES (?, ?, ?)
         ON CONFLICT(user_id, dow) DO UPDATE SET level = excluded.level`,
      );
      for (const d of days) {
        const dow = Number(d?.dow);
        const level = d?.level;
        if (!Number.isInteger(dow) || dow < 0 || dow > 6 || !LEVELS.has(level)) continue;
        up.run(req.user.id, dow, level);
      }
      if (tz) db.prepare("UPDATE users SET tz = ? WHERE id = ?").run(tz, req.user.id);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      return res.status(500).json({ ok: false, error: "Couldn't save." });
    }
    res.json({ ok: true });
  });

  app.get("/api/push/key", (_req, res) => res.json({ ok: true, key: publicKey() }));

  app.post("/api/push/subscribe", auth, (req, res) => {
    const s = req.body?.subscription;
    if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth || !/^https:\/\//.test(s.endpoint)) {
      return res.status(400).json({ ok: false, error: "Bad subscription." });
    }
    db.prepare(
      `INSERT INTO push_subs (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    ).run(s.endpoint, req.user.id, s.keys.p256dh, s.keys.auth);
    res.json({ ok: true });
  });

  app.post("/api/push/unsubscribe", auth, (req, res) => {
    const endpoint = req.body?.endpoint;
    if (endpoint) db.prepare("DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?").run(endpoint, req.user.id);
    res.json({ ok: true });
  });

  app.post("/api/push/test", auth, async (req, res) => {
    const sent = await sendToUser(db, req.user.id, {
      title: "Alerts are on",
      body: "You'll get a notification here when new opportunities show up.",
      url: "/",
      tag: "test",
    });
    res.json({ ok: true, sent });
  });

  app.post("/api/logout", auth, (req, res) => {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(req.tokenHash);
    res.json({ ok: true });
  });

  // Deletes everything: saved login, sessions, lists, alerts, devices.
  app.delete("/api/account", auth, (req, res) => {
    forgetSession(req.user.id);
    db.prepare("DELETE FROM users WHERE id = ?").run(req.user.id);
    res.json({ ok: true });
  });

  // Last-resort error handler. Logs the error type only, never the request.
  app.use((err, _req, res, _next) => {
    console.warn(`[api] ${err.type || err.name || "error"}`);
    res.status(err.status || 500).json({ ok: false, error: "Something went wrong." });
  });

  return app;
}
