// StarLaunch accounts: ID-token checks, and the portal -> VolunTrack handoff,
// linking on connect, and linking an already signed-in session.

import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign, randomBytes } from "node:crypto";
import { listPage, loginPage } from "./fixtures.js";

process.env.BI_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.CONNECT_LIMIT = "1000";

const { verifyIdToken } = await import("../src/starlaunch.js");

// --- signing helper: a fake Firebase ID token --------------------------------
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = publicKey.export({ type: "spki", format: "pem" });
const P = "volunteer-app-myimpact";
function idToken(claims, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid })).toString("base64url");
  const c = Buffer.from(JSON.stringify({ aud: P, iss: `https://securetoken.google.com/${P}`, iat: now, exp: now + 3600, ...claims })).toString("base64url");
  const s = createSign("RSA-SHA256"); s.update(`${h}.${c}`);
  return `${h}.${c}.${s.sign(privateKey).toString("base64url")}`;
}
const keys = { k1: pem };

test("verifyIdToken accepts a good token and rejects bad ones", async () => {
  const who = await verifyIdToken(idToken({ sub: "u1", email: "a@b.c", name: "A" }), { keys });
  assert.deepEqual(who, { uid: "u1", email: "a@b.c", name: "A" });
  await assert.rejects(verifyIdToken(idToken({ sub: "u1", aud: "other" }), { keys }));
  await assert.rejects(verifyIdToken(idToken({ sub: "u1", exp: 1 }), { keys }));
  await assert.rejects(verifyIdToken(idToken({ sub: "u1" }, "nope"), { keys }));
  const t = idToken({ sub: "u1" }); const parts = t.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(parts[1], "base64url")), sub: "evil" })).toString("base64url");
  await assert.rejects(verifyIdToken(`${parts[0]}.${forged}.${parts[2]}`, { keys }));
});

// --- a tiny fake MyImpactPage -------------------------------------------------
const realFetch = globalThis.fetch;
const sids = new Map();
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "127.0.0.1") return realFetch(url, init);
  const cookie = new Headers(init.headers || {}).get("Cookie") || "";
  const token = (cookie.match(/sid=([^;]+)/) || [])[1];
  const resp = (body, setCookie) => ({ status: 200, headers: { get: () => null, getSetCookie: () => (setCookie ? [setCookie] : []) }, text: async () => body });
  if (u.pathname === "/Login/Login" && (init.method || "GET") === "GET") return resp(loginPage(), "sid=anon");
  if (u.pathname === "/Login/Login") {
    const f = new URLSearchParams(init.body);
    if (f.get("Password") !== "pw") return resp(loginPage("The user name or password is incorrect."));
    sids.set("auth-" + f.get("UserName"), f.get("UserName"));
    return resp("<html>Welcome</html>", "sid=auth-" + f.get("UserName"));
  }
  if (u.pathname === "/Volunteer/Schedule/Opportunities") return resp(sids.has(token) ? "<html>shell</html>" : loginPage());
  if (u.pathname === "/Volunteer/Schedule/FilterOpportunities") return resp(listPage([{ guid: "a", name: "Shelving", shifts: 1, org: "Library" }]));
  return { status: 404, headers: { get: () => null, getSetCookie: () => [] }, text: async () => "" };
};

const { openDb } = await import("../src/db.js");
const { createApi } = await import("../src/api.js");
const verify = (t) => verifyIdToken(t, { keys });

