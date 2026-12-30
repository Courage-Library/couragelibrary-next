# CA sync runbook (CA-8.1: Current Affairs scheduled fetch)

**Owner decisions:** CA-7.5 Step 0 D2–D8 (28 Dec 2026) and the CA-8.1 brief (30 Dec 2026): Option A, review-first.

**What it does:** every 3 hours, the app reads the public feed files of the existing news pipeline. It turns at most 5
new items into **DRAFT** articles, one at a time. Every draft goes through all five gates. Nothing is published
automatically. A person reviews, approves and publishes every article in Studio, as before.

**What it never does:**
- approve, compile or publish anything (static pins in CA75-RESILIENCE);
- change the old RSS → Worker → NEWS_KV → GitHub → Pages pipeline (the app only reads its public output);
- show a draft to candidates (pages, SEO, sitemap, quizzes and APIs read PUBLISHED rows only).

## Parts

| Part | Where |
|---|---|
| Workflow (schedule `23 */3 * * *`, probe, manual run) | `.github/workflows/ca-sync.yml` |
| Route (secret, both switches, DRAFT only) | `app/api/cron/ca-sync/route.ts` → `services/current-affairs-scheduled-sync.service.ts` |
| Feed reader (allow-list, limits) | `lib/current-affairs/feed-source.ts` |
| Runner (five gates, typed retry), from 7.5a | `services/current-affairs-production-sync.service.ts`, `lib/current-affairs/sync-retry.ts` |
| Run log (migration 195) | `ca_sync_runs`, `ca_sync_items`: counts and codes only, kept 90 days |
| Health / Studio card | `GET /api/admin/current-affairs/sync-status` → card "Automatic sync" (read-only, no Run button) |
| Gates | CA75-RESILIENCE (offline), CA75-LIVE (`--pre` / after apply / CI) |

**Feed:** `https://courage-library-news-feed.pages.dev`. The reader takes `/latest.json` first, then
`/date/DDMMYYYY.json` for today and yesterday (India time). It reads HTTPS only, from that host only, with no query and
no redirect. Limits: 256 KiB per file, 100 items per file, 10 s per read.

**Mapping:** every machine draft is mapped to the one canonical topic with slug `current-affairs` (owner D-TAX, 30 Dec;
0 or 2+ such nodes → the run stops with `TAXONOMY_UNRESOLVED`). Reviewers refine the mapping in Studio. Exam tags map only
to the adapter's canonical exam slugs.

**Categories (owner D-CAT, 30 Dec; `sports` and `world`, then five more from the 30-day feed survey, added by the owner the same day):** a fixed allow-list, `CA_FEED_CATEGORY_ALLOWLIST` in
`services/current-affairs-feed-adapter.service.ts`. The feed's category is trimmed and lower-cased, then:

