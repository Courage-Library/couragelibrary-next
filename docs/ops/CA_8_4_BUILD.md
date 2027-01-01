# CA-8.4 — build report (31 Dec 2026)

Branch `feat/ca-8-4` (worktree `C:/cl-ca-8-4`, from origin/main 79cfbfd6). Nothing is pushed. No database action has
been taken: no backup, no `--pre`, no dry run. Step 0 is in `docs/ops/CA_8_4_STEP0.md`.

Status: **BLOCKED**. The pins below the owner's named list need a named OK first. After that comes the DB slot for
196, then a STOP for "go DB".

## 1. What is built (owner decisions of 31 Dec)

| Decision | Where |
|---|---|
| AI = A: Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, JSON mode, story text only | `lib/ai/workers-ai.ts` (server-only, `env.AI` only on Workers, error text never passed on); `lib/current-affairs/ca-mcq.ts` (prompt: the story is DATA between STORY_START / STORY_END; JSON schema) |
| Owner-only switch, default OFF | Worker var `CA_AI_DRAFT_ENABLED`: on only for the exact string `true`. The repo does not set it. The owner sets it in the Cloudflare dashboard after the deploy (DEPLOY-BEFORE-ACTIVATE) |
| Hard cap 50/day (admin config) | Worker var `CA_AI_DRAFT_DAILY_CAP`: 1–50, default 50. Counted from IST midnight. A counter row (`admin_audit_logs` CA_MCQ_AI_DRAFT) is written **before** the call. No row, or no count, means no call |
| Output untrusted | `parseMcqDraft`: exactly 4 distinct options keyed A–D; right answer A–D; stem 15–500 characters, option ≤ 200, explanation 40–1500; links, markdown links, script/iframe/img tags and `on…=` are refused; control and bidi characters plus `<>` are stripped. A broken reply is refused, never repaired. Checked again in the browser and again on save |
| Never auto-approve (D4) | A draft is only shown in the form. "Save as draft question" goes through `QuestionFactoryImporterService.run` (the existing question gates, `fn_import_question_drafts`), which creates one DRAFT. It is approved in Questions › Review. The service has no approve / publish / transition call (CA-8-4 S-07) |
| M1: link while in review, before first publish | `mcqBlock`: the story and its version must be DRAFT / IN_REVIEW with no published pointer. The check runs on the draft call, on save, and **again right before the mapping insert** |
| D1 Critical + High | `CA_MCQ_IMPORTANCE` |
| D2 exam / topic from the story's mappings | Default exam = high-yield first, then display priority; default topic = the primary taxonomy mapping. The reviewer can pick another of the story's own; anything else is refused (EXAM_NOT_MAPPED / TOPIC_NOT_MAPPED) |
| D3 stale_after = news date + 365 (admin config) | Worker var `CA_STALE_AFTER_DAYS` (30–1095, default 365). On save: `time_sensitive = true, stale_after = …` on the DRAFT question |
| D5 Save to revise only after answering | `caSaveToReviseAction` (published + fresh question of the story, `memoryLockServableIds` = fn_memory_lock_servable_ids, flag on, signed in; any failed read gives no button). `CaSaveToRevise` renders nothing until then (the page is cached for everyone, so the check runs after load). The save is the existing `addToMemoryLockAction` → `fn_memory_lock_add`, **unchanged** |
| D6 anchor SSC CGL, mock_kind CA10 | `resolveTemplate`: the real cycle (not archived, latest year) and its first active pattern; `mock_kind 'CA10'`, `test_type 'daily'`. An existing template must already be CA10 (else TEMPLATE_KIND_WRONG). Anything missing gives CONFIG_MISSING and nothing is written |
| D7 strict reader | Every read is on the admin client, paged and checked. A failed or cut-short read gives READ_FAILED, never SHORTAGE_BLOCKED (also on the hub card) |
| CA-QUIZ-READER-FAILSAFE | The old `createDefaultDbAdapter` (0 rows in production) is gone |
| CA-QUIZ-TEMPLATE-FK (+ mock_kind) | See D6 |
| Quiz audit columns | actor_id / actor_email / action_type / target_entity / target_id / new_value |
| Admin drawer content_body read | The detail read selects `question_text, is_current, lifecycle_status, created_at`. A failed mapping read now **throws** (MAPPINGS_READ_FAILED). Before, the drawer got `[]` and its next save would have deleted the stored mappings |
| Found while building | `mock_sections.subject_id` references a SUBJECT node (migration 075). Generate now checks that `subjects.general-awareness` is a SUBJECT node, else CONFIG_MISSING. CA84-LIVE L-3 checks this on the real database |

