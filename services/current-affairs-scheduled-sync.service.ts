/**
 * CA-8.1 (owner brief 30 Dec 2026; CA-7.5 Step 0 §2 "7.5b"): ONE run of the scheduled Current Affairs fetch, as called
 * by POST /api/cron/ca-sync after its secret and BOTH switches passed. Option A review-first: DRAFT only.
 *
 *   1. lock      RUNNING rows older than 10 minutes → STALE; then one RUNNING row (the single-RUNNING index). A second
 *                run → SKIPPED (LOCK_HELD), it reads nothing else
 *   2. maps      the one "current-affairs" topic + the canonical exam ids (0 / 2+ topics → ABORTED TAXONOMY_UNRESOLVED)
 *   3. feed      /latest.json, then today's and yesterday's date files (IST) — lib/current-affairs/feed-source.ts
 *   4. pick      items whose (feed, external key, payload checksum) has no final outcome yet; at most 5, in feed order
 *   5. run       the 7.5a runner (syncBatch): all five gates, importDraft writes DRAFT only, typed retry, one item at a
 *                time; a dry run calls the gates only and writes no article and no item row
 *   6. log       one item row per decided item (real runs), the run row ends with counts + one stable code
 *   7. retention runs older than 90 days are deleted with their items (owner D8)
 *   8. health    from the run log; `alert` → the workflow fails → GitHub e-mails the owner (D3)
 *
 * Nothing here can approve, compile or publish (pinned by CA75-RESILIENCE). The answer holds counts and codes only.
 */
import type { ExternalNewsFeedItem, ProductionSyncArticleResult, ProductionSyncReport } from '@/types/current-affairs';
import { CurrentAffairsProductionSyncService, type SyncSeams } from '@/services/current-affairs-production-sync.service';
import { CA_FEED_CATEGORY_ALLOWLIST } from '@/services/current-affairs-feed-adapter.service';
import type { DbQueryInterface } from '@/services/current-affairs-validation.service';
import { SYNC_RETRY, SleepBudget, backoffDelayMs } from '@/lib/current-affairs/sync-retry';
import {
  CA_FEED_ID,
  FeedError,
  feedErrorAborts,
  feedErrorRetryable,
  feedFileUrls,
  fetchFeedFile,
  externalKeyOf,
  payloadChecksumOf,
  type FetchLike,
} from '@/lib/current-affairs/feed-source';
import {
  CA_SYNC_RETENTION_DAYS,
  CA_SYNC_STALE_MS,
  EMPTY_COUNTS,
  alertReasons,
  computeRunLogHealth,
  safeCode,
  type CaSyncGate,
  type CaSyncHealthLevel,
  type CaSyncItemRow,
  type CaSyncLogStore,
  type CaSyncRunCounts,
  type CaSyncRunStatus,
  type CaSyncTrigger,
} from '@/lib/current-affairs/sync-log';

export const CA_SYNC_BATCH_MAX = 5;
/** Wall budget of one run (the route's maxDuration is 60 s; the workflow's curl limit is 90 s). */
export const CA_SYNC_WALL_BUDGET_MS = 45_000;

type SyncDb = DbQueryInterface & { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };

export interface ScheduledSyncDeps {
  store: CaSyncLogStore;
  fetchImpl: FetchLike;
  resolveMaps: () => Promise<{ taxonomyNodeId: string; examIdMap: Record<string, string> }>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** the live gate passes a rolled-back pg connection; production passes nothing (Supabase, service role) */
  db?: SyncDb;
  /** test-only (offline gate): a fake importDraft */
  importDraft?: SyncSeams['importDraft'];
}

