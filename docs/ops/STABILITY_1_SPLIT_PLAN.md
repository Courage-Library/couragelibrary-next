# STABILITY-1 L1 — split admin into its own worker (PLAN ONLY, for the owner's decision)

Status: **plan, no code** (owner, 2026-12-14). Nothing here is built or configured.

**WORKER-SIZE-TRIM (2026-12-19): PARKED.** Its reason (startup CPU, 10021) was solved by WORKER-STARTUP (the page handler
is its own lazily loaded module; Cloudflare startup 28 ms). It is now only about size, and MANIFEST-SHARE (BACKLOG
WORKER-SIZE-TRIM) cuts ~3.6 MiB in one lane without touching the auth path. Re-measure before reviving it: the admin-only
code was 5,275 KiB in the WORKER-SIZE-TRIM Step 0 breakdown.

## Why

Cloudflare refuses an upload (10021) when the worker's startup exceeds its CPU limit. Startup is almost all V8 compiling
the script, so it grows with the script's size (STABILITY-1 Step 0: a CPU profile shows 653 of 704 ms in the compile;
the cost is spread evenly over the bundle, at about 15–20 ms per MiB of code). The small fixes (S1 route manifests, S2
short build path) take the CI script from 25,342 KiB to the size in the STABILITY-1 report. They don't reach ≤ 50 % of
the limit. The next large, behaviour-neutral cut is to stop shipping the admin back office in the worker that serves
students.

## What moves

| Into `courage-library-admin` | Stays in `courage-library` (students, public, auth) |
| --- | --- |
| `app/(site)/admin/**` (pages, `actions.ts`, layout) | everything else under `app/` |
| `app/api/admin/**` | `app/api/**` except `api/admin` |
| `app/(site)/(admin-auth)/admin/mfa` | `/auth/**` (sign-in, Google, MFA challenge for students) |

Measured share (Step 0, V8 compile attribution): the admin pages + `api/admin` are **3.1 MiB / ~18 % of compile time**,
plus the shared chunks only admin uses (0.5–1.5 MiB, to be measured from webpack stats). **Expected startup gain for
the student worker: about 20–25 %** on top of S1/S2. The admin worker carries the Next runtime and shared chunks too,
so it will be roughly half the size of today's worker.

## How requests reach it — a service binding, not a second route

1. `worker.ts` (student worker) forwards `/admin`, `/admin/*`, `/api/admin/*` (and the server-action POSTs to those
   paths) to `env.ADMIN` (a service binding to `courage-library-admin`) **before** OpenNext runs. Nothing else changes
   for students. The admin worker has no public route of its own: no custom domain, `workers_dev: false`.
2. Why not a Workers Route `couragelibrary.in/admin*`: the hostname is a **Custom Domain** of the student worker. How
   Cloudflare ranks a route against a Custom Domain on the same hostname must be checked first; the service binding
   avoids the question and keeps one public entry point (and one `x-cl-version` per response).

## One build, two bundles (the hard part)

Admin pages and student pages share `/_next/static` assets, server-action ids, the build id and the RSC manifests.
Two independent `next build` runs would diverge, so the plan is **one `next build`, two OpenNext server bundles**:

- After the build, a pruning step writes two copies of `.open-next/server-functions/default/.next`: the student copy
  without the admin `app/` route entries and their client-reference manifests; the admin copy with only the admin
  routes (+ `_not-found`, `_global-error`). Both are bundled by the same `opennextjs-cloudflare build` code path (a
  second bundling pass with a different `.next` input). **Needs a spike:** OpenNext 1.20.20 has no supported "split
  functions" for Cloudflare; the pruning touches its `requirePage` / manifest inlining. This is the main risk.
- Static assets stay in the student worker only (`ASSETS`); the admin worker serves no `/_next/static`.
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (one value for both workers) so an action id encrypted by one bundle is accepted
  by the other.

## Auth and session

- Same hostname, so the same Supabase cookies arrive at both. The admin worker runs the same `middleware.ts`
  (session refresh via `updateSession`, the Google nonce only on `/auth/*`, so it's inert there).
- `requireAdminPage` / admin MFA (AAL2) work unchanged: they read the cookies the request carries.
- The admin worker gets the same app secrets (`wrangler secret put`), the same plain vars and `ADMIN_MFA_REQUIRED`.
- Security gates that must re-run: ADMIN-SEC-1-LIVE, SEC1B/1C/1D, AUTH1-2B1, admin MFA (Q-03), RLS, redirect checks.
  The split is an auth-path change, so this is a **live-dispatch release**.

## Cache and data

- The admin worker binds the **same** KV (`NEXT_INC_CACHE_KV`), D1 tag cache (`NEXT_TAG_CACHE_D1`) and the DO queue of
  the student worker (`script_name: courage-library`), so `revalidateTag` / `revalidatePath` from admin actions still
  refresh student pages.
- Cron (`finalize-attempts`) stays in the student worker.

## Deploy order and rollback

1. Deploy the **admin worker first** (new version at 100 %; it serves nothing until forwarded to).
2. Then the student worker through today's pipeline (stage 0 % → smoke via the version override → promote). The smoke
   adds anonymous checks that `/admin` redirects to sign-in **through the forward** (no production sign-in, owner rule).
3. Rollback: roll the student worker back (today's step) and the forward disappears with it. Rolling the admin worker
   back is a separate `wrangler rollback --name courage-library-admin`. Version skew: an older student worker never
   forwards; a newer one only forwards to paths the admin worker already serves (deploy order above).
4. DEPLOY-BEFORE-ACTIVATE holds: the forward exists only in student code that ships after the admin worker is live.

## CI changes

- `cloudflare-deploy.yml`: build once, bundle twice, WORKER-SIZE for **each** worker (own caps), upload admin → verify
  → student pipeline; rollback covers both.
- `ci-gates.yml`: the live gates keep running against `next start` (one process, all routes), so no gate changes. A new
  offline gate proves the forward list matches `app/(site)/admin/**` + `app/api/admin/**` (no admin route left
  unforwarded, no student route forwarded).
- DEPLOY-GATE-1 gains checks for the second worker (least privilege, no public route, order).

## Risks

| Risk | Mitigation |
| --- | --- |
| OpenNext pruning breaks a route (no supported split) | spike first; offline gate that every route resolves in exactly one bundle |
| Server action posted to the wrong worker | forward by path prefix incl. POSTs; shared encryption key; live admin gates |
| Session / MFA differences between workers | same middleware + secrets; ADMIN-SEC-1 / MFA gates in the live dispatch |
| Two deploys, partial rollout | admin first, student second; per-worker rollback documented |
| Cost | Workers Paid covers both; one extra worker, no new storage |
| Cross-worker latency on admin | a service binding is in-process on the same machine; negligible |

## Effort and decision

About 2–3 lanes: (1) spike the pruned double bundle locally and measure both sizes; (2) forward + deploy pipeline +
gates; (3) live-dispatch release. **Owner decision needed:** go / no-go on the spike (1) only. L2 (retire unused route
trees) and L3 (adapter 1.21.0) are in `BACKLOG.md`.
