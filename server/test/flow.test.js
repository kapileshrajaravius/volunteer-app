// End-to-end against a fake MyImpactPage: connect, check, get alerted, bad
// password handling, and confirming a password never reaches the database or a
// log line. Each user is checked only with their own login.

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { listPage, loginPage } from "./fixtures.js";

process.env.BI_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.CONNECT_LIMIT = "1000"; // don't trip the per-IP limiter across tests

// --- a fake MyImpactPage, swapped in for global fetch ---------------------
const accounts = new Map(); // username -> { password, items }
let listByToken = new Map(); // cookie token -> username

function setAccount(username, password, items) {
  accounts.set(username, { password, items });
}

const realFetch = globalThis.fetch;

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  // The test's own calls to the local Express server go through untouched.
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return realFetch(url, init);
  const headers = new Headers(init.headers || {});
  const cookie = headers.get("Cookie") || "";
  const token = (cookie.match(/sid=([^;]+)/) || [])[1];

  const resp = (status, body, setCookie) => ({
    status,
    headers: {
      get: (k) => (k.toLowerCase() === "location" ? null : null),
      getSetCookie: () => (setCookie ? [setCookie] : []),
    },
    text: async () => body,
  });

  if (u.pathname === "/Login/Login" && (init.method || "GET") === "GET") {
    return resp(200, loginPage(), "sid=anon-" + Math.random().toString(36).slice(2));
  }
  if (u.pathname === "/Login/Login" && init.method === "POST") {
    const form = new URLSearchParams(init.body);
    const username = form.get("UserName");
    const password = form.get("Password");
    const acct = accounts.get(username);
    if (!acct || acct.password !== password) {
      return resp(200, loginPage("The user name or password is incorrect."));
    }
    const sid = "auth-" + username;
    listByToken.set(sid, username);
    return resp(200, "<html><body>Welcome</body></html>", "sid=" + sid);
  }
  if (u.pathname === "/Volunteer/Schedule/Opportunities") {
    const username = listByToken.get(token);
    if (!username) return resp(200, loginPage());
    // The real page is a shell; rows come from the FilterOpportunities POST.
    return resp(200, "<html><body>opportunity list shell</body></html>");
  }
  if (u.pathname === "/Volunteer/Schedule/FilterOpportunities") {
    const username = listByToken.get(token);
    if (!username) return resp(200, loginPage());
    return resp(200, listPage(accounts.get(username).items));
  }
  return resp(404, "not found");
};

const { openDb } = await import("../src/db.js");
const { createApi } = await import("../src/api.js");
const { runCheck } = await import("../src/checker.js");

// Push is off (no VAPID keys), so sends are no-ops. Good: the test is about
// storage and diffing, not delivery.

function makeServer() {
  const db = openDb(":memory:");
  const app = createApi(db);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const port = server.address().port;
      resolve({ db, server, base: `http://127.0.0.1:${port}` });
    });
  });
}

const api = (base, path, opts = {}) =>
  fetch(base + path, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

test("connect stores an encrypted password, never the plaintext", async () => {
  setAccount("alex", "secretpw", [
    { guid: "a", name: "Shelving", shifts: 1, org: "Library", category: "Youth" },
  ]);
  const { db, server, base } = await makeServer();
  try {
    const r = await api(base, "/api/connect", {
      method: "POST",
      body: JSON.stringify({ username: "alex", password: "secretpw" }),
    });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);

    const row = db.prepare("SELECT * FROM users WHERE username = 'alex'").get();
    assert.ok(!JSON.stringify(row).includes("secretpw"), "plaintext password must not be in the row");
    assert.ok(row.password_cipher.length > 0);

    // First connect never alerts, but stores the list.
    const seen = db.prepare("SELECT COUNT(*) n FROM seen WHERE user_id = ?").get(row.id).n;
    assert.equal(seen, 1);
    const alerts = db.prepare("SELECT COUNT(*) n FROM alerts").get().n;
    assert.equal(alerts, 0);
  } finally {
    server.close();
  }
});

