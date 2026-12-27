#!/usr/bin/env node
/**
 * EXAM-LOGO-1 (migration 126) — AS THE REAL ROLES, every write inside a rolled-back transaction (withLiveTransaction →
 * safeBegin; one connection per chunk; a dropped connection re-runs the chunk once). Fixtures: the gate's OWN conducting
 * body + exam (never the real SSC body), built inside each chunk.
 *   --pre   126 is NOT applied: each chunk first runs the migration inside its own transaction (then rolls back)
 *   (none)  after apply: refuses unless 126 is APPLIED
 *   A catalog: logo columns (path GENERATED from the content hash), CHECKs, bucket org-logos public / 1 MB / webp + png
 *     (owner, 2026-12-15: the brand square mark is a PNG),
 *     NO storage policy on it, fn_logo_set / fn_logo_remove INVOKER + service_role only, launch function INVOKER +
 *     service_role only, SECURITY DEFINER count = the reviewed allow-list total (116 at 126; later phases raise it by
 *     documented rules — USERNAME-1 +2)
 *   A-1b the owner's bucket settings (CF-IMAGES-HEALTH, 2026-12-15) pinned so they cannot silently loosen — exact type
 *     sets and size limits: store-rewards jpeg / png / webp, 5 MB (NO svg); question-images webp / png / jpeg / gif, 2 MB;
 *     "Any" (no type list) or no size limit fails; negative controls (svg added, Any, bigger / no limit, an extra type)
 *   B set / replace: the path is orgs/<id>/<sha256>.webp; audit ORG_LOGO_UPLOAD then ORG_LOGO_REPLACE with the old path;
 *     a bad hash / blank alt refused; anon and an ADMIN-claims client cannot call it (42501) nor write the columns
 *   C DB CHECKs: an override hash without alt text (23514); a body hash without alt (23514); a non-hash (23514)
 *   D launch: no logo → refused (LOGO); the body's logo → LIVE; an exam override alone → LIVE
 *   E remove: refused while a LIVE course relies on the logo; otherwise removed + ORG_LOGO_REMOVE; nothing to remove → refused
 *   F existing data: every existing exam keeps its org, title, slug, state (hash); every logo override (uploaded by the owner
 *     after deploy) is complete — audit row with the current path + alt, file in org-logos, alt text (owner amendment
 *     2026-11-02, negative controls F-1n); the test org
 *     verification-authority-… is inactive with its audit row (after apply)
 *   Z nothing persisted: 0 fixture bodies / exams, 0 audit rows by the gate actor
 * Run: node scripts/live/test_exam_logo1.cjs [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { dbTarget, redactor } = require(path.join(ROOT, 'scripts/db/_db-env.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
// MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): an AAL2 team token needs a real session row (+ a verified factor);
// the shared helper makes one per transaction for the QA account, rolled back with it, and checks nothing is left
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
const { localTarget } = require(path.join(ROOT, 'scripts/live/_local-throwaway.cjs'));
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length); // the throwaway local copy (184 proof)
// F-1 (owner amendment 2026-11-02): an exam logo override is complete when its latest set / replace audit row names the
// current path and alt, the file exists in org-logos and the alt text is not blank → the list of problems (slug: reason)
function overrideProblems(rows) {
  const out = [];
  for (const r of rows) {
    const why = !r.ap ? 'no audit row' : r.ap !== r.p ? 'audit path differs' : !r.f ? 'file missing' : !String(r.alt || '').trim() ? 'no alt text' : r.aa !== r.alt ? 'audit alt differs' : null;
    if (why) out.push(`${r.slug}: ${why}`);
  }
  return out;
}
const { publishQaSyllabus } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const PRE = process.argv.includes('--pre');
const FILE = '20261030000126_exam_logo_1.sql';
const MIGRATION_SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const ACTOR = 'exam-logo1-smoke@courage-library.test';
const SHA1 = crypto.createHash('sha256').update('logo-1').digest('hex');
const SHA2 = crypto.createHash('sha256').update('logo-2').digest('hex');
const EXISTING_HASH = `select md5(coalesce(string_agg(id::text || '|' || org_id::text || '|' || title || '|' || slug || '|' || is_active::text, ',' order by id), '')) h, count(*)::int n from public.exams where slug not like 'logo1-%'`;

let ok = true;
let pending = [];
/** CF-IMAGES-HEALTH (owner, 2026-12-15): the bucket settings, exact — the type SET (order-free) and the size limit.
 *  A missing type list ("Any") or size limit is a loosening and fails; SVG is never allowed. Read-only (storage.buckets). */
