// Reading MyImpactPage pages, without touching the network.
// Kept separate from the network code so it can be tested on saved HTML.

import * as cheerio from "cheerio";

export function verificationToken(html) {
  const $ = cheerio.load(html);
  const v = $('input[name="__RequestVerificationToken"]').first().attr("value");
  return v || null;
}

// A rejected password re-renders the login form with a 200, so status alone
// says nothing. Looking for the password box is the reliable signal.
export function isLoginPage(html) {
  const $ = cheerio.load(html);
  return $('input[name="Password"][type="password"]').length > 0;
}

// The site's own error text on a failed login, quoted to the user as their
// words. Treated as data: tags stripped, capped, never acted on.
export function loginErrorText(html) {
  const $ = cheerio.load(html);
  const text = $(".validation-summary-errors, .field-validation-error")
    .text()
    .replace(/\s+/g, " ")
    .trim();
  return text.length >= 8 ? text.slice(0, 240) : null;
}

// The Opportunity List page.
//
// Layout, checked against the real page on 2026-10-24:
//   <h2>Organization name</h2>
//   <div class="collapsiblePanelContainer">
//     <h3 class="categoryHeader">Category</h3>
//     <div class="collapsiblePanel">
//       <table class="fancy"> ... rows ... </table>
//
// Each row: activity link (OpportunityDetails?guid=...), an info button, the
// shift count (td.right), then dates. The guid never changes, so it's the ID.
export function parseOpportunities(html) {
  const $ = cheerio.load(html);
  const out = [];
  const seen = new Set();

  $("table.fancy").each((_, table) => {
    const $table = $(table);
    const container = $table.closest(".collapsiblePanelContainer");
    const category = container.find("h3.categoryHeader").first().text().trim() || null;
    const org = container.prevAll("h2").first().text().trim() || null;

    $table.find("tbody tr").each((_, row) => {
      const $row = $(row);
      const link = $row.find('a[href*="OpportunityDetails"]').first();
      if (!link.length) return;

      const href = link.attr("href") || "";
      const match = href.match(/[?&]guid=([^&#]+)/i);
      if (!match) return;
      const guid = decodeURIComponent(match[1]);
      if (seen.has(guid)) return;
      seen.add(guid);

      const countText = $row.find("td.right").first().text().trim();
      const shifts = /^\d+$/.test(countText) ? Number(countText) : null;

      const dateCells = $row
        .find("td")
        .toArray()
        .slice(3)
        .map((c) => $(c).text().replace(/\s+/g, " ").trim())
        .filter(Boolean);

      out.push({
        guid,
        name: link.text().replace(/\s+/g, " ").trim(),
        org,
        category,
        shifts,
        startDate: dateCells[0] || null,
        endDate: dateCells[1] || null,
      });
    });
  });

  return out;
}

// True when the page is the opportunity list, even if it happens to be empty.
// An empty list and a wrong page must never look the same.
export function isOpportunityPage(html) {
  const $ = cheerio.load(html);
  return $('input[name="OrganizationId"], select[name="OrganizationId"]').length > 0 || $("table.fancy").length > 0;
}

// Generic reader for the "table.fancy" grids used by the Schedule and Hours
// pages. Columns are matched by their header text, so a column being moved or
// a blank checkbox column being added doesn't shift everything. Header index
// lines up with cell index on these pages (both include the blank columns).
function readFancyTable(html, columns) {
  const $ = cheerio.load(html);
  const table = $("table.fancy").first();
  if (!table.length) return null;

  const headers = table
    .find("thead th, thead td")
    .toArray()
    .map((h) => $(h).text().replace(/\s+/g, " ").trim().toLowerCase());

  const index = {};
  for (const [key, label] of Object.entries(columns)) {
    index[key] = headers.indexOf(label.toLowerCase());
  }

  const rows = [];
  table.find("tbody tr").each((_, tr) => {
    const cells = $(tr)
      .find("td")
      .toArray()
      .map((td) => $(td).text().replace(/\s+/g, " ").trim());
    if (cells.length < 2) return;

    const row = {};
    let any = false;
    for (const [key, i] of Object.entries(index)) {
      row[key] = i >= 0 && i < cells.length ? cells[i] : "";
      if (row[key]) any = true;
    }
    if (any) rows.push(row);
  });
  return rows;
}

// Schedule page: shifts you've signed up for but haven't done yet.
//
// The rows carry an extra blank cell before the date, so the cells don't line
// up with the headers. The date, start and end cells are marked with the class
// "dateOrTimeColumn", so those are read directly, in order. A flexible row has
// "Flexible Schedule" instead.
export function parseSchedule(html) {
  const $ = cheerio.load(html);
  const table = $("table.fancy").first();
  if (!table.length) return [];
  const out = [];
  table.find("tbody tr").each((_, tr) => {
    const tds = $(tr).find("td").toArray();
    if (tds.length < 3) return;
    const text = (td) => $(td).text().replace(/\s+/g, " ").trim();
    const org = text(tds[0]);
    const activity = text(tds[1]);
    if (!activity) return;
    const timed = $(tr).find("td.dateOrTimeColumn").toArray().map(text);
    const flexible = !timed.some(Boolean) && tds.some((td) => /flexible schedule/i.test(text(td)));
    const item = {
      org: org || null,
      activity,
      date: flexible ? "Flexible Schedule" : timed[0] || null,
      start: flexible ? null : timed[1] || null,
      end: flexible ? null : timed[2] || null,
    };
    // Shift actions. MyImpactPage shows "Confirm" + "Decline" on a shift the
    // organizer put you on, and "Remove" on one you can still drop. Each button
    // carries a data-url like /Volunteer/Schedule/DeclineShiftAssignment?activityShiftAssignmentId=123
    // that the page POSTs to. The URLs stay on the server.
    const urlOf = (sel) => {
      const u = $(tr).find(sel).first().attr("data-url") || "";
      return /^\/Volunteer\/Schedule\/[A-Za-z]+\?activityShiftAssignmentId=\d+$/.test(u) ? u : null;
    };
    const confirmUrl = urlOf("button.confirmShift[data-url]");
    const cancelUrl = urlOf("button.removeShift[data-url]") || urlOf("button.declineShift[data-url]");
    const idFrom = (u) => (u ? new URLSearchParams(u.split("?")[1]).get("activityShiftAssignmentId") : null);
    const assignmentId = idFrom(confirmUrl) || idFrom(cancelUrl);
    if (assignmentId) {
      item.assignmentId = assignmentId;
      item.pending = Boolean(confirmUrl);
      item.canCancel = Boolean(cancelUrl);
      item.confirmUrl = confirmUrl;
      item.cancelUrl = cancelUrl;
    }
    out.push(item);
  });
  return out;
}

// A scheduled activity's detail page lists its shifts (time slots): one row
// each, with date, start, end, openings and either a Sign Up button (whose
// data-url is SignupForShift?activityShiftId=…&activityId=…&organizationMemberId=…&groupSize=1),
// "Full", or a way to withdraw when you're already on it.
export function parseShiftSlots(html) {
  const $ = cheerio.load(html);
  const slots = [];
  $("table.fancy tbody tr").each((_, tr) => {
    const row = $(tr);
    const cell = (cls) => row.find(`td.${cls}`).first().text().replace(/\s+/g, " ").trim();
    const date = cell("dateTd");
    if (!date) return;
    const btn = row.find("button.signupButton[data-url]").first();
    let signup = null;
    if (btn.length) {
      const u = btn.attr("data-url") || "";
      if (/SignupForShift/i.test(u) && !/Unscheduled/i.test(u)) {
        const q = new URLSearchParams(u.split("?")[1] || "");
        signup = {
          activityShiftId: q.get("activityShiftId"),
          activityId: q.get("activityId"),
          organizationMemberId: q.get("organizationMemberId"),
          groupSize: q.get("groupSize") || "1",
        };
      }
    }
    const action = row.find("td.actionCell").text().replace(/\s+/g, " ").trim().toLowerCase();
    const id = (signup && signup.activityShiftId) || btn.attr("data-shift-id") || row.attr("data-id") || null;
    let state = "unavailable";
    if (signup) state = "open";
    else if (/full/.test(action)) state = "full";
    else if (/remove|withdraw|cancel|signed/.test(action)) state = "booked";
    slots.push({
      id: id ? String(id) : null,
      date,
      start: cell("startTimeTd") || null,
      end: cell("endTimeTd") || null,
      openings: cell("openingsCell") || null,
      state,
      signup,
    });
  });
  return slots;
}

export function isSchedulePage(html) {
  const $ = cheerio.load(html);
  if ($("table.fancy").length === 0) return false;
  const headers = $("table.fancy thead th, table.fancy thead td")
    .toArray()
    .map((h) => $(h).text().trim().toLowerCase());
  // Start/End are unique to the schedule grid; the Hours grid has neither, so
  // this won't match the Hours page (whose "Date Volunteered" header would
  // otherwise look date-ish).
  return headers.includes("activity") && headers.includes("start") && headers.includes("end");
}

// Hours page: logged hours, each with a status (Approved / Pending / etc.).
export function parseHours(html) {
  const rows = readFancyTable(html, {
    activity: "Activity",
    hours: "Hours",
    dateVolunteered: "Date Volunteered",
    dateCreated: "Date Created",
    status: "Status",
  });
  if (!rows) return [];
  return rows
    .filter((r) => r.activity)
    .map((r) => ({
      activity: r.activity,
      hours: r.hours || null, // "H:MM" as the site shows it
      dateVolunteered: r.dateVolunteered || null,
      status: r.status || null,
    }));
}

// An activity's detail page. Tells us the true type (scheduled vs flexible) and,
// for a flexible activity the user can join, the IDs its Sign Up button uses.
export function parseOpportunityDetails(html) {
  const $ = cheerio.load(html);
  const bodyText = $("body").text();
  // "This activity has no schedule" is MyImpactPage's own wording for a
  // self-managed / flexible activity. The list name alone is unreliable.
  const flexible = /no schedule/i.test(bodyText);

  let signup = null;
  $("[data-url]").each((_, el) => {
    const u = $(el).attr("data-url") || "";
    if (/SignupForUnscheduledShift/i.test(u)) {
      const q = new URLSearchParams(u.split("?")[1] || "");
      signup = {
        activityShiftId: q.get("activityShiftId"),
        activityId: q.get("activityId"),
        organizationMemberId: q.get("organizationMemberId"),
        groupSize: q.get("groupSize") || "1",
      };
    }
  });

  return { flexible, signup, canSignUp: Boolean(signup) };
}

export function isHoursPage(html) {
  const $ = cheerio.load(html);
  if ($("table.fancy").length === 0) return false;
  const headers = $("table.fancy thead th, table.fancy thead td")
    .toArray()
    .map((h) => $(h).text().toLowerCase());
  return headers.some((h) => h.includes("hours")) && headers.some((h) => h.includes("status"));
}
