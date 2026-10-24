const API = window.APP_CONFIG.API_BASE;
const TOKEN_KEY = "shiftwatch.token";
let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch {}

const $ = (id) => document.getElementById(id);
let opportunities = [];
let layout = "cards";

// ---------- themes ----------
const THEMES = [
  { id: "ember", name: "Ember", c: "#ef9a4a" },
  { id: "tide", name: "Tide", c: "#3fc2a6" },
  { id: "indigo", name: "Indigo", c: "#7c82ff" },
  { id: "grape", name: "Grape", c: "#c472e8" },
  { id: "paper", name: "Paper", c: "#c76a2a" },
];
const THEME_KEY = "shiftwatch.theme";
function currentTheme() {
  try { return localStorage.getItem(THEME_KEY) || "ember"; } catch { return "ember"; }
}
function applyTheme(id) {
  document.documentElement.setAttribute("data-theme", id);
  try { localStorage.setItem(THEME_KEY, id); } catch {}
  const bar = THEMES.find((t) => t.id === id);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && bar) meta.setAttribute("content", id === "paper" ? "#f4f1e9" : "#0e0b09");
  renderSwatches();
}
function renderSwatches() {
  const active = currentTheme();
  for (const hostId of ["theme-swatches", "theme-pop-swatches"]) {
    const host = $(hostId);
    if (!host) continue;
    host.innerHTML = "";
    for (const t of THEMES) {
      const cell = document.createElement("div");
      cell.className = "theme-cell";
      const b = document.createElement("button");
      b.className = "swatch" + (t.id === active ? " active" : "");
      b.style.background = t.c;
      b.title = t.name;
      b.addEventListener("click", () => applyTheme(t.id));
      cell.appendChild(b);
      const n = document.createElement("div");
      n.className = "swatch-name"; n.textContent = t.name;
      cell.appendChild(n);
      host.appendChild(cell);
    }
  }
}
applyTheme(currentTheme());

// theme popover toggle
document.addEventListener("click", (e) => {
  const pop = $("theme-pop");
  if (!pop) return;
  if (e.target && e.target.id === "theme-btn") { pop.classList.toggle("hidden"); e.stopPropagation(); return; }
  if (!pop.contains(e.target)) pop.classList.add("hidden");
});

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { ...opts, headers });
  let body = {};
  try { body = await res.json(); } catch {}
  return { status: res.status, body };
}
function setToken(t) {
  token = t;
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {}
}

// ---------- view switching ----------
const VIEWS = ["home", "available", "booked", "hours", "settings"];
function go(view) {
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== view));
  document.querySelectorAll(".tab").forEach((p) => p.classList.toggle("active", p.dataset.view === view));
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  if (view === "home") loadHome();
  if (view === "available") loadAvailable();
  if (view === "booked") loadBooked();
  if (view === "hours") loadHours();
  if (view === "settings") loadSettings();
}
document.querySelectorAll(".tab").forEach((p) => p.addEventListener("click", () => go(p.dataset.view)));
document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
$("avatar").addEventListener("click", () => go("settings"));

function enterApp() {
  $("gate").classList.add("hidden");
  $("app").classList.remove("hidden");
  const d = new Date();
  $("today").textContent = "Today is " + d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  go("home");
}
function logout() {
  setToken(null);
  $("app").classList.add("hidden");
  $("gate").classList.remove("hidden");
}

// ---------- connect ----------
$("connect-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("connect-btn"), err = $("connect-error");
  err.textContent = ""; btn.disabled = true; btn.textContent = "Connecting…";
  try {
    const { status, body } = await api("/api/connect", {
      method: "POST",
      body: JSON.stringify({ username: $("u").value.trim(), password: $("p").value }),
    });
    if (status === 200 && body.token) {
      setToken(body.token);
      $("p").value = "";
      $("hello-name").textContent = body.username || "there";
      enterApp();
    } else {
      err.textContent = (body.error || "Couldn't connect.") + (body.detail ? ` (${body.detail})` : "");
    }
  } catch {
    err.textContent = "Couldn't reach the server. Try again in a minute.";
  }
  btn.disabled = false; btn.textContent = "Connect my account";
});