function makeServer() {
  const db = openDb(":memory:");
  const app = createApi(db, { verifyIdToken: verify, slAppKey: "test-app-key" });
  return new Promise((r) => { const s = app.listen(0, () => r({ db, server: s, base: `http://127.0.0.1:${s.address().port}` })); });
}
const api = (base, path, body, token) => realFetch(base + path, {
  method: body ? "POST" : "GET",
  headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test("new StarLaunch user: handoff -> unlinked -> connect links -> next handoff signs straight in", async () => {
  const { server, base } = await makeServer();
  try {
    const t = idToken({ sub: "sl-1", email: "kid@example.com" });
    const h = await api(base, "/api/sl/handoff", { idToken: t });
    assert.equal(h.status, 200); assert.equal(h.body.linked, false);
    const r1 = await api(base, "/api/sl/redeem", { code: h.body.code });
    assert.equal(r1.body.linked, false); assert.ok(r1.body.linkToken);
    assert.equal((await api(base, "/api/sl/redeem", { code: h.body.code })).status, 401, "codes are one-use");

    const c = await api(base, "/api/connect", { username: "kid", password: "pw", linkToken: r1.body.linkToken });
    assert.equal(c.status, 200); assert.equal(c.body.slEmail, "kid@example.com");
    const me = await api(base, "/api/me", null, c.body.token);
    assert.equal(me.body.slEmail, "kid@example.com");

    const h2 = await api(base, "/api/sl/handoff", { idToken: t });
    assert.equal(h2.body.linked, true);
    const r2 = await api(base, "/api/sl/redeem", { code: h2.body.code });
    assert.equal(r2.body.linked, true); assert.ok(r2.body.token);
    const me2 = await api(base, "/api/me", null, r2.body.token);
    assert.equal(me2.body.username, "kid");

    const st = await api(base, "/api/sl/status", { idToken: t });
    assert.deepEqual(st.body.voluntrack, { connected: true, username: "kid" });
  } finally { server.close(); }
});

test("existing VolunTrack session can link a StarLaunch account; bad tokens are refused", async () => {
  const { server, base } = await makeServer();
  try {
    const c = await api(base, "/api/connect", { username: "old", password: "pw" });
    const h = await api(base, "/api/sl/handoff", { idToken: idToken({ sub: "sl-2", email: "old@example.com" }) });
    const r = await api(base, "/api/sl/redeem", { code: h.body.code });
    const l = await api(base, "/api/sl/link", { linkToken: r.body.linkToken }, c.body.token);
    assert.equal(l.body.email, "old@example.com");
    assert.equal((await api(base, "/api/sl/handoff", { idToken: "garbage" })).status, 401);
    assert.equal((await api(base, "/api/sl/redeem", { code: "nope" })).status, 401);
    assert.equal((await api(base, "/api/sl/link", { linkToken: "nope" }, c.body.token)).status, 401);
  } finally { server.close(); }
});

test("summary is empty for an unlinked account and filled for a linked one", async () => {
  const { server, base } = await makeServer();
  try {
    const t = idToken({ sub: "sl-3", email: "s@example.com" });
    const s0 = await api(base, "/api/sl/summary", { idToken: t });
    assert.equal(s0.body.voluntrack, null);
    const h = await api(base, "/api/sl/handoff", { idToken: t });
    const r = await api(base, "/api/sl/redeem", { code: h.body.code });
    await api(base, "/api/connect", { username: "sum", password: "pw", linkToken: r.body.linkToken });
    const s1 = await api(base, "/api/sl/summary", { idToken: t });
    assert.equal(s1.body.voluntrack.username, "sum");
    assert.equal(s1.body.voluntrack.openCount, 1);
    assert.equal((await api(base, "/api/sl/summary", { idToken: "bad" })).status, 401);
  } finally { server.close(); }
});

test("shifts for other StarLaunch apps need the app key and a linked account", async () => {
  const { server, base } = await makeServer();
  try {
    const post = (body, key) => realFetch(base + "/api/sl/shifts", { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { "x-sl-app-key": key } : {}) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
    assert.equal((await post({ email: "s@example.com" })).status, 401);
    assert.equal((await post({ email: "s@example.com" }, "wrong-key-xxx")).status, 401);
    const none = await post({ email: "nobody@example.com" }, "test-app-key");
    assert.deepEqual([none.status, none.body.linked], [200, false]);
    const t = idToken({ sub: "sl-sh", email: "Shift@Example.com" });
    const h = await api(base, "/api/sl/handoff", { idToken: t });
    const r = await api(base, "/api/sl/redeem", { code: h.body.code });
    await api(base, "/api/connect", { username: "sh", password: "pw", linkToken: r.body.linkToken });
    const got = await post({ email: "shift@example.com" }, "test-app-key");
    assert.equal(got.status, 200); assert.equal(got.body.linked, true); assert.ok(Array.isArray(got.body.shifts));
  } finally { server.close(); }
});
