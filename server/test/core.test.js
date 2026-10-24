import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.BI_ENCRYPTION_KEY = randomBytes(32).toString("base64");

const { encryptSecret, decryptSecret } = await import("../src/crypto.js");
const { findChanges, describe } = await import("../src/diff.js");

test("encryption round-trips and never repeats ciphertext", () => {
  const a = encryptSecret("hunter2");
  const b = encryptSecret("hunter2");
  assert.notEqual(a.cipher, b.cipher);
  assert.ok(!a.cipher.includes("hunter2"));
  assert.equal(decryptSecret(a.cipher, a.iv), "hunter2");
});

test("tampered ciphertext fails loudly", () => {
  const a = encryptSecret("hunter2");
  const raw = Buffer.from(a.cipher, "base64");
  raw[0] ^= 1;
  assert.throws(() => decryptSecret(raw.toString("base64"), a.iv));
});

test("first check never alerts", () => {
  assert.deepEqual(findChanges([], [{ guid: "a", shifts: 1 }]), []);
});

test("new activity and more shifts are alerts, fewer shifts is not", () => {
  const before = [{ guid: "a", shifts: 1 }, { guid: "b", shifts: 2 }];
  const after = [
    { guid: "a", shifts: 3, name: "A" },
    { guid: "b", shifts: 1, name: "B" },
    { guid: "c", shifts: 1, name: "C", org: "Library" },
  ];
  const changes = findChanges(before, after);
  assert.deepEqual(changes.map((c) => [c.kind, c.item.guid]), [["more-shifts", "a"], ["new", "c"]]);
  assert.equal(changes[0].added, 2);
  assert.match(describe(changes[1]).title, /New: C/);
});