// ---------- home ----------
async function loadHome() {
  const [me, opp, sched, hrs, alerts] = await Promise.all([
    api("/api/me"), api("/api/opportunities"), api("/api/schedule"), api("/api/hours"), api("/api/alerts"),
  ]);
  if (me.status === 401) return logout();
  const opps = opp.body.items || [];
  const booked = sched.body.items || [];
  $("hello-name").textContent = me.body.username || "there";
  $("s-available").textContent = opps.length;
  $("s-booked").textContent = booked.length;
  $("s-hours").textContent = sumHours(hrs.body.approved || []);

  renderHero(booked, opps);

  const list = alerts.body.items || [];
  const box = $("home-alerts");
  box.innerHTML = "";
  $("home-alerts-empty").classList.toggle("hidden", list.length > 0);
  for (const a of list.slice(0, 8)) box.appendChild(alertEl(a));
}

// The hero shows the most useful next thing: your next booked shift, else the
// newest opening, else an all-clear.
function renderHero(booked, opps) {
  const hero = $("hero");
  const tag = $("hero-tag"), title = $("hero-title"), sub = $("hero-sub");
  if (booked.length) {
    const b = booked[0];
    tag.textContent = "Next up";
    title.textContent = b.activity;
    const when = b.date === "Flexible Schedule" ? "Flexible schedule" : [b.date, timeRange(b)].filter(Boolean).join(" · ");
    sub.textContent = [b.org, when].filter(Boolean).join(" — ");
    hero.href = "#"; hero.onclick = (e) => { e.preventDefault(); go("booked"); };
  } else if (opps.length) {
    const newest = opps.find(isRecent) || opps[0];
    tag.textContent = isRecent(newest) ? "New opening" : "Open now";
    title.textContent = newest.name;
    sub.textContent = [newest.org, shiftLabel(newest)].filter(Boolean).join(" — ") || "Tap to sign up";
    hero.href = newest.url; hero.target = "_blank"; hero.onclick = null;
  } else {
    tag.textContent = "All clear";
    title.textContent = "Nothing open right now";
    sub.textContent = "You'll get a ping here the moment a spot opens.";
    hero.href = "#"; hero.onclick = (e) => e.preventDefault();
  }
}

function alertEl(a) {
  const el = document.createElement("a");
  el.className = "alert"; el.href = a.url; el.target = "_blank"; el.rel = "noopener";
  el.innerHTML = `<div class="a-title"></div><div class="a-body"></div><div class="a-when"></div>`;
  el.querySelector(".a-title").textContent = a.title;
  el.querySelector(".a-body").textContent = a.body;
  el.querySelector(".a-when").textContent = timeAgo(a.createdAt);
  return el;
}

// ---------- available ----------
async function loadAvailable() {
  const { status, body } = await api("/api/opportunities");
  if (status === 401) return logout();
  opportunities = body.items || [];
  renderAvailable();
}
$("filter").addEventListener("input", renderAvailable);
document.querySelectorAll(".seg button").forEach((b) =>
  b.addEventListener("click", () => {
    layout = b.dataset.layout;
    document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b));
    renderAvailable();
  }),
);
const shiftLabel = (o) => (o.shifts == null ? "" : o.shifts === 1 ? "1 shift" : `${o.shifts} shifts`);
const isRecent = (o) => o.firstSeenAt && Date.now() - new Date(o.firstSeenAt).getTime() < 24 * 3600 * 1000;
// Prefer the server's verified type; fall back to the name until it's known.
const isFlexible = (o) => (o.flexible == null ? /self-managed|flexible/i.test(o.name || "") : !!o.flexible);
// The activity's type, shown on every item so flexible vs scheduled is clear.
const oppType = (o) => (isFlexible(o) ? "Flexible" : o.shifts != null ? `${o.shifts} shift${o.shifts === 1 ? "" : "s"}` : "Scheduled");
function tagEl(text, cls) {
  const s = document.createElement("span");
  s.className = "tag" + (cls ? " " + cls : "");
  s.textContent = text;
  return s;
}