| Feed category | Category |
|---|---|
| state-affairs | STATE_SPECIFIC |
| defense-security | DEFENCE |
| judiciary, polity, politiy (the feed's misspelling), education, health, national, art-culture | NATIONAL |
| technology, science, science-technology | SCIENCE_TECH |
| finance, economy, agriculture, banking | ECONOMY |
| government-schemes | GOVT_SCHEMES |
| international, world | INTERNATIONAL |
| environment | ENVIRONMENT |
| sports | SPORTS |

Any other value makes the item REJECTED (`ADAPTER`): `general` (owner, 30 Dec: mixed content), and also `cricket`, `global` or
`business`, which the manual import knows. It is shown on
the card as "not mappable". A reviewer can change the category during review.

## Switches (owner only, both OFF by default)

The sync runs only when **both** switches are exactly `true`. Any other value counts as off (`TRUE`, `1`, a space, or
unset).

1. **Worker variable** `CA_SYNC_ENABLED`: in Cloudflare, under the Worker's variables. The route reads it.
2. **Repository variable** `CA_SYNC_ENABLED`: in GitHub, under Settings → Secrets and variables → Actions → Variables.
   The workflow runs only when it is on, and sends its value to the route.

With either switch off, the route answers `200 { skipped: "SWITCH_OFF" }` before it reads the feed or the database.

**Kill switch:** set either variable to anything but `true` (or delete it). The next run reads nothing. A run that has
already started finishes its at most 5 items.

## Turning it on (DEPLOY-BEFORE-ACTIVATE)

Do these steps in order. Skip none.

1. Migration 195 is applied and verified, the CA-8.1 code is on main, and the production deploy is verified. The
   anonymous check `GET /api/health` shows the main SHA.
2. **Probe** while both switches are still off: Actions → `ca-sync` → Run workflow → `probe` = true. The probe must
   pass with `PROBE PASS: skipped=SWITCH_OFF`.
3. Set the **Worker variable** `CA_SYNC_ENABLED=true`, then deploy or apply the variable as usual for Worker variables.
4. Set the **repository variable** `CA_SYNC_ENABLED=true`.
5. **Dry run:** Actions → `ca-sync` → Run workflow → `probe` = false, `dry_run` = true. Expected:
   - the run is green, and the log shows `status` COMPLETED, with counts only;
   - the run log gains one run row with `dry_run` true;
   - no draft and no item row is written.
6. From the next scheduled run on, real runs create DRAFTs. Check the Studio card: it should say "Runs OK" and
   "On · last success … ago".

## Reading a run

The workflow log prints one JSON line:
`{ok, trigger, dryRun, status, errorCode, level, alert, alertReasons, counts}`. It holds counts and codes only.

| status | Meaning |
|---|---|
| COMPLETED | Every picked item was decided (drafted, duplicate or rejected), or nothing was new. |
| PARTIAL | Some items failed, the time budget ran out, an item row could not be written, or a date file could not be read. A later run takes the rest. |
| FAILED | No feed file could be read, or every picked item failed. |
| ABORTED | A configuration or access error stopped the run at once. Examples: `FEED_NOT_FOUND`, `FEED_REDIRECT`, `TAXONOMY_UNRESOLVED`, `AUTHENTICATION`, `CONFIGURATION`. |
| SKIPPED | Another run held the lock (`LOCK_HELD`). |
| STALE | A run stayed RUNNING for more than 10 minutes. The next run marked it and took over. |

**Alerts (owner D3):** the workflow fails, and GitHub e-mails the owner, in any of these cases:
- the last run was ABORTED;
- there has been no successful real run in 26 hours (counted only once the log is older than 26 hours);
- the last 3 real runs all FAILED;
- the answer was not 200;
- the repository switch is on but the Worker switch is off.

## Manual recovery

1. **ALERT on the card or a failed workflow:** open the last `ca-sync` run in GitHub Actions and read its one JSON line.
2. **ABORTED (configuration or access):** check the names only, never the values:
   - secret `CRON_SECRET`;
   - the two variables `CA_SYNC_ENABLED`;
   - the Worker's Supabase service key name.

   Fix what is wrong, then do a manual **dry run**, then wait for the next scheduled run.
   - `TAXONOMY_UNRESOLVED`: there is not exactly one canonical node with slug `current-affairs`. This is an owner
     decision; never pick a node by hand in the database.
   - `FEED_NOT_FOUND` / `FEED_REDIRECT`: the feed site moved. The app never follows it. Owner decision.
   - `RUN_LOG_UNAVAILABLE`: the run log tables cannot be read or written. Check migration 195 and its grants.
3. **Stale run:** wait 10 minutes. The next run takes over. **Never edit the tables by hand.**
4. **Feed down or malformed** (`FEED_UNAVAILABLE`, `FEED_TIMEOUT`, `FEED_MALFORMED`, `FEED_OVERSIZE`,
   `FEED_TOO_MANY_ITEMS`): the next run tries again by itself. If it lasts more than 24 hours, check the external
   pipeline. That pipeline belongs to the owner, and the app never changes it.
5. **Incomplete or bad DRAFT:** a reviewer archives it in Studio.
6. **Many "not mappable" rejects:** the feed uses a category that is not on the allow-list. The list changes only on
   an owner decision (CA75-RESILIENCE R-14 pins it). Raising `CA_FEED_MAPPING_VERSION` in the same change gives the earlier rejects one new look. Gate 5
   still refuses a second draft of the same content.
7. **Kill:** set either switch to off. **Rollback:** `docs/database/rollback/195_rollback.sql`. Roll the code back first,
   or switch it off first. The tables hold no content; the drafts already created stay for review.

## Retention

Runs older than 90 days are deleted after each run, and their item rows go with them (owner D8). These are ops logs,
not content.