Migration **196** (`20261231000196_ca_question_freshness.sql`, not applied): `questions.stale_after date` plus the
freshness rule in `fn_qf_version_is_servable`: a time-sensitive question is served while `stale_after > today (IST)`;
with no date it is never served. The function stays INVOKER, STABLE, `search_path ''`, and its ACL stays as it is (owner only since 087; no grant added). There is no
CHECK constraint, so the existing time-sensitive switch keeps working. Rollback: `docs/database/rollback/196_rollback.sql`
restores the 190 body byte-exactly (md5 proof).

Kept as it was: practice / adaptive / remediation / home sample still leave **every** time-sensitive question out
(`.eq("time_sensitive", false)`). Students meet a CA question in the Daily 10Q mock only, which is what "answered" in D5
needs.

## 2. Gate pins — the owner's named list (applied)

**IMPORTER-POLISH-B B-09** (`scripts/test_importer_polish_b.cjs`). 14/14, B-09 10/10 broken copies caught.
- Before: `pools = src(DAILY).split('`')… pools.every((t) => /q\.time_sensitive = false/.test(t))` and
  `/const servable = items\.filter\([^\n]*time_sensitive !== true\);/` (LOCK).
- After: the freshness rule itself is pinned
  (`if (q.time_sensitive !== true) return true; return typeof q.stale_after === 'string' && q.stale_after.slice(0, 10) > todayIst;`),
  plus the Daily 10Q read (`select('id, status, time_sensitive, stale_after, canonical_topic_id')` +
  `q.status === 'published' && isQuestionFresh(q, todayIst)`) and Memory Lock (`items.filter((r) => isQuestionFresh(…, today))`
  + `questions(time_sensitive, stale_after)`).
- New list `FRESH_READS`: reads of published questions that keep a time-sensitive one only while it is fresh, each
  pinned by a regex. Today: `app/(site)/current-affairs/actions.ts`. The scan found that read before it filtered.
- Negative controls: `Daily 10Q picks it` → `Daily 10Q picks a stale one`, `the rule serves a stale one`,
  `the rule serves an undated one`, `Save to revise offers a stale one`; `Memory Lock says it is due` →
  `Memory Lock says a stale one is due`.

**REVIEW-STUDENT-FIXPACK R-12** (`scripts/test_review_student_fixpack.cjs`). 13/13.
- L610 before: `items.filter((r) => (Array.isArray(r.questions) ? r.questions[0] : r.questions)?.time_sensitive !== true)`.
  After: `items.filter((r) => isQuestionFresh((Array.isArray(r.questions) ? r.questions[0] : r.questions) ?? {}, today))`.
  `?? {}` keeps the old behaviour for a vault row with no readable question.
- L612 before: `/AND q\.time_sensitive = false/` in DAILY. After: `/q\.status === 'published' && isQuestionFresh\(q, todayIst\)/`.

**CA-8-3 R-3** (`scripts/test_ca8_3.cjs`). 22/22.
- Kept: no "Save to revise" in the page HTML. The page is cached; the button appears after the answer check.
- Added: `<CaSaveToRevise slug={s.slug} />` is mounted. The header says CA-8-4 holds the "after answering" rule (S-08).

**MOCK-SAFETY**: no change needed. 38/38; the quiz service is still the one allowed writer.

**New CA-8-4** (`scripts/test_ca8_4.cjs`), 11 rules, 45 broken copies, all caught:
- S-01 strict reader
- S-02 template + Generate end to end
- S-03 freshness TS = SQL
- S-04 pool
- S-05 untrusted parse
- S-06 AI call (switch, counter before the call, cap, IST midnight, story text only)
- S-07 save (DRAFT, time-sensitive, story mappings, M1 re-check, questions.add)
- S-08 Save to revise
- S-09 routes
- S-10 audit columns / detail read
- S-11 binding

