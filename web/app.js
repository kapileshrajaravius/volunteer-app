// VolunTrack web app. Two themes on one layout: "everyday" (default) and
// "departures" (an airport departure board). All data comes from your own
// VolunTrack server, which reads your own MyImpactPage account.

const API = window.APP_CONFIG.API_BASE;
const TOKEN_KEY = "shiftwatch.token";
let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch {}

const $ = (id) => document.getElementById(id);

// Running inside the VolunTrack iPhone app? It hosts this page in a web view,
// draws its own tab bar, and takes messages for the Live Activity, calendar and icon.
const NATIVE = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.voluntrack);
const toNative = (msg) => { try { window.webkit.messageHandlers.voluntrack.postMessage(msg); } catch {} };
const PORTAL = "https://starlaunch.org/portal/";
let INITIAL_VIEW = null;
try {
  const v = new URLSearchParams(location.search).get("view");
  if (["week", "open", "shifts", "hours", "alerts"].includes(v)) INITIAL_VIEW = v;
} catch {}
if (NATIVE) document.documentElement.classList.add("native");
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

// Tiny element builder: h("div", { class: "x", text: "hi", onclick }, child, ...)
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const svg = (inner, cls = "") => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  if (cls) s.setAttribute("class", cls);
  s.innerHTML = inner; return s;
};
const ICON = {
  check: '<path d="M5 12l5 5 9-10"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4M12 13v4M10 15h4"/>',
  hg: '<path d="M6 3H18M6 21H18M7.5 3C7.5 7 10.5 9.5 12 12 10.5 14.5 7.5 17 7.5 21M16.5 3C16.5 7 13.5 9.5 12 12 13.5 14.5 16.5 17 16.5 21"/>',
};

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
let toastTimer = null;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 2800);
}

