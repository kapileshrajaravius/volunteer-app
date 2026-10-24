// Made-up pages shaped like the real MyImpactPage ones (structure checked
// against the live site on 2026-10-24). No real names or IDs.

export const loginPage = (error = "") => `
<html><body>
<form action="https://app.betterimpact.com/Login/Login" method="post">
  <input name="__RequestVerificationToken" type="hidden" value="TOKEN123">
  ${error ? `<div class="validation-summary-errors"><ul><li>${error}</li></ul></div>` : ""}
  <input name="UserName" type="text">
  <input name="Password" type="password">
  <input name="ReturnUrl" type="hidden" value="">
  <input name="AgencyGuid" type="hidden" value="">
  <input type="submit" value="Login">
</form></body></html>`;

const row = (guid, name, shifts, dates = ["", ""]) => `
<tr>
  <td><a id="x${guid}" class="addMeToHash" href="/Volunteer/Schedule/OpportunityDetails?guid=${guid}&amp;goBackToList=True">${name}</a></td>
  <td class="buttonColumn"><button class="opportunityDetailsB"><span>More information</span></button></td>
  <td class="right">${shifts}</td>
  ${dates[0] ? `<td>${dates[0]}</td><td>${dates[1]}</td>` : `<td colspan="2"></td>`}
</tr>`;

const section = (org, category, rows) => `
<h2>${org}</h2>
<div class="marginBottomSingle collapsiblePanelContainer">
  <h3 class="blockHeading alternate collapsiblePanelTitle hasAction categoryHeader">${category}</h3>
  <div class="collapsiblePanel">
    <table class="fancy">
      <thead class="left"><tr><th>Activity</th><th></th><th>Shifts</th><th>Start Date</th></tr></thead>
      <tfoot><tr><td colspan="5"></td></tr></tfoot>
      <tbody>${rows.join("")}</tbody>
    </table>
  </div>
</div>`;

export const listPage = (items) => {
  const byOrg = new Map();
  for (const it of items) {
    const k = `${it.org}|${it.category}`;
    if (!byOrg.has(k)) byOrg.set(k, []);
    byOrg.get(k).push(row(it.guid, it.name, it.shifts, it.dates));
  }
  return `<html><body>
  <div class="collapsiblePanelContainer marginTopSingle marginBottomSingle">
    <h2 class="blockHeading dark collapsiblePanelTitle hasAction">Filter Activities</h2>
    <div class="collapsiblePanel"><form method="post"><select name="OrganizationId"><option value="0">Show All</option></select></form></div>
  </div>
  ${[...byOrg].map(([k, rows]) => section(...k.split("|"), rows)).join("")}
  </body></html>`;
};
