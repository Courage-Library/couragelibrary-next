/**
 * LIVE-WRITE-SCOPE (owner decision 2026-12-09): a live gate never runs a database-wide write (an UPDATE / DELETE whose
 * WHERE pins no fixture id, a TRUNCATE, an update keyed only on a status or a source) on the PROJECT database, not even
 * inside a transaction that is always rolled back. Such writes touch real rows (2026-12-09: clear154Guarded nulled every
 * mapping position and crashed on SSC GD v2, PUBLISHED and immutable). They may run ONLY on a throwaway LOCAL PostgreSQL
 * (docs/database/LOCAL_PG_TEST.md: scripts/db/local-pg.cjs up — initdb with trust auth, superuser postgres, listening on
 * 127.0.0.1 only), where the full rollback proofs live (ROLLBACK-154-LOCAL-PROOF in docs/ops/BACKLOG.md).
 *
 * assertLocalThrowaway(q, what) → true, or throws `LOCAL_ONLY: …` unless ALL of these hold:
 *   - an open transaction block (now() < statement_timestamp()), so the caller's ROLLBACK undoes the write;
 *   - the session user is a SUPERUSER (Supabase never grants one to a client);
 *   - the server listens on 127.0.0.1 only (listen_addresses; the project database listens on *);
 *   - the connection itself is to a loopback address (inet_server_addr()).
 * `q` is q(sql, params) → rows or a pg client (client.query → { rows }). Read-only.
 * Enforced offline by QA-EXAM-GUARD Q-6 / Q-7 (scripts/test_qa_exam_guard.cjs): every database-wide write in
 * scripts/live/*.cjs and scripts/e2e/*.cjs follows this call in the same block (or is a reviewed exception there).
 */
'use strict';

const LOCAL_SQL = `select now() < statement_timestamp() as in_tx,
    coalesce((select rolsuper from pg_catalog.pg_roles where rolname = current_user), false) as su,
    coalesce(current_setting('listen_addresses', true), '') as listen,
    coalesce(host(inet_server_addr()), '') as addr`;

/** null when the probe row describes a throwaway local server inside a transaction, else the reason */
function localProblem(r) {
  if (!r) return 'no answer from the server';
  if (!r.in_tx) return 'not inside an open transaction (the write must be rolled back)';
  if (r.su !== true) return 'the session user is not a superuser (the project database never grants one)';
  if (String(r.listen).trim() !== '127.0.0.1') return `the server listens on "${r.listen}", not 127.0.0.1 only`;
  if (!['127.0.0.1', '::1'].includes(String(r.addr))) return 'the connection is not to a loopback address';
  return null;
}

async function assertLocalThrowaway(q, what = 'a database-wide write') {
  const rows = typeof q === 'function' ? await q(LOCAL_SQL) : (await q.query(LOCAL_SQL)).rows;
  const problem = localProblem(rows && rows[0]);
  if (problem) throw new Error(`LOCAL_ONLY: ${what} refuses — ${problem}; it runs only on a throwaway local PostgreSQL (--local)`);
  return true;
}

/** --local=<port>: the pg target of the throwaway local copy (docs/database/LOCAL_PG_TEST.md: trust auth, 127.0.0.1 only) */
function localTarget(port) {
  if (!/^\d{4,5}$/.test(String(port))) throw new Error('--local=<port>');
  return { pg: { host: '127.0.0.1', port: Number(port), user: 'postgres', database: 'postgres' } };
}

module.exports = { localTarget,  LOCAL_SQL, localProblem, assertLocalThrowaway };