// ---------- themes ----------
const ACCENTS = {
  everyday: ["var(--ink)"],
  ink: ["#F07A2E", "#60A5FA", "#4ADE80", "#A78BFA"],
  departures: ["#FFC23D", "#7CC7FF", "#5BE49B", "#FF7A59"],
};
const BG = { everyday: matchMedia("(prefers-color-scheme: light)").matches ? "#FAF8F5" : "#0B0C12", ink: "#111214", departures: "#07090F" };
// Each look has its own app icon (A light, B ink, C departures).
const ICONS = { everyday: "ink", ink: "ink", departures: "departures" };
const LABELS = {
  everyday: { open: "Explore", shifts: "My shifts", hours: "Hours", alerts: "Alerts", shiftsTitle: "My shifts" },
  ink: { open: "Open", shifts: "My shifts", hours: "Hours", alerts: "Alerts", shiftsTitle: "My shifts" },
  departures: { open: "Board", shifts: "Passes", hours: "Hours", alerts: "Alerts", shiftsTitle: "My passes" },
};
const theme = () => {
  return "everyday"; // Departures removed (Dec 2026)
};
const dep = () => theme() === "departures";
const accent = () => {
  const saved = store.get("voluntrack.accent." + theme(), "");
  return ACCENTS[theme()].includes(saved) ? saved : ACCENTS[theme()][0];
};
function applyTheme(rerender = true) {
  const t = theme();
  const root = document.documentElement;
  root.setAttribute("data-theme", t);
  if (t === "departures" && !document.getElementById("dep-fonts")) {
    document.head.append(h("link", { id: "dep-fonts", rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Space+Mono:wght@400;700&display=swap" }));
  }
  root.style.setProperty("--accent", accent());
  if (t === "everyday") root.style.setProperty("--on-accent", accent().startsWith("var(") ? "var(--bg)" : "#FFFFFF");
  else root.style.removeProperty("--on-accent");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", BG[t]);
  $("touch-icon").setAttribute("href", `icon-${ICONS[t]}-180.png?v=2`);
  $("fav-icon").setAttribute("href", `icon-${ICONS[t]}-192.png?v=2`);
  document.querySelectorAll("[data-label]").forEach((el) => { el.textContent = LABELS[t][el.dataset.label]; });
  $("shifts-title").textContent = LABELS[t].shiftsTitle;
  flapText($("flap-open"), "DEPARTURES");
  document.querySelectorAll("[data-theme-pick]").forEach((b) => b.classList.toggle("on", b.dataset.themePick === t));
  const sw = $("swatches"); sw.innerHTML = "";
  for (const c of ACCENTS[t]) {
    sw.append(h("button", {
      class: c === accent() ? "on" : "", style: `background:${c}`, "aria-label": "Color " + c,
      onclick: () => { store.set("voluntrack.accent." + t, c); applyTheme(); },
    }));
  }
  if (NATIVE) toNative({ type: "theme", theme: t, accent: accent(), labels: LABELS[t] });
  if (current === "week" && t === "departures") return go("open");
  if (rerender && current) render(current);
}
document.querySelectorAll("[data-theme-pick]").forEach((b) =>
  b.addEventListener("click", () => { store.set("voluntrack.theme", b.dataset.themePick); applyTheme(); }));

// Split-flap tiles. groups: [{v: "02", u: "D"}] or plain text.
function flapText(host, text) {
  host.innerHTML = "";
  for (const c of text) host.append(h("div", { class: "t", text: c }));
}
function flapGroups(host, groups) {
  host.innerHTML = "";
  for (const g of groups) {
    for (const c of g.v) host.append(h("div", { class: "t", text: c }));
    host.append(h("span", { class: "u", text: g.u }));
  }
}

// ---------- navigation ----------
const VIEWS = ["week", "open", "shifts", "hours", "alerts"];
let current = null;
function go(view) {
  current = view;
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== view));
  document.querySelectorAll(".tab").forEach((p) => p.classList.toggle("active", p.dataset.view === view));
  window.scrollTo({ top: 0 });
  load(view);
}
function load(view) {
  if (view === "week") loadWeek();
  if (view === "open") loadOpen();
  if (view === "shifts") loadShifts();
  if (view === "hours") loadHours();
  if (view === "alerts") loadAlerts();
}
// Re-draw from cached data (used when the theme changes).
function render(view) {
  if (view === "week") renderWeek();
  if (view === "open") renderOpen();
  if (view === "shifts") renderShifts();
  if (view === "hours") renderHours();
  if (view === "alerts") renderAlertDays();
}
document.querySelectorAll(".tab").forEach((p) => p.addEventListener("click", () => go(p.dataset.view)));

let me = null;
async function enterApp() {
  $("gate").classList.add("hidden");
  $("app").classList.remove("hidden");
  let opp = null;
  try { opp = new URLSearchParams(location.search).get("opp"); } catch {}
  if (opp) history.replaceState(null, "", location.pathname + (NATIVE ? location.search.replace(/[?&]opp=[^&]*/, "") : ""));
  go(opp ? "open" : INITIAL_VIEW || (dep() ? "open" : "week"));
  if (NATIVE) syncNative();
  if (opp) focusOpp(opp);
  const r = await api("/api/me");
  if (r.status === 401) return logout();
  me = r.body;
  $("avatar").textContent = (me.username || "?").slice(0, 1).toUpperCase();
}
// A "normal" alert opens the app on that shift: scroll to it and open it.
async function focusOpp(guid) {
  for (let i = 0; i < 30; i++) {
    const el = document.querySelector(`[data-guid="${CSS.escape(guid)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 2400);
      const o = opps.find((x) => x.guid === guid);
      if (o) openShift(o);
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}
function logout() {
  setToken(null); closeSheet();
  if (NATIVE) toNative({ type: "shifts", items: [] });
  $("app").classList.add("hidden");
  $("gate").classList.remove("hidden");
}

// ---------- sign in ----------
$("connect-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("connect-btn"), err = $("connect-error");
  err.textContent = ""; btn.disabled = true; btn.textContent = "Signing in…";
  try {
    const { status, body } = await api("/api/connect", {
      method: "POST",
      body: JSON.stringify({ username: $("u").value.trim(), password: $("p").value, tz: localTz(), linkToken: slPending?.linkToken || undefined }),
    });
    if (status === 200 && body.token) {
      setToken(body.token);
      $("p").value = "";
      if (body.slEmail) toast("Linked to your StarLaunch account.");
      setSlPending(null);
      enterApp();
    } else {
      err.textContent = (body.error || "Couldn't sign in.") + (body.detail ? ` (${body.detail})` : "");
    }
  } catch {
    err.textContent = "Couldn't reach VolunTrack. Try again in a minute.";
  }
  btn.disabled = false; btn.textContent = "Sign in";
});

// ---------- bottom sheet ----------
function openSheet(...content) {
  const body = $("sheet-body"); body.innerHTML = "";
  body.append(...content.filter((c) => c != null && c !== false));
  $("scrim").classList.remove("hidden"); $("sheet").classList.remove("hidden");
}
function closeSheet() { $("scrim").classList.add("hidden"); $("sheet").classList.add("hidden"); }
$("scrim").addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

// Account sheet (tap your initial in the corner).
$("avatar").addEventListener("click", async () => {
  const r = await api("/api/me");
  if (r.status === 401) return logout();
  const m = r.body;
  openSheet(
    h("h2", { id: "sheet-title", text: m.username || "Your account" }),
    h("p", { class: "org", text: m.disconnected ? "Your MyImpactPage login stopped working. Sign in again to restart alerts." : "Connected to MyImpactPage." }),
    h("div", { class: "card facts" },
      h("div", { class: "fact" }, h("span", { text: "Last checked" }), h("span", { text: m.lastCheckedAt ? timeAgo(m.lastCheckedAt) : "not yet" })),
      h("div", { class: "fact" }, h("span", { text: "Phones with alerts" }), h("span", { text: String(m.devices ?? 0) })),
      h("div", { class: "fact" }, h("span", { text: "StarLaunch account" }), h("span", { text: m.slEmail || "not linked" }))),
    m.slEmail
      ? h("a", { class: "btn block sl-btn", href: PORTAL, text: "Open StarLaunch" })
      : h("a", { class: "btn block sl-btn", href: PORTAL + "?go=voluntrack&link=1", text: "Link my StarLaunch account" }),
    h("div", { class: "sheet-actions btn-row" },
      h("button", { class: "btn", text: "Sign out", onclick: async () => { await api("/api/logout", { method: "POST" }); logout(); } }),
      h("button", { class: "btn", text: "Delete my data", onclick: deleteAccount })),
  );
});
async function deleteAccount(e) {
  const b = e.currentTarget;
  if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Tap again to delete everything"; return; }
  await api("/api/account", { method: "DELETE" });
  logout(); toast("Your data was deleted.");
}


// ---------- Night look: covers, Week page ----------
const COVERS = ["c-indigo", "c-teal", "c-coral", "c-violet"];
function coverOf(o) {
  const key = String(o.category || o.org || o.name || "");
  let n = 0; for (const c of key) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return COVERS[n % COVERS.length];
}
function agoShort(t) {
  const m = Math.max(1, Math.round((Date.now() - new Date(t).getTime()) / 6e4));
  if (m < 60) return `${m} MIN AGO`;
  const hr = Math.round(m / 60);
  return hr < 24 ? `${hr} HR${hr === 1 ? "" : "S"} AGO` : `${Math.round(hr / 24)}D AGO`;
}
function coverCard(o, label) {
  const flex = isFlexible(o), d = parseDate(o.startDate);
  const when = flex ? "ANYTIME" : d ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toUpperCase().replace(",", " ·") : "SEE TIMES";
  const btn = o.canSignUp ? "Sign up" : joined(o) ? "Joined" : "View";
  return h("button", { class: "cov " + coverOf(o), "data-guid": o.guid, onclick: () => openShift(o) },
    h("span", { class: "when", text: when }),
    label ? h("span", { class: "badge", text: label }) : null,
    h("b", { class: "cov-name", text: nameOf(o) }),
    h("span", { class: "cov-org", text: [o.org, flex ? null : shiftLabel(o)].filter(Boolean).join(" · ") }),
    h("span", { class: "cov-btn" + (o.canSignUp ? "" : " ghost"), text: btn }));
}
function thumbRow(o) {
  const flex = isFlexible(o), d = parseDate(o.startDate);
  const a = fmtShort(o.startDate), b = fmtShort(o.endDate);
  return h("button", { class: "trow", "data-guid": o.guid, onclick: () => openShift(o) },
    h("span", { class: "thumb " + coverOf(o) },
      h("small", { text: flex ? "ANY" : d ? d.toLocaleDateString("en-US", { month: "short" }).toUpperCase() : "TBA" }),
      h("b", { text: flex ? "∞" : d ? String(d.getDate()) : "?" })),
    h("span", { class: "tbody" },
      h("b", {}, nameOf(o), isRecent(o) && !joined(o) ? h("i", { class: "ndot", "aria-label": "New" }) : null),
      h("span", { text: [o.org, o.category, flex ? "anytime" : shiftLabel(o), a && b && a !== b ? `thru ${b}` : null].filter(Boolean).join(" · ") })),
    h("span", { class: "plus" + (o.canSignUp ? " on" : ""), text: o.canSignUp ? "+" : "›" }));
}
const rail = (items) => h("div", { class: "rail" }, items);
const secHead = (title, right, onclick) => h("div", { class: "sec" }, h("b", { text: title }), right ? h(onclick ? "button" : "span", { class: "sec-r", text: right, onclick }) : null);

let weekDay = null; // selected day in the strip (null = whole week)
async function loadWeek() {
  if (!opps.length || !booked.length) $("week-body").replaceChildren(h("div", { class: "empty", text: "Loading…" }));
  const [o, sc, m] = await Promise.all([api("/api/opportunities"), api("/api/schedule"), api("/api/me")]);
  if (o.status === 401 || sc.status === 401) return logout();
  opps = o.body.items || [];
  booked = (sc.body.items || []).map(tidyShift);
  booked.sort((a, b) => (a.cal ? a.cal.start : Infinity) - (b.cal ? b.cal.start : Infinity));
  if (m.body) me = m.body;
  sendShiftsToNative();
  renderWeek();
}
function renderWeek() {
  const today = startOfDay(new Date());
  $("week-date").textContent = today.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  const days = Array.from({ length: 7 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + i));
  const sameDay = (a, b) => a && b && startOfDay(a).getTime() === startOfDay(b).getTime();
  const hasSomething = (d) => booked.some((s) => s.cal && sameDay(s.cal.start, d)) || opps.some((o) => !isFlexible(o) && sameDay(parseDate(o.startDate), d));
  const strip = $("wstrip"); strip.innerHTML = "";
  for (const d of days) {
    const on = weekDay && sameDay(d, weekDay);
    strip.append(h("button", { class: "wd" + (on ? " on" : "") + (sameDay(d, today) ? " today" : ""), onclick: () => { weekDay = on ? null : d; renderWeek(); } },
      h("small", { text: d.toLocaleDateString("en-US", { weekday: "narrow" }) }),
      h("b", { text: String(d.getDate()) }),
      h("i", { class: hasSomething(d) ? "y" : "" })));
  }
  const body = $("week-body"); body.innerHTML = "";
  const end = new Date(today.getTime() + 7 * 864e5);
  const inWeek = (d) => d && d >= today && d < end;
  const pickDay = (d) => (weekDay ? sameDay(d, weekDay) : inWeek(d));

  // shifts an organizer put you on that still need a yes/no
  const waiting = booked.filter((s) => s.pending);
  let needsHost = document.getElementById("week-needs");
  if (!needsHost) { needsHost = h("div", { id: "week-needs" }); body.before(needsHost); }
  needsHost.replaceChildren();
  if (waiting.length) needsHost.append(h("button", { class: "needs-bar", onclick: () => openBooked(waiting[0]) },
    h("b", { text: waiting.length === 1 ? "1 shift needs your OK" : `${waiting.length} shifts need your OK` }),
    h("span", { text: waiting[0].activity + (waiting.length > 1 ? " and more" : "") + " ›" })));
  // booked
  const mine = booked.filter((s) => s.cal && s.cal.start > Date.now() - 3600e3 && pickDay(s.cal.start));
  const dayName = weekDay ? weekDay.toLocaleDateString("en-US", { weekday: "long" }) : null;
  if (mine.length) {
    const nx = mine[0], ms = nx.cal.start - Date.now();
    const rel = ms < 3600e3 ? "starting soon" : `in ${Math.floor(ms / 864e5) ? Math.floor(ms / 864e5) + "d " : ""}${Math.floor(ms / 36e5) % 24}h`;
    body.append(secHead(weekDay ? `${dayName} · booked` : "You're booked", rel));
    for (const s of mine) {
      const d = s.cal.start;
      body.append(h("div", { class: "booked tap" + (s.pending ? " pend" : ""), role: "button", tabindex: "0", onclick: () => openBooked(s) },
        h("div", { class: "tm" }, s.cal.allDay ? "All day" : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/ [AP]M/, ""),
          h("small", { text: d.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase() + (s.cal.allDay ? "" : " · " + d.toLocaleTimeString("en-US", { hour: "numeric" }).replace(/^\d+ /, "")) })),
        h("div", { class: "bbody" }, s.pending ? h("em", { class: "needs", text: "Needs your OK" }) : null, h("b", { text: s.activity }), h("span", { text: [s.org, s.start && s.end ? `${s.start} – ${s.end}` : null].filter(Boolean).join(" · ") })),
        calMenuBtn(s)));
    }
  } else {
    body.append(secHead(weekDay ? `${dayName}` : "You're booked"), h("div", { class: "quiet", text: weekDay ? "Nothing booked that day." : "Nothing booked this week yet." }));
  }
  // open shifts this week (or that day), newest first, plus anytime ones
  const open = opps.filter((o) => !joined(o) && (isFlexible(o) ? !weekDay : pickDay(parseDate(o.startDate))));
  open.sort((a, b) => (isRecent(b) - isRecent(a)) || ((parseDate(a.startDate) || Infinity) - (parseDate(b.startDate) || Infinity)));
  body.append(secHead("Open shifts", open.length ? `${open.length} ${weekDay ? "that day" : "this week"}` : null));
  if (open.length) body.append(rail(open.slice(0, 10).map((o) => coverCard(o, isRecent(o) ? "NEW" : null))));
  else body.append(h("div", { class: "quiet", text: "No open shifts here yet. You'll get an alert when one drops." }));
  body.append(h("button", { class: "see-all", text: "See all my shifts ›", onclick: () => go("shifts") }));
  // Two groups: your booked shifts (with "See all" right under them), then open shifts.
  const kids = [...body.children];
  const split = kids.findIndex((k, i) => i > 0 && k.classList.contains("sec"));
  const seeAll = kids.find((k) => k.classList.contains("see-all"));
  const a = h("div", { class: "wk-a" }), b = h("div", { class: "wk-b" });
  kids.forEach((k, i) => { if (k !== seeAll) (split > 0 && i >= split ? b : a).append(k); });
  if (seeAll) a.append(seeAll);
  body.replaceChildren(a, b);
}

// ---------- open shifts ----------
let opps = [];
let oppFilter = "all";
async function loadOpen() {
  const [o, m] = await Promise.all([api("/api/opportunities"), api("/api/me")]);
  if (o.status === 401) return logout();
  opps = o.body.items || [];
  if (m.body) me = m.body;
  renderOpen();
}
$("filter").addEventListener("input", renderOpen);

// "Homework Help (Self-Managed)" -> "Homework Help"; the Flexible tag says it.
const nameOf = (o) => String(o.name || "").replace(/\s*[(\[]\s*(self[- ]managed|flexible)\s*[)\]]\s*$/i, "") || o.name;
const isRecent = (o) => o.firstSeenAt && Date.now() - new Date(o.firstSeenAt).getTime() < 24 * 3600 * 1000;
const isFlexible = (o) => (o.flexible == null ? /self-managed|flexible/i.test(o.name || "") : !!o.flexible);
const joined = (o) => isFlexible(o) && o.canSignUp === false;
const shiftLabel = (o) => (o.shifts == null ? "" : o.shifts === 1 ? "1 shift" : `${o.shifts} shifts`);
// One status per shift, in priority order.
function status(o) {
  if (joined(o)) return { kind: "done", ev: "Joined", dep: "On board" };
  if (isRecent(o)) return { kind: "new", ev: "New", dep: "Boarding" };
  if (isFlexible(o)) return { kind: "flex", ev: "Flexible", dep: "Anytime" };
  return { kind: "open", ev: "Open", dep: "Open" };
}
function stChip(s) {
  return h("span", { class: "st " + s.kind }, h("span", { class: "dot" }), dep() ? s.dep : s.ev);
}
function whenText(o) {
  if (isFlexible(o)) return "Any time";
  const a = fmtShort(o.startDate), b = fmtShort(o.endDate);
  const dates = a && b && a !== b ? `${a} – ${b}` : a || "";
  return [dates, shiftLabel(o)].filter(Boolean).join(" · ") || "See times";
}

function renderOpen() {
  const q = $("filter").value.trim().toLowerCase();
  const counts = { all: opps.length, new: opps.filter(isRecent).length, flex: opps.filter(isFlexible).length };
  const chips = $("open-chips"); chips.innerHTML = "";
  for (const [id, label] of [["all", "All"], ["new", "New"], ["flex", dep() ? "Flexible" : "Anytime"]]) {
    chips.append(h("button", { class: "chip-btn" + (oppFilter === id ? " on" : ""), onclick: () => { oppFilter = id; renderOpen(); } },
      label, h("span", { class: "n", text: String(counts[id]) })));
  }
  const checked = me && me.lastCheckedAt ? timeAgo(me.lastCheckedAt) : null;
  $("open-sub-text").textContent = dep()
    ? (checked ? `Updated ${checked}` : "Live")
    : [counts.new ? `${counts.new} new today` : "Nothing new today", checked && `checked ${checked}`].filter(Boolean).join(" · ");

  const list = opps
    .filter((o) => oppFilter === "all" || (oppFilter === "new" ? isRecent(o) : isFlexible(o)))
    .filter((o) => !q || o.name.toLowerCase().includes(q) || (o.org || "").toLowerCase().includes(q) || (o.category || "").toLowerCase().includes(q));
  const body = $("open-body"); body.innerHTML = "";
  if (!list.length) {
    body.append(h("div", { class: "empty", text: opps.length ? "Nothing matches that." : "No open shifts right now. You'll get an alert when one opens." }));
    return;
  }
  if (dep()) {
    const board = h("div", { class: "board" },
      h("div", { class: "board-head" }, h("span", { text: "DATE" }), h("span", { text: "SHIFT" }), h("span", { text: "STATUS" })));
    for (const o of list) board.append(boardRow(o));
    body.append(board);
  } else {
    const fresh = list.filter((o) => isRecent(o) && !joined(o));
    const rest = list.filter((o) => !fresh.includes(o));
    rest.sort((a, b) => (parseDate(a.startDate) || Infinity) - (parseDate(b.startDate) || Infinity));
    if (fresh.length) {
      body.append(secHead("Just dropped", `${fresh.length} new`));
      body.append(rail(fresh.map((o) => coverCard(o, o.firstSeenAt ? agoShort(o.firstSeenAt) : "NEW"))));
    }
    if (rest.length) {
      body.append(secHead(fresh.length ? "Coming up" : "Open shifts"));
      body.append(h("div", { class: "tlist" }, rest.map(thumbRow)));
    }
  }
}
function oppCard(o) {
  const s = status(o);
  const cta = o.canSignUp ? h("span", { class: "cta", text: "Sign up" }) : h("span", { class: "cta quiet", text: "Details ›" });
  return h("button", { class: "opp" + (s.kind === "done" ? " muted" : ""), "data-guid": o.guid, onclick: () => openShift(o) },
    h("div", { class: "top" },
      h("div", {}, h("div", { class: "name", text: nameOf(o) }), h("div", { class: "org", text: [o.category, o.org].filter(Boolean).join(" · ") })),
      s.kind === "open" ? null : stChip(s)),
    h("div", { class: "bottom" }, h("span", { class: "when", text: whenText(o) }), cta));
}
// Light/Dark: one row per shift inside a grouped list, date first (same look as My shifts and Hours).
function oppRow(o) {
  const s = status(o);
  const flex = isFlexible(o);
  const d = parseDate(o.startDate);
  const a = fmtShort(o.startDate), b = fmtShort(o.endDate);
  const meta = [flex ? "Any time" : a && b && a !== b ? `Through ${b}` : null, flex ? null : shiftLabel(o), o.category].filter(Boolean).join(" · ");
  return h("button", { class: "item opp-row" + (s.kind === "done" ? " muted" : ""), "data-guid": o.guid, onclick: () => openShift(o) },
    h("div", { class: "datetile" + (flex ? " any" : "") },
      h("small", { text: flex ? "ANY" : d ? d.toLocaleDateString("en-US", { month: "short" }).toUpperCase() : "TBA" }),
      h("b", { text: flex ? "—" : d ? String(d.getDate()) : "?" })),
    h("div", { class: "body" },
      h("b", {}, nameOf(o), s.kind === "new" ? h("span", { class: "newdot", "aria-label": "New" }) : null),
      h("span", { text: meta })),
    o.canSignUp ? h("span", { class: "cta", text: "Sign up" })
      : s.kind === "done" ? h("span", { class: "tag", text: "Joined" })
      : h("span", { class: "chev", text: "›" }));
}
function boardRow(o) {
  const s = status(o);
  const flex = isFlexible(o);
  const d = parseDate(o.startDate);
  return h("button", { class: "brow" + (s.kind === "done" ? " muted" : ""), "data-guid": o.guid, onclick: () => openShift(o) },
    h("span", { class: "when" },
      h("span", { class: "d", text: flex ? "ANY DAY" : d ? d.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase() : "FROM" }),
      h("span", { class: "tm", text: flex ? "FLEX" : d ? `${d.getMonth() + 1}/${d.getDate()}` : "— —" })),
    h("span", { class: "mid" },
      h("span", { class: "nm" }, h("span", { text: nameOf(o) }), isRecent(o) && !joined(o) ? h("span", { class: "newtag", text: "NEW" }) : null),
      h("span", { class: "og", text: o.org || o.category || "" })),
    h("span", { class: "rt" }, stChip(s), h("span", { class: "sp", text: joined(o) ? "" : flex ? "OPEN" : (shiftLabel(o) || "").toUpperCase() })));
}

// Shift details. Flexible activities can be joined right here; scheduled ones
// are picked on MyImpactPage (VolunTrack can't choose a time slot yet).
function openShift(o) {
  const s = status(o);
  const flex = isFlexible(o);
  const dates = flex ? "Any time" : [fmtShort(o.startDate), fmtShort(o.endDate)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" – ") || "See MyImpactPage";
  const actions = h("div", { class: "sheet-actions" });
  if (o.canSignUp) {
    const b = h("button", { class: "btn primary block", text: dep() ? "Board this shift" : "Sign up" });
    b.addEventListener("click", () => signUp(o, b, actions));
    actions.append(b, h("p", { class: "fine", text: "This signs you up on MyImpactPage." }));
  } else if (joined(o)) {
    actions.append(h("div", { class: "confirm" }, svg(ICON.check), "You've joined this one."),
      h("a", { class: "btn block", href: o.url, target: "_blank", rel: "noopener", style: "display:flex;align-items:center;justify-content:center;text-decoration:none", text: "Open on MyImpactPage" }));
  } else {
    actions.append(h("div", { class: "empty", text: "Loading times…" }));
    loadSlots(o, actions);
  }

  const plain = h("div", { class: "card facts plain" },
    h("div", { class: "fact" }, h("span", { text: "Dates" }), h("span", { text: dates })),
    h("div", { class: "fact" }, h("span", { text: "Type" }), h("span", { text: flex ? "Flexible (no set time)" : "Set times" })),
    !flex && o.shifts != null ? h("div", { class: "fact" }, h("span", { text: "Shifts" }), h("span", { text: String(o.shifts) })) : null,
    o.category ? h("div", { class: "fact" }, h("span", { text: "Area" }), h("span", { text: o.category })) : null);

  const d = parseDate(o.startDate);
  const pass = h("div", { class: "pass" },
    h("div", { class: "pass-top" },
      h("div", { class: "route" },
        h("div", { class: "code" }, h("small", { text: "From" }), h("b", { text: "YOU" })),
        h("div", { class: "path" }, h("i"), svg(ICON.hg), h("i")),
        h("div", { class: "code r" }, h("small", { text: "To" }), h("b", { text: orgCode(o.org) }))),
      h("div", { class: "route-names" }, h("span", { text: "Volunteer" }), h("span", { text: o.org || "" })),
      h("div", { class: "pass-fields" },
        h("div", {}, h("small", { text: "Date" }), h("b", { text: flex ? "ANYTIME" : d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase() : "TBA" })),
        h("div", {}, h("small", { text: "Type" }), h("b", { text: flex ? "FLEX" : "SET TIMES" })),
        h("div", {}, h("small", { text: "Shifts" }), h("b", { text: flex ? "OPEN" : String(o.shifts ?? "—") })))),
    h("div", { class: "perf" }, h("i")),
    h("div", { class: "pass-stub" }, h("small", { text: s.dep }), barcode()));

  openSheet(
    stChip(s),
    h("h2", { id: "sheet-title", text: nameOf(o) }),
    h("p", { class: "org", text: [o.org, o.category].filter(Boolean).join(" · ") }),
    plain, pass, actions,
  );
}
// Scheduled activity: list its time slots and book one right here.
async function loadSlots(o, host) {
  const { status, body } = await api("/api/slots?guid=" + encodeURIComponent(o.guid));
  if (status === 401) return logout();
  host.innerHTML = "";
  const today = startOfDay(new Date());
  const slots = (body.slots || [])
    .map((sl) => {
      const day = parseDate(sl.date);
      const start = withTime(day, sl.start);
      const end = withTime(day, sl.end);
      return { ...sl, day, start, end: end && start && end > start ? end : start ? new Date(start.getTime() + 3600e3) : null };
    })
    .filter((sl) => sl.day && sl.day >= today)
    .slice(0, 40);
  const mipLink = h("a", { class: "fine", href: o.url, target: "_blank", rel: "noopener", style: "display:block;text-align:center", text: "Open on MyImpactPage" });
  if (status !== 200 || !slots.length) {
    host.append(h("div", { class: "empty", text: status === 200 ? "No upcoming times listed." : "Couldn't load the times. Try again in a minute." }), mipLink);
    return;
  }
  let picked = slots.find((sl) => sl.state === "open") || null;
  const list = h("div", { class: "slots", role: "radiogroup", "aria-label": "Pick a time" });
  const btn = h("button", { class: "btn primary block" });
  const label = (sl) => `${sl.day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${sl.start ? fmtTime(sl.start) : ""}`;
  const draw = () => {
    list.innerHTML = "";
    for (const sl of slots) {
      const on = picked === sl;
      const note = sl.state === "full" ? "Full" : sl.state === "booked" ? "You're on it" : sl.state === "open" ? openingsText(sl.openings) : "Not open";
      list.append(h("button", {
        class: "slot" + (on ? " on" : "") + (sl.state !== "open" ? " off" : ""),
        role: "radio", "aria-checked": String(on), disabled: sl.state !== "open",
        onclick: () => { picked = sl; btn.dataset.armed = ""; draw(); },
      },
        h("span", { class: "radio" }),
        h("span", { class: "when" },
          h("b", { text: sl.day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) }),
          h("span", { text: [sl.start && fmtTime(sl.start), sl.end && fmtTime(sl.end)].filter(Boolean).join(" – ") })),
        h("span", { class: "note", text: note })));
    }
    btn.disabled = !picked;
    btn.textContent = !picked ? "No open times" : btn.dataset.armed === "1" ? "Tap again to confirm" : (dep() ? "Board the " : "Sign up for ") + label(picked);
  };
  btn.addEventListener("click", async () => {
    if (!picked) return;
    if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; draw(); return; }
    btn.disabled = true; btn.textContent = "Signing up…";
    const r = await api("/api/book-shift", { method: "POST", body: JSON.stringify({ guid: o.guid, shiftId: picked.id }) });
    if (r.status === 401) return logout();
    if (r.status === 200 && r.body.ok) {
      const shift = { activity: nameOf(o), org: o.org || "", date: picked.date };
      const cal = { allDay: false, start: picked.start, end: picked.end };
      host.innerHTML = "";
      host.append(
        h("div", { class: "confirm" }, svg(ICON.check), (dep() ? "You're on board · " : "You're signed up · ") + label(picked)),
        h("div", { class: "btn-row" },
          h("button", { class: "btn", text: NATIVE ? "Add to Calendar" : "Apple Calendar", onclick: () => downloadIcs(shift, cal) }),
          h("button", { class: "btn", text: "Google Calendar", onclick: () => window.open(googleCalUrl(shift, cal), "_blank", "noopener") })));
      if (current === "shifts") loadShifts(); else if (NATIVE) syncNative();
    } else {
      btn.dataset.armed = ""; draw();
      toast(r.body.error || "Couldn't sign up. Try on MyImpactPage.");
      if (r.body.reason === "FULL" || r.body.reason === "ALREADY") loadSlots(o, host);
    }
  });
  draw();
  host.append(h("p", { class: "section-label", text: "Pick a time" }), list, h("div", { class: "sheet-actions" }, btn,
    h("p", { class: "fine", text: "This signs you up on MyImpactPage." })), mipLink);
}
const fmtTime = (d) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
function openingsText(s) {
  const m = String(s || "").match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return "Open";
  const n = Number(m[1]);
  return n === 1 ? "1 spot left" : `${n} spots left`;
}

async function signUp(o, btn, actions) {
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1"; btn.textContent = "Tap again to confirm"; return;
  }
  btn.disabled = true; btn.textContent = "Signing up…";
  const { status, body } = await api("/api/book", { method: "POST", body: JSON.stringify({ guid: o.guid }) });
  if (status === 401) return logout();
  if (status === 200 && body.ok) {
    o.canSignUp = false; o.flexible = true;
    actions.innerHTML = "";
    actions.append(h("div", { class: "confirm" }, svg(ICON.check), dep() ? "You're on board." : "You're signed up."));
    renderOpen();
  } else {
    btn.disabled = false; btn.dataset.armed = ""; btn.textContent = dep() ? "Board this shift" : "Sign up";
    toast(body.error || "Couldn't sign up. Try on MyImpactPage.");
  }
}
function orgCode(org) {
  const words = String(org || "").split(/\s+/).filter((w) => w && !/^(of|the|and|for|&)$/i.test(w));
  return (words.map((w) => w[0]).join("").slice(0, 3) || "ORG").toUpperCase();
}
function barcode() {
  const p = [3,1,2,1,1,3,2,1,1,2,3,1,2,1,1,2,1,3,1,2,2,1,1,3,1,2,1,1,2,3,1,1,2,1,3,1,2,1,1,2];
  return h("div", { class: "barcode", "aria-hidden": "true" }, p.map((w) => h("i", { style: `width:${w}px` })));
}

// ---------- my shifts ----------
let booked = [];
async function loadShifts() {
  const body = $("shifts-body");
  body.innerHTML = ""; body.append(h("div", { class: "empty", text: "Loading…" }));
  const { status, body: data } = await api("/api/schedule");
  if (status === 401) return logout();
  booked = (data.items || []).map(tidyShift);
  booked.sort((a, b) => (a.cal ? a.cal.start : Infinity) - (b.cal ? b.cal.start : Infinity));
  sendShiftsToNative();
  renderShifts();
}
function renderShifts() {
  const body = $("shifts-body"); body.innerHTML = "";
  if (!booked.length) {
    body.append(h("div", { class: "empty", text: "No shifts booked yet. Find one in " + LABELS[theme()].open + "." }));
    return;
  }
  const upcoming = booked.filter((s) => s.cal && s.cal.start > Date.now() - 3600e3);
  const next = upcoming[0] || null;
  if (dep()) {
    if (next) {
      const ms = next.cal.start - Date.now();
      const d = Math.max(0, Math.floor(ms / 864e5)), hr = Math.max(0, Math.floor(ms / 36e5) % 24), mi = Math.max(0, Math.floor(ms / 6e4) % 60);
      const flap = h("div", { class: "flap", "aria-label": `Next shift in ${d} days ${hr} hours` });
      flapGroups(flap, [{ v: pad(d), u: "D" }, { v: pad(hr), u: "H" }, { v: pad(mi), u: "M" }]);
      body.append(h("div", { class: "next" }, h("span", { class: "countdown-label", text: "NEXT SHIFT IN" }), flap));
    }
    body.append(h("div", { class: "tickets" }, booked.map(ticket)));
    return;
  }
  if (next) {
    const days = Math.round((startOfDay(next.cal.start) - startOfDay(new Date())) / 864e5);
    body.append(h("div", { class: "next" },
      h("div", { class: "row-between" }, h("span", { class: "lbl", text: "Next up" }), h("span", { class: "pill", text: days <= 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days` })),
      h("div", {}, h("h3", { text: next.activity }), h("p", { text: [whenBooked(next), next.org].filter(Boolean).join(" · ") })),
      h("div", { class: "two" },
        h("button", { text: "Apple Calendar", onclick: () => downloadIcs(next, next.cal) }),
        h("button", { text: "Google Calendar", onclick: () => window.open(googleCalUrl(next, next.cal), "_blank", "noopener") })),
      h("button", { class: "next-manage", text: next.pending ? "Confirm or decline ›" : "Manage shift ›", onclick: () => openBooked(next) })));
  }
  const rest = booked.filter((s) => s !== next);
  if (rest.length) {
    body.append(h("p", { class: "section-label", text: "Coming up" }));
    body.append(h("div", { class: "card list" }, rest.map((s) => {
      const d = s.cal ? s.cal.start : null;
      return h("div", { class: "item tap", role: "button", tabindex: "0", onclick: () => openBooked(s) },
        h("div", { class: "datetile" },
          h("small", { text: d ? d.toLocaleDateString("en-US", { month: "short" }).toUpperCase() : "ANY" }),
          h("b", { text: d ? String(d.getDate()) : "—" })),
        h("div", { class: "body" }, s.pending ? h("em", { class: "needs", text: "Needs your OK" }) : null, h("b", { text: s.activity }), h("span", { text: [whenBooked(s), s.org].filter(Boolean).join(" · ") })),
        s.cal ? calMenuBtn(s) : null);
    })));
  }
}
function ticket(s) {
  const flex = !s.cal;
  const d = s.cal ? s.cal.start : null;
  const stub = flex
    ? [h("span", { class: "flexstub", text: "FLEX" }), h("span", { class: "flexnote", text: "No set time" })]
    : [h("small", { text: "ADD TO" }),
       h("button", { class: "dark", text: "Apple", onclick: () => downloadIcs(s, s.cal) }),
       h("button", { text: "Google", onclick: () => window.open(googleCalUrl(s, s.cal), "_blank", "noopener") })];
  return h("div", { class: "ticket tap", role: "button", tabindex: "0", onclick: (e) => { if (!e.target.closest("button")) openBooked(s); } },
    h("div", { class: "tmain" },
      h("div", {},
        h("span", { class: "ttag" + (flex ? " flex" : ""), text: flex ? "FLEXIBLE" : "CONFIRMED" }),
        h("h3", { text: s.activity }),
        h("div", { class: "tor", text: s.org || "" })),
      h("div", { class: "tf" },
        h("div", {}, h("small", { text: "DATE" }), h("b", { text: d ? `${d.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()} ${d.getMonth() + 1}/${d.getDate()}` : "ANYTIME" })),
        h("div", {}, h("small", { text: "TIME" }), h("b", { text: d && !s.cal.allDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : "— —" })))),
    h("div", { class: "tcut" }),
    h("div", { class: "notch t" }), h("div", { class: "notch b" }),
    h("div", { class: "tstub" }, stub));
}
// A booked shift: details plus Confirm / Decline (if the organizer is waiting
// on you) or Cancel. Changes need a second tap, like signing up.
const ASSIGNMENTS_URL = "https://app.betterimpact.com/Volunteer/Schedule/Assignments";
function openBooked(s) {
  const actions = h("div", { class: "sheet-actions" });
  const mip = h("a", { class: "fine", href: ASSIGNMENTS_URL, target: "_blank", rel: "noopener", style: "display:block;text-align:center", text: "Open my schedule on MyImpactPage" });
  const act = (action, label, armedLabel, cls) => {
    const b = h("button", { class: "btn block " + cls, text: label });
    b.addEventListener("click", async () => {
      if (b.dataset.armed !== "1") {
        actions.querySelectorAll("button").forEach((x) => { if (x !== b && x.dataset.armed) { x.dataset.armed = ""; x.textContent = x.dataset.label; } });
        b.dataset.armed = "1"; b.textContent = armedLabel; return;
      }
      actions.querySelectorAll("button").forEach((x) => (x.disabled = true));
      b.textContent = action === "confirm" ? "Confirming…" : "Cancelling…";
      const r = await api("/api/shift-action", { method: "POST", body: JSON.stringify({ assignmentId: s.assignmentId, action }) });
      if (r.status === 401) return logout();
      if (r.status === 200 && r.body.ok) {
        actions.replaceChildren(h("div", { class: "confirm" }, svg(ICON.check), action === "confirm" ? "Confirmed. You're on it." : "Cancelled. You're off this shift."));
        if (action === "confirm") s.pending = false; else booked = booked.filter((x) => x !== s);
        if (current === "week") renderWeek(); else if (current === "shifts") renderShifts();
        if (NATIVE) syncNative();
      } else {
        toast(r.body.error || "Couldn't change it. Try on MyImpactPage.");
        actions.querySelectorAll("button").forEach((x) => { x.disabled = false; x.dataset.armed = ""; x.textContent = x.dataset.label; });
      }
    });
    b.dataset.label = label;
    return b;
  };
  if (s.assignmentId && s.pending) {
    actions.append(h("div", { class: "btn-row" },
      act("confirm", "Confirm", "Tap again to confirm", "primary"),
      act("cancel", "Decline", "Tap again to decline", "danger")));
  } else if (s.assignmentId && s.canCancel) {
    actions.append(act("cancel", "Cancel this shift", "Tap again to cancel", "danger"),
      h("p", { class: "fine", text: "This takes you off the shift on MyImpactPage. Someone else can grab the spot." }));
  } else {
    actions.append(h("p", { class: "fine", text: s.cal ? "MyImpactPage doesn't let you drop this one here. Contact the organizer if you can't make it." : "Anytime activities don't have a shift to cancel." }));
  }
  openSheet(
    h("h2", { id: "sheet-title", text: s.activity }),
    h("p", { class: "org", text: [whenBooked(s), s.org].filter(Boolean).join(" · ") }),
    s.pending ? h("p", { class: "needs-note", text: "The organizer put you on this shift. Confirm if you can make it, or decline so they can find someone else." }) : null,
    s.cal ? h("div", { class: "btn-row" },
      h("button", { class: "btn", text: NATIVE ? "Add to Calendar" : "Apple Calendar", onclick: () => downloadIcs(s, s.cal) }),
      h("button", { class: "btn", text: "Google Calendar", onclick: () => window.open(googleCalUrl(s, s.cal), "_blank", "noopener") })) : null,
    actions, mip);
}
// MyImpactPage's start time can carry a trailing " - " from its own layout.
function tidyShift(x) {
  const t = (v) => (v ? String(v).replace(/\s*[-–]\s*$/, "").trim() || null : v);
  const s = { ...x, start: t(x.start), end: t(x.end) };
  return { ...s, cal: calDates(s) };
}
function whenBooked(s) {
  if (!s.cal) return "Flexible";
  const d = s.cal.start;
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return s.cal.allDay ? day : `${day} · ${[s.start, s.end].filter(Boolean).join(" – ")}`;
}
function calMenuBtn(s) {
  const wrap = h("div", { class: "cal-wrap", onclick: (e) => e.stopPropagation() });
  const menu = h("div", { class: "cal-menu hidden" },
    h("a", { class: "cal-opt", href: googleCalUrl(s, s.cal), target: "_blank", rel: "noopener", text: "Google Calendar" }),
    h("button", { class: "cal-opt", text: "Apple / other (.ics)", onclick: () => { downloadIcs(s, s.cal); menu.classList.add("hidden"); } }));
  const btn = h("button", { class: "icon-btn", "aria-label": `Add ${s.activity} to calendar`, onclick: (e) => {
    e.stopPropagation();
    document.querySelectorAll(".cal-menu").forEach((m) => { if (m !== menu) m.classList.add("hidden"); });
    menu.classList.toggle("hidden");
  } }, svg(ICON.cal));
  wrap.append(btn, menu);
  return wrap;
}
document.addEventListener("click", () => document.querySelectorAll(".cal-menu").forEach((m) => m.classList.add("hidden")));

