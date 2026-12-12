// StarLaunch accounts: one sign-in (Google or email) at starlaunch.org/portal
// that opens VolunTrack already signed in.
//
// Flow:
//   portal  -> POST /api/sl/handoff {idToken}  -> {code}   (code lives 2 minutes, one use)
//   portal  -> opens voluntrack.starlaunch.org/?sl=CODE
//   app     -> POST /api/sl/redeem {code}
//              linked:   {linked:true, token}             (a normal VolunTrack session)
//              unlinked: {linked:false, linkToken}        (connect MyImpactPage once, or link a signed-in session)
//   app     -> POST /api/connect {..., linkToken}  or  POST /api/sl/link {linkToken} (with session)
//
// Firebase ID tokens are checked against Google's public certs, so no
// service-account key is needed on this server.

import { createPublicKey, createVerify, randomBytes, timingSafeEqual } from "node:crypto";

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "volunteer-app-myimpact";
const CERT_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let certs = { keys: {}, expires: 0 };
async function getCerts() {
  if (Date.now() < certs.expires) return certs.keys;
  const res = await fetch(CERT_URL);
  if (!res.ok) throw new Error("cert fetch failed");
  const keys = await res.json();
  const maxAge = Number((res.headers.get("cache-control") || "").match(/max-age=(\d+)/)?.[1] || 3600);
  certs = { keys, expires: Date.now() + maxAge * 1000 };
  return keys;
}

const b64urlJson = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

export async function verifyIdToken(idToken, { now = Date.now(), keys } = {}) {
  if (typeof idToken !== "string") throw new Error("no token");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("bad token");
  const header = b64urlJson(parts[0]);
  const claims = b64urlJson(parts[1]);
  if (header.alg !== "RS256") throw new Error("bad alg");
  const certSet = keys || (await getCerts());
  const pem = certSet[header.kid];
  if (!pem) throw new Error("unknown key");
  const v = createVerify("RSA-SHA256");
  v.update(`${parts[0]}.${parts[1]}`);
  if (!v.verify(createPublicKey(pem), Buffer.from(parts[2], "base64url"))) throw new Error("bad signature");
  const t = Math.floor(now / 1000);
  if (claims.aud !== PROJECT_ID) throw new Error("bad audience");
  if (claims.iss !== `https://securetoken.google.com/${PROJECT_ID}`) throw new Error("bad issuer");
  if (!claims.sub || typeof claims.sub !== "string") throw new Error("no subject");
  if (claims.exp <= t || claims.iat > t + 300) throw new Error("expired");
  return { uid: claims.sub, email: claims.email || null, name: claims.name || null };
}

// Short-lived, one-use codes. In memory: a server restart just means signing in again.
function makeStore(ttlMs) {
  const m = new Map();
  return {
    put(value) {
      const key = randomBytes(24).toString("base64url");
      m.set(key, { value, exp: Date.now() + ttlMs });
      return key;
    },
    take(key) {
      const hit = typeof key === "string" ? m.get(key) : null;
      if (hit) m.delete(key);
      if (!hit || hit.exp < Date.now()) return null;
      return hit.value;
    },
    sweep() { const n = Date.now(); for (const [k, v] of m) if (v.exp < n) m.delete(k); },
  };
}

