import { createApi } from "./api.js";
import { startChecker } from "./checker.js";
import { openDb } from "./db.js";
import { setupPush } from "./push.js";

if (!process.env.BI_ENCRYPTION_KEY) {
  console.error("BI_ENCRYPTION_KEY is missing. Run `npm run keys` first, then `npm start`.");
  process.exit(1);
}

const db = openDb();
setupPush();

const port = Number(process.env.PORT || 3000);
createApi(db).listen(port, () => console.log(`[server] listening on ${port}`));

if (process.env.CHECKER !== "off") startChecker(db);
