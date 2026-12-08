import { deployedVersion } from "./version";

/**
 * RELEASE-1 (owner, 2026-12-07): every response of the Worker carries `x-cl-version: <short sha>` — the deploy-time
 * sha var (VERCEL_GIT_COMMIT_SHA, passed with `wrangler versions upload --var`; no secret, the same value /api/health
 * already shows). The staged smoke of cloudflare-deploy.yml asserts it on EVERY request, so a request that reached the
 * serving version instead of the 0 % staged one fails the smoke (the version override is not sticky per request).
 * Static assets never reach the Worker: they get the same header from `_headers`, written at deploy time
 * (scripts/ci/asset-version-header.cjs).
 */
export const VERSION_HEADER = "x-cl-version";

export function withVersionHeader(res: Response, sha: string | undefined): Response {
  // a WebSocket upgrade cannot be re-wrapped (status 101); the app serves none, but never break one
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.set(VERSION_HEADER, deployedVersion(sha));
  return out;
}
