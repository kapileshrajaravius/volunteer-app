// Signing into MyImpactPage and reading the opportunity list.
//
// Rules, copied from Insight's HAC login:
// - The password only ever goes in a POST body, never a URL.
// - Failures return fixed codes. A password never goes into an error, a log
//   line, or anything that gets printed.
// - Cookies stay in memory only. A saved cookie would be a second credential
//   to protect, and logging in again costs one request.

import {
  isHoursPage,
  isLoginPage,
  isOpportunityPage,
  isSchedulePage,
  loginErrorText,
  parseHours,
  parseOpportunities,
  parseOpportunityDetails,
  parseSchedule,
  parseShiftSlots,
  verificationToken,
} from "./parse.js";

export const ORIGIN = "https://app.betterimpact.com";
const LOGIN_URL = `${ORIGIN}/Login/Login`;
const LIST_URL = `${ORIGIN}/Volunteer/Schedule/Opportunities`;
// The opportunity rows are NOT in the Opportunities page itself. The page loads
// them by POSTing to this endpoint, so the server has to do the same.
const FILTER_URL = `${ORIGIN}/Volunteer/Schedule/FilterOpportunities`;
const SCHEDULE_URL = `${ORIGIN}/Volunteer/Schedule/Assignments`;
const HOURS_URL = `${ORIGIN}/Volunteer/Hours`;

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";

const TIMEOUT_MS = 20_000;

export class BIError extends Error {
  // code: BAD_CREDENTIALS | UNREACHABLE | BLOCKED | NOT_LIST
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail || null;
  }
}

function absorb(response, jar) {
  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(";");
    const i = pair.indexOf("=");
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1));
  }
}

const cookieHeader = (jar) => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");

// Follows redirects by hand so cookies set along the way aren't lost.
async function request(url, jar, init = {}, hops = 5) {
  let current = url;
  let options = init;
  for (let i = 0; i <= hops; i++) {
    let res;
    try {
      res = await fetch(current, {
        ...options,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "User-Agent": UA, "X-Requested-With": "XMLHttpRequest", Cookie: cookieHeader(jar), ...(options.headers || {}) },
      });
    } catch {
      throw new BIError("UNREACHABLE");
    }
    absorb(res, jar);

    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location"), current).toString();
      options = { method: "GET" };
      continue;
    }
    if (res.status === 403 || res.status === 429) throw new BIError("BLOCKED");
    if (res.status !== 200) throw new BIError("UNREACHABLE");
    return { html: await res.text(), url: current };
  }
  throw new BIError("UNREACHABLE");
}

// Returns a cookie jar for a signed-in session.
export async function signIn(username, password) {
  const jar = new Map();
  const page = await request(LOGIN_URL, jar);
  const token = verificationToken(page.html);
  if (!token) throw new BIError("UNREACHABLE");

  const body = new URLSearchParams({
    __RequestVerificationToken: token,
    UserName: username,
    Password: password,
    ReturnUrl: "",
    AgencyGuid: "",
  });

  const result = await request(LOGIN_URL, jar, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: LOGIN_URL, Origin: ORIGIN },
    body: body.toString(),
  });

  if (isLoginPage(result.html)) {
    throw new BIError("BAD_CREDENTIALS", loginErrorText(result.html));
  }
  return jar;
}

// Reads the opportunity list with an existing session. Returns null if the
// session expired, so the caller can sign in again.
//
// The Opportunities page is just a shell; the rows come from a POST to
// FilterOpportunities. We GET the page first to settle the session's org
// context, then POST the filter with everything OFF so flexible / self-managed
// activities (which have 0 scheduled shifts) are included too.
export async function readList(jar) {
  await request(LIST_URL, jar, { headers: { Referer: `${ORIGIN}/Volunteer/Main` } });
  const body = new URLSearchParams({
    OrganizationId: "0",
    SortOrder: "0",
    GroupByCategory: "true",
    HasSingleMembership: "False",
  });
  const page = await request(FILTER_URL, jar, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: LIST_URL, Origin: ORIGIN },
    body: body.toString(),
  });
  if (isLoginPage(page.html)) return null;
  return parseOpportunities(page.html);
}

