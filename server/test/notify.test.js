// The per-day alert levels and the "push keeps nagging until it's gone" logic.
import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { applyList, levelForToday, levelForItem } from "../src/checker.js";

// A list row as readList would produce.
const item = (guid, shifts = 1) => ({
  guid, name: `Act ${guid}`, org: "Library", category: "Youth", shifts, startDate: null, endDate: null,
});

function seedUser(db, tz = "America/Chicago") {
  db.prepare("INSERT INTO users (username, password_cipher, password_iv, tz) VALUES ('me','x','y',?)").run(tz);
  return db.prepare("SELECT * FROM users WHERE username = 'me'").get();
}
const setAllDays = (db, userId, level) => {
  for (let dow = 0; dow < 7; dow++) {
    db.prepare("INSERT INTO notify_schedule (user_id, dow, level) VALUES (?,?,?)").run(userId, dow, level);
  }
};
const nagCount = (db, userId, guid) =>
  db.prepare("SELECT count FROM nag WHERE user_id = ? AND guid = ?").get(userId, guid)?.count ?? null;

test("level defaults to normal and reads the schedule", () => {
  const db = openDb(":memory:");
  const u = seedUser(db);
  assert.equal(levelForToday(db, u), "normal"); // nothing set yet
  setAllDays(db, u.id, "push");
  assert.equal(levelForToday(db, u), "push");
});

test("push days nag about a new opportunity until it's gone", async () => {
  const db = openDb(":memory:");
  const u = seedUser(db);
  setAllDays(db, u.id, "push");

  await applyList(db, u, [item("a")], { notify: false });      // seed, no alert
  await applyList(db, u, [item("a"), item("b")]);              // "b" is new
  assert.equal(nagCount(db, u.id, "b"), 1, "b starts nagging");

  await applyList(db, u, [item("a"), item("b")]);              // b still open -> re-nag
  assert.equal(nagCount(db, u.id, "b"), 2, "nag count climbs each check");

  await applyList(db, u, [item("a")]);                         // b gone -> stop
  assert.equal(nagCount(db, u.id, "b"), null, "nag row removed once gone");
});

test("normal days alert once and never add to the nag list", async () => {
  const db = openDb(":memory:");
  const u = seedUser(db);
  setAllDays(db, u.id, "normal");

  await applyList(db, u, [item("a")], { notify: false });
  await applyList(db, u, [item("a"), item("c")]);              // c is new
  assert.equal(nagCount(db, u.id, "c"), null, "normal never nags");
  // still recorded in the in-app feed
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE user_id = ?").get(u.id).n, 1);
});

test("off days still record the feed but never nag", async () => {
  const db = openDb(":memory:");
  const u = seedUser(db);
  setAllDays(db, u.id, "none");

  await applyList(db, u, [item("a")], { notify: false });
  await applyList(db, u, [item("a"), item("d")]);
  assert.equal(nagCount(db, u.id, "d"), null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE user_id = ?").get(u.id).n, 1);
});

test("a shift's alert level comes from the day it's on, not today", () => {
  const db = openDb(":memory:");
  const u = seedUser(db);
  // Mondays (dow 1) = push, Tuesdays (dow 2) = none, everything else normal.
  db.prepare("INSERT INTO notify_schedule (user_id, dow, level) VALUES (?,1,'push'),(?,2,'none')").run(u.id, u.id);
  assert.equal(levelForItem(db, u, { startDate: "11/16/2026", endDate: "11/16/2026" }), "push");   // a Monday
  assert.equal(levelForItem(db, u, { startDate: "11/17/2026", endDate: "11/17/2026" }), "none");   // a Tuesday
  assert.equal(levelForItem(db, u, { startDate: "11/17/2026", endDate: "11/18/2026" }), "normal"); // Tue+Wed -> loudest
  assert.equal(levelForItem(db, u, { startDate: "11/14/2026", endDate: "11/20/2026" }), "push");   // a whole week
});

test("a push alert stops once you book it, and taps open the app", async () => {
  const db = openDb(":memory:");
  const u = seedUser(db);
  setAllDays(db, u.id, "push");
  const sched = [];
  const schedule = async () => sched;
  await applyList(db, u, [item("a")], { schedule });
  await applyList(db, u, [item("a"), item("b")], { schedule });   // b is new -> nag 1
  await applyList(db, u, [item("a"), item("b")], { schedule });   // still open -> nag 2
  assert.equal(nagCount(db, u.id, "b"), 2);
  sched.push({ activity: item("b").name, org: item("b").org });    // booked on MyImpactPage
  await applyList(db, u, [item("a"), item("b")], { schedule });
  assert.equal(nagCount(db, u.id, "b"), null, "nag ends once booked");
});
