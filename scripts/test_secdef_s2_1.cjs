/**
 * SECDEF-S2-1 (SECDEF-AUDIT F-1) — fn_finalize_battle_room verifies its caller (migration 089).
 *
 * Live (couragelibrary-next, verified TLS; every write inside a transaction that is rolled back; JWT claims of the
 * permanent QA identities, no account creation):
 *   S-1 static: the live body equals the audited definition plus ONLY the caller guard (byte-for-byte); ACL unchanged
 *       (authenticated + service_role EXECUTE, no anon / PUBLIC); SECURITY DEFINER; search_path pinned
 *   S-2 non-participant (qa-staff) → 42501 BATTLE_FINALIZE_FORBIDDEN; room / participants / ELO stats / coins unchanged
 *   S-3 participant (qa-student) → finalizes exactly as the audited definition does: same result and the same rows
 *       (both definitions run on the same fixture in savepoints; volatile timestamps / generated ids excluded)
 *   S-4 service role → allowed (finalizes)
 *   S-5 anon → no EXECUTE: SQL 42501 and PostgREST 401 / 42501
 *   S-6 already-finalized room: participant → same result as before (ALREADY_COMPLETED); non-participant → 42501
 *   S-7 the other battle RPCs granted to authenticated already check participation (or are join / create by design)
 *   WHOLE-COUNT-RACES (owner, 2026-12-27): the before / after snapshot counts only the gate's OWN rows — coin_ledger and
 *       gamification_events with source_id = the fixture room, learning_activity_events with resource_slug
 *       'quiz-battle-<room>' (everything fn_finalize_battle_room writes carries the room; S-1 proves the body is the
 *       audited one) — instead of every row of the shared QA users, which live-journeys' cleanup deletes and
 *       LESSON-PERF-B3-LIVE writes in parallel. S-2 controls (savepoints, rolled back): another gate's committed-style
 *       rows for the QA users do NOT change the snapshot (the old whole-user count would); a leaked own coin /
 *       gamification row and a leaked own activity row each DO. A failing compare prints the before → after numbers.
 *
 * Run: node scripts/test_secdef_s2_1.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const { safeBegin } = require('./db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { Client } = require('pg');
const { ROOT, dbTarget, readEnv } = require('./db/_db-env.cjs');
// LIVE-REAL-ROW-WRITES (owner 2026-12-10): the owner deletes every question — the room fixture's 3 questions are QA bank
// questions published inside each test's rolled-back transaction (scripts/live/_qa-mock.cjs), never real ones
const { qaBankQuestions } = require('./live/_qa-mock.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { const info = await fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
/** WHOLE-COUNT-RACES: "coins 0 → 1 · gam 0 → 1 · lae 0 → 0 · room/parts/stats same|changed" from two snapshot() strings */
function countsDiff(a, b) {
  try {
    const x = JSON.parse(a)[0]; const y = JSON.parse(b)[0];
    const n = ['coins', 'gam', 'lae'].map((k) => `${k} ${x[k]} → ${y[k]}`);
    const j = ['room', 'parts', 'stats'].map((k) => `${k} ${JSON.stringify(x[k]) === JSON.stringify(y[k]) ? 'same' : 'changed'}`);
    return [...n, ...j].join(' · ');
  } catch { return 'unreadable snapshot'; }
}
const FN = 'public.fn_finalize_battle_room(uuid)';
const ROOM = '33333333-3333-4333-8333-0000000000b1';

