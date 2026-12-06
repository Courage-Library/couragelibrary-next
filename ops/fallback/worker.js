// CF-MIGRATE-1 fallback: "Back soon" for every request (HTTP 503 + Retry-After), deployed under the SAME worker name so
// the custom domains stay attached. Apply:  npx wrangler deploy -c ops/fallback/wrangler.jsonc   (from the repo root)
// Undo:  npx wrangler rollback  (back to the previous full-app version) — or redeploy the app.
// Reads nothing, writes nothing, no bindings used. DOQueueHandler stays declared so the Durable Object class the app
// uses is not deleted (its stored queue state is kept for the return).
import { DurableObject } from "cloudflare:workers";
export class DOQueueHandler extends DurableObject {
  async fetch() { return new Response("paused", { status: 503 }); }
}
const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Courage Library — back soon</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f7f7f5;color:#1f2937}
main{max-width:32rem;padding:2rem;text-align:center}h1{font-size:1.6rem;margin:0 0 .75rem}p{line-height:1.6;margin:.5rem 0}</style></head>
<body><main><h1>Courage Library will be back soon</h1><p>We are doing short maintenance. Your account, progress and results are safe.</p>
<p>Please try again in a little while.</p><p lang="hi">कुछ समय में वापस आएँगे — आपका डेटा सुरक्षित है।</p></main></body></html>`;
export default {
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/health") return Response.json({ ok: false, status: "maintenance" }, { status: 503, headers: { "retry-after": "600", "cache-control": "no-store" } });
    return new Response(HTML, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "retry-after": "600", "cache-control": "no-store" } });
  },
};