Registered under the named OK for a new gate: `.github/workflows/ci-gates.yml` `q CA-8-4 node scripts/test_ca8_4.cjs || fail=1`
after CA-PREPUBLISH, and `scripts/ci/ci-speed1-gate-pin.json` `offline_added` `"CA-PREPUBLISH"` →
`"CA-PREPUBLISH",\n  "CA-8-4"`. CI-SPEED-1-B passes (offline 286).

**New CA84-LIVE** (`scripts/live/test_ca84_live.cjs`): one transaction, always rolled back; `--pre` / default / `--local`.
- Checks: L-0 apply / ledger; L-1 INVOKER + grants; L-1 (--pre) SECURITY DEFINER count and Memory Lock bodies
  unchanged; L-2 SQL = TS on 5 cases; L-3 anchor + SUBJECT node + template FKs (23503 for the exam id as the cycle);
  L-4 the mock guard takes a fresh question and refuses a stale one; L-5 counts; NC-1 (--pre) with the 190 body put
  back, L-2 fails.
- Default mode: 11 checks. It prints the servable md5 before and after (PINNED-GATES-1).
- It touches one real published question's `time_sensitive` / `stale_after`, only inside savepoints that are rolled
  back at once. The row lock is released on rollback-to-savepoint.
- **Not yet in the CI live list.** See E-7.

## 3. Pins beyond the named list (NOT applied; each needs a named OK)

E-1 to E-3 follow from moving the quiz from SQL text to strict PostgREST reads. E-4 to E-6 are PINNED-GATES-1 items
for 196. E-7 is the registration of CA84-LIVE.

**E-1 QF1-OFFLINE STATIC-7** (`scripts/test_qf1_question_factory.cjs` L878). Fails now.
- Before: `['services/current-affairs-daily-quiz.service.ts', "qv.lifecycle_status = 'PUBLISHED'"]`
- After: `['services/current-affairs-daily-quiz.service.ts', ".eq('lifecycle_status', 'PUBLISHED')"]` plus a second
  needle `".eq('is_current', true)"` for the same file.

**E-2 PASSAGE-GROUPS-P1 PG-07** (`scripts/test_passage_groups_p1.cjs` L435–436 + control L581). Fails now.
- Before: `pools = src(DAILY).split('`')… pools.every((t) => /AND qv\.passage_version_id IS NULL/.test(t))`; control
  `['Daily 10Q picks a set question', DAILY, '        AND qv.passage_version_id IS NULL\n', '']`
- After: `assert(/\.eq\('lifecycle_status', 'PUBLISHED'\)\n\s+\.is\('passage_version_id', null\)/.test(src(DAILY)), 'the Daily 10Q pool can pick a question of a set')`;
  control `['Daily 10Q picks a set question', DAILY, "        .is('passage_version_id', null)\n", '']`.
  CA-8-4 S-04 also proves it on rows.

**E-3 CA-8-2 C82-06** (`scripts/test_ca8_2.cjs` L287 `ROUTE_BASELINE`). Fails now (`routes changed`).
- Before: the 18 routes listed.
- After: + `'articles/[id]/mcq/draft/route.ts', 'articles/[id]/mcq/route.ts'`.
- Proposed strengthening in the same edit: the "drawer calls" rule also reads `components/admin/current-affairs/ca-mcq-panel.tsx`
  and allows only `GET/POST ${base}` and `POST ${base}/draft`. Nothing there compiles, approves or publishes.

**E-4 QB-KEY1 live K-6** (`scripts/test_qb_key1.cjs` L438 + L445). Passes today (no question has a stale_after yet),
but **fails once the first approved CA question is published**.
- Before: `count(*) FILTER (WHERE q.time_sensitive AND public.fn_qf_version_is_servable(v.id))::int flagged_served`
- After: `count(*) FILTER (WHERE q.time_sensitive AND (q.stale_after IS NULL OR q.stale_after <= (now() AT TIME ZONE 'Asia/Kolkata')::date) AND public.fn_qf_version_is_servable(v.id))::int flagged_served`
  (message: "stale or undated time-sensitive question(s) can be selected").
