// Service worker: receives push messages, shows notifications, and opens the
// right place when one is tapped.
//
// Every alert opens this app on that shift. A "quiet" one (You're booked)
// replaces the earlier alert without buzzing.

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data.json(); } catch {}
  const title = data.title || "New volunteer opportunity";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || undefined,
      // renotify makes the phone buzz again even when it replaces an alert with
      // the same tag — that's how a "push" day keeps nudging until it's gone.
      renotify: Boolean(data.renotify) && !data.quiet,
      silent: Boolean(data.quiet),
      data: { url: data.url || "/" },
      badge: "icon-192.png",
      icon: "icon-192.png",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil((async () => {
    let targetOrigin = null;
    try { targetOrigin = new URL(url, self.location.origin).origin; } catch {}
    const wins = await clients.matchAll({ type: "window", includeUncontrolled: true });

    // A same-origin target (a "normal" alert) opens the app itself: focus an
    // already-open app window and point it at the opportunity, else open one.
    if (targetOrigin === self.location.origin) {
      for (const w of wins) {
        try {
          if (new URL(w.url).origin === self.location.origin) {
            await w.focus();
            if ("navigate" in w) { try { await w.navigate(url); } catch {} }
            return;
          }
        } catch {}
      }
      return clients.openWindow(url);
    }

    // An external target (a "push" alert -> MyImpactPage) just opens there.
    return clients.openWindow(url);
  })());
});