(async () => {
  console.log('SECDEF-S2-1 fn_finalize_battle_room caller check');
  const c = new Client({ ...dbTarget().pg });
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const ids = Object.fromEntries((await q(`SELECT email, id FROM auth.users WHERE email IN ('qa-student@courage-library.test','qa-staff@courage-library.test','qa-admin@courage-library.test')`)).map((r) => [r.email.split('@')[0], r.id]));
  assert(ids['qa-student'] && ids['qa-staff'] && ids['qa-admin'], 'QA identities missing');
  const STUDENT = ids['qa-student'];
  const ADMIN = ids['qa-admin'];
  const STAFF = ids['qa-staff'];
  const rollbackSql = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/089_rollback.sql'), 'utf8');
  const audited = rollbackSql.slice(rollbackSql.indexOf('$function$') + 10, rollbackSql.lastIndexOf('$function$'));

  const tx = async (fn) => {
    await safeBegin(c);
    try { return await fn(); } finally { await c.query('ROLLBACK').catch(() => {}); }
  };
  const as = async (role, sub) => {
    await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role } : { role })]);
    await c.query(`SET LOCAL ROLE ${role}`);
  };
  /** an EXPIRED 1v1 room (skips the final-round check) with qa-student and qa-admin as participants; status optional */
  const fixture = async (status = 'EXPIRED') => {
    const bank = await qaBankQuestions(q, ADMIN, 3, 'SECDEF-S2-1 room');
    const qids = (await q(`SELECT id FROM public.questions WHERE status = 'published' AND id = ANY($1::uuid[]) ORDER BY id`, [bank.map((b) => b.questionId)])).map((r) => r.id);
    assert(qids.length === 3, 'need 3 published QA fixture questions for the room fixture');
    // total_rounds must be 3 … 20 (check constraint); EXPIRED skips the "final round complete" check
    await q(`INSERT INTO public.quiz_battle_rooms (id, room_code, battle_type, created_by_user_id, is_private, max_participants, total_rounds, time_per_question_seconds, question_ids, status, current_round, access_tier)
             VALUES ($1, 'S21T01', '1v1', $2, true, 2, 3, 15, $3::uuid[], $4, 1, 'FREE')`, [ROOM, STUDENT, qids, status]);
    await q(`INSERT INTO public.quiz_battle_participants (room_id, user_id, is_ready, final_score, total_time_ms) VALUES ($1, $2, true, 3, 9000), ($1, $3, true, 1, 12000)`, [ROOM, STUDENT, ADMIN]);
  };
  /** state the function writes, minus volatile columns */
  const snapshot = async () => JSON.stringify(await q(`SELECT
      (SELECT to_jsonb(r) - 'updated_at' - 'created_at' - 'round_started_at' - 'round_ends_at' FROM public.quiz_battle_rooms r WHERE r.id = $1) room,
      (SELECT jsonb_agg(to_jsonb(p) - 'id' - 'updated_at' - 'created_at' - 'joined_at' ORDER BY p.user_id) FROM public.quiz_battle_participants p WHERE p.room_id = $1) parts,
      (SELECT jsonb_agg(to_jsonb(s) - 'updated_at' - 'created_at' - 'last_battle_at' ORDER BY s.user_id) FROM public.user_battle_stats s WHERE s.user_id = ANY($2)) stats,
      (SELECT count(*)::int FROM public.coin_ledger WHERE source_id = $1) coins,
      (SELECT count(*)::int FROM public.gamification_events WHERE source_id = $1) gam,
      (SELECT count(*)::int FROM public.learning_activity_events WHERE resource_slug = 'quiz-battle-' || $1::text) lae`, [ROOM, [STUDENT, ADMIN, STAFF]]));
  /** the OLD whole-user counts — used only by the S-2 control that proves the race is gone */
  const wholeUserCounts = async () => JSON.stringify(await q(`SELECT
      (SELECT count(*)::int FROM public.coin_ledger WHERE user_id = ANY($1)) coins,
      (SELECT count(*)::int FROM public.gamification_events WHERE user_id = ANY($1)) gam,
      (SELECT count(*)::int FROM public.learning_activity_events WHERE user_id = ANY($1)) lae`, [[STUDENT, ADMIN, STAFF]]));
  const call = async () => (await q(`SELECT ${FN.replace('(uuid)', '')}($1) r`, [ROOM]))[0].r;
  const attempt = async (fn) => { await c.query('SAVEPOINT a'); try { const r = await fn(); await c.query('RELEASE SAVEPOINT a'); return { r }; } catch (e) { await c.query('ROLLBACK TO SAVEPOINT a'); return { e }; } };

  try {
    await test('S-1 static: live body = audited definition + only the caller guard; ACL / DEFINER / search_path unchanged', async () => {
      const f = (await q(`SELECT p.prosrc, p.prosecdef, p.proconfig, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x, has_function_privilege('service_role', p.oid, 'EXECUTE') svc_x,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') public_x
        FROM pg_proc p WHERE p.oid = $1::regprocedure`, [FN]))[0];
      const guardAt = f.prosrc.indexOf('    -- SECDEF-S2-1 (F-1)');
      const guardEnd = f.prosrc.indexOf('    END IF;\n\n', guardAt) + '    END IF;\n\n'.length;
      assert(guardAt > 0 && guardEnd > guardAt, 'caller guard not found in the live body');
      assert(f.prosrc.slice(0, guardAt) + f.prosrc.slice(guardEnd) === audited, 'live body differs from the audited definition outside the guard');
      assert(f.prosecdef && (f.proconfig || []).includes('search_path=public, pg_temp') && f.auth_x && f.svc_x && !f.anon_x && !f.public_x, JSON.stringify({ ...f, prosrc: undefined }));
      return `guard ${guardEnd - guardAt} chars; rest byte-identical (${audited.length} chars)`;
    });

    await test('S-2 non-participant (qa-staff) → 42501 BATTLE_FINALIZE_FORBIDDEN; nothing written', async () => tx(async () => {
      await fixture();
      const before = await snapshot();
      await as('authenticated', STAFF);
      const out = await attempt(call);
      await c.query('RESET ROLE');
      assert(out.e && out.e.code === '42501' && /BATTLE_FINALIZE_FORBIDDEN/.test(out.e.message), `expected 42501, got ${out.e ? out.e.code + ' ' + out.e.message : JSON.stringify(out.r)}`);
      const after = await snapshot();
      assert(after === before, `rows changed after a refused call: ${countsDiff(before, after)}`);
      // WHOLE-COUNT-RACES controls (each in a savepoint, rolled back)
      const ctl = async (label, write, wantChange) => {
        await c.query('SAVEPOINT z');
        try {
          const w0 = await wholeUserCounts();
          await write();
          const now = await snapshot();
          const changed = now !== before;
          assert(changed === wantChange, `control "${label}": snapshot ${changed ? 'changed' : 'unchanged'} (${countsDiff(before, now)})`);
          return (await wholeUserCounts()) !== w0;
        } finally { await c.query('ROLLBACK TO SAVEPOINT z'); }
      };
      const other = crypto.randomUUID();
      // direct rows (COINS-FREEZE 112: fn_award_gamification_reward writes nothing today), the columns it would write
      const award = async (src, key) => {
        const ev = (await q(`INSERT INTO public.gamification_events (user_id, event_type, source_type, source_id, idempotency_key, reward_status, calculated_coins, actual_coins_awarded) VALUES ($1, 'QUIZ_BATTLE_WON', 'QUIZ_BATTLE_ROOM', $2::uuid, $3, 'REWARDED', 1, 1) RETURNING id`, [STUDENT, src, key]))[0].id;
        await q(`INSERT INTO public.coin_ledger (user_id, transaction_type, amount, direction, balance_after, source_event_id, source_type, source_id, reason_code, idempotency_key) VALUES ($1, 'CREDIT', 1, 'CREDIT', 1, $2, 'QUIZ_BATTLE_ROOM', $3::uuid, 'QUIZ_BATTLE_WIN_REWARD', $4)`, [STUDENT, ev, src, `ledger_${key}`]);
      };
      const activity = (slug) => q(`INSERT INTO public.learning_activity_events (user_id, topic_id, resource_slug, event_type, time_spent_seconds, metadata, occurred_at) SELECT $1, n.id, $2, 'ARTICLE_VIEWED', 0, '{}'::jsonb, now() FROM public.canonical_taxonomy_nodes n WHERE n.node_type = 'TOPIC' LIMIT 1`, [STUDENT, slug]);
      const oldWouldTrip = await ctl("another gate's coin / gamification / activity rows for the QA student", async () => { await award(other, `z-other-${other}`); await activity(`z-other-${other}`); }, false);
      assert(oldWouldTrip, 'control is void: the other rows did not change the old whole-user counts either');
      await ctl('a leaked own coin / gamification row (source = the room)', () => award(ROOM, `z-own-${other}`), true);
      await ctl('a leaked own activity row (quiz-battle-<room>)', () => activity(`quiz-battle-${ROOM}`), true);
      return "42501; room / participants / ELO / own coins / events unchanged; controls: other gates' rows ignored (the old whole-user count tripped), 2 own leaks caught";
    }));

    await test('S-3 participant (qa-student) → finalizes exactly as the audited definition (result + rows)', async () => tx(async () => {
      await fixture();
      const run = async (restoreAudited) => {
        await c.query('SAVEPOINT run');
        if (restoreAudited) await c.query(rollbackSql.replace(/^--.*$/gm, ''));
        await as('authenticated', STUDENT);
        const r = await call();
        await c.query('RESET ROLE');
        const snap = await snapshot();
        await c.query('ROLLBACK TO SAVEPOINT run');
        return { r, snap };
      };
      const now = await run(false);
      const before = await run(true);
      assert(now.r && now.r.success === true, `finalize failed: ${JSON.stringify(now.r)}`);
      assert(JSON.stringify(now.r) === JSON.stringify(before.r), `result differs: ${JSON.stringify(now.r)} vs ${JSON.stringify(before.r)}`);
      assert(now.snap === before.snap, `rows differ between the new and the audited definition: ${countsDiff(before.snap, now.snap)}`);
      return `same result (${JSON.stringify(now.r).slice(0, 90)}…) and same rows`;
    }));

    await test('S-4 service role → allowed (finalizes)', async () => tx(async () => {
      await fixture();
      await as('service_role');
      const out = await attempt(call);
      await c.query('RESET ROLE');
      assert(out.r && out.r.success === true, `service role: ${out.e ? out.e.code + ' ' + out.e.message : JSON.stringify(out.r)}`);
      const room = (await q(`SELECT status FROM public.quiz_battle_rooms WHERE id = $1`, [ROOM]))[0];
      assert(room.status === 'COMPLETED', `room status ${room.status}`);
      return 'finalized; room COMPLETED';
    }));

    await test('S-5 anon → no EXECUTE (SQL 42501; PostgREST 401 / 42501)', async () => {
      const sql = await tx(async () => { await as('anon'); const out = await attempt(call); return out.e ? out.e.code : 'ALLOWED'; });
      assert(sql === '42501', `SQL as anon: ${sql}`);
      const env = readEnv();
      const key = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
      let r = null;
      for (let i = 1; i <= 3 && !r; i++) r = await fetch(`${env('NEXT_PUBLIC_SUPABASE_URL')}/rest/v1/rpc/fn_finalize_battle_room`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_room_id: '00000000-0000-0000-0000-000000000000' }), signal: AbortSignal.timeout(20000) }).catch(() => null);
      const body = r ? await r.json().catch(() => ({})) : {};
      assert(r && (r.status === 401 || r.status === 403) && body.code === '42501', `PostgREST as anon: ${r ? r.status + ' ' + body.code : 'no response'}`);
      return `SQL 42501; REST ${r.status} ${body.code}`;
    });

    await test('S-6 already-finalized room: participant → same as before (ALREADY_COMPLETED); non-participant → 42501', async () => tx(async () => {
      await fixture('COMPLETED');
      const run = async (restoreAudited, who) => {
        await c.query('SAVEPOINT run');
        if (restoreAudited) await c.query(rollbackSql.replace(/^--.*$/gm, ''));
        await as('authenticated', who);
        const out = await attempt(call);
        await c.query('RESET ROLE');
        await c.query('ROLLBACK TO SAVEPOINT run');
        return out;
      };
      const now = await run(false, STUDENT);
      const before = await run(true, STUDENT);
      assert(now.r && JSON.stringify(now.r) === JSON.stringify(before.r) && now.r.status === 'ALREADY_COMPLETED', `participant: ${JSON.stringify(now.r)} vs ${JSON.stringify(before.r)}`);
      const outsider = await run(false, STAFF);
      assert(outsider.e && outsider.e.code === '42501', `non-participant: ${outsider.e ? outsider.e.code : JSON.stringify(outsider.r)}`);
      return 'participant ALREADY_COMPLETED (unchanged); non-participant 42501';
    }));

    await test('S-7 other battle RPCs granted to authenticated check participation (or are join / create by design)', async () => {
      const defs = Object.fromEntries((await q(`SELECT p.oid::regprocedure::text sig, p.prosrc FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.proname LIKE '%battle%' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')`)).map((r) => [r.sig, r.prosrc]));
      const expect = {
        'fn_get_active_battle_round(uuid)': /fn_is_battle_participant\(p_room_id, v_user_id\)/,
        'fn_submit_battle_round_answer(uuid,integer,uuid)': /quiz_battle_participants WHERE room_id = p_room_id AND user_id = v_user_id/,
        'fn_join_battle_by_code(text)': /v_user_id UUID := auth\.uid\(\)/,
        'fn_find_or_create_battle_room(uuid,boolean,text)': /v_user_id UUID := auth\.uid\(\)/,
        'fn_is_battle_participant(uuid,uuid)': /quiz_battle_participants/,
        'fn_finalize_battle_room(uuid)': /BATTLE_FINALIZE_FORBIDDEN/,
      };
      const unknown = Object.keys(defs).filter((s) => !expect[s]);
      assert(unknown.length === 0, `unreviewed battle RPC granted to authenticated: ${unknown.join(', ')}`);
      const bad = Object.entries(expect).filter(([s, re]) => !defs[s] || !re.test(defs[s])).map(([s]) => s);
      assert(bad.length === 0, `check missing in: ${bad.join(', ')}`);
      return `${Object.keys(defs).length} battle RPCs reviewed`;
    });
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nSECDEF-S2-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('SUITE ERROR', e && e.code ? `error code ${e.code}` : String(e && e.message).slice(0, 200)); process.exit(1); });