export interface ScheduledSyncAnswer {
  ok: true;
  trigger: CaSyncTrigger;
  dryRun: boolean;
  status: CaSyncRunStatus;
  errorCode: string | null;
  counts: CaSyncRunCounts;
  /** run-log health after this run (OK / WARN / ALERT) */
  level: CaSyncHealthLevel | 'UNKNOWN';
  alert: boolean;
  alertReasons: string[];
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const GATE_ORDER: Array<[string, CaSyncGate]> = [
  ['GATE_1_SCHEMA', 'GATE_1'],
  ['GATE_2_SECURITY', 'GATE_2'],
  ['GATE_3_PROVENANCE', 'GATE_3'],
  ['GATE_4_TAXONOMY', 'GATE_4'],
];

/** The gate that rejected a result: ADAPTER (the feed item could not be mapped) or the first failing gate 1–4. */
export function rejectingGate(r: ProductionSyncArticleResult): CaSyncGate | null {
  if (typeof r.error === 'string' && r.error.startsWith('ADAPTER_TRANSFORM_FAILED')) return 'ADAPTER';
  const gates = r.gateReport?.gates || {};
  for (const [id, g] of GATE_ORDER) if (gates[id] && !gates[id].passed) return g;
  return null;
}

/** Maps one runner result to its item row (null: nothing to log — skipped, or a dry run). */
export function itemRowOf(r: ProductionSyncArticleResult, item: ExternalNewsFeedItem): CaSyncItemRow | null {
  const base = { feed: CA_FEED_ID, external_key: externalKeyOf(item), payload_checksum: payloadChecksumOf(item), attempts: Math.min(3, Math.max(0, (r.retryAttempts || 0) + 1)) };
  switch (r.outcome) {
    case 'DRAFT_CREATED':
      return { ...base, outcome: 'DRAFT_CREATED', recovered: r.isRecovered === true, gate: null, error_code: null, article_id: r.createdArticleId || null };
    case 'DUPLICATE_SKIPPED':
      return { ...base, outcome: 'DUPLICATE', recovered: false, gate: 'GATE_5', error_code: 'DUPLICATE', article_id: null };
    case 'VALIDATION_REJECTED': {
      const gate = rejectingGate(r);
      return { ...base, outcome: 'REJECTED', recovered: false, gate, error_code: gate === 'ADAPTER' ? 'ADAPTER_TRANSFORM_FAILED' : 'GATE_VALIDATION_FAILED', article_id: null };
    }
    case 'FAILED':
      return { ...base, outcome: 'FAILED', recovered: false, gate: null, error_code: safeCode(r.error) || safeCode(r.errorCategory) || 'UNKNOWN', article_id: null };
    default:
      return null;
  }
}

/** Counts of one run from the runner's report (+ the feed part). */
export function countsOfReport(report: ProductionSyncReport | null, feedFilesRead: number, feedRetries: number): CaSyncRunCounts {
  const c: CaSyncRunCounts = { ...EMPTY_COUNTS, feed_files_read: feedFilesRead, retries: feedRetries };
  if (!report) return c;
  c.inspected = report.inspectedCount;
  c.drafted = report.importedDraftCount;
  c.recovered = report.metrics.recoveredCount;
  c.duplicates = report.duplicateCount;
  c.rejected = report.rejectedCount;
  c.failed = report.failedCount;
  c.retries += report.metrics.retryCount;
  c.gate_read_failures = report.metrics.gateReadFailures;
  for (const r of report.results) {
    if (r.outcome !== 'VALIDATION_REJECTED') continue;
    const g = rejectingGate(r);
    if (g === 'ADAPTER') c.rejected_adapter++;
    else if (g === 'GATE_1') c.rejected_gate1++;
    else if (g === 'GATE_2') c.rejected_gate2++;
    else if (g === 'GATE_3') c.rejected_gate3++;
    else if (g === 'GATE_4') c.rejected_gate4++;
  }
  return c;
}

async function readFeeds(
  fetchImpl: FetchLike,
  nowMs: number,
  budget: SleepBudget,
  sleep: (ms: number) => Promise<void>,
  random: () => number,
): Promise<{ items: ExternalNewsFeedItem[]; filesRead: number; retries: number; abortCode: string | null; failCode: string | null }> {
  const seen = new Set<string>();
  const items: ExternalNewsFeedItem[] = [];
  let filesRead = 0;
  let retries = 0;
  let failCode: string | null = null;
  for (const f of feedFileUrls(nowMs)) {
    let attempt = 0;
    for (;;) {
      attempt++;
      try {
        const got = await fetchFeedFile(f.kind, f.url, fetchImpl);
        if (got) {
          filesRead++;
          for (const it of got) {
            if (seen.has(it.id as string)) continue;
            seen.add(it.id as string);
            items.push(it);
          }
        }
        break;
      } catch (e) {
        const fe = e instanceof FeedError ? e : new FeedError('FEED_UNAVAILABLE');
        if (feedErrorAborts(fe)) return { items: [], filesRead, retries, abortCode: fe.errorCode, failCode };
        if (feedErrorRetryable(fe) && attempt < SYNC_RETRY.maxAttempts) {
          const wait = backoffDelayMs(attempt, random);
          const allowed = wait === null ? 0 : budget.take(wait);
          if (allowed > 0) {
            retries++;
            await sleep(allowed);
            continue;
          }
        }
        failCode = failCode || (f.kind === 'latest' ? fe.errorCode : `${fe.errorCode}_DATE`.slice(0, 64));
        break;
      }
    }
  }
  return { items, filesRead, retries, abortCode: null, failCode };
}

/** One scheduled-sync run. Never throws: every failure ends as a status + code in the answer (and in the run row when one exists). */
export async function runScheduledSync(input: { trigger: CaSyncTrigger; dryRun: boolean }, deps: ScheduledSyncDeps): Promise<ScheduledSyncAnswer> {
  const now = deps.now || Date.now;
  const sleep = deps.sleep || realSleep;
  const random = deps.random || Math.random;
  const { store } = deps;
  const { trigger, dryRun } = input;
  const startMs = now();
  const answer = (status: CaSyncRunStatus, errorCode: string | null, counts: CaSyncRunCounts, level: ScheduledSyncAnswer['level'], reasons: string[]): ScheduledSyncAnswer => ({
    ok: true,
    trigger,
    dryRun,
    status,
    errorCode,
    counts,
    level,
    alert: reasons.length > 0,
    alertReasons: reasons,
  });

  // 1. lock
  let runId: string;
  try {
    await store.markStale(new Date(startMs - CA_SYNC_STALE_MS).toISOString());
    const started = await store.startRun(trigger, dryRun);
    if (!started.ok) {
      try {
        await store.logSkipped(trigger, dryRun, 'LOCK_HELD');
      } catch {
        /* the lock answer stands; the next run logs again */
      }
      return answer('SKIPPED', 'LOCK_HELD', { ...EMPTY_COUNTS }, 'UNKNOWN', []);
    }
    runId = started.runId;
  } catch {
    // the run log cannot be read or written (195 missing, grants, DB down): nothing else happens; the owner is told
    return answer('ABORTED', 'RUN_LOG_UNAVAILABLE', { ...EMPTY_COUNTS }, 'UNKNOWN', ['RUN_LOG_UNAVAILABLE']);
  }

  let status: Exclude<CaSyncRunStatus, 'RUNNING' | 'SKIPPED' | 'STALE'> = 'COMPLETED';
  let errorCode: string | null = null;
  let counts: CaSyncRunCounts = { ...EMPTY_COUNTS };
  const budget = new SleepBudget();
  try {
    // 2. maps
    let maps: { taxonomyNodeId: string; examIdMap: Record<string, string> } | null = null;
    try {
      maps = await deps.resolveMaps();
    } catch (e) {
      status = 'ABORTED';
      errorCode = safeCode((e as { errorCode?: unknown })?.errorCode) || 'CONFIG_MAPS_UNREADABLE';
    }

    // 3. feed
    let feed: Awaited<ReturnType<typeof readFeeds>> | null = null;
    if (maps) {
      feed = await readFeeds(deps.fetchImpl, startMs, budget, sleep, random);
      counts = countsOfReport(null, feed.filesRead, feed.retries);
      if (feed.abortCode) {
        status = 'ABORTED';
        errorCode = feed.abortCode;
      } else if (feed.filesRead === 0) {
        status = 'FAILED';
        errorCode = feed.failCode || 'FEED_EMPTY';
      }
    }

    if (maps && feed && status === 'COMPLETED') {
      // 4. pick: at most 5 items without a final outcome for their exact content
      const decided = await store.decidedKeys(CA_FEED_ID, feed.items.map(externalKeyOf));
      const pending = feed.items.filter((it) => !decided.has(`${externalKeyOf(it)}|${payloadChecksumOf(it)}`)).slice(0, CA_SYNC_BATCH_MAX);

      // 5. run
      let report: ProductionSyncReport | null = null;
      if (pending.length > 0) {
        report = await CurrentAffairsProductionSyncService.syncBatch(
          pending,
          {
            dryRun,
            maxArticles: CA_SYNC_BATCH_MAX,
            authorUserId: null,
            taxonomyNodeMap: {},
            defaultTaxonomyNodeId: maps.taxonomyNodeId,
            examIdMap: maps.examIdMap,
            categoryAllowList: CA_FEED_CATEGORY_ALLOWLIST,
          },
          deps.db,
          { importDraft: deps.importDraft, sleep, random, budget, deadlineAtMs: startMs + CA_SYNC_WALL_BUDGET_MS, now },
        );
      }
      counts = countsOfReport(report, feed.filesRead, feed.retries);

      // 6. item rows (real runs only)
      let itemLogFailed = false;
      if (report && !dryRun) {
        for (let i = 0; i < report.results.length; i++) {
          const row = itemRowOf(report.results[i], pending[i]);
          if (!row) continue;
          try {
            await store.writeItem(runId, row);
          } catch {
            itemLogFailed = true; // the next run re-reads the item: gate 5 makes it a DUPLICATE, never a second draft
          }
        }
      }

      const wallSkipped = report ? report.results.some((r) => r.outcome === 'SKIPPED' && r.error === 'WALL_BUDGET') : false;
      if (report && report.status === 'ABORTED') {
        status = 'ABORTED';
        errorCode = safeCode(report.abortCode) || 'ABORTED';
      } else if (counts.failed > 0 && counts.drafted + counts.duplicates + counts.rejected === 0) {
        status = 'FAILED';
        errorCode = 'ITEMS_FAILED';
      } else if (counts.failed > 0) {
        status = 'PARTIAL';
        errorCode = 'ITEMS_FAILED';
      } else if (itemLogFailed) {
        status = 'PARTIAL';
        errorCode = 'ITEM_LOG_FAILED';
      } else if (wallSkipped) {
        status = 'PARTIAL';
        errorCode = 'WALL_BUDGET';
      } else if (feed.failCode) {
        status = 'PARTIAL';
        errorCode = feed.failCode;
      }
    }
  } catch (e) {
    status = 'FAILED';
    errorCode = safeCode((e as { errorCode?: unknown })?.errorCode) || 'RUN_THREW';
  }

  try {
    await store.finishRun(runId, status, counts, errorCode);
  } catch {
    return answer(status, errorCode, counts, 'UNKNOWN', ['RUN_LOG_UNAVAILABLE']);
  }

  // 7. retention (an ops log; a failure here changes nothing else)
  try {
    await store.purgeBefore(new Date(now() - CA_SYNC_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString());
  } catch {
    /* next run */
  }

  // 8. health + alert
  try {
    const nowMs = now();
    const [runs7d, lastSuccessAt, oldestRunAt] = await Promise.all([
      store.recentRuns(new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString(), 500),
      store.lastSuccessAt(),
      store.oldestRunAt(),
    ]);
    const h = computeRunLogHealth({ nowMs, switchOn: true, runs7d, lastSuccessAt, oldestRunAt });
    return answer(status, errorCode, counts, h.level, alertReasons(h));
  } catch {
    return answer(status, errorCode, counts, 'UNKNOWN', ['RUN_LOG_UNAVAILABLE']);
  }
}