// Shifts signed up for but not yet done. null = session expired, sign in again.
export async function readSchedule(jar) {
  const page = await request(SCHEDULE_URL, jar, { headers: { Referer: `${ORIGIN}/Volunteer/Main` } });
  if (isLoginPage(page.html)) return null;
  if (!isSchedulePage(page.html)) return [];
  return parseSchedule(page.html);
}

// Logged hours with their approval status. null = session expired.
export async function readHours(jar) {
  const page = await request(HOURS_URL, jar, { headers: { Referer: `${ORIGIN}/Volunteer/Main` } });
  if (isLoginPage(page.html)) return null;
  if (!isHoursPage(page.html)) return [];
  return parseHours(page.html);
}

export function detailsUrl(guid) {
  return `${ORIGIN}/Volunteer/Schedule/OpportunityDetails?guid=${encodeURIComponent(guid)}`;
}

const DETAILS_URL = `${ORIGIN}/Volunteer/Schedule/OpportunityDetails`;
const SIGNUP_URL = `${ORIGIN}/Volunteer/Schedule/SignupForUnscheduledShift`;

// An activity's detail page: true type + (if joinable) its Sign Up IDs.
// null = session expired.
export async function readOpportunityMeta(jar, guid) {
  const page = await request(`${DETAILS_URL}?guid=${encodeURIComponent(guid)}`, jar, { headers: { Referer: LIST_URL } });
  if (isLoginPage(page.html)) return null;
  return parseOpportunityDetails(page.html);
}

// Signs the user up for a flexible (unscheduled) activity. User-initiated only.
//
// MyImpactPage's Sign Up button hits SignupForUnscheduledShift, but it wasn't
// obvious whether it's a GET or POST, so this tries both and decides success by
// RE-READING the page: a real sign-up removes the Sign Up button. Whichever
// method makes the button disappear is the one that worked; if neither does,
// nothing was booked and it says so.
async function attemptSignup(jar, guid, signup, method) {
  const q = new URLSearchParams({
    activityShiftId: signup.activityShiftId || "",
    activityId: signup.activityId || "",
    organizationMemberId: signup.organizationMemberId || "",
    groupSize: signup.groupSize || "1",
  });
  const ref = `${DETAILS_URL}?guid=${encodeURIComponent(guid)}`;
  try {
    const init =
      method === "POST"
        ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: ref, Origin: ORIGIN }, body: "" }
        : { headers: { Referer: ref } };
    await request(`${SIGNUP_URL}?${q.toString()}`, jar, init);
  } catch {
    // A non-200 here doesn't necessarily mean failure; the re-read below is the
    // real test, so swallow it and check the resulting state.
  }
  const after = await readOpportunityMeta(jar, guid);
  return Boolean(after && !after.signup); // signed up once the button is gone
}

export async function signUpUnscheduled(jar, guid) {
  const meta = await readOpportunityMeta(jar, guid);
  if (meta === null) return { ok: false, reason: "SESSION" };
  if (!meta.signup) return { ok: false, reason: meta.flexible ? "ALREADY" : "NOT_FLEXIBLE" };

  for (const method of ["POST", "GET"]) {
    try {
      if (await attemptSignup(jar, guid, meta.signup, method)) {
        console.log(`[book] signed up via ${method}`);
        return { ok: true, method };
      }
    } catch {
      /* try the other method */
    }
  }
  return { ok: false, reason: "UNCONFIRMED" };
}

// ---------- shifts with set times ----------
const SHIFT_SIGNUP_URL = `${ORIGIN}/Volunteer/Schedule/SignupForShift`;

