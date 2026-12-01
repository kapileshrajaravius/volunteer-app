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

import { parseSchedule, parseHours, parseShiftSlots, isSchedulePage, isHoursPage } from "../src/parse.js";

// Shaped like the real page: 6 headers, but each row has an extra blank cell
// before the date, and the date/start/end cells carry "dateOrTimeColumn".
const schedulePage = `<html><body><table class="fancy">
<thead><tr><th>ORGANIZATION</th><th>ACTIVITY</th><th class="right">DATE</th><th class="right">START</th><th class="right">END</th><th>ACTIONS</th></tr></thead>
<tbody>
<tr><td>Natural Resources</td><td>Self-Managed - Adopt-a-Park</td><td></td><td>Flexible Schedule</td><td></td><td></td><td></td><td></td></tr>
<tr><td>Frisco Public Library</td><td>Program Assistance</td><td></td><td class="dateOrTimeColumn">Sat 11/21/2026</td><td class="dateOrTimeColumn">3:00 PM</td><td class="dateOrTimeColumn">5:00 PM</td><td>Remove</td><td></td><td class="checkboxColumn"></td></tr>
</tbody></table></body></html>`;

const hoursPage = `<html><body><table class="fancy">
<thead><tr><th>Activity</th><th>Hours</th><th>Date Volunteered</th><th>Date Created</th><th>Status</th><th>Actions</th></tr></thead>
<tbody>
<tr><td>Play Frisco Parks</td><td>3:27</td><td>10/17/2026</td><td>10/17/2026</td><td>Approved</td><td>View</td></tr>
<tr><td>Library Shelving</td><td>2:00</td><td>9/27/2026</td><td>10/5/2026</td><td>Pending</td><td>View</td></tr>
</tbody></table></body></html>`;

test("parses the schedule (booked, not done yet)", () => {
  assert.equal(isSchedulePage(schedulePage), true);
  const items = parseSchedule(schedulePage);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { org: "Natural Resources", activity: "Self-Managed - Adopt-a-Park", date: "Flexible Schedule", start: null, end: null });
  assert.deepEqual(items[1], { org: "Frisco Public Library", activity: "Program Assistance", date: "Sat 11/21/2026", start: "3:00 PM", end: "5:00 PM" });
});

const slotsPage = `<html><body><table class="fancy">
<thead><tr><th>DATE</th><th>START</th><th>END</th><th>OVERLAP</th><th>OPENINGS</th><th>ACTIONS</th></tr></thead>
<tbody>
<tr data-id="501"><td class="dateTd">Wednesday, November 11, 2026</td><td class="right startTimeTd">10:00 AM</td><td class="right endTimeTd">2:00 PM</td><td class="center"></td><td class="openingsCell center">0 / 1</td><td class="actionCell">Full</td><td class="checkboxColumn checkboxCell"></td></tr>
<tr data-id="502"><td class="dateTd">Wednesday, November 11, 2026</td><td class="right startTimeTd">2:00 PM</td><td class="right endTimeTd">5:00 PM</td><td class="center"></td><td class="openingsCell center">1 / 1</td><td class="actionCell"><button type="button" class="signupButton green" data-shift-id="502" data-url="/Volunteer/Schedule/SignupForShift?activityShiftId=502&amp;activityId=77&amp;organizationMemberId=333&amp;groupSize=1">Sign Up</button></td><td class="checkboxColumn checkboxCell"><input type="checkbox" name="activityShiftIds" value="502"></td></tr>
<tr data-id="503"><td class="dateTd">Thursday, November 12, 2026</td><td class="right startTimeTd">10:00 AM</td><td class="right endTimeTd">2:00 PM</td><td class="center"></td><td class="openingsCell center">0 / 1</td><td class="actionCell">Remove</td><td class="checkboxColumn checkboxCell"></td></tr>
</tbody></table></body></html>`;

test("parses a scheduled activity's time slots", () => {
  const slots = parseShiftSlots(slotsPage);
  assert.equal(slots.length, 3);
  assert.equal(slots[0].state, "full");
  assert.equal(slots[1].state, "open");
  assert.equal(slots[1].id, "502");
  assert.deepEqual(slots[1].signup, { activityShiftId: "502", activityId: "77", organizationMemberId: "333", groupSize: "1" });
  assert.equal(slots[1].start, "2:00 PM");
  assert.equal(slots[2].state, "booked");
});

