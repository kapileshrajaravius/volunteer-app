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
export function parseSchedule(html) {
  const rows = readFancyTable(html, {
    org: "Organization",
    activity: "Activity",
    date: "Date",
    start: "Start",
    end: "End",
  });
  if (!rows) return [];
  return rows
    .filter((r) => r.activity)
    .map((r) => ({
      org: r.org || null,
      activity: r.activity,
      date: r.date || null, // can be an actual date or "Flexible Schedule"
      start: r.start || null,
      end: r.end || null,
    }));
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