- Plus one fixture step: `flag(true)` with `stale_after` tomorrow → servable true; with today → false.

**E-5 EXAM-INTAKE-E2-LIVE L-0a** (`scripts/live/test_exam_intake_e2.cjs` L151). Fails as soon as the 196 file exists in
the live job.
- Before: `/000195_ca_sync_run_log\.sql$/];`
- After: `/000195_ca_sync_run_log\.sql$/, // …\n      /000196_ca_question_freshness\.sql$/]; // 196 → CA84-LIVE + CA-8-4 (CA-8.4, PINNED-GATES-1; owner decisions 31 Dec 2026)`

**E-6 PASSAGE-GROUPS-P2A-LIVE B-0 and P2B-LIVE C-0** (security checks). After 196 these **FAIL**.
- `scripts/db/test-passage-groups-p2a-local.cjs` L47 / L209 and `scripts/db/test-passage-groups-p2b-local.cjs` L45 /
  L154 pin `md5(pg_get_functiondef(fn_qf_version_is_servable)) === SERVABLE_190 ('7626d8dc49bb32f095e6f89826a42042')`.
- After: `SERVABLE_196 = '<measured>'`. The value is measured in the DB slot: LOCAL-PG after `apply 196`, and printed
  by CA84-LIVE `--pre` ("INFO fn_qf_version_is_servable md5"). The check text changes "servable = the 190 body" to
  "servable = the 196 body".
- `test_passage_groups_p2a.cjs` L123 pins the md5 in migration **192** only. It is unaffected.