export function setupStarLaunchTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sl_links (
      uid TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      email TEXT,
      name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function mountStarLaunch(app, db, { auth, fail, newSession, summarize, verify = verifyIdToken, shiftsFor, appKey }) {
  setupStarLaunchTables(db);
  const codes = makeStore(2 * 60 * 1000);
  const linkTokens = makeStore(30 * 60 * 1000);
  setInterval(() => { codes.sweep(); linkTokens.sweep(); }, 60 * 1000).unref();

  const linkFor = (uid) => db.prepare("SELECT * FROM sl_links WHERE uid = ?").get(uid);

  const issue = (who) => {
    const link = linkFor(who.uid);
    if (link) {
      db.prepare("UPDATE sl_links SET email = COALESCE(?, email), name = COALESCE(?, name) WHERE uid = ?").run(who.email, who.name, who.uid);
      return { ok: true, linked: true, token: newSession(link.user_id), email: who.email };
    }
    return { ok: true, linked: false, linkToken: linkTokens.put(who), email: who.email };
  };

  // Portal: trade a fresh Firebase ID token for a one-use code to open an app with.
  app.post("/api/sl/handoff", async (req, res) => {
    try {
      const who = await verify(req.body?.idToken);
      const link = linkFor(who.uid);
      res.json({ ok: true, code: codes.put(who), linked: Boolean(link) });
    } catch {
      fail(res, 401, "UNAUTHORIZED");
    }
  });

  // App: trade the code for a session (or a link token if not linked yet).
  app.post("/api/sl/redeem", (req, res) => {
    const who = codes.take(req.body?.code);
    if (!who) return fail(res, 401, "UNAUTHORIZED");
    res.json(issue(who));
  });

  // App, already signed in with MyImpactPage: attach this StarLaunch account.
  app.post("/api/sl/link", auth, (req, res) => {
    const who = linkTokens.take(req.body?.linkToken);
    if (!who) return fail(res, 401, "UNAUTHORIZED");
    db.prepare("DELETE FROM sl_links WHERE user_id = ?").run(req.user.id);
    db.prepare("INSERT OR REPLACE INTO sl_links (uid, user_id, email, name) VALUES (?, ?, ?, ?)").run(who.uid, req.user.id, who.email, who.name);
    res.json({ ok: true, email: who.email });
  });

  app.post("/api/sl/unlink", auth, (req, res) => {
    db.prepare("DELETE FROM sl_links WHERE user_id = ?").run(req.user.id);
    res.json({ ok: true });
  });

  // Portal: is this StarLaunch account connected to VolunTrack yet?
  app.post("/api/sl/status", async (req, res) => {
    try {
      const who = await verify(req.body?.idToken);
      const link = linkFor(who.uid);
      const user = link ? db.prepare("SELECT username FROM users WHERE id = ?").get(link.user_id) : null;
      res.json({ ok: true, voluntrack: user ? { connected: true, username: user.username } : { connected: false } });
    } catch {
      fail(res, 401, "UNAUTHORIZED");
    }
  });

  // Portal "Today" panel: next shifts, hours, new shifts. Only for linked accounts.
  app.post("/api/sl/summary", async (req, res) => {
    let who;
    try { who = await verify(req.body?.idToken); } catch { return fail(res, 401, "UNAUTHORIZED"); }
    const link = linkFor(who.uid);
    if (!link || !summarize) return res.json({ ok: true, voluntrack: null });
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(link.user_id);
    if (!user) return res.json({ ok: true, voluntrack: null });
    try { res.json({ ok: true, voluntrack: await summarize(user) }); }
    catch { res.json({ ok: true, voluntrack: { username: user.username, error: true } }); }
  });

  // Server-to-server for other StarLaunch apps (Sidekick). Needs the shared app key; looks people up by their StarLaunch email.
  app.post("/api/sl/shifts", async (req, res) => {
    const given = Buffer.from(String(req.get("x-sl-app-key") || ""));
    const want = Buffer.from(String(appKey || ""));
    if (!appKey || given.length !== want.length || !timingSafeEqual(given, want)) return fail(res, 401, "UNAUTHORIZED");
    const email = String(req.body?.email || "").trim().toLowerCase();
    const link = email && db.prepare("SELECT * FROM sl_links WHERE lower(email) = ?").get(email);
    const user = link && db.prepare("SELECT * FROM users WHERE id = ?").get(link.user_id);
    if (!user || !shiftsFor) return res.json({ ok: true, linked: false, shifts: [] });
    try { res.json({ ok: true, linked: true, shifts: await shiftsFor(user) }); }
    catch { res.json({ ok: true, linked: true, shifts: [], error: true }); }
  });

  // Used by /api/connect: link right after a MyImpactPage sign-in.
  return {
    linkAfterConnect(userId, linkToken) {
      const who = linkTokens.take(linkToken);
      if (!who) return null;
      db.prepare("DELETE FROM sl_links WHERE user_id = ?").run(userId);
      db.prepare("INSERT OR REPLACE INTO sl_links (uid, user_id, email, name) VALUES (?, ?, ?, ?)").run(who.uid, userId, who.email, who.name);
      return who.email;
    },
    emailFor(userId) {
      return db.prepare("SELECT email FROM sl_links WHERE user_id = ?").get(userId)?.email || null;
    },
  };
}