// The time slots of an activity. null = session expired.
export async function readShiftSlots(jar, guid) {
  const page = await request(`${DETAILS_URL}?guid=${encodeURIComponent(guid)}`, jar, { headers: { Referer: LIST_URL } });
  if (isLoginPage(page.html)) return null;
  const meta = parseOpportunityDetails(page.html);
  return { flexible: meta.flexible, slots: meta.flexible ? [] : parseShiftSlots(page.html) };
}

// Signs the user up for one time slot. User-initiated only.
// Same rule as the flexible sign-up: try POST then GET, and only call it a
// success when a fresh read of the page shows that slot no longer offers Sign Up.
export async function signUpForShift(jar, guid, shiftId) {
  const before = await readShiftSlots(jar, guid);
  if (before === null) return { ok: false, reason: "SESSION" };
  const slot = before.slots.find((s) => s.id === String(shiftId));
  if (!slot) return { ok: false, reason: "NO_SLOT" };
  if (slot.state === "booked") return { ok: false, reason: "ALREADY" };
  if (!slot.signup) return { ok: false, reason: slot.state === "full" ? "FULL" : "UNAVAILABLE" };

  const q = new URLSearchParams({
    activityShiftId: slot.signup.activityShiftId || "",
    activityId: slot.signup.activityId || "",
    organizationMemberId: slot.signup.organizationMemberId || "",
    groupSize: slot.signup.groupSize || "1",
  });
  const ref = `${DETAILS_URL}?guid=${encodeURIComponent(guid)}`;
  for (const method of ["POST", "GET"]) {
    try {
      const init =
        method === "POST"
          ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: ref, Origin: ORIGIN }, body: "" }
          : { headers: { Referer: ref } };
      await request(`${SHIFT_SIGNUP_URL}?${q.toString()}`, jar, init);
    } catch {
      /* the re-read below decides */
    }
    const after = await readShiftSlots(jar, guid);
    const now = after && after.slots.find((s) => s.id === String(shiftId));
    if (after && (!now || !now.signup)) {
      console.log(`[book-shift] signed up via ${method}`);
      return { ok: true, method, slot: { date: slot.date, start: slot.start, end: slot.end } };
    }
  }
  return { ok: false, reason: "UNCONFIRMED" };
}

// Confirm, decline or drop a shift on the Schedule page. User-initiated only.
// Uses the exact URL from that shift's own button, POSTed the way the page
// does it, then re-reads the page: it only counts once the change shows up.
//   action: "confirm" | "cancel"   (decline and remove are the same endpoint)
export async function changeAssignment(jar, assignmentId, action) {
  const before = await readSchedule(jar);
  if (before === null) return { ok: false, reason: "SESSION" };
  const item = before.find((i) => i.assignmentId === String(assignmentId));
  if (!item) return { ok: false, reason: "GONE" };
  const path = action === "confirm" ? item.confirmUrl : item.cancelUrl;
  if (!path) return { ok: false, reason: action === "confirm" ? "ALREADY" : "LOCKED" };
  let reply = null;
  try {
    const page = await request(`${ORIGIN}${path}`, jar, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Accept: "application/json, text/javascript, */*; q=0.01", Referer: SCHEDULE_URL, Origin: ORIGIN },
      body: "",
    });
    try { reply = JSON.parse(page.html); } catch { /* not JSON; the re-read decides */ }
  } catch {
    /* the re-read decides */
  }
  const after = await readSchedule(jar);
  if (after === null) return { ok: false, reason: "SESSION" };
  const now = after.find((i) => i.assignmentId === String(assignmentId));
  const done = action === "confirm" ? Boolean(now && !now.pending) : !now;
  if (done) {
    console.log(`[shift] ${action} ok`);
    return { ok: true };
  }
  return { ok: false, reason: reply && reply.WasSuccessful === false ? "REFUSED" : "UNCONFIRMED" };
}

export const SCHEDULE_PAGE_URL = SCHEDULE_URL;
export const HOURS_PAGE_URL = HOURS_URL;
