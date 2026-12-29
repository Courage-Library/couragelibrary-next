'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/components/ui/cn';
import { CHIP_CLASSES, type ChipKind } from '@/lib/admin/status';
import { StudioPanel, TileNumber, studioLabel, studioSectionTitle, tileClass, tileLabelClass, tileNumberClass } from '@/components/admin/studio/studio-page';
import type { ProductionSyncHealthStatus } from '@/types/current-affairs';
import type { CaSyncHealthLevel } from '@/lib/current-affairs/sync-log';

/**
 * CA-7.5a: the read-only "Automatic sync" card on Current affairs (Studio). It shows what the health route answers —
 * counts and states only (no host, key, feed address, headline or id) — and has NO button: the owner switches the sync
 * on and runs it from GitHub; nobody starts or stops it here. While loading or when the route cannot answer, values
 * show "—", never a made-up 0 (R12).
 * CA-8.1: the run log (migration 195) adds the level (OK / WARN / ALERT), the last success and its age, the last run's
 * counts, runs in 24 h and the rejects per gate over 7 days.
 */

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ok'; health: ProductionSyncHealthStatus };

const STATUS: Record<ProductionSyncHealthStatus['status'], { kind: ChipKind; label: string }> = {
  HEALTHY: { kind: 'published', label: 'Healthy' },
  DEGRADED: { kind: 'review', label: 'Needs a look' },
  UNHEALTHY: { kind: 'rejected', label: 'Database not reachable' },
};

const WARNING_TEXT: Record<string, string> = {
  SWITCH_ON_BEFORE_ROUTE: 'The sync switch is on, but the scheduled sync is not built yet. Nothing runs until it is.',
  DRAFT_READ_FAILED: 'Drafts could not be counted: the database did not answer.',
  DB_NOT_CHECKED: 'The database was not checked.',
  RUN_LOG_READ_FAILED: 'The run log could not be read.',
};

const LEVEL: Record<CaSyncHealthLevel, { kind: ChipKind; label: string }> = {
  OK: { kind: 'published', label: 'Runs OK' },
  WARN: { kind: 'review', label: 'Runs need a look' },
  ALERT: { kind: 'rejected', label: 'Runs alert' },
};

const REASON_TEXT: Record<string, string> = {
  NO_SUCCESS_26H: 'No successful run in the last 26 hours.',
  LAST_RUN_ABORTED: 'The last run stopped at once (settings or access). See the runbook.',
  FAILED_3_IN_A_ROW: 'The last 3 runs failed.',
  LAST_RUN_PARTIAL: 'The last run finished only in part. A later run picks up the rest.',
  LAST_RUN_FAILED: 'The last run failed. The next run tries again.',
  STALE_RUN: 'A run has been running for more than 10 minutes. The next run takes over.',
  NO_RUN_YET: 'The switch is on, but no run has been logged yet.',
};

export function formatAge(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export function formatIst(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(t));
}

