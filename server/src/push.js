// Phone notifications with Web Push (works on Android, and on iPhone once the
// site is added to the Home Screen). No Firebase Cloud Messaging needed.

import webpush from "web-push";

let ready = false;

export function setupPush() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_CONTACT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    console.warn("[push] VAPID keys missing, notifications are off. Run: npm run keys");
    return;
  }
  webpush.setVapidDetails(VAPID_CONTACT || "mailto:admin@example.com", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  ready = true;
}

export const publicKey = () => process.env.VAPID_PUBLIC_KEY || null;

export async function sendToUser(db, userId, payload) {
  if (!ready) return 0;
  const subs = db.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?").all(userId);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 },
      );
      sent++;
    } catch (err) {
      // 404/410 = the phone unsubscribed or the app was removed. Forget it.
      if (err.statusCode === 404 || err.statusCode === 410) {
        db.prepare("DELETE FROM push_subs WHERE endpoint = ?").run(s.endpoint);
      } else {
        console.warn(`[push] send failed: ${err.statusCode || err.code || "error"}`);
      }
    }
  }
  return sent;
}
