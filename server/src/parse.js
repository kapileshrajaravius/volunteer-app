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
