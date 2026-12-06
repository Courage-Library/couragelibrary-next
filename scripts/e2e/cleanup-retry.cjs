/**
 * CLEANUP-2-FIX (owner GO 2026-12-06): bounded retry + safe reason for the QA-student cleanup (cleanup-student.cjs).
 *
 * Why: CLEANUP-2 (live-journeys, right after STUDENT-DRILL) failed twice (47356716511, 47595801212) with no visible
 * reason, ~25 s in (= the end of a normal run, i.e. the final "nothing references the student" check), while other
 * shards run in parallel against the same database and sign in as the same QA student. A row committed by another
 * session after our DELETEs is visible to that check (READ COMMITTED) → the whole transaction rolls back. A lock wait
 * > 3 s (lock_timeout) or a deadlock would also roll back. All of these are transient.
 *
 * Rules (pure; tested by scripts/test_cleanup_retry.cjs):
 *   - classify(): retried = LEFT (rows still reference the student — the tables named), LOCK_TIMEOUT 55P03,
 *     DEADLOCK 40P01, SERIALIZATION 40001, CONNECTION (socket / terminated). NOT retried: STATEMENT_TIMEOUT 57014,
 *     IDLE_TX 25P03, a battle room with other players (REFUSED), any other error.
 *   - runWithRetry(): at most 3 attempts, waits 3 s then 6 s (a few seconds lets the other session's request finish),
 *     and no new attempt once 75 s have passed (the gate cap is 120 s; a normal run takes ~25 s);
 *     the SAME check runs every time — a table the cleanup forgot fails all 3 attempts (never masked).
 *   - every failed attempt prints one "DIAG CLEANUP …" line (run-quiet echoes up to 8 of them for a failing gate:
 *     names and counts only — no ids, e-mails or values); a pass after a retry prints one WARN line (run-quiet shows
 *     "warns 1"), so a hidden race stays visible in the summary.
 */

// a 60 s statement timeout or an idle-transaction kill is NOT transient here (and 3 x 60 s would pass the 120 s cap)
const RETRYABLE = new Set(['LEFT', 'LOCK_TIMEOUT', 'DEADLOCK', 'SERIALIZATION', 'CONNECTION']);
const PG_CODES = { '55P03': 'LOCK_TIMEOUT', '40P01': 'DEADLOCK', '40001': 'SERIALIZATION', '57014': 'STATEMENT_TIMEOUT', '25P03': 'IDLE_TX' };
const SAFE = /^[A-Za-z0-9/_.-]{1,40}$/;

/** "tbl.col=n" items of a LEFT error (set by cleanup-student.cjs as e.left); unsafe names are dropped */
function leftTables(e) {
  return (Array.isArray(e && e.left) ? e.left : [])
    .map((s) => String(s).split(/[.=\s(]/)[0])
    .filter((t) => SAFE.test(t));
}

function classify(e) {
  const msg = String((e && e.message) || e || '');
  if (e && e.code === 'CLEANUP_LEFT') return { reason: 'LEFT', retry: true, tables: leftTables(e) };
  if (e && e.code === 'CLEANUP_REFUSED') return { reason: 'REFUSED', retry: false, tables: [] };
  if (e && PG_CODES[e.code]) return { reason: PG_CODES[e.code], retry: RETRYABLE.has(PG_CODES[e.code]), tables: [] };
  if (/lock timeout|canceling statement due to lock/i.test(msg)) return { reason: 'LOCK_TIMEOUT', retry: true, tables: [] };
  if (/deadlock detected/i.test(msg)) return { reason: 'DEADLOCK', retry: true, tables: [] };
  if (/statement timeout/i.test(msg)) return { reason: 'STATEMENT_TIMEOUT', retry: false, tables: [] };
  if (/idle-in-transaction|idle_in_transaction/i.test(msg)) return { reason: 'IDLE_TX', retry: false, tables: [] };
  if (/ECONNRESET|ETIMEDOUT|terminated unexpectedly|Connection terminated|socket hang up/i.test(msg) || (e && /^(ECONNRESET|ETIMEDOUT|EPIPE)$/.test(String(e.code)))) {
    return { reason: 'CONNECTION', retry: true, tables: [] };
  }
  const code = e && typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) ? `PG_${e.code}` : 'OTHER';
  return { reason: code, retry: false, tables: [] };
}

/** One run-quiet DIAG line (strict format: keys [a-z]+, values [A-Za-z0-9/_.-]{1,40}, ≤ 8 pairs). */
function diagLine(attempt, cls, ms) {
  const pairs = [`attempt=${attempt}`, `reason=${cls.reason}`, `ms=${Math.max(0, Math.round(ms))}`];
  if (cls.tables.length) pairs.push(`tables=${cls.tables.slice(0, 3).join('/')}`.slice(0, 47));
  return `DIAG CLEANUP ${pairs.join(' ')}`;
}

/**
 * fn(attempt) runs ONE whole transaction (it must roll back itself on a throw). Returns fn's result, or throws the
 * last error with e.cleanup = { attempts, reasons }.
 */
async function runWithRetry(fn, { attempts = 3, waits = [3000, 6000], budgetMs = 75000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, now = Date.now } = {}) {
  const reasons = [];
  const start = now();
  for (let i = 1; i <= attempts; i++) {
    const t0 = now();
    try {
      const out = await fn(i);
      if (reasons.length) log(`  WARN  CLEANUP passed on attempt ${i} after ${reasons.join(', ')}`);
      return out;
    } catch (e) {
      const cls = classify(e);
      reasons.push(cls.reason + (cls.tables.length ? `(${cls.tables.join('/')})` : ''));
      log(diagLine(i, cls, now() - t0));
      const wait = waits[Math.min(i - 1, waits.length - 1)];
      if (!cls.retry || i === attempts || now() - start + wait > budgetMs) {
        e.cleanup = { attempts: i, reasons, reason: cls.reason };
        throw e;
      }
      await sleep(wait);
    }
  }
  throw new Error('unreachable');
}

module.exports = { classify, diagLine, runWithRetry, RETRYABLE };
