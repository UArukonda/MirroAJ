const cacheName = "mirro-shell-v1";
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      const page = await fetch("/", { cache: "reload" });
      const text = await page.clone().text();
      await cache.put("/", page);
      await cache.addAll(
        [...text.matchAll(/"(\/assets\/[^"]+)"/g)].map((m) => m[1]),
      );
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (url.origin !== location.origin || req.method !== "GET") return;
  if (
    req.mode === "navigate" &&
    (url.pathname === "/" || url.pathname.startsWith("/boards/"))
  ) {
    event.respondWith(fetch(req).catch(() => caches.match("/")));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
  }
});