// ---------- calendar export ----------
function calDates(s) {
  if (!s.date || s.date === "Flexible Schedule") return null;
  const day = parseDate(s.date);
  if (!day) return null;
  const start = withTime(day, s.start);
  if (!start) return { allDay: true, start: day };
  let end = withTime(day, s.end);
  if (!end || end <= start) end = new Date(start.getTime() + 60 * 60 * 1000);
  return { allDay: false, start, end };
}
const pad = (n) => String(n).padStart(2, "0");
const calStamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const calDay = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
function calRange(c) {
  if (!c.allDay) return `${calStamp(c.start)}/${calStamp(c.end)}`;
  return `${calDay(c.start)}/${calDay(new Date(c.start.getTime() + 864e5))}`;
}
function googleCalUrl(s, c) {
  const p = new URLSearchParams({
    action: "TEMPLATE", text: s.activity || "Volunteer shift", dates: calRange(c),
    details: `Volunteer shift${s.org ? ` with ${s.org}` : ""}. Booked through VolunTrack.`,
  });
  if (s.org) p.set("location", s.org);
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
const icsEsc = (t) => String(t || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
function downloadIcs(s, c) {
  if (NATIVE) {
    return toNative({ type: "addEvent", title: s.activity || "Volunteer shift", location: s.org || "",
      start: c.start.toISOString(), end: (c.end || new Date(c.start.getTime() + 864e5)).toISOString(), allDay: !!c.allDay });
  }
  const when = c.allDay
    ? `DTSTART;VALUE=DATE:${calDay(c.start)}\r\nDTEND;VALUE=DATE:${calDay(new Date(c.start.getTime() + 864e5))}`
    : `DTSTART:${calStamp(c.start)}\r\nDTEND:${calStamp(c.end)}`;
  const text = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//VolunTrack//EN", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT", `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@voluntrack`,
    `DTSTAMP:${calStamp(new Date())}`, `SUMMARY:${icsEsc(s.activity || "Volunteer shift")}`,
    when, s.org ? `LOCATION:${icsEsc(s.org)}` : "", `DESCRIPTION:${icsEsc("Volunteer shift booked through VolunTrack.")}`,
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/calendar" })), download: `${(s.activity || "shift").replace(/[^\w]+/g, "-").slice(0, 40)}.ics` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- hours ----------
let allHours = [];
let goal = null;
let range = "all";
async function loadHours() {
  $("hours-body").innerHTML = ""; $("hours-body").append(h("div", { class: "empty", text: "Loading…" }));
  const [hrs, g] = await Promise.all([api("/api/hours"), api("/api/goal")]);
  if (hrs.status === 401) return logout();
  allHours = hrs.body.items || [];
  goal = g.body.goal || null;
  renderHours();
}
const approvedOf = (list) => list.filter((x) => (x.status || "").toLowerCase() === "approved");
function rangeBounds(id) {
  const now = new Date();
  if (id === "30") return { from: new Date(Date.now() - 30 * 864e5), to: null };
  if (id === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: null };
  if (id === "year") return { from: new Date(now.getFullYear(), 0, 1), to: null };
  return { from: null, to: null };
}
function inRange(x, r) {
  if (!r.from && !r.to) return true;
  const d = parseDate(x.dateVolunteered);
  if (!d) return false;
  if (r.from && d < startOfDay(r.from)) return false;
  if (r.to && d > endOfDay(r.to)) return false;
  return true;
}
function renderHours() {
  $("goal-edit").textContent = goal ? "Edit goal" : "Set goal";
  // goal card
  const card = $("goal-card"); card.innerHTML = "";
  const totalApproved = Number(sumHours(approvedOf(allHours)));
  if (!goal) {
    if (!dep()) {
      card.append(h("div", { class: "wrapped" },
        h("small", { text: "APPROVED SO FAR" }),
        h("div", { class: "big", text: fmtHrs(totalApproved) }),
        h("div", { class: "of", text: "hours volunteered" }),
        h("button", { class: "wbtn", text: "Set a goal", onclick: editGoal })));
    } else card.append(
      dep() ? hourglass(0) : gauge(0, String(totalApproved), "approved hrs"),
      h("div", { class: "goal-empty" },
        h("p", { text: `${fmtHrs(totalApproved)} approved hours so far. Set a goal to track progress toward it.` }),
        h("button", { class: "btn primary", text: "Set a goal", onclick: editGoal })));
  } else {
    const gr = { from: parseDate(goal.fromDate), to: parseDate(goal.toDate) };
    const done = Number(sumHours(approvedOf(allHours.filter((x) => inRange(x, gr)))));
    const p = Math.min(1, done / goal.targetHours);
    const left = Math.max(0, goal.targetHours - done);
    const due = goal.toDate ? fmtShort(goal.toDate) : null;
    if (dep()) {
      card.append(hourglass(p), h("div", { class: "dep-stats" },
        h("small", { text: "GOAL" }),
        h("div", { class: "big" }, h("b", { text: fmtHrs(done) }), h("span", { text: `/ ${fmtHrs(goal.targetHours)} hrs` })),
        h("div", { class: "bar" }, h("i", { style: `width:${Math.round(p * 100)}%` })),
        h("span", { class: "left", text: left > 0 ? `${fmtHrs(left)} hrs to go` : "Goal reached" }),
        due ? h("span", { class: "due", text: "DUE " + due.toUpperCase() }) : null));
    } else {
      const daysLeft = goal.toDate ? Math.max(1, Math.round((endOfDay(parseDate(goal.toDate)) - Date.now()) / 864e5)) : null;
      const perWeek = daysLeft && left > 0 ? left / (daysLeft / 7) : null;
      card.append(h("div", { class: "wrapped" },
        h("small", { text: "APPROVED SO FAR" }),
        h("div", { class: "big", text: fmtHrs(done) }),
        h("div", { class: "of", text: `of your ${fmtHrs(goal.targetHours)} hour goal` + (due ? ` · by ${due}` : "") }),
        h("div", { class: "wbar" }, h("i", { style: `width:${Math.round(p * 100)}%` })),
        h("div", { class: "two" }, h("span", { text: left > 0 ? `${fmtHrs(left)} to go` : "Goal reached 🎉" }), perWeek ? h("span", { text: `~${perWeek.toFixed(1)} hrs a week` }) : null)));
    }
  }
  if (!dep()) card.append(monthBars(approvedOf(allHours)));
  // range chips
  const chips = $("range-chips"); chips.innerHTML = "";
  for (const [id, label] of [["all", "All time"], ["year", "This year"], ["month", "This month"], ["30", "Last 30 days"]]) {
    chips.append(h("button", { class: "chip-btn" + (range === id ? " on" : ""), text: label, onclick: () => { range = id; renderHours(); } }));
  }
  // list
  const items = allHours.filter((x) => inRange(x, rangeBounds(range)));
  const approved = approvedOf(items);
  $("hours-label").textContent = items.length
    ? `${fmtHrs(Number(sumHours(approved)))} approved hrs · ${items.length - approved.length} pending`
    : "Recent";
  const body = $("hours-body"); body.innerHTML = "";
  if (!items.length) { body.append(h("div", { class: "empty", text: allHours.length ? "No hours in this range." : "No hours logged yet." })); return; }
  body.append(h("div", { class: "card" }, items.map((x) => {
    const st = (x.status || "").toLowerCase();
    const kind = st === "approved" ? "ok" : st === "pending" || !st ? "wait" : "done";
    if (!dep()) {
      const d = parseDate(x.dateVolunteered);
      return h("div", { class: "hrow v2" },
        h("div", { class: "datetile" }, h("small", { text: d ? d.toLocaleDateString("en-US", { month: "short" }).toUpperCase() : "—" }), h("b", { text: d ? String(d.getDate()) : "?" })),
        h("div", { class: "body" }, h("b", { text: x.activity }), h("span", { class: "st " + kind }, h("span", { class: "dot" }), x.status || "Pending")),
        h("span", { class: "hrs" }, h("b", { text: fmtHrs(Number(sumHours([x]))) }), h("small", { text: "hrs" })));
    }
    return h("div", { class: "hrow" },
      h("div", { class: "body" }, h("b", { text: x.activity }), h("span", { text: fmtShort(x.dateVolunteered) || x.dateVolunteered || "" })),
      h("span", { class: "st " + kind }, h("span", { class: "dot" }), x.status || "Pending"),
      h("span", { class: "hrs", text: fmtHrs(Number(sumHours([x]))) }));
  })));
}
$("goal-edit").addEventListener("click", editGoal);
function editGoal() {
  const target = h("input", { type: "number", min: "1", step: "0.5", inputmode: "decimal", value: goal ? goal.targetHours : "", required: true });
  const from = h("input", { type: "date", value: goal?.fromDate || "" });
  const to = h("input", { type: "date", value: goal?.toDate || "" });
  const form = h("form", { class: "form-grid", onsubmit: async (e) => {
    e.preventDefault();
    const targetHours = Number(target.value);
    if (!(targetHours > 0)) return;
    const r = await api("/api/goal", { method: "PUT", body: JSON.stringify({ targetHours, fromDate: from.value || null, toDate: to.value || null }) });
    if (r.status !== 200) return toast(r.body.error || "Couldn't save the goal.");
    goal = { targetHours, fromDate: from.value || null, toDate: to.value || null };
    closeSheet(); renderHours();
  } },
    h("label", { class: "field" }, h("span", { text: "Hours I want to reach" }), target),
    h("div", { class: "two" },
      h("label", { class: "field" }, h("span", { text: "Counting from" }), from),
      h("label", { class: "field" }, h("span", { text: "Goal date" }), to)),
    h("button", { class: "btn primary block", type: "submit", text: "Save goal" }),
    goal ? h("button", { class: "btn block", type: "button", text: "Remove goal", onclick: async () => {
      await api("/api/goal", { method: "DELETE" }); goal = null; closeSheet(); renderHours();
    } }) : null);
  openSheet(h("h2", { id: "sheet-title", text: goal ? "Edit your goal" : "Set an hours goal" }),
    h("p", { class: "org", text: "Only approved hours count toward it." }), form);
  setTimeout(() => target.focus(), 50);
}
// Everyday: a progress ring.
function gauge(p, big, small) {
  return h("div", { class: "meter" },
    h("div", { class: "meter-num" }, h("b", { text: big }), h("span", { text: small })),
    h("div", { class: "meter-bar", role: "img", "aria-label": `${Math.round(p * 100)}% of your goal` }, h("i", { style: `width:${Math.max(p > 0 ? 2 : 0, Math.round(p * 100))}%` })));
}
// Approved hours for each of the last 6 months, as bars.
function monthBars(list) {
  const now = new Date(), months = [];
  for (let i = 5; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const totals = months.map((m) => Number(sumHours(list.filter((x) => { const d = parseDate(x.dateVolunteered); return d && d.getFullYear() === m.getFullYear() && d.getMonth() === m.getMonth(); }))));
  const max = Math.max(1, ...totals);
  return h("div", { class: "months", role: "img", "aria-label": "Approved hours per month" },
    months.map((m, i) => h("div", { class: "mcol" + (i === 5 ? " now" : "") },
      h("span", { class: "mval", text: totals[i] ? fmtHrs(totals[i]) : "" }),
      h("div", { class: "mbar" }, h("i", { style: `height:${Math.max(totals[i] ? 6 : 3, Math.round((totals[i] / max) * 100))}%` })),
      h("small", { text: m.toLocaleDateString("en-US", { month: "short" }) }))));
}
// Departures: sand falls from top to bottom as hours add up. Bulbs are
// triangles, so heights follow a square root to keep the sand amount honest.
function hourglass(p) {
  const H = 126, W = 70, f = (n) => n.toFixed(1);
  const hTop = H * Math.sqrt(1 - p), wTop = (W * hTop) / H;
  const hBot = H * (1 - Math.sqrt(1 - p)), wBot = (W * (H - hBot)) / H;
  const top = p >= 1 ? "" : `<polygon points="${f(100 - wTop)},${f(140 - hTop)} ${f(100 + wTop)},${f(140 - hTop)} 100,140" fill="var(--accent)"/>`;
  const bot = p <= 0 ? "" : `<polygon points="30,266 170,266 ${f(100 + wBot)},${f(266 - hBot)} ${f(100 - wBot)},${f(266 - hBot)}" fill="var(--accent)"/>`;
  const stream = p > 0 && p < 1 ? `<rect x="99" y="140" width="2" height="${f(126 - hBot)}" fill="var(--accent)" opacity="0.85"/>` : "";
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 200 280"); s.setAttribute("class", "hourglass");
  s.setAttribute("role", "img"); s.setAttribute("aria-label", `${Math.round(p * 100)}% of your hours goal`);
  s.innerHTML = `<rect x="18" y="0" width="164" height="14" rx="5" fill="var(--line)"/><rect x="18" y="266" width="164" height="14" rx="5" fill="var(--line)"/>` +
    `<polygon points="30,14 170,14 100,140" fill="rgba(255,255,255,0.035)"/><polygon points="100,140 170,266 30,266" fill="rgba(255,255,255,0.035)"/>` +
    top + bot + stream +
    `<polygon points="30,14 170,14 100,140 170,266 30,266 100,140" fill="none" stroke="#3A4258" stroke-width="3" stroke-linejoin="round"/>`;
  return s;
}

// ---------- alerts ----------
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
let alertDays = null;
const localTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } };
async function loadAlerts() {
  const [d, f] = await Promise.all([api("/api/alert-days"), api("/api/alerts")]);
  if (d.status === 401) return logout();
  alertDays = (d.body.days || []).reduce((m, x) => ((m[x.dow] = x.level), m), {});
  renderAlertDays();
  const feed = $("feed"); feed.innerHTML = "";
  const items = (f.body.items || []).slice(0, 8);
  if (!items.length) feed.append(h("div", { class: "empty", text: "No alerts yet." }));
  else feed.append(h("div", { class: "card" }, items.map((a) =>
    h("a", { class: "feed-item", href: a.url, onclick: (e) => { e.preventDefault(); openAlert(a); } },
      h("b", { text: a.title }), h("span", { text: `${a.body} · ${timeAgo(a.createdAt)}` })))));
  pushState();
}
// Tapping an alert opens that shift here; MyImpactPage only if it's gone.
async function openAlert(a) {
  if (!opps.length) {
    const r = await api("/api/opportunities");
    opps = r.body.items || [];
  }
  const o = opps.find((x) => x.guid === a.guid);
  if (!o) { window.open(a.url, "_blank", "noopener"); return; }
  openShift(o);
}

function renderAlertDays() {
  if (!alertDays) return;
  const host = $("alert-days"); host.innerHTML = "";
  const bars = $("alert-bars"); bars.innerHTML = "";
  for (let dow = 0; dow < 7; dow++) {
    const lv = alertDays[dow] || "normal";
    const seg = h("div", { class: "seg", role: "group", "aria-label": `${DAY_FULL[dow]} alerts` });
    for (const [id, label] of [["push", "Push"], ["normal", "Normal"], ["none", "Off"]]) {
      seg.append(h("button", { class: (lv === id ? "on " : "") + id, "aria-pressed": String(lv === id), text: label, onclick: () => setDayLevel(dow, id) }));
    }
    host.append(h("div", { class: "day" }, h("span", { text: dep() ? DAY_NAMES[dow] : DAY_FULL[dow] }), seg));
    const lit = lv === "push" ? "lit-push" : lv === "normal" ? "lit-normal" : "";
    bars.append(h("div", { class: "col" + (lv === "none" ? " off" : "") },
      h("div", { class: "sig" }, h("i", { class: lv === "none" ? "" : lit }), h("i", { class: lv === "none" ? "" : lit }), h("i", { class: lv === "push" ? lit : "" })),
      h("span", { text: DAY_NAMES[dow][0] })));
  }
}
let saveTimer = null;
function setDayLevel(dow, level) {
  alertDays[dow] = level;
  renderAlertDays();
  $("alert-days-note").textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const days = Object.keys(alertDays).map((d) => ({ dow: Number(d), level: alertDays[d] }));
    const { status } = await api("/api/alert-days", { method: "PUT", body: JSON.stringify({ days, tz: localTz() }) });
    $("alert-days-note").textContent = status === 200 ? "Saved." : "Couldn't save. Try again.";
  }, 400);
}

