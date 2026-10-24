// What's new since a user's last check. Pure, so it's easy to test.
//
// - An activity guid the user hasn't seen before -> "new opportunity"
// - Same activity but the shift count went up -> "new shift"
// - First check ever (nothing stored yet) -> no alerts, just remember the list,
//   otherwise connecting would fire one alert per existing activity.

export function findChanges(previous, current) {
  if (previous.length === 0) return [];
  const before = new Map(previous.map((r) => [r.guid, r]));
  const changes = [];

  for (const item of current) {
    const old = before.get(item.guid);
    if (!old) {
      changes.push({ kind: "new", item });
    } else if (item.shifts != null && old.shifts != null && item.shifts > old.shifts) {
      changes.push({ kind: "more-shifts", item, added: item.shifts - old.shifts });
    }
  }
  return changes;
}

export function describe(change) {
  const { item } = change;
  const where = item.org ? ` · ${item.org}` : "";
  if (change.kind === "new") {
    return { title: `New: ${item.name}`, body: `New opportunity${where}. Tap to sign up.` };
  }
  const s = change.added === 1 ? "shift" : "shifts";
  return {
    title: `${change.added} new ${s}: ${item.name}`,
    body: `Now ${item.shifts} open${where}. Tap to sign up.`,
  };
}

// Users who can see exactly the same activities share one check.
export function fingerprint(list) {
  const ids = list.map((r) => r.guid).sort().join("\n");
  return createHash("sha256").update(ids).digest("hex").slice(0, 32);
}
