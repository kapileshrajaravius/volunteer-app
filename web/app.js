const API = window.APP_CONFIG.API_BASE;
const TOKEN_KEY = "shiftwatch.token";
let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch {}

let opportunities = [];
let layout = "cards";

const $ = (id) => document.getElementById(id);
const show = (id) => {
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  $(id).classList.remove("hidden");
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

// ---- views ----------------------------------------------------------------
function goApp(view = "feed") {
  $("nav").classList.remove("hidden");
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
  show(view);
  if (view === "feed") loadAlerts();
  if (view === "browse") loadOpportunities();
  if (view === "settings") loadMe();
}

document.querySelectorAll(".tab").forEach((t) =>
  t.addEventListener("click", () => goApp(t.dataset.view)),
);

// ---- connect --------------------------------------------------------------
$("connect-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("connect-btn");
  const err = $("connect-error");
  err.textContent = "";
  btn.disabled = true;
  btn.textContent = "Connecting…";
  try {
    const { status, body } = await api("/api/connect", {
      method: "POST",
      body: JSON.stringify({ username: $("u").value.trim(), password: $("p").value }),
    });
    if (status === 200 && body.token) {
      setToken(body.token);
      $("p").value = "";
      goApp("feed");
    } else {
      err.textContent = body.error || "Couldn't connect. Try again.";
      if (body.detail) err.textContent += ` (${body.detail})`;
    }
  } catch {
    err.textContent = "Couldn't reach the server. Try again in a minute.";
  }
  btn.disabled = false;
  btn.textContent = "Connect";
});

// ---- alerts feed ----------------------------------------------------------
async function loadAlerts() {
  const { status, body } = await api("/api/alerts");
  if (status === 401) return logout();
  const list = $("feed-list");
  list.innerHTML = "";
  const items = body.items || [];
  $("feed-empty").classList.toggle("hidden", items.length > 0);
  for (const a of items) {
    const el = document.createElement("a");
    el.className = "alert";
    el.href = a.url; el.target = "_blank"; el.rel = "noopener";
    el.innerHTML = `<div class="title"></div><div class="body"></div><div class="when"></div>`;
    el.querySelector(".title").textContent = a.title;
    el.querySelector(".body").textContent = a.body;
    el.querySelector(".when").textContent = timeAgo(a.createdAt);
    list.appendChild(el);
  }
}

// ---- browse ---------------------------------------------------------------
async function loadOpportunities() {
  const { status, body } = await api("/api/opportunities");
  if (status === 401) return logout();
  opportunities = body.items || [];
  renderBrowse();
}

$("filter").addEventListener("input", renderBrowse);
document.querySelectorAll(".seg").forEach((s) =>
  s.addEventListener("click", () => {
    layout = s.dataset.layout;
    document.querySelectorAll(".seg").forEach((x) => x.classList.toggle("active", x === s));
    renderBrowse();
  }),
);

function renderBrowse() {
  const q = $("filter").value.trim().toLowerCase();
  const items = opportunities.filter(
    (o) => !q || o.name.toLowerCase().includes(q) || (o.org || "").toLowerCase().includes(q),
  );
  const body = $("browse-body");
  body.innerHTML = "";

  if (items.length === 0) {
    body.innerHTML = `<p class="empty">Nothing to show yet.</p>`;
    return;
  }

  const recent = (o) => o.firstSeenAt && Date.now() - new Date(o.firstSeenAt).getTime() < 24 * 3600 * 1000;

  if (layout === "cards") {
    const grid = document.createElement("div");
    grid.className = "grid";
    for (const o of items) {
      const a = document.createElement("a");
      a.className = "opp"; a.href = o.url; a.target = "_blank"; a.rel = "noopener";
      a.innerHTML = `<div class="name"></div><div class="meta"></div>`;
      a.querySelector(".name").textContent = o.name;
      a.querySelector(".meta").textContent = [o.org, o.category].filter(Boolean).join(" · ");
      const b = document.createElement("span");
      b.className = "badge" + (recent(o) ? " new" : "");
      b.textContent = recent(o) ? "New" : shiftLabel(o);
      a.appendChild(b);
      grid.appendChild(a);
    }
    body.appendChild(grid);
  } else if (layout === "list") {
    const stack = document.createElement("div");
    for (const o of items) {
      const a = document.createElement("a");
      a.className = "lrow"; a.href = o.url; a.target = "_blank"; a.rel = "noopener";
      a.innerHTML = `<span class="name"></span><span class="meta"></span>`;
      a.querySelector(".name").textContent = o.name;
      a.querySelector(".meta").textContent = [o.org, shiftLabel(o)].filter(Boolean).join(" · ");
      stack.appendChild(a);
    }
    body.appendChild(stack);
  } else {
    const byOrg = new Map();
    for (const o of items) {
      const k = o.org || "Other";
      if (!byOrg.has(k)) byOrg.set(k, []);
      byOrg.get(k).push(o);
    }
    for (const [org, list] of byOrg) {
      const g = document.createElement("div");
      g.className = "org-group";
      const h = document.createElement("h3");
      h.textContent = org;
      g.appendChild(h);
      for (const o of list) {
        const a = document.createElement("a");
        a.className = "lrow"; a.href = o.url; a.target = "_blank"; a.rel = "noopener";
        a.innerHTML = `<span class="name"></span><span class="meta"></span>`;
        a.querySelector(".name").textContent = o.name;
        a.querySelector(".meta").textContent = shiftLabel(o);
        g.appendChild(a);
      }
      body.appendChild(g);
    }
  }
}

const shiftLabel = (o) => (o.shifts == null ? "" : o.shifts === 1 ? "1 shift" : `${o.shifts} shifts`);

// ---- settings -------------------------------------------------------------
async function loadMe() {
  const { status, body } = await api("/api/me");
  if (status === 401) return logout();
  $("who").textContent = body.username || "—";
  $("status-line").textContent = body.disconnected
    ? "Your saved login stopped working. Reconnect from the home screen."
    : "Connected and checking every few minutes.";
  $("last-check").textContent = body.lastCheckedAt ? "Last checked " + timeAgo(body.lastCheckedAt) : "";
}

$("delete-btn").addEventListener("click", async () => {
  if (!confirm("Delete your saved login and all your data? This can't be undone.")) return;
  await api("/api/account", { method: "DELETE" });
  logout();
});

$("test-push").addEventListener("click", () => api("/api/push/test", { method: "POST" }));

function logout() {
  setToken(null);
  $("nav").classList.add("hidden");
  show("connect");
}

// ---- push notifications ---------------------------------------------------
async function enablePush(noteEl) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    if (noteEl) { noteEl.classList.remove("hidden"); noteEl.textContent = "This browser doesn't support push. On iPhone, add the app to your Home Screen first."; }
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    if (noteEl) { noteEl.classList.remove("hidden"); noteEl.textContent = "Notifications are blocked. Turn them on in your browser settings."; }
    return;
  }
  const reg = await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  const { body } = await api("/api/push/key");
  if (!body.key) return;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(body.key),
  });
  await api("/api/push/subscribe", { method: "POST", body: JSON.stringify({ subscription: sub }) });
  if (noteEl) { noteEl.classList.remove("hidden"); noteEl.textContent = "Phone alerts are on for this device."; }
}

$("enable-push").addEventListener("click", () => enablePush($("push-note")));
$("settings-push").addEventListener("click", () => enablePush(null).then(() => alert("Phone alerts are on for this device.")));

function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} days ago`;
}

// ---- boot -----------------------------------------------------------------
if (token) goApp("feed");
else show("connect");