function renderAvailable() {
  const q = $("filter").value.trim().toLowerCase();
  const items = opportunities.filter((o) => !q || o.name.toLowerCase().includes(q) || (o.org || "").toLowerCase().includes(q));
  const body = $("available-body");
  body.innerHTML = "";
  if (!items.length) { body.innerHTML = `<p class="muted empty-pad">Nothing to show.</p>`; return; }

  if (layout === "cards") {
    const grid = document.createElement("div"); grid.className = "grid";
    for (const o of items) grid.appendChild(oppCard(o));
    body.appendChild(grid);
  } else if (layout === "list") {
    const rows = document.createElement("div"); rows.className = "rows";
    for (const o of items) rows.appendChild(oppRow(o));
    body.appendChild(rows);
  } else {
    const byOrg = new Map();
    for (const o of items) { const k = o.org || "Other"; if (!byOrg.has(k)) byOrg.set(k, []); byOrg.get(k).push(o); }
    for (const [org, list] of byOrg) {
      const g = document.createElement("div"); g.className = "area";
      const h = document.createElement("h3"); h.textContent = org; g.appendChild(h);
      const rows = document.createElement("div"); rows.className = "rows";
      for (const o of list) rows.appendChild(oppRow(o));
      g.appendChild(rows); body.appendChild(g);
    }
  }
}

// Sign Up button for a flexible activity the user hasn't joined yet.
function bookBtn(o) {
  if (!o.canSignUp) return null;
  const b = document.createElement("button");
  b.className = "book"; b.textContent = "Sign up";
  b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); book(o, b); });
  return b;
}
async function book(o, btn) {
  if (!confirm(`Sign up for "${o.name}" on your MyImpactPage account?`)) return;
  btn.disabled = true; btn.textContent = "Signing up…";
  const { status, body } = await api("/api/book", { method: "POST", body: JSON.stringify({ guid: o.guid }) });
  if (status === 401) return logout();
  if (status === 200 && body.ok) {
    btn.textContent = "Signed up ✓";
    setTimeout(loadAvailable, 800);
  } else {
    alert(body.error || "Couldn't sign up. Try on MyImpactPage.");
    btn.disabled = false; btn.textContent = "Sign up";
  }
}

function oppCard(o) {
  const card = document.createElement("div");
  card.className = "oppcard";
  const a = document.createElement("a");
  a.className = "oc-name"; a.href = o.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = o.name;
  const meta = document.createElement("div"); meta.className = "oc-meta";
  meta.textContent = [o.org, o.category].filter(Boolean).join(" · ");
  const tags = document.createElement("div"); tags.className = "oc-tags";
  if (isRecent(o)) tags.appendChild(tagEl("New", "new"));
  tags.appendChild(tagEl(oppType(o), isFlexible(o) ? "amber" : "green"));
  card.append(a, meta, tags);
  const b = bookBtn(o);
  if (b) card.appendChild(b);
  return card;
}

function oppRow(o) {
  const row = document.createElement("div"); row.className = "row";
  const main = document.createElement("div"); main.className = "r-main";
  const a = document.createElement("a");
  a.className = "r-name"; a.href = o.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = o.name;
  a.style.textDecoration = "none"; a.style.color = "inherit";
  const sub = document.createElement("div"); sub.className = "r-sub";
  sub.textContent = [o.org, o.category].filter(Boolean).join(" · ");
  main.append(a, sub);
  const right = document.createElement("div"); right.className = "r-right";
  if (isRecent(o)) right.appendChild(tagEl("New", "new"));
  right.appendChild(tagEl(oppType(o), isFlexible(o) ? "amber" : "green"));
  const b = bookBtn(o);
  if (b) right.appendChild(b);
  row.append(main, right);
  return row;
}

// ---------- booked ----------
async function loadBooked() {
  const body = $("booked-body");
  body.innerHTML = `<p class="muted">Loading…</p>`;
  const { status, body: data } = await api("/api/schedule");
  if (status === 401) return logout();
  const items = data.items || [];
  body.innerHTML = "";
  if (!items.length) { body.innerHTML = `<p class="muted empty-pad">No upcoming shifts booked.</p>`; return; }
  const rows = document.createElement("div"); rows.className = "rows";
  for (const s of items) {
    const row = document.createElement("div"); row.className = "row";
    const when = s.date === "Flexible Schedule" ? "Flexible" : [s.date, timeRange(s)].filter(Boolean).join(" · ");
    row.innerHTML = `<div class="r-main"><div class="r-name"></div><div class="r-sub"></div></div><div class="r-right"></div>`;
    row.querySelector(".r-name").textContent = s.activity;
    row.querySelector(".r-sub").textContent = s.org || "";
    row.querySelector(".r-right").innerHTML = s.date === "Flexible Schedule"
      ? `<span class="tag">Flexible</span>` : "";
    if (s.date !== "Flexible Schedule") row.querySelector(".r-right").textContent = when;
    rows.appendChild(row);
  }
  body.appendChild(rows);
}
const timeRange = (s) => [s.start, s.end].filter(Boolean).join("–");
$("reload-booked").addEventListener("click", loadBooked);

