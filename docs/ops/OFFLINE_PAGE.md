# Offline page (RESIL-ACCESS, owner D4, 31 Dec 2026)

**What it is.** When a student taps a link and their device has no network, the browser used to show its own "No
internet" page (the dinosaur). Now it shows our page, `public/offline.html`: "You're offline" with a "Try again" button.
This is the "offline shell only" item of Design System v2 §12. There are no offline exams and no offline content.

**How it works**
- `public/sw.js` is a service worker. On install it stores exactly one file, `/offline.html`, in the cache `cl-offline-v1`.
- It answers only a **full page load** (`request.mode === "navigate"`, GET, our own site), and only **when the network
  request fails**. Then it returns `/offline.html`. If the network answers, that answer goes to the page untouched and is
  **never stored**.
- Every other request (data and RSC fetches, API calls, scripts, styles, images, form posts) never reaches the worker's
  `respondWith`. No signed-in page and no personal data is ever kept on the device by this worker.
- Registration: `lib/offline/sw-register.ts`, an inline script rendered by the root layout `app/layout.tsx` (added in
  RESIL-ACCESS part 2, after UI-0 commits its layout work; until then nothing registers the worker). It renders only in
  production builds and registers only over https, so local and fixture servers (http) never get a worker. One visit to
  any page registers it for the whole site.
- Gate: `scripts/test_resil_access.cjs` (RESIL-ACCESS, offline list) runs the worker in a sandbox. It checks that
  install stores only `/offline.html`, that a failed page load gets it, that a good page load and a failed data request
  are not touched, and that nothing calls `cache.put`. Negative controls are included.

**Off switch (self-removing)**
1. Copy `scripts/offline/sw-off.js` over `public/sw.js` (same path: browsers look for updates at `/sw.js`).
2. Remove the `<script>` line from `app/layout.tsx` (and its import) so new visitors do not register again.
3. Release as usual. Each browser that has the old worker fetches `/sw.js` again on its next visit, at least once a day.
   Workers assets serve it with `max-age=0, must-revalidate`. The new worker deletes every cache it owns, unregisters
   itself and reloads its open tabs, so it leaves nothing behind.
4. Keep `sw-off.js` served at `/sw.js` for at least 30 days before deleting the file, so devices that come back late still
   receive the removal.

Do **not** delete `public/sw.js` outright to switch it off. Browsers keep using an installed worker when its script
returns 404, until it is unregistered.
