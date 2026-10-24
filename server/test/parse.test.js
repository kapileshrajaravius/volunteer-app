import test from "node:test";
import assert from "node:assert/strict";
import { isLoginPage, isOpportunityPage, loginErrorText, parseOpportunities, verificationToken } from "../src/parse.js";
import { listPage, loginPage } from "./fixtures.js";

test("reads the login token and spots the login page", () => {
  assert.equal(verificationToken(loginPage()), "TOKEN123");
  assert.equal(isLoginPage(loginPage()), true);
  assert.equal(isLoginPage(listPage([])), false);
});

test("quotes the site's own login error", () => {
  assert.match(loginErrorText(loginPage("The username or password is incorrect.")), /incorrect/);
  assert.equal(loginErrorText(loginPage()), null);
});

test("parses activities with org, category, guid and shift count", () => {
  const html = listPage([
    { guid: "aaa-1", name: "Park Cleanup", shifts: 0, org: "Environmental Services", category: "Uncategorized" },
    { guid: "bbb-2", name: "Story Time Helper", shifts: 3, org: "Public Library", category: "Youth", dates: ["11/1/2026", "11/30/2026"] },
  ]);
  const items = parseOpportunities(html);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    guid: "aaa-1", name: "Park Cleanup", org: "Environmental Services", category: "Uncategorized",
    shifts: 0, startDate: null, endDate: null,
  });
  assert.equal(items[1].org, "Public Library");
  assert.equal(items[1].shifts, 3);
  assert.equal(items[1].startDate, "11/1/2026");
});

test("an empty list is still recognized as the list page", () => {
  assert.equal(isOpportunityPage(listPage([])), true);
  assert.deepEqual(parseOpportunities(listPage([])), []);
  assert.equal(isOpportunityPage("<html><body>Something else</body></html>"), false);
});
