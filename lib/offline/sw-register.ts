/**
 * RESIL-ACCESS offline page (owner D4, 31 Dec 2026): registers public/sw.js — production builds served over https only
 * (a local or fixture server on http never registers it). An inline script, so no page gains client JS. Rendered from the
 * ROOT layout in RESIL-ACCESS part 2, after UI-0 has committed its layout work (the site layout shape is pinned by
 * ONBOARD-FIX-1 OF-01). Until then the worker is never registered: it is inert. The worker only shows /offline.html when a page load fails for lack of network (see public/sw.js).
 * Off switch: docs/ops/OFFLINE_PAGE.md.
 */
export const SW_REGISTER_SCRIPT =
  '(function(){try{if(!("serviceWorker" in navigator)||location.protocol!=="https:")return;addEventListener("load",function(){navigator.serviceWorker.register("/sw.js",{scope:"/"}).catch(function(){})})}catch(e){}})();';

/** Render the script? Production builds only (development never registers a worker). */
export function swRegisterEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "production";
}
