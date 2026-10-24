// Encryption for saved MyImpactPage passwords.
// Same method as Insight's server-crypto.ts: AES-256-GCM, a fresh random IV
// for every password, and the key kept in an environment variable, never in
// the code or the database. Use a different key than Insight.
//
// This protects against a stolen database, not against whoever runs the
// server, and the privacy page says that plainly.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";

function key() {
  const raw = process.env.BI_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error("BI_ENCRYPTION_KEY is not set. Run: npm run keys");
  }
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) {
    throw new Error(`BI_ENCRYPTION_KEY must decode to 32 bytes, got ${buf.length}.`);
  }
  return buf;
}

export function encryptSecret(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv(ALGORITHM, key(), iv);
  const encrypted = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const tag = c.getAuthTag();
  return {
    cipher: Buffer.concat([encrypted, tag]).toString("base64"),
    iv: iv.toString("base64"),
  };
}

export function decryptSecret(cipher, iv) {
  const raw = Buffer.from(cipher, "base64");
  const tag = raw.subarray(raw.length - 16);
  const body = raw.subarray(0, raw.length - 16);
  const d = createDecipheriv(ALGORITHM, key(), Buffer.from(iv, "base64"));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}

// App session tokens: the browser keeps the token, the database only keeps
// its hash, so a leaked database can't be used to sign in as anyone.
export function newSessionToken() {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}
