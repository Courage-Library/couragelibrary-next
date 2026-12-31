# Archived: CA-7.4, CA-7.5 and CA-7.6 suites (CA-7.5a)

`test_ca74_controlled_production_sync.cjs`, `test_ca75_operational_resilience.cjs` and `test_ca76_historical_migration.cjs`
tested the Current Affairs machine sync (October 2026). They were moved here, not deleted, by owner decision D5
(28 Dec 2026), once the offline gate `scripts/test_ca75_resilience.cjs` (CA75-RESILIENCE) covered what they checked.

- **Never run them.** Each refuses to start (an exit guard at the top of the file), and none is in any gate.
  - They connect to Postgres with **TLS verification disabled** (`NODE_TLS_REJECT_UNAUTHORIZED = '0'`, `rejectUnauthorized: false`).
  - They **write test articles into the live Current Affairs tables** and delete them again in their own clean-up step.
  - They used the `simulateAmbiguousTimeout` hook and the hard-coded `publishedCount` / `candidateVisibleCount`
    fields, both removed in CA-7.5a. They no longer match the code.
- **What they left behind:** nothing. The CA-7.4 suite's real run (2 Oct 2026) created 3 DRAFT articles plus 1 mixed-batch
  test article and deleted all 4 in its own Group 8 clean-up (`DELETE … WHERE id = $1` for each article it had created).
  The CA-7.5 and CA-7.6 suites clean up the same way. Production showed 0 rows in all 7 CA tables on 22 Nov 2026 (backlog
  SITEMAP-CA-1), when migration 169 was applied on 11 Dec 2026 (its precondition required 0 articles), and on
  28 Dec 2026 (a read-only count).
- **Rule:** test data never goes into the live content tables. The CA sync is tested offline against in-memory fakes
  (CA75-RESILIENCE). Its live gate comes with 7.5b and uses QA-marked fixture rows only.
- **Still in `scripts/`:** `test_ca73_real_github_feed_staging.cjs` and 6 other legacy CA suites (ca1, ca2, ca3, ca5, ca6, ca72)
  also disable TLS verification and write live CA rows. Since CA-PREPUBLISH (31 Dec 2026) each starts with a local-only guard
  (it refuses anything but 127.0.0.1 / localhost / ::1), proven by the offline gate CA-PREPUBLISH.