/** The view alone (pure; the fixture E2E and the offline gate render it with fixed answers). */
export function SyncStatusCardView({ load }: { load: Load }) {
  const h = load.state === 'ok' ? load.health : null;
  const chip = h ? STATUS[h.status] : null;
  const rl = h?.runLog ?? null;
  const age = rl ? formatAge(rl.lastSuccessAgeMs) : null;
  const switchText = !h ? null : h.scheduledSync.switchOn ? (age ? `On · last success ${age}` : 'On (owner switch)') : 'Off (owner switch)';
  const level = rl ? LEVEL[rl.level] : null;
  const lastRun = rl?.lastRun ?? null;
  const lastRunText = lastRun
    ? `${lastRun.dryRun ? 'Dry run' : 'Run'} ${lastRun.status.toLowerCase()} · ${formatIst(lastRun.startedAt) ?? '—'}`
    : rl
      ? 'None yet'
      : null;
  const r7 = rl?.rejects7d ?? null;
  const lastDraft = h?.authorlessDrafts ? formatIst(h.authorlessDrafts.lastCreatedAt) ?? 'None yet' : null;
  return (
    <StudioPanel aria-labelledby="ca-sync-title" data-ca-sync-card={load.state === 'ok' ? h!.status : load.state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ca-sync-title" className={studioSectionTitle}>
          Automatic sync
        </h2>
        {chip ? (
          <span className={cn('inline-flex items-center rounded-badge border px-2 py-0.5 text-caption font-semibold', CHIP_CLASSES[chip.kind])} data-ca-sync-status={h!.status}>
            {chip.label}
          </span>
        ) : (
          <span className={studioLabel} data-ca-sync-status={load.state}>
            {load.state === 'loading' ? 'Checking…' : 'Status not available'}
          </span>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className={tileClass()}>
          <dt className={cn(tileLabelClass, 'order-2')}>Scheduled sync</dt>
          <dd className={cn('order-1 text-body font-semibold text-cl-charcoal')} data-ca-sync-switch={h ? String(h.scheduledSync.switchOn) : ''}>
            <TileNumber value={switchText} />
          </dd>
        </div>
        <div className={tileClass()}>
          <dt className={cn(tileLabelClass, 'order-2')}>Machine drafts waiting for review</dt>
          <dd className={cn(tileNumberClass, 'order-1')} data-ca-sync-drafts={h?.authorlessDrafts ? String(h.authorlessDrafts.count) : ''}>
            <TileNumber value={h?.authorlessDrafts ? h.authorlessDrafts.count : null} />
          </dd>
        </div>
        <div className={tileClass()}>
          <dt className={cn(tileLabelClass, 'order-2')}>Newest of those drafts</dt>
          <dd className={cn('order-1 text-body font-semibold text-cl-charcoal')} data-ca-sync-last="">
            <TileNumber value={lastDraft} />
          </dd>
        </div>
      </dl>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className={studioLabel}>Run log</span>
        {level ? (
          <span className={cn('inline-flex items-center rounded-badge border px-2 py-0.5 text-caption font-semibold', CHIP_CLASSES[level.kind])} data-ca-sync-level={rl!.level}>
            {level.label}
          </span>
        ) : (
          <span className={studioLabel} data-ca-sync-level="">
            —
          </span>
        )}
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className={tileClass()}>
          <dt className={cn(tileLabelClass, 'order-2')}>Last run</dt>
          <dd className={cn('order-1 text-body font-semibold text-cl-charcoal')} data-ca-sync-last-run={lastRun ? lastRun.status : ''}>
            <TileNumber value={lastRunText} />
          </dd>
        </div>
        <div className={tileClass()}>
          <dt className={cn(tileLabelClass, 'order-2')}>{lastRun?.dryRun ? 'Last dry run: would draft · duplicates · rejected · failed' : 'Last run: drafts · duplicates · rejected · failed'}</dt>
          <dd className={cn('order-1 text-body font-semibold text-cl-charcoal')} data-ca-sync-last-counts="">
            <TileNumber value={lastRun ? `${lastRun.counts.drafted} · ${lastRun.counts.duplicates} · ${lastRun.counts.rejected} · ${lastRun.counts.failed}` : null} />
          </dd>
        </div>
        <div className={tileClass()}>
          <dt className={cn(tileLabelClass, 'order-2')}>Runs in the last 24 h</dt>
          <dd className={cn(tileNumberClass, 'order-1')} data-ca-sync-runs24={rl ? String(rl.runsLast24h) : ''}>
            <TileNumber value={rl ? rl.runsLast24h : null} />
          </dd>
        </div>
      </dl>
      {r7 && (
        <p className="mt-3 text-body-sm text-cl-charcoal" data-ca-sync-rejects7d="">
          Last 7 days: {r7.adapter} not mappable · gate 1: {r7.gate1} · gate 2: {r7.gate2} · gate 3: {r7.gate3} · gate 4: {r7.gate4} ·
          duplicates: {r7.duplicates} · failed: {r7.failed}
        </p>
      )}
      {rl && rl.reasons.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-body-sm text-cl-charcoal" data-ca-sync-reasons="">
          {rl.reasons.map((r) => (
            <li key={r} data-ca-sync-reason={r}>
              {REASON_TEXT[r] ?? 'Something needs a look.'}
            </li>
          ))}
        </ul>
      )}

      {h && h.warnings.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-body-sm text-cl-charcoal" data-ca-sync-warnings="">
          {h.warnings.map((w) => (
            <li key={w} data-ca-sync-warning={w}>
              {WARNING_TEXT[w] ?? 'Something needs a look.'}
            </li>
          ))}
        </ul>
      )}
      {load.state === 'error' && (
        <p className="mt-3 text-body-sm text-cl-charcoal" data-ca-sync-error="">
          The sync status could not be loaded. The list below is not affected.
        </p>
      )}
      <p className="mt-3 text-caption text-cl-slate">
        Machine imports only ever create drafts. A person reviews and publishes every article. The owner turns the
        scheduled sync on or off.
      </p>
    </StudioPanel>
  );
}

/** Loads GET /api/admin/current-affairs/sync-status once (and again when `refreshKey` changes). */
export function CurrentAffairsSyncStatusCard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  useEffect(() => {
    let alive = true;
    setLoad({ state: 'loading' });
    fetch('/api/admin/current-affairs/sync-status', { cache: 'no-store' })
      .then(async (r) => {
        const body = r.ok ? await r.json() : null;
        if (!alive) return;
        if (body && body.success && body.data && typeof body.data.status === 'string') setLoad({ state: 'ok', health: body.data });
        else setLoad({ state: 'error' });
      })
      .catch(() => alive && setLoad({ state: 'error' }));
    return () => {
      alive = false;
    };
  }, [refreshKey]);
  return <SyncStatusCardView load={load} />;
}