**E-7 CA84-LIVE in the CI live list**: three files.
- `.github/workflows/ci-gates.yml` dbtail list: `"$Q CA84-LIVE -- node scripts/live/test_ca84_live.cjs" \` right
  after CA75-LIVE.
- `scripts/ci/ci-speed1-gate-pin.json` `live`: `"CA84-LIVE": { "job": "live-gates (dbtail, 45)", "passed": 11 }`.
- `scripts/ci/test_ci_lean2_db_shards.cjs`:
  - `OLD_DB_ORDER` + `'CA84-LIVE'` after `'CA75-LIVE'`.
  - Pinned seconds `'CA84-LIVE': 60`: an ESTIMATE, as CA75-LIVE started; re-pin from the first dispatch.
  - `CAPS_PINNED` `'CA84-LIVE': 180` (and `live-gate-caps.json` 180).
  - A new conflict group `'CA-QUIZ'`: one published question's time_sensitive / stale_after inside savepoints, plus
    the ca-daily-quiz-template and a draft mock.
  - dbtail goes 33.8 → 34.8 min pinned of 35.

## 4. Checks so far (local)

- TYPECHECK clean.
- Gates run on their own: CA-8-4 11/11, IMPORTER-POLISH-B 14/14, REVIEW-STUDENT-FIXPACK 13/13, CA-8-3 22/22,
  MOCK-SAFETY 38/38, UNDERLINE-RENDER 9/9 (the question panel now uses the renderer), CI-SPEED-1-B 8/8,
  CI-LEAN-2-DB-SHARDS 8/8, QBKEY1-OFFLINE 5/5, F7-CA 4/4, MEMORY-LOCK-F5 7/7, SEC1B 28/28, SEC1C 26/26.
- Failing until E-1 / E-2 / E-3: QF1-OFFLINE 83/84, PASSAGE-GROUPS-P1 9/10, CA-8-2 12/13.
- The full offline list and prepush (worker size) run when a HEAVY-LOCK slot is free. Results are added here.

## 5. DB slot plan (after the named OK; nothing run yet)

1. CI-DB-WAIT: a real wait loop on `gh run list --workflow ci-gates.yml --status in_progress|queued`.
2. `node scripts/db/backup.cjs pre-196 --resilient`. It must verify 100%.
3. One TLS check (GitHub, Cloudflare, Supabase): public roots, no `SELF_SIGNED_CERT_IN_CHAIN`.
4. LOCAL-PG from that backup: `apply 196`, measure the servable md5 (E-6), `CA84-LIVE --local`, `rollback 196`
   (byte-exact md5 proof), `down`.
5. `--pre` / live gates against the project database, **one at a time**:
   - CA84-LIVE `--pre`
   - QB-KEY1 live
   - MOCK-SAFETY-LIVE, MOCK-MEDIUM-LIVE, FLAGS-LIVE, PAY1-B2B, PAY1-B3 (the live gates that name fn_qf_version_is_servable)
   - PASSAGE-GROUPS-P1/P2A/P2B `--live` and IMPORTER-POLISH-B local
6. `apply-migration.cjs --dry-run` for 196.
7. **STOP for "go DB".**

## 6. Owner named OK (31 Dec, second message) — applied

- **E-1, E-2, E-3** (with the question-panel call check plus 2 new broken copies), **E-4** (with the dated fixture:
  tomorrow → servable, today → not), **E-5**, and **E-7** (ci-gates dbtail, CI-SPEED1 pin `passed 11`,
  live-gate-caps 60 / 180, CI-LEAN-2 order / seconds / cap / group `CA-QUIZ`; dbtail 34.8 of 35 min): commit 57e8a4a5.
- **C-17** (CI support CI-LIVE-SPLIT-1 `CANON` + CA84-LIVE after CA75-LIVE): named OK through the question dialog,
  commit deb61e77.
- **E-6 NOT applied.** Before "go DB" the owner sees, from the rolled-back `--pre` transaction:
  - (a) the servable body diff 190 → 196 (CA84-LIVE prints it as INFO lines);
  - (b) the new md5 (INFO line);
  - (c) the servable count before and after 196 (check L-0b: must be identical).
- QB-KEY1 live with E-4 reads `questions.stale_after`, so it runs **after** the apply (post-apply gates), not before.
- The local copy has no question rows. `CA84-LIVE --local` covers L-0 / L-1 and the apply / refuse / rollback round
  trip. L-2 to L-5 run in `--pre` and in the default mode.

## 7. First full offline run (281/288) and fixes

- Fixed in lane code, with no pin changed:
  - RBAC-RA RA-2: the Daily 10Q guard calls are inline again.
  - MOCK-RULES2A K-03 / K-04: the template insert form, and the CA84-LIVE kind now goes through `_mock-kind.cjs`.
  - TYPES1 unknownAs: the new cast is removed.
  - ADMIN-CONSISTENCY C-04: the question panel uses the shared ExamPicker.
  - LIVE-ISOLATION I-5: the CA84-LIVE text needle was read as DDL; it no longer looks like a DDL statement.
  - Commit 7faa91a4.
- Owner choices (question dialog, 31 Dec):
  - E-5: the 196 line sits **above** the 195 line, so CA75-RESILIENCE R-10's pinned 195 line is unchanged.
  - GATE-LOG-ALWAYS G-8: CA84-LIVE is classified **security** in `scripts/live/gate-classes.json`.

## 8. CA-8-3 R-4 on the 1st of the month (1 Jan 2027)

- The second full offline run gave 287/288. The only failure was CA-8-3 R-4, a date bug in the gate: it compares
  tomorrow's month with today's month instead of the displayed month D.
- Fixed-clock proof: 30 Dec, 31 Dec and 2 Jan pass 22/22; 1 Jan and 1 Feb fail (21/22).
- Owner (1 Jan): no CA-8-3 change in this lane. The same fix goes to main as AUTH-RESIL's fix-forward. My backlog entry
  CA83-R4-MONTH-START was dropped as a duplicate (revert of 6eecd2e2).
- For the DATE-BOUNDARY-GATES lane: run date-dependent gates under a fixed clock, e.g. a `-r` preload that shifts
  `Date` / `Date.now()`, on the 1st of a month, the last day of a month and 1 Jan. Each must pass.

## 9. DB window and apply (31 Dec 2026 – 1 Jan 2027) — 196 APPLIED

Rebased on origin/main a548ddd0 (AUTH-RESIL fix-forward; its dispatch 53033103439 green after a rerun of its failed
live-build job). Every database step was preceded by a CI-DB-WAIT loop (no ci-gates run in progress or queued); the
first backup waited for 10 consecutive idle minutes. Live gates ran one at a time, each with its own log.

**First round (31 Dec, 22:17–22:26Z).**
- Backup `pre-196-2026-12-31T22-17-46-resilient`, manifest verified 100%. TLS clean (ISRG Root X1 / GlobalSign).
- The local copy caught a real fault: 196's proof demanded `service_role` EXECUTE on `fn_qf_version_is_servable`.
  Production never had it (087 revoked PUBLIC / anon / authenticated and granted nothing; the schema dump shows only
  `REVOKE ALL … FROM PUBLIC`), so the project apply would have been refused. Fix ced7259e: the preflight records
  `proacl` (transaction-local `set_config`), the proof requires it identical after the replace and no anon /
  authenticated EXECUTE. No grant added; body and md5 unchanged. CA84-LIVE L-1 matches (default mode still 11 checks).
- CA84-LIVE `--pre` 15/15; baselines MOCK-SAFETY-LIVE 20/20, MOCK-MEDIUM-LIVE 19/19, FLAGS-LIVE 4/4, PAY1-B2B and
  PAY1-B3 all pass, P2A-LIVE 11/11, P2B-LIVE 6/6; dry run OK.
- Offline list on ced7259e: 288/289 — security gate QA-NULL-TIER-170 R-4 (migrations may only `set_config` fixed
  `'app.<a-z_>'` names). Stopped for the owner. Owner go: rename to `'app.ca_fresh_servable_acl'`, gate unchanged
  (f140dc3a).

**Owner decision (1 Jan).** Semantics accepted: time-sensitive + stale_after NULL stays not served; non-time-sensitive
unaffected; CA questions get stale_after = news date + 365. Conditional "go DB" + E-6 named md5
`864e6a329f69d80c4ff3b647301209b5`, valid only if every rerun is green and md5, count and diff are unchanged.

**Reruns on f140dc3a (one at a time).** QA-NULL-TIER-170 5/5; local copy (CA84-LIVE `--local` 5/5, apply, md5
864e6a32…, re-apply refused, data unchanged, rollback → 7626d8dc… and no column, strict compare unchanged, apply
again); CA84-LIVE `--pre` 15/15 (md5 864e6a32…, servable 1197 of 1315 before = after, diff only the WHERE clause);
dry run OK (sha256 2ba7d825…); offline list **289/289**.

**Evidence (as shown to the owner).**
- (a) `-  WHERE v.id = p_version_id AND (q.time_sensitive OR v.passage_version_id IS NOT NULL));`
  `+  WHERE v.id = p_version_id AND (v.passage_version_id IS NOT NULL OR (q.time_sensitive AND (q.stale_after IS NULL OR q.stale_after <= (now() AT TIME ZONE 'Asia/Kolkata')::date))));`
- (b) md5(pg_get_functiondef) 7626d8dc49bb32f095e6f89826a42042 → 864e6a329f69d80c4ff3b647301209b5.
- (c) servable published versions 1197 of 1315 before and after.

**Apply (1 Jan 03:32–03:34Z).** Fresh backup `pre-196-apply-2027-01-01T03-32-38-resilient` (verified 100%), TLS clean,
CI idle at 03:33:53Z → `APPLIED + ledger row written in 232 ms`. Live md5 864e6a329f69d80c4ff3b647301209b5.
Types regenerated from the live schema: identical to the hand-added stale_after lines (no diff).

**E-6 (owner-named).** `SERVABLE_190` → `SERVABLE_196 = '864e6a329f69d80c4ff3b647301209b5'` and "190" → "196" in the
check text: `scripts/db/test-passage-groups-p2a-local.cjs` (B-0) and `scripts/db/test-passage-groups-p2b-local.cjs`
(C-0), plus their header comments.

**Post-apply gates (one at a time).** CA84-LIVE 11/11; PASSAGE-GROUPS-P2A-LIVE 11/11 (B-0 servable = the 196 body);
P2B-LIVE 6/6 (C-0); QB-KEY-1 14/14 (K-6); EXAM-INTAKE-E2-LIVE 18/18 (L-0a lists 196); MOCK-SAFETY-LIVE 20/20;
MOCK-MEDIUM-LIVE 19/19; FLAGS-LIVE 4/4; PAY1-B2B and PAY1-B3 all pass.

Next: prepush on the exact commit, then push on the owner's "release" and ONE live dispatch. CA_AI_DRAFT_ENABLED OFF.

## 10. Prepush red → Workers AI over the REST API (owner Option 1, 1 Jan 2027)

**Why.** Prepush 53085855088 (42363404): WORKER-PROBE failed at `populateCache local`. The `"ai"` binding in
wrangler.jsonc makes wrangler's `getPlatformProxy` open a REMOTE session, which needs a Cloudflare API token
(reproduced locally with no login: the control config starts, the `ai` config fails with "Failed to start the remote
proxy session"; `"remote": false` is ignored). The deploy's `populateCache remote` runs the same call, and the deploy
token has no Workers AI permission.

**Change.**
- `wrangler.jsonc`: the `ai` binding is removed (the file equals main again).
- `lib/ai/workers-ai.ts`: `POST https://api.cloudflare.com/client/v4/accounts/<account>/ai/run/<model>` with
  `Authorization: Bearer <token>`, same model, JSON mode, 30 s timeout that aborts the request. Server-only. The token
  and account id come from two Worker secrets, `CF_WORKERS_AI_TOKEN` and `CF_WORKERS_AI_ACCOUNT_ID`; they are read
  only in this file, never logged, never in the URL, the body or a returned result; a failure returns a bare code.