// ---------- push ----------
async function pushState() {
  const el = $("push-state");
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    el.textContent = "This browser can't get alerts. On iPhone, add VolunTrack to your Home Screen, then open it from there.";
    return;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub && Notification.permission === "granted") {
      el.textContent = "Alerts are on for this phone.";
      $("enable-push").textContent = "Alerts on";
    }
  } catch {}
}
$("enable-push").addEventListener("click", async () => {
  const el = $("push-state");
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return (el.textContent = "This browser can't get alerts. On iPhone, add VolunTrack to your Home Screen first.");
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return (el.textContent = "Notifications are blocked. Turn them on in your phone's settings for this app.");
  const reg = await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  const { body } = await api("/api/push/key");
  if (!body.key) return (el.textContent = "Alerts aren't set up on the server yet.");
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(body.key) });
  await api("/api/push/subscribe", { method: "POST", body: JSON.stringify({ subscription: sub }) });
  el.textContent = "Alerts are on for this phone.";
  $("enable-push").textContent = "Alerts on";
});
$("test-push").addEventListener("click", async () => {
  const { body } = await api("/api/push/test", { method: "POST" });
  toast(body.sent ? "Test sent. Check your phone." : "No phone has alerts on yet.");
});
function b64ToU8(base64) {
  const p = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + p).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// ---------- helpers ----------
