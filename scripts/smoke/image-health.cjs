/**
 * CF-IMAGES-HEALTH (owner decision, 2026-12-07): the image-pipeline health check, run on EVERY Cloudflare deploy but
 * NON-BLOCKING. GET <base>/api/health/image (the endpoint itself is unchanged: 200 { ok: true } or 503 { ok: false }).
 *   200 { ok: true }  → "PASS  CF-IMAGES-HEALTH …"
 *   anything else     → "WARN  CF-IMAGES-HEALTH …" + a GitHub ::warning:: annotation (shown on the run summary)
 * ALWAYS exits 0: a down image pipeline must not block promotion or trigger a rollback (logo / photo / brand uploads
 * then show "Image processing unavailable" — lib/images/unavailable.ts — and nothing is saved). The base URL is never
 * printed (it may be a preview URL). Open work: docs/ops/BACKLOG.md CF-IMAGES-HEALTH.
 * RELEASE-1: [versionId] = check a Worker version deployed at 0% through the real domain (the
 * `Cloudflare-Workers-Version-Overrides: courage-library="<id>"` header; a malformed id is not sent → WARN, still exit 0).
 * Usage: node scripts/smoke/image-health.cjs <baseUrl> [label] [versionId]
 */
const BASE = String(process.argv[2] || '').replace(/\/$/, '');
const LABEL = String(process.argv[3] || 'deploy').replace(/[^a-z0-9 -]/gi, '').slice(0, 40) || 'deploy';
const VERSION = String(process.argv[4] || '');
const VERSION_OK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(VERSION);
const HEADERS = VERSION_OK ? { 'Cloudflare-Workers-Version-Overrides': `courage-library="${VERSION}"` } : {};

function verdict(status, body) {
  const ok = status === 200 && body && body.ok === true && Object.keys(body).join() === 'ok';
  return ok ? { ok: true, line: `PASS  CF-IMAGES-HEALTH (${LABEL}) GET /api/health/image → 200 { ok: true }` } : { ok: false, line: `WARN  CF-IMAGES-HEALTH (${LABEL}) GET /api/health/image → ${status} — image processing is UNAVAILABLE in this runtime: logo / photo / brand uploads will show "Image processing unavailable" and save nothing. Not blocking (owner decision); see docs/ops/BACKLOG.md CF-IMAGES-HEALTH.` };
}

async function main() {
  if (!/^https?:\/\/[^\s]+$/.test(BASE)) {
    console.log('WARN  CF-IMAGES-HEALTH no base URL given — image health not checked (not blocking)');
    console.log('::warning title=CF-IMAGES-HEALTH::image health not checked (no base URL)');
    return;
  }
  if (VERSION && !VERSION_OK) {
    console.log(`WARN  CF-IMAGES-HEALTH (${LABEL}) the version id is malformed — image health not checked (not blocking)`);
    console.log(`::warning title=CF-IMAGES-HEALTH (${LABEL})::image health not checked (malformed version id)`);
    return;
  }
  let status = 0;
  let body = null;
  for (let i = 1; i <= 3 && status !== 200; i++) {
    try {
      const r = await fetch(BASE + '/api/health/image', { redirect: 'manual', headers: HEADERS, signal: AbortSignal.timeout(20000) });
      status = r.status;
      body = await r.json().catch(() => null);
    } catch {
      status = 0; // network error / timeout → WARN (status 0)
    }
  }
  const v = verdict(status, body);
  console.log(v.line);
  if (!v.ok) console.log(`::warning title=CF-IMAGES-HEALTH (${LABEL})::image processing unavailable (GET /api/health/image → ${status}); uploads show "Image processing unavailable". Not blocking.`);
}

if (require.main === module) {
  main()
    .catch((e) => console.log(`WARN  CF-IMAGES-HEALTH check errored (${String(e && e.message).slice(0, 80)}) — not blocking`))
    .finally(() => process.exit(0)); // NEVER blocks
}
module.exports = { verdict };