test("parses hours and separates approved from pending", () => {
  assert.equal(isHoursPage(hoursPage), true);
  const items = parseHours(hoursPage);
  assert.equal(items.length, 2);
  assert.equal(items[0].hours, "3:27");
  assert.equal(items[0].status, "Approved");
  assert.equal(items.filter((h) => h.status === "Approved").length, 1);
});

test("schedule and hours pages aren't confused with each other or login", () => {
  assert.equal(isHoursPage(schedulePage), false);
  assert.equal(isSchedulePage(hoursPage), false);
  assert.equal(isSchedulePage(loginPage()), false);
  assert.equal(isHoursPage(loginPage()), false);
});

import { parseOpportunityDetails } from "../src/parse.js";

const flexDetail = `<html><body>
<h1>Self-Managed - Frisco Garden Club</h1>
Activity Details Schedule This activity has no schedule. There are currently 71 of 100 openings available for this activity
<button type="button" id="su" data-url="/Volunteer/Schedule/SignupForUnscheduledShift?activityShiftId=111&activityId=222&organizationMemberId=333&groupSize=1" data-openings="71">Sign Up</button>
</body></html>`;

const flexAlready = `<html><body>
This activity has no schedule. You are assigned to this activity. You are confirmed for this activity.
<a class="red ui-button">Remove me from the backup list</a>
</body></html>`;

test("detail page: flexible + sign-up ids", () => {
  const d = parseOpportunityDetails(flexDetail);
  assert.equal(d.flexible, true);
  assert.equal(d.canSignUp, true);
  assert.deepEqual(d.signup, { activityShiftId: "111", activityId: "222", organizationMemberId: "333", groupSize: "1" });
});

test("detail page: flexible but already joined has no sign-up button", () => {
  const d = parseOpportunityDetails(flexAlready);
  assert.equal(d.flexible, true);
  assert.equal(d.canSignUp, false);
  assert.equal(d.signup, null);
});

test("parseSchedule reads Confirm / Decline / Remove buttons", () => {
  const html = `<table class="fancy"><thead><tr><th>Organization</th><th>Activity</th><th>Date</th><th>Start</th><th>End</th><th>Actions</th></tr></thead><tbody>
<tr class="activityRow" data-can-be-removed="True"><td>Events</td><td><span class="title">Merry Main Street</span></td><td></td><td class="dateOrTimeColumn">Sat 12/5/2026</td><td class="dateOrTimeColumn">2:30 PM</td><td class="dateOrTimeColumn">8:00 PM</td><td><button class="removeShift red" data-url="/Volunteer/Schedule/DeclineShiftAssignment?activityShiftAssignmentId=111">Remove</button></td><td></td><td class="checkboxColumn"></td></tr>
<tr class="activityRow" data-can-be-removed="False"><td>Discovery Center</td><td><span class="title">Gallery Attendant</span></td><td></td><td class="dateOrTimeColumn">Fri 12/11/2026</td><td class="dateOrTimeColumn">2:00 PM</td><td class="dateOrTimeColumn">5:00 PM</td><td><button class="confirmShift green" data-url="/Volunteer/Schedule/ConfirmShiftAssignmentByAssignmentId?activityShiftAssignmentId=222">Confirm</button><button class="declineShift red" data-url="/Volunteer/Schedule/DeclineShiftAssignment?activityShiftAssignmentId=222">Decline</button></td><td></td><td class="checkboxColumn"><input type="checkbox" name="activityShiftAssignmentIds" value="222"></td></tr>
<tr class="activityRow" data-can-be-removed="False"><td>Natural Resources</td><td><span class="title">Adopt-a-Park</span></td><td></td><td class="right" colspan="2">Flexible Schedule</td><td></td><td></td><td></td><td class="checkboxColumn"></td></tr>
</tbody></table>`;
  const [a, b, c] = parseSchedule(html);
  assert.equal(a.assignmentId, "111"); assert.equal(a.pending, false); assert.equal(a.canCancel, true);
  assert.equal(b.assignmentId, "222"); assert.equal(b.pending, true); assert.equal(b.canCancel, true);
  assert.match(b.confirmUrl, /ConfirmShiftAssignmentByAssignmentId/);
  assert.equal(c.assignmentId, undefined);
});