const BUCKETS = {
  'org-logos': { types: ['image/png', 'image/webp'], bytes: 1048576 },
  'store-rewards': { types: ['image/jpeg', 'image/png', 'image/webp'], bytes: 5242880 },
  'question-images': { types: ['image/gif', 'image/jpeg', 'image/png', 'image/webp'], bytes: 2097152 },
};
const bucketProblem = (id, row) => {
  const want = BUCKETS[id];
  if (!row) return `${id}: missing`;
  if (!Array.isArray(row.types) || row.types.length === 0) return `${id}: any file type allowed`;
  const types = [...row.types].sort();
  if (types.includes('image/svg+xml')) return `${id}: SVG allowed`;
  if (JSON.stringify(types) !== JSON.stringify(want.types)) return `${id}: types ${types.join(' ')}`;
  if (row.file_size_limit == null || Number(row.file_size_limit) !== want.bytes) return `${id}: size limit ${row.file_size_limit}`;
  return null;
};
const chk = (n, cond, info) => { pending.push({ cond, line: `${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + (info ?? '')}` }); };
const flush = () => { for (const r of pending) { if (!r.cond) ok = false; console.log(r.line); } pending = []; };
const isConnectionError = (e) => !!e && (['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'ECONNREFUSED', 'EAI_AGAIN'].includes(e.code) || /Connection terminated|connection error|not queryable/i.test(String(e.message)));

(async () => {
  const target = LOCAL ? localTarget(LOCAL) : dbTarget();
  const red = redactor(target);
  let c = new Client(target.pg); c.on('error', () => {}); await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);
    const [adm] = await q(`select id from auth.users where email = 'qa-admin@courage-library.test'`);
    if (!adm) throw new Error('QA admin missing');
    const lit = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'`;
    const as = async (role, cl, sql, p) => {
      await c.query(`savepoint s; set local role ${role}; select set_config('request.jwt.claims', ${lit(cl)}, true)`); // CI-SPEED-1 B: one trip (same 3 statements)
      try { const r = (await c.query(sql, p)).rows; await c.query('reset role; release savepoint s'); return { ok: true, rows: r }; }
      catch (e) { await c.query('rollback to savepoint s'); return { ok: false, code: e.code, msg: String(e.message).slice(0, 240) }; }
    };
    const ANON = { role: 'anon' };
    const ADMIN = { sub: adm.id, role: 'authenticated', app_metadata: { role: 'admin' } };
    const aal2T = AAL2.tracker();
    const aal2Before = await AAL2.snapshot(c);
    /** each transaction: a fresh session row for ADMIN (the claims object keeps its identity; rolled back with it) */
    const aal2Begin = async () => { for (const o of [ADMIN]) Object.assign(o, await aal2T.claims(c, o)); };
    const svc = (sql, p) => as('service_role', { role: 'service_role' }, sql, p);
    const chunk = async (fn) => {
      for (let attempt = 1; ; attempt++) {
        pending = [];
        try {
          // CI-SPEED-1 B (owner 2026-12-13): reuse the gate's connection (no new TLS handshake per chunk); DISCARD ALL
          // gives the chunk the clean session a new connection had. A drop (or a dead connection) → a fresh one, as before.
          if (attempt > 1) { await c.end().catch(() => {}); c = new Client(target.pg); c.on('error', () => {}); await c.connect(); }
          else await c.query('discard all');
          await withLiveTransaction(c, async () => { if (PRE) await c.query(MIGRATION_SQL); await aal2Begin(); await fn(); });
          flush();
          return;
        } catch (e) {
          if (attempt === 1 && isConnectionError(e)) { console.log(`RETRY chunk after a dropped connection (${e.code || 'terminated'})`); continue; }
          throw e;
        }
      }
    };
    // the gate's own body + exam (rolled back with the chunk)
    const fixture = async () => {
      const [o] = await q(`insert into public.conducting_orgs (name, slug, is_active) values ('Logo1 Fixture Board', 'logo1-fixture-board', true) returning id`);
      const [e] = await q(`insert into public.exams (org_id, title, slug, category, is_active) values ($1, 'Logo1 Fixture Exam', 'logo1-fixture-exam', 'QA', false) returning id`, [o.id]);
      return { org: o.id, exam: e.id };
    };
    const set = (kind, id, sha, alt) => svc(`select public.fn_logo_set($1, $2, $3, $4, null, $5) r`, [kind, id, sha, alt, ACTOR]);
    const remove = (kind, id) => svc(`select public.fn_logo_remove($1, $2, null, $3) r`, [kind, id, ACTOR]);
    const launch = (exam, status = 'LIVE') => svc(`select public.fn_exam_course_launch_set($1, null, $2, '{"total":1,"en":1}', null, $3) r`, [exam, status, ACTOR]);

    // ---------------- A catalog
    await chunk(async () => {
      const cols = await q(`select table_name t, column_name c, is_generated g from information_schema.columns where table_schema = 'public' and
          ((table_name = 'conducting_orgs' and column_name like 'logo%') or (table_name = 'exams' and column_name like 'logo%')) order by 1, 2`);
      const gen = cols.filter((x) => x.g === 'ALWAYS').map((x) => `${x.t}.${x.c}`).sort().join();
      const [b] = await q(`select public, file_size_limit, allowed_mime_types types from storage.buckets where id = 'org-logos'`);
      const [pol] = await q(`select count(*)::int n from pg_policies where schemaname = 'storage' and tablename = 'objects' and (coalesce(qual, '') || coalesce(with_check, '')) like '%org-logos%'`);
      const fns = await q(`select p.oid::regprocedure::text s, p.prosecdef d, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') v
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fn_logo_set', 'fn_logo_remove', 'fn_exam_course_launch_set')`);
      // SECURITY-HARDENING 167: max.total less the allow-list entries whose migration is pending (pending_migration, not live yet)
      const [sd] = await q(`select count(*)::int n, array_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')') sigs from pg_proc where pronamespace = 'public'::regnamespace and prosecdef`);
      const [src] = await q(`select prosrc from pg_proc where oid = 'public.fn_exam_course_launch_set(uuid, uuid, text, jsonb, uuid, text)'::regprocedure`);
      chk('A-1 catalog: logo columns (both paths GENERATED from the content hash); bucket org-logos public / 1 MB / webp + png, NO storage policy; logo + launch functions INVOKER, service_role only; the launch requires a logo; SECURITY DEFINER count unchanged (116)',
        cols.length === 7 && gen === 'conducting_orgs.logo_path,exams.logo_override_path' && b && b.public === true && !bucketProblem('org-logos', b) && pol.n === 0
        && fns.length === 3 && fns.every((f) => !f.d && !f.a && !f.u && f.v) && /logo_override_sha256 IS NOT NULL OR o\.logo_sha256 IS NOT NULL/.test(src.prosrc) && sd.n === ((a, sigs) => a.max.total - Object.entries(a.functions).filter(([s, b]) => b.pending_migration && !sigs.includes(s) && !(b.replaces && sigs.includes(b.replaces))).length /* SECDEF-PENDING-REPLACE: a replace is net 0 while the old one is live */)(require(path.join(ROOT, 'scripts/secdef/allowlist.json')), sd.sigs || []),
        JSON.stringify({ cols: cols.length, gen, b, pol, fns, sd: sd.n }));
      // A-1b: the other two buckets, exact; negative controls on copies of the real rows (nothing is changed)
      const rows = Object.fromEntries((await q(`select id, file_size_limit, allowed_mime_types types from storage.buckets where id = any($1)`, [Object.keys(BUCKETS)])).map((x) => [x.id, x]));
      const problems = Object.keys(BUCKETS).map((id) => bucketProblem(id, rows[id])).filter(Boolean);
      const neg = (id, change) => bucketProblem(id, rows[id] && { ...rows[id], ...change(rows[id]) });
      const negatives = [
        ['store-rewards + SVG', neg('store-rewards', (x) => ({ types: [...(x.types || []), 'image/svg+xml'] }))],
        ['org-logos + SVG', neg('org-logos', (x) => ({ types: [...(x.types || []), 'image/svg+xml'] }))],
        ['question-images Any (no type list)', neg('question-images', () => ({ types: null }))],
        ['store-rewards Any (empty list)', neg('store-rewards', () => ({ types: [] }))],
        ['question-images 10 MB', neg('question-images', () => ({ file_size_limit: 10485760 }))],
        ['store-rewards no size limit', neg('store-rewards', () => ({ file_size_limit: null }))],
        ['question-images + image/heic', neg('question-images', (x) => ({ types: [...(x.types || []), 'image/heic'] }))],
      ];
      const missed = negatives.filter(([, prob]) => !prob).map(([n]) => n);
      chk(`A-1b owner bucket settings exact: store-rewards jpeg/png/webp 5 MB (no SVG), question-images webp/png/jpeg/gif 2 MB, org-logos webp/png 1 MB; ${negatives.length} negative controls caught`,
        problems.length === 0 && missed.length === 0, JSON.stringify({ problems, missed }));
    });

    // ---------------- B set / replace
    await chunk(async () => {
      const f = await fixture();
      const a = await set('ORG', f.org, SHA1, 'Logo1 Fixture Board logo');
      const [row] = await q(`select logo_path p from public.conducting_orgs where id = $1`, [f.org]);
      const b = await set('ORG', f.org, SHA2, 'Logo1 Fixture Board logo');
      const audit = (await q(`select action_type a, old_value ->> 'path' o, new_value ->> 'path' n from public.admin_audit_logs where actor_email = $1 order by created_at, id`, [ACTOR])).map((r) => `${r.a}:${r.o ? 'old' : '-'}`);
      const badSha = await set('ORG', f.org, 'not-a-hash', 'Alt text here');
      const blank = await set('ORG', f.org, SHA1, '  ');
      const anon = await as('anon', ANON, `select public.fn_logo_set('ORG', $1, $2, 'x logo', null, 'x@example.test')`, [f.org, SHA1]);
      const admin = await as('authenticated', ADMIN, `select public.fn_logo_set('ORG', $1, $2, 'x logo', null, 'x@example.test')`, [f.org, SHA1]);
      const direct = await as('authenticated', ADMIN, `update public.conducting_orgs set logo_sha256 = $2, logo_alt = 'x logo', logo_updated_at = now() where id = $1`, [f.org, SHA1]);
      const [after] = await q(`select logo_sha256 s from public.conducting_orgs where id = $1`, [f.org]);
      chk('B-1 set → orgs/<id>/<sha256>.webp, audited ORG_LOGO_UPLOAD; replace → ORG_LOGO_REPLACE with the old path returned; a non-hash / blank alt refused; anon and an ADMIN-claims client cannot call it (42501) nor write the logo columns',
        a.ok && row.p === `orgs/${f.org}/${SHA1}.webp` && a.rows[0].r.action === 'ORG_LOGO_UPLOAD' && b.ok && b.rows[0].r.old_path === `orgs/${f.org}/${SHA1}.webp` && b.rows[0].r.action === 'ORG_LOGO_REPLACE'
        && [...audit].sort().join() === 'ORG_LOGO_REPLACE:old,ORG_LOGO_UPLOAD:-' /* one transaction = one now(): compared as a set */ && !badSha.ok && !blank.ok && anon.code === '42501' && admin.code === '42501' && (!direct.ok || after.s === SHA2) && after.s === SHA2,
        JSON.stringify({ a: a.ok || a.msg, row, b: b.ok ? b.rows[0].r : b.msg, audit, badSha: badSha.code, blank: blank.code, anon: anon.code, admin: admin.code, direct: direct.ok || direct.code, after }));
    });

    // ---------------- C CHECKs
    await chunk(async () => {
      const f = await fixture();
      const noAlt = await svc(`update public.exams set logo_override_sha256 = $2 where id = $1`, [f.exam, SHA1]);
      const orgNoAlt = await svc(`update public.conducting_orgs set logo_sha256 = $2, logo_updated_at = now() where id = $1`, [f.org, SHA1]);
      const notHash = await svc(`update public.exams set logo_override_sha256 = 'abc', logo_override_alt = 'Alt text' where id = $1`, [f.exam]);
      const setPath = await svc(`update public.exams set logo_override_path = 'elsewhere.png' where id = $1`, [f.exam]);
      chk('C-1 the DB refuses: an override hash without alt text (23514), a body hash without alt (23514), a non-hash (23514), writing the generated path (428C9)',
        noAlt.code === '23514' && orgNoAlt.code === '23514' && notHash.code === '23514' && setPath.code === '428C9', JSON.stringify({ noAlt: noAlt.code, orgNoAlt: orgNoAlt.code, notHash: notHash.code, setPath: setPath.code }));
    });

    // ---------------- D launch
    await chunk(async () => {
      const f = await fixture();
      const [topic] = await q(`select id from public.canonical_taxonomy_nodes where node_type = 'TOPIC' and is_active order by id limit 1`);
      await publishQaSyllabus(q, f.exam, [topic.id], 'logo1-smoke');
      const none = await launch(f.exam);
      await set('ORG', f.org, SHA1, 'Logo1 Fixture Board logo');
      const withOrg = await launch(f.exam);
      chk('D-1 launch: no logo → refused (the logo message); the body\'s logo → LIVE', !none.ok && /needs its conducting body's logo/.test(none.msg) && withOrg.ok && withOrg.rows[0].r.status === 'LIVE', JSON.stringify({ none: none.msg, withOrg: withOrg.ok || withOrg.msg }));
    });
    await chunk(async () => {
      const f = await fixture();
      const [topic] = await q(`select id from public.canonical_taxonomy_nodes where node_type = 'TOPIC' and is_active order by id limit 1`);
      await publishQaSyllabus(q, f.exam, [topic.id], 'logo1-smoke');
      await set('EXAM', f.exam, SHA2, 'Logo1 Fixture Exam logo');
      const [e] = await q(`select logo_override_path p from public.exams where id = $1`, [f.exam]);
      const live = await launch(f.exam);
      chk('D-2 an exam override alone → LIVE; its path is exams/<id>/<sha256>.webp', live.ok && e.p === `exams/${f.exam}/${SHA2}.webp`, JSON.stringify({ live: live.ok || live.msg, e }));
    });

    // ---------------- E remove
    await chunk(async () => {
      const f = await fixture();
      const [topic] = await q(`select id from public.canonical_taxonomy_nodes where node_type = 'TOPIC' and is_active order by id limit 1`);
      await publishQaSyllabus(q, f.exam, [topic.id], 'logo1-smoke');
      await set('ORG', f.org, SHA1, 'Logo1 Fixture Board logo');
      await launch(f.exam);
      const blocked = await remove('ORG', f.org);
      await launch(f.exam, 'PAUSED');
      const removed = await remove('ORG', f.org);
      const again = await remove('ORG', f.org);
      const [row] = await q(`select logo_path p, logo_alt a from public.conducting_orgs where id = $1`, [f.org]);
      const [aud] = await q(`select count(*)::int n from public.admin_audit_logs where actor_email = $1 and action_type = 'ORG_LOGO_REMOVE'`, [ACTOR]);
      chk('E-1 remove: refused while a LIVE course relies on the logo; after a pause removed (path + alt cleared, ORG_LOGO_REMOVE with the old path returned); nothing left to remove → refused',
        !blocked.ok && /live course shows this logo/.test(blocked.msg) && removed.ok && removed.rows[0].r.old_path === `orgs/${f.org}/${SHA1}.webp` && row.p === null && row.a === null && aud.n === 1 && !again.ok && /no logo to remove/.test(again.msg),
        JSON.stringify({ blocked: blocked.msg, removed: removed.ok || removed.msg, again: again.msg, row, aud }));
    });

    // ---------------- F existing data
    await chunk(async () => {
      if (PRE) {
        // the chunk already ran the migration; compare against a fresh read of the same transaction's pre-image is not
        // possible here, so --pre proves it with the before / after hash inside one chunk instead
        return;
      }
      // owner amendment 2026-11-02: overrides are uploaded by the owner after deploy — every override must be COMPLETE
      // (its latest set / replace audit row names the current path and alt, the file exists in org-logos, alt text set)
      const overrides = await q(`select e.slug, e.logo_override_path p, e.logo_override_alt alt,
          (select l.new_value ->> 'path' from public.admin_audit_logs l where l.target_id = e.id::text and l.action_type in ('EXAM_LOGO_OVERRIDE_SET', 'EXAM_LOGO_OVERRIDE_REPLACE') order by l.created_at desc, l.id desc limit 1) ap,
          (select l.new_value ->> 'alt' from public.admin_audit_logs l where l.target_id = e.id::text and l.action_type in ('EXAM_LOGO_OVERRIDE_SET', 'EXAM_LOGO_OVERRIDE_REPLACE') order by l.created_at desc, l.id desc limit 1) aa,
          exists (select 1 from storage.objects o where o.bucket_id = 'org-logos' and o.name = e.logo_override_path) f
          from public.exams e where e.logo_override_sha256 is not null and e.slug not like 'logo1-%'`);
      const over = { n: overrideProblems(overrides).length, total: overrides.length, problems: overrideProblems(overrides) };
      const [junk] = await q(`select o.is_active a, (select count(*)::int from public.admin_audit_logs l where l.target_id = o.id::text and l.action_type = 'CONDUCTING_ORG_DEACTIVATE') n
          from public.conducting_orgs o where o.slug = 'verification-authority-1790245768945'`);
      const [ssc] = await q(`select is_active a from public.conducting_orgs where slug = 'ssc'`);
      // negative controls: each incomplete shape is caught, a complete one is not
      const good = { slug: 'x', p: 'exams/x/a.webp', alt: 'X logo', ap: 'exams/x/a.webp', aa: 'X logo', f: true };
      const ctl = [{ ...good, ap: null }, { ...good, ap: 'exams/x/old.webp' }, { ...good, f: false }, { ...good, alt: '  ' }, { ...good, aa: 'other' }].map((r) => overrideProblems([r]).length);
      chk('F-1n negative controls: no audit row / stale audit path / missing file / blank alt / audit alt differs → caught; complete → clean', ctl.every((n) => n === 1) && overrideProblems([good]).length === 0, JSON.stringify(ctl));
      chk('F-1 every exam logo override is complete (audit row with the current path + alt, file in org-logos, alt text); the test org is INACTIVE with its audit row; SSC untouched (active)', over.n === 0 && junk && junk.a === false && junk.n === 1 && ssc.a === true, JSON.stringify({ over, junk, ssc }));
    });
    if (PRE) {
      // F-0 (--pre): one transaction: the existing exams' hash before the migration = after it
      pending = [];
      await c.end().catch(() => {});
      c = new Client(target.pg); c.on('error', () => {}); await c.connect();
      await withLiveTransaction(c, async () => {
        const [before] = await q(EXISTING_HASH);
        await c.query(MIGRATION_SQL);
        const [after] = await q(EXISTING_HASH);
        chk(`F-0 every existing exam (${before.n}) keeps its org, title, slug and state through the migration (hash before = after)`, before.h === after.h && before.n === after.n, JSON.stringify({ before, after }));
      });
      flush();
    }

    pending = [];
    const [z] = await q(`select (select count(*)::int from public.conducting_orgs where slug = 'logo1-fixture-board') o, (select count(*)::int from public.exams where slug = 'logo1-fixture-exam') e,
        (select count(*)::int from public.admin_audit_logs where actor_email = $1) a`, [ACTOR]);
    chk('Z-1 nothing persisted: 0 fixture bodies / exams, 0 audit rows by the gate actor', z.o === 0 && z.e === 0 && z.a === 0, JSON.stringify(z));
    flush();
    pending = [];
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
    flush();
  } catch (e) {
    ok = false;
    flush();
    console.log(`FAIL EXAM-LOGO-1 smoke aborted — ${red(String(e.message)).slice(0, 300)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(ok ? 'EXAM-LOGO-1 live: ALL PASS' : 'EXAM-LOGO-1 live: FAILURES');
  process.exit(ok ? 0 : 1);
})();