// MyImpactPage dates are M/D/YYYY; date inputs are YYYY-MM-DD.
// Handles "11/21/2026", "Sat 11/21/2026", "Wednesday, November 11, 2026"
// and "2026-11-21" without relying on the browser's date parser (Safari's is strict).
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function parseDate(s) {
  if (!s) return null;
  const str = String(s);
  let m = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  m = str.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = str.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS.includes(m[1].toLowerCase())) return new Date(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]));
  return null;
}
// "3:00 PM" on a given day -> that moment. null if there's no time.
function withTime(day, t) {
  const m = String(t || "").match(/(\d{1,2}):(\d{2})\s*([AaPp])?/);
  if (!day || !m) return null;
  let hr = Number(m[1]) % 12;
  if (m[3] && m[3].toLowerCase() === "p") hr += 12;
  if (!m[3] && Number(m[1]) === 12) hr = 12;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hr, Number(m[2]));
}
function fmtShort(s) {
  const d = parseDate(s);
  return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
}
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
// Sum "H:MM" (or decimal) hours.
function sumHours(list) {
  let mins = 0;
  for (const x of list) {
    const v = String(x.hours || "");
    const m = v.match(/^(\d+):(\d+)$/);
    if (m) mins += Number(m[1]) * 60 + Number(m[2]);
    else if (/^\d+(\.\d+)?$/.test(v)) mins += Math.round(Number(v) * 60);
  }
  return String(Math.round((mins / 60) * 10) / 10);
}
const fmtHrs = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} days ago`;
}

// ---------- iPhone app hooks ----------
// Timed shifts go to the app for the Lock Screen countdown and reminders.
function sendShiftsToNative() {
  if (!NATIVE) return;
  const items = booked.filter((s) => s.cal && !s.cal.allDay).map((s) => ({
    name: s.activity, org: s.org || "", start: s.cal.start.toISOString(), end: s.cal.end.toISOString(),
  }));
  toNative({ type: "shifts", items });
}
async function syncNative() {
  const { status, body } = await api("/api/schedule");
  if (status !== 200) return;
  booked = (body.items || []).map((s) => ({ ...s, cal: calDates(s) }));
  sendShiftsToNative();
}
window.vtToast = (msg) => toast(msg);
$("try-live").addEventListener("click", () => toNative({ type: "previewLiveActivity" }));
// Called by the app when a tab comes back on screen: pick up a sign-in or
// theme change made in another tab, and refresh the data.
window.vtResume = () => {
  try { token = localStorage.getItem(TOKEN_KEY); } catch {}
  applyTheme(false);
  if (!token) { if (!$("app").classList.contains("hidden")) logout(); return; }
  if ($("app").classList.contains("hidden")) enterApp();
  else if (current) load(current);
};

// ---------- start ----------
applyTheme(false);
if (!NATIVE && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
// startUp() runs at the very end of this file.

// ---------- appearance: Auto (follows phone) / Light / Dark ----------
function applyMode() {
  const m = store.get("voluntrack.mode", "auto");
  const root = document.documentElement;
  if (m === "auto") root.removeAttribute("data-mode"); else root.setAttribute("data-mode", m);
  const light = m === "light" || (m === "auto" && matchMedia("(prefers-color-scheme: light)").matches);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", light ? "#FAF8F5" : "#0B0C12");
  document.querySelectorAll("[data-mode-pick]").forEach((b) => b.classList.toggle("on", b.dataset.modePick === m));
}
document.querySelectorAll("[data-mode-pick]").forEach((b) =>
  b.addEventListener("click", () => { store.set("voluntrack.mode", b.dataset.modePick); applyMode(); }));
matchMedia("(prefers-color-scheme: light)").addEventListener("change", applyMode);
applyMode();

// ---------- StarLaunch account (sign in once at starlaunch.org/portal) ----------
let slPending = null; // { linkToken, email } while a StarLaunch user still needs to connect MyImpactPage
function setSlPending(p) {
  slPending = p;
  const note = $("sl-note"), btn = $("sl-continue");
  if (p) { note.textContent = `Signed in to StarLaunch as ${p.email || "you"}. Connect your MyImpactPage login once and you're set.`; note.classList.remove("hidden"); btn.classList.add("hidden"); }
  else { note.classList.add("hidden"); btn.classList.remove("hidden"); }
}
async function startUp() {
  let code = null;
  try { code = new URLSearchParams(location.search).get("sl"); } catch {}
  if (code) {
    history.replaceState(null, "", location.pathname);
    const { status, body } = await api("/api/sl/redeem", { method: "POST", body: JSON.stringify({ code }) });
    if (status === 200 && body.linked && body.token) { setToken(body.token); return enterApp(); }
    if (status === 200 && body.linkToken) {
      if (token) {
        const l = await api("/api/sl/link", { method: "POST", body: JSON.stringify({ linkToken: body.linkToken }) });
        if (l.status === 200) toast("Linked to your StarLaunch account.");
        return enterApp();
      }
      setSlPending({ linkToken: body.linkToken, email: body.email });
      return $("gate").classList.remove("hidden");
    }
    toast("That StarLaunch sign-in expired. Try again.");
  }
  if (token) enterApp();
  else $("gate").classList.remove("hidden");
}

startUp();