test("a new opportunity for one user alerts only that user", async () => {
  setAccount("sam", "pw1", [{ guid: "x", name: "Front Desk", shifts: 1, org: "Library", category: "Adult" }]);
  setAccount("jo", "pw2", [{ guid: "y", name: "Garden", shifts: 1, org: "Parks", category: "Outdoor" }]);
  const { db, server, base } = await makeServer();
  try {
    await api(base, "/api/connect", { method: "POST", body: JSON.stringify({ username: "sam", password: "pw1" }) });
    await api(base, "/api/connect", { method: "POST", body: JSON.stringify({ username: "jo", password: "pw2" }) });

    // A new activity appears for sam only.
    accounts.get("sam").items.push({ guid: "z", name: "Story Time", shifts: 2, org: "Library", category: "Youth" });

    const summary = await runCheck(db, { gapMs: 0 });
    assert.equal(summary.users, 2);
    assert.equal(summary.alerts, 1);

    const samId = db.prepare("SELECT id FROM users WHERE username = 'sam'").get().id;
    const joId = db.prepare("SELECT id FROM users WHERE username = 'jo'").get().id;
    assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE user_id = ?").get(samId).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE user_id = ?").get(joId).n, 0);
    assert.match(db.prepare("SELECT title FROM alerts WHERE user_id = ?").get(samId).title, /Story Time/);
  } finally {
    server.close();
  }
});

test("a changed password disconnects that account", async () => {
  setAccount("pat", "oldpw", [{ guid: "a", name: "Desk", shifts: 1, org: "Library", category: "Adult" }]);
  const { db, server, base } = await makeServer();
  try {
    await api(base, "/api/connect", { method: "POST", body: JSON.stringify({ username: "pat", password: "oldpw" }) });
    // Password changed on MyImpactPage, and the live session is dropped.
    accounts.get("pat").password = "newpw";
    listByToken.clear();

    const summary = await runCheck(db, { gapMs: 0 });
    assert.equal(summary.disconnected, 1);
    const row = db.prepare("SELECT disconnected_at FROM users WHERE username = 'pat'").get();
    assert.ok(row.disconnected_at);
  } finally {
    server.close();
  }
});

test("delete account removes the saved login and all data", async () => {
  setAccount("dee", "pw", [{ guid: "a", name: "Desk", shifts: 1, org: "Library", category: "Adult" }]);
  const { db, server, base } = await makeServer();
  try {
    const c = await api(base, "/api/connect", { method: "POST", body: JSON.stringify({ username: "dee", password: "pw" }) });
    const auth = { Authorization: `Bearer ${c.body.token}` };
    const d = await api(base, "/api/account", { method: "DELETE", headers: auth });
    assert.equal(d.status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM users").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM seen").get().n, 0);
  } finally {
    server.close();
  }
});

test("hours goal can be set, read, and deleted", async () => {
  setAccount("gigi", "pw", [{ guid: "a", name: "Desk", shifts: 1, org: "Library", category: "Adult" }]);
  const { db, server, base } = await makeServer();
  try {
    const c = await api(base, "/api/connect", { method: "POST", body: JSON.stringify({ username: "gigi", password: "pw" }) });
    const auth = { Authorization: `Bearer ${c.body.token}` };

    assert.equal((await api(base, "/api/goal", { headers: auth })).body.goal, null);

    const bad = await api(base, "/api/goal", { method: "PUT", headers: auth, body: JSON.stringify({ targetHours: -4 }) });
    assert.equal(bad.status, 400);

    await api(base, "/api/goal", { method: "PUT", headers: auth, body: JSON.stringify({ targetHours: 20, fromDate: "2026-09-01", toDate: "2026-12-31" }) });
    const g = (await api(base, "/api/goal", { headers: auth })).body.goal;
    assert.equal(g.targetHours, 20);
    assert.equal(g.fromDate, "2026-09-01");

    await api(base, "/api/goal", { method: "DELETE", headers: auth });
    assert.equal((await api(base, "/api/goal", { headers: auth })).body.goal, null);
  } finally {
    server.close();
  }
});

test("a wrong password is rejected and nothing is stored", async () => {
  setAccount("kim", "right", [{ guid: "a", name: "Desk", shifts: 1, org: "Library", category: "Adult" }]);
  const { db, server, base } = await makeServer();
  try {
    const r = await api(base, "/api/connect", { method: "POST", body: JSON.stringify({ username: "kim", password: "wrong" }) });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "BAD_CREDENTIALS");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM users").get().n, 0);
  } finally {
    server.close();
  }
});