// ---------- hours ----------
let allHours = [];
let goal = null;

async function loadHours() {
  const body = $("hours-body");
  body.innerHTML = `<p class="muted">Loading…</p>`;
  const [hrs, g] = await Promise.all([api("/api/hours"), api("/api/goal")]);
  if (hrs.status === 401) return logout();
  allHours = hrs.body.items || [];
  goal = g.body.goal || null;
  renderGoal();
  renderHours();
}
$("reload-hours").addEventListener("click", loadHours);

// range selector
$("range-preset").addEventListener("change", () => {
  $("range-custom").classList.toggle("hidden", $("range-preset").value !== "custom");
  renderHours();
});
$("range-from").addEventListener("change", renderHours);
$("range-to").addEventListener("change", renderHours);

// Current [from, to] Date window, or null bounds for "all".
function activeRange() {
  const v = $("range-preset").value;
  const now = new Date();
  if (v === "all") return { from: null, to: null };
  if (v === "30") return { from: new Date(Date.now() - 30 * 864e5), to: null };
  if (v === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: null };
  if (v === "year") return { from: new Date(now.getFullYear(), 0, 1), to: null };
  return { from: parseDate($("range-from").value), to: parseDate($("range-to").value) };
}

function inRange(h, range) {
  if (!range.from && !range.to) return true;
  const d = parseDate(h.dateVolunteered);
  if (!d) return false;
  if (range.from && d < startOfDay(range.from)) return false;
  if (range.to && d > endOfDay(range.to)) return false;
  return true;
}

function renderHours() {
  const range = activeRange();
  const items = allHours.filter((h) => inRange(h, range));
  const approved = items.filter((h) => (h.status || "").toLowerCase() === "approved");
  const body = $("hours-body"), sum = $("hours-summary");
  body.innerHTML = "";

  if (!allHours.length) { sum.classList.add("hidden"); body.innerHTML = `<p class="muted empty-pad">No hours logged yet.</p>`; return; }

  sum.classList.remove("hidden");
  sum.innerHTML = `
    <div><span class="hs-num">${sumHours(approved)}</span><span class="hs-label">approved hrs</span></div>
    <div><span class="hs-num">${items.length - approved.length}</span><span class="hs-label">pending</span></div>
    <div><span class="hs-num">${items.length}</span><span class="hs-label">entries</span></div>`;

  if (!items.length) { body.innerHTML = `<p class="muted empty-pad">No hours in this range.</p>`; return; }

  const rows = document.createElement("div"); rows.className = "rows";
  for (const h of items) {
    const row = document.createElement("div"); row.className = "row";
    row.innerHTML = `<div class="r-main"><div class="r-name"></div><div class="r-sub"></div></div><div class="r-right"></div>`;
    row.querySelector(".r-name").textContent = h.activity;
    row.querySelector(".r-sub").textContent = [h.dateVolunteered, h.hours ? h.hours + " hrs" : ""].filter(Boolean).join(" · ");
    const ok = (h.status || "").toLowerCase() === "approved";
    const tag = document.createElement("span");
    tag.className = "tag " + (ok ? "green" : "amber");
    tag.textContent = h.status || "—";
    row.querySelector(".r-right").appendChild(tag);
    rows.appendChild(row);
  }
  body.appendChild(rows);
}

