// Creates server/.env with a fresh encryption key and push (VAPID) keys.
// The keys are written straight to the file, so they never need to be
// copied or pasted anywhere. Never commit .env to GitHub.

import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import webpush from "web-push";

const file = new URL("../.env", import.meta.url);
if (existsSync(file)) {
  console.log(".env already exists, leaving it alone (changing the key would lock out every saved login).");
  process.exit(0);
}

const vapid = webpush.generateVAPIDKeys();
writeFileSync(
  file,
  [
    "# Secrets. Never commit this file.",
    `BI_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`,
    `VAPID_PUBLIC_KEY=${vapid.publicKey}`,
    `VAPID_PRIVATE_KEY=${vapid.privateKey}`,
    "VAPID_CONTACT=mailto:you@example.com",
    "",
    "# Your Firebase site address(es), comma separated",
    "ALLOWED_ORIGINS=http://localhost:5000,https://YOUR-PROJECT-ID.web.app",
    "PORT=3000",
    "CHECK_MINUTES=5",
    "DB_FILE=./data/app.db",
    "",
  ].join("\n"),
  { mode: 0o600 },
);
console.log("Created server/.env with new keys. Edit ALLOWED_ORIGINS and VAPID_CONTACT.");
console.log("Push public key (also goes in web/config.js if you want):");
console.log(vapid.publicKey);
