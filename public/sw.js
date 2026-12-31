/*
 * RESIL-ACCESS offline page (owner D4, 31 Dec 2026; DESIGN_SYSTEM v2 §12 "offline shell only").
 * - Keeps exactly ONE response on the device: /offline.html (static, no personal data).
 * - Acts ONLY on a full page load (request.mode "navigate", GET, this site) and ONLY when the network fails: then it
 *   answers with /offline.html. Every other request (data, API, scripts, images, forms) never reaches this worker's
 *   respondWith, and NO response is ever stored — private pages are never cached.
 * - Off switch: docs/ops/OFFLINE_PAGE.md (replace this file with scripts/offline/sw-off.js: it deletes the cache and
 *   unregisters itself). Gate RESIL-ACCESS checks this file.
 */
const CACHE = "cl-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).catch(() =>
      caches
        .open(CACHE)
        .then((cache) => cache.match(OFFLINE_URL))
        .then((offline) => offline || Response.error()),
    ),
  );
});
