/**
 * Waits until a deployment serves the given commit: polls <baseUrl>/api/health until `version` equals the first
 * 7 characters of <sha> (TYPES-1 B6: /api/health exposes the deployed short SHA). Read-only GETs.
 * RELEASE-1: --version-override <version-id> sends `Cloudflare-Workers-Version-Overrides: courage-library="<id>"`, so it
 * waits until a version deployed at 0% answers through the real domain (a location ignores the override until its
 * deployment includes that version). A malformed id fails at once.
 * With an override the answer must be STABLE (owner, 2026-12-07): 4 consecutive matching responses, 15 s apart, each
 * with body version == sha AND header x-cl-version == sha; one mismatch resets the count.
 *
 * Usage: node scripts/smoke/wait-for-deploy.cjs <baseUrl> <sha> [timeoutSeconds=900] [--version-override <version-id>]
 * Exit 0 when the version matches, 1 on timeout.
 */
const args = process.argv.slice(2);
const oi = args.indexOf('--version-override');
const OVERRIDE = oi >= 0 ? String(args[oi + 1] || '') : null;
const [BASE_ARG, SHA_ARG, TIMEOUT_ARG] = oi >= 0 ? [...args.slice(0, oi), ...args.slice(oi + 2)] : args;
if (!BASE_ARG || !SHA_ARG) { console.error('usage: node scripts/smoke/wait-for-deploy.cjs <baseUrl> <sha> [timeoutSeconds] [--version-override <version-id>]'); process.exit(2); }
if (OVERRIDE !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(OVERRIDE)) { console.log('FAIL  --version-override needs a Worker version id (uuid)'); process.exit(1); }
const headers = OVERRIDE ? { 'Cloudflare-Workers-Version-Overrides': `courage-library="${OVERRIDE}"` } : {};
const base = BASE_ARG.replace(/\/$/, '');
const want = SHA_ARG.slice(0, 7).toLowerCase();
const deadline = Date.now() + Number(TIMEOUT_ARG || 900) * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REQUIRED = OVERRIDE ? 4 : 1; // consecutive matches

(async () => {
  let last = null;
  let streak = 0;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${base}/api/health`, { cache: 'no-store', headers });
      const j = await r.json().catch(() => ({}));
      last = j.version || '(none)';
      const hv = String(r.headers.get('x-cl-version') || '').toLowerCase();
      const match = last === want && (!OVERRIDE || hv === want);
      streak = match ? streak + 1 : 0;
      if (streak >= REQUIRED) { console.log(`deployed: ${want} (${r.status})${OVERRIDE ? ` via version override, ${REQUIRED} consecutive matches` : ''}`); process.exit(0); }
    } catch { last = '(unreachable)'; streak = 0; }
    await sleep(15000);
  }
  console.log(`timeout: wanted ${want}, last seen ${last}`);
  process.exit(1);
})();