- `services/ca-mcq.service.ts`: switch ON but a secret missing or malformed → `AI_NOT_CONFIGURED` ("AI is not
  configured yet …"), before the daily counter row: no row, no call.
- CA-8-4 S-11 (owner-named): no binding; server-only; secrets read only in the wrapper; REST URL + Bearer header;
  token never in URL / body / result / console; missing secret = no call; timeout aborts; service without secrets =
  no row, no call. 7 negative controls.
- No CI or deploy file changes. `CA_AI_DRAFT_ENABLED` stays OFF.

**Owner steps — do these yourself, later; never paste the token into chat or the repo.**
1. Cloudflare dashboard → your profile (top right) → **My Profile → API Tokens → Create Token → Create Custom Token**.
2. Token name: `courage-library-workers-ai`.
3. Permissions: **Account → Workers AI → Read** (running a model). If the first AI draft later answers "The AI did not
   answer", edit the token and add **Account → Workers AI → Edit** (Cloudflare's own "Workers AI" template has both).
4. Account Resources: **Include → the Courage Library account only**. Client IP Address Filtering: leave empty
   (Workers call out from changing addresses). TTL: optional end date.
5. **Continue to summary → Create Token**. Copy the token once (Cloudflare shows it only now).
6. Account ID: dashboard → **Workers & Pages** → the account ID in the right-hand column (**Copy**).
7. Set both as Worker **secrets** (not plain variables), either:
   - Dashboard: **Workers & Pages → the site's Worker → Settings → Variables and Secrets → Add** → Type **Secret** →
     name `CF_WORKERS_AI_TOKEN`, paste the token → **Deploy**; again for `CF_WORKERS_AI_ACCOUNT_ID` with the account ID;
   - or in a terminal on your machine, in the repo folder: `npx wrangler secret put CF_WORKERS_AI_TOKEN` and
     `npx wrangler secret put CF_WORKERS_AI_ACCOUNT_ID` (paste each when asked).
   Secrets survive every CI version upload.
8. Only then switch `CA_AI_DRAFT_ENABLED` to `true` (§1, unchanged). Check: admin → a Critical/High story in review →
   **Draft with AI** → a draft appears in the form. "AI is not configured yet" = a secret is missing or mistyped.
9. To revoke or rotate: **API Tokens → the token → Roll** (or Delete), then set `CF_WORKERS_AI_TOKEN` again.
