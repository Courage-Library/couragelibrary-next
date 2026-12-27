'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/components/ui/cn';
import { CHIP_CLASSES, type ChipKind } from '@/lib/admin/status';
import { StudioPanel, TileNumber, studioLabel, studioSectionTitle, tileClass, tileLabelClass, tileNumberClass } from '@/components/admin/studio/studio-page';
import type { ProductionSyncHealthStatus } from '@/types/current-affairs';

/**
 * CA-7.5a: the read-only "Automatic sync" card on Current affairs (Studio). It shows what the health route answers —
 * counts and states only (no host, key, feed address, headline or id) — and has NO button: the owner switches the sync
 * on and runs it from GitHub; nobody starts or stops it here. While loading or when the route cannot answer, values
 * show "—", never a made-up 0 (R12).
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
};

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
  const switchText = !h ? null : h.scheduledSync.switchOn ? 'On (owner switch)' : 'Off (owner switch)';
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
          <dt className={cn(tileLabelClass, 'order-2')}>Drafts with no author (machine imports)</dt>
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