// ---------- goal ----------
function renderGoal() {
  const view = $("goal-view"), form = $("goal-form");
  form.classList.add("hidden"); view.classList.remove("hidden");
  if (!goal) {
    view.innerHTML = `<p class="goal-empty">No goal yet. Set a target like "20 hours by December" and track your progress.</p>`;
    $("goal-edit").textContent = "Set goal";
    return;
  }
  $("goal-edit").textContent = "Edit";
  const range = { from: parseDate(goal.fromDate), to: parseDate(goal.toDate) };
  const done = Number(sumHours(allHours.filter((h) => (h.status || "").toLowerCase() === "approved" && inRange(h, range))));
  const pct = Math.min(100, Math.round((done / goal.targetHours) * 100));
  const rangeLabel = goal.fromDate || goal.toDate
    ? `${fmtDate(goal.fromDate) || "any"} → ${fmtDate(goal.toDate) || "any"}`
    : "any time";
  view.innerHTML = `
    <div class="goal-done">
      <span class="g-num"><b>${done}</b> / ${goal.targetHours} hrs</span>
      <span class="g-range">${rangeLabel}</span>
    </div>
    <div class="progress"><i style="width:${pct}%"></i></div>
    <div class="goal-foot">${pct}% there${pct >= 100 ? " — goal reached! 🎉" : `, ${(goal.targetHours - done).toFixed(1)} to go`}</div>`;
}

$("goal-edit").addEventListener("click", () => {
  $("goal-view").classList.add("hidden");
  $("goal-form").classList.remove("hidden");
  $("goal-clear").classList.toggle("hidden", !goal);
  $("goal-target").value = goal ? goal.targetHours : "";
  $("goal-from").value = goal?.fromDate || "";
  $("goal-to").value = goal?.toDate || "";
});
$("goal-cancel").addEventListener("click", renderGoal);
$("goal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const targetHours = Number($("goal-target").value);
  if (!(targetHours > 0)) return;
  await api("/api/goal", { method: "PUT", body: JSON.stringify({ targetHours, fromDate: $("goal-from").value || null, toDate: $("goal-to").value || null }) });
  goal = { targetHours, fromDate: $("goal-from").value || null, toDate: $("goal-to").value || null };
  renderGoal();
});
$("goal-clear").addEventListener("click", async () => {
  await api("/api/goal", { method: "DELETE" });
  goal = null; renderGoal();
});

// sum "H:MM" (or decimal) hours into a rounded total like "12.5"
function sumHours(list) {
  let mins = 0;
  for (const h of list) {
    const m = String(h.hours || "").match(/^(\d+):(\d+)$/);
    if (m) mins += Number(m[1]) * 60 + Number(m[2]);
    else if (/^\d+(\.\d+)?$/.test(h.hours || "")) mins += Math.round(Number(h.hours) * 60);
  }
  const hrs = mins / 60;
  return Number.isInteger(hrs) ? String(hrs) : hrs.toFixed(1);
}

// date helpers: MyImpactPage uses M/D/YYYY; goal inputs use YYYY-MM-DD
function parseDate(s) {
  if (!s) return null;
  let m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return null;
}
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0);
const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
function fmtDate(s) {
  const d = parseDate(s);
  return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;
}

// ---------- settings ----------
async function loadSettings() {
  const { status, body } = await api("/api/me");
  if (status === 401) return logout();
  $("who").textContent = body.username || "—";
  $("status-line").textContent = body.disconnected
    ? "Login stopped working — reconnect needed."
    : "Connected, checking every few minutes.";
  $("last-check").textContent = body.lastCheckedAt ? timeAgo(body.lastCheckedAt) : "not yet";
}
$("delete-btn").addEventListener("click", async () => {
  if (!confirm("Delete your saved login and all your data? This can't be undone.")) return;
  await api("/api/account", { method: "DELETE" });
  logout();
});
$("test-push").addEventListener("click", () => api("/api/push/test", { method: "POST" }));

// ---------- push ----------
async function enablePush(noteEl, done) {
  const note = (msg) => { if (noteEl) { noteEl.classList.remove("hidden"); noteEl.textContent = msg; } else alert(msg); };
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return note("This browser can't do push. On iPhone, add the app to your Home Screen first.");
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return note("Notifications are blocked. Turn them on in your browser settings.");
  const reg = await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  const { body } = await api("/api/push/key");
  if (!body.key) return note("Push isn't set up on the server yet.");
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(body.key) });
  await api("/api/push/subscribe", { method: "POST", body: JSON.stringify({ subscription: sub }) });
  note("Phone alerts are on for this device.");
  if (done) done();
}
$("enable-push").addEventListener("click", () => enablePush($("push-note")));
$("settings-push").addEventListener("click", () => enablePush(null));
function b64ToU8(base64) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// ---------- util ----------
function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} days ago`;
}

// ---------- boot ----------
if (token) enterApp();
else { $("gate").classList.remove("hidden"); }
