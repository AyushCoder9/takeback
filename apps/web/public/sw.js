// Shows notifications, and keeps the pages usable offline. It never stores anything from /api.
const CACHE = "takeback-1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api")) return;
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.open(CACHE).then(
        async (cache) =>
          (await cache.match(event.request)) ??
          fetch(event.request).then((response) => {
            if (response.ok) cache.put(event.request, response.clone());
            return response;
          }),
      ),
    );
  } else if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put("/shell", response.clone()));
          return response.clone();
        })
        .catch(async () => (await caches.match("/shell")) ?? Response.error()),
    );
  }
});

self.addEventListener("push", (event) =>
  event.waitUntil(
    (async () => {
      let title = "Something needs you";
      try {
        const [mine, shared] = await Promise.all(["/api/view", "/api/shared"].map((path) => fetch(path, { credentials: "include" }).then((response) => (response.ok ? response.json() : null))));
        const waiting = [...(mine?.waiting ?? []), ...(shared ?? []).map((entry) => entry.action)];
        if (waiting[0]) title = waiting.length > 1 ? `${waiting.length} things need you` : waiting[0].summary;
      } catch {
        /* Offline: the plain title still says enough. */
      }
      await self.registration.showNotification(title, { body: "Open Takeback to decide.", icon: "/icon.svg", badge: "/icon.svg", tag: "waiting", renotify: true });
    })(),
  ),
);
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((open) => open.find((client) => client.url.includes("/app"))?.focus() ?? self.clients.openWindow("/app")));
});
