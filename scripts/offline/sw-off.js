/*
 * RESIL-ACCESS off switch for the offline page (docs/ops/OFFLINE_PAGE.md). NOT served: to switch the offline page off,
 * copy this file over public/sw.js and remove the registration (lib/offline/sw-register.ts). Every browser that has the
 * old worker fetches this one on its next visit; it deletes the offline cache, unregisters itself and reloads its tabs.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((tabs) => tabs.forEach((tab) => tab.navigate(tab.url))),
  );
});
