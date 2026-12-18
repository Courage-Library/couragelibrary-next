#!/usr/bin/env node
/**
 * SERVICE-ROLE-RPC-GRANTS (owner, 18 Dec 2026, lane EXAM-CHECK-SYLLABUS-READ) — permanent gate.
 * Why: the exam readiness check called fn_exam_syllabus_read_model with the SERVICE-ROLE client, but the function is
 * EXECUTE anon + authenticated only (migration 079) → 42501 on every exam for two months, and no gate noticed.
 *
 * OFFLINE (default; no network): every `.rpc('<fn>')` in app code (app, lib, services, actions, components, middleware.ts)
 * is found with the TypeScript parser, and the client that calls it is classified:
 *   service_role — createAdminServerSupabaseClient() (directly, a variable, a ctx() object, a typed / defaulted parameter)
 *   session      — createServerSupabaseClient() (the signed-in user's own client: RLS + grants of `authenticated`)
 *   public       — createPublicServerSupabaseClient() / an anon-key client
 *   quarantined  — quarantinedClient(…) (lib/supabase/quarantine.ts): modules switched off by flags whose schema was never
 *                  deployed (TYPES-1 register). Pinned like the rest, but NOT in the live grant check: deploying their
 *                  schema + grants is their own re-enable precondition.
 * A call the parser cannot resolve on its own (a client passed in from elsewhere) needs a reviewed MANUAL entry in
 * scripts/secdef/service-role-rpcs.json ("file::fn" → client + why). The full inventory is PINNED there ("calls"):
 *   G-1 every call is classified (auto or manual); coverage floor (≥ 120 calls in ≥ 50 files)
 *   G-2 the inventory equals the pin: a NEW call (or a changed client) fails until it is reviewed and pinned
 *   G-3 manual entries only where the parser cannot decide, and none unused
 *   G-4 a dynamic rpc name (rpc(fn)) only in a pinned dispatcher, whose functions are listed
 *   G-5 the 18 Dec case: fn_exam_syllabus_read_model is never called through the service role
 *   N-* negative controls for each rule (a broken copy must FAIL)
 *
 * LIVE (--live; READ ONLY catalog, verified TLS, SAFE-NET): every function reached through the service role must exist in
 * public and be EXECUTE-able by service_role (any overload).
 *   L-1 the denied set equals "known_denied" in the manifest EXACTLY: a new denied function FAILS (file:line listed); a
 *       known one that is now granted FAILS too ("remove it from known_denied"). Known ones are REPORTED, never fixed here.
 *   L-2 negative control: a function the catalog says service_role cannot run is reported as denied by the same check.
 *
 * Run: node scripts/test_service_role_rpc_grants.cjs            (offline)
 *      node scripts/test_service_role_rpc_grants.cjs --print    (the computed inventory, for review before pinning)
 *      node scripts/test_service_role_rpc_grants.cjs --live     (offline + the live catalog check)
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST = 'scripts/secdef/service-role-rpcs.json';
const DIRS = ['app', 'lib', 'services', 'actions', 'components'];
const LIVE = process.argv.includes('--live');
const PRINT = process.argv.includes('--print');
const ADMIN = 'createAdminServerSupabaseClient';
const SESSION = 'createServerSupabaseClient';
const PUBLIC = 'createPublicServerSupabaseClient';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 3000)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};

// ─────────────────────────────────────────────────────────────── the app's sources
function appSources() {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(rel);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out[rel] = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    }
  };
  for (const d of DIRS) if (fs.existsSync(path.join(ROOT, d))) walk(d);
  if (fs.existsSync(path.join(ROOT, 'middleware.ts'))) out['middleware.ts'] = fs.readFileSync(path.join(ROOT, 'middleware.ts'), 'utf8');
  return out;
}

// ─────────────────────────────────────────────────────────────── classify one client expression (text rules)
function byText(t) {
  if (t.includes('quarantinedClient(')) return 'quarantined';
  const a = t.includes(`${ADMIN}(`);
  const s = t.includes(`${SESSION}(`);
  const p = t.includes(`${PUBLIC}(`) || /createClient(<[^>]*>)?\([^)]*supabaseAnonKey/.test(t);
  if (a + s + p !== 1) return null; // none, or a mix: a reviewed manual entry decides
  return a ? 'service_role' : s ? 'session' : 'public';
}
/** a ctx() object of the file: `db: createAdminServerSupabaseClient()` / `supabase: …` — only when the file has no other kind */
function ctxClient(src, prop) {
  const kinds = new Set();
  for (const m of src.matchAll(new RegExp(`\\b${prop}\\s*:\\s*(?:await\\s+)?(${ADMIN}|${SESSION}|${PUBLIC})\\(`, 'g'))) kinds.add(byText(`${m[1]}(`));
  return kinds.size === 1 ? [...kinds][0] : null;
}

function findDecl(node, name) {
  for (let p = node.parent; p; p = p.parent) {
    let hit = null;
    const visit = (n) => {
      if (hit) return;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.pos < node.pos) hit = n;
      else if (ts.isParameter(n) && ts.isIdentifier(n.name) && n.name.text === name) hit = n;
      if (n !== p && ts.isFunctionLike(n)) {
        if (n.parameters) n.parameters.forEach(visit);
        return; // another function's locals are not in scope
      }
      ts.forEachChild(n, visit);
    };
    if (ts.isFunctionLike(p) && p.parameters) p.parameters.forEach(visit);
    if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isModuleBlock(p)) ts.forEachChild(p, visit);
    if (hit) return hit;
  }
  return null;
}

/** every .rpc call of the sources: { file, line, fn, receiver, client (auto, or null) } */
function inventory(sources) {
  const calls = [];
  for (const [rel, src] of Object.entries(sources)) {
    if (!src.includes('.rpc')) continue;
    const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'rpc') {
        const a = n.arguments[0];
        const fn = a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) ? a.text : null;
        let recv = n.expression.expression;
        while (ts.isParenthesizedExpression(recv) || ts.isAwaitExpression(recv) || ts.isNonNullExpression(recv) || ts.isAsExpression(recv)) recv = recv.expression;
        let client = null;
        const prop = (e) => (ts.isPropertyAccessExpression(e) && ['db', 'supabase'].includes(e.name.text) ? ctxClient(src, e.name.text) : null);
        if (ts.isIdentifier(recv)) {
          const d = findDecl(n, recv.text);
          if (d && ts.isVariableDeclaration(d) && d.initializer) {
            let init = d.initializer;
            while (ts.isAwaitExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
            client = byText(init.getText()) ?? prop(init);
          } else if (d && ts.isParameter(d)) {
            const t = `${d.type ? d.type.getText() : ''} ${d.initializer ? d.initializer.getText() : ''}`;
            client = t.includes(`typeof ${ADMIN}`) || t.includes(`${ADMIN}(`) ? 'service_role' : null;
          }
        } else if (ts.isCallExpression(recv)) client = byText(recv.getText());
        else client = prop(recv);
        calls.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, fn, receiver: recv.getText().replace(/\s+/g, ' ').slice(0, 60), client });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return calls;
}

/** auto + manual + dynamic → the resolved inventory, and every problem found */
function resolve(sources, manifest) {
  const raw = inventory(sources);
  const problems = [];
  const usedManual = new Set();
  const resolved = [];
  for (const c of raw) {
    if (c.fn === null) {
      const d = manifest.dynamic[c.file];
      if (!d) {
        problems.push(`G-4 ${c.file}:${c.line} rpc with a computed name on ${c.receiver} — pin it under "dynamic" with its functions`);
        continue;
      }
      for (const fn of d.fns) resolved.push({ ...c, fn, client: d.client, via: 'dynamic' });
      continue;
    }
    const key = `${c.file}::${c.fn}`;
    const m = manifest.manual[key];
    if (c.client && m) {
      problems.push(`G-3 ${key}: the parser resolves it (${c.client}) — remove the manual entry`);
      usedManual.add(key);
    }
    if (!c.client && !m) {
      problems.push(`G-1 ${c.file}:${c.line} ${c.fn} on ${c.receiver}: the client cannot be resolved — add a reviewed manual entry "${key}"`);
      continue;
    }
    if (m) usedManual.add(key);
    resolved.push({ ...c, client: c.client ?? m.client, via: c.client ? 'auto' : 'manual' });
  }
  for (const k of Object.keys(manifest.manual)) if (!usedManual.has(k)) problems.push(`G-3 manual entry "${k}" matches no call — remove it`);
  for (const f of Object.keys(manifest.dynamic)) if (!raw.some((c) => c.file === f && c.fn === null)) problems.push(`G-4 dynamic entry "${f}" has no computed rpc call — remove it`);
  const lines = [...new Set(resolved.map((c) => `${c.client}\t${c.file}\t${c.fn}`))].sort();
  return { raw, resolved, problems, lines };
}
const diff = (got, pin) => {
  const g = new Set(got);
  const p = new Set(pin);
  return [...got.filter((x) => !p.has(x)).map((x) => `NEW  ${x.replace(/\t/g, '  ')}  — review the client and pin it`), ...pin.filter((x) => !g.has(x)).map((x) => `GONE ${x.replace(/\t/g, '  ')}  — remove it from the pin`)];
};
const serviceRoleFns = (resolved) => {
  const m = new Map();
  for (const c of resolved) if (c.client === 'service_role') m.set(c.fn, [...(m.get(c.fn) ?? []), `${c.file}:${c.line}`]);
  return m;
};

(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, MANIFEST), 'utf8'));
  const sources = appSources();
  const R = resolve(sources, manifest);
  if (PRINT) {
    for (const p of R.problems) console.log(`PROBLEM ${p}`);
    console.log(JSON.stringify(R.lines, null, 2));
    process.exit(0);
  }
  const rule = (src, man) => {
    const r = resolve(src, man);
    assert(!r.problems.length, r.problems.join('\n        '));
    const d = diff(r.lines, man.calls);
    assert(!d.length, d.join('\n        '));
    const bad = r.resolved.filter((c) => c.client === 'service_role' && c.fn === 'fn_exam_syllabus_read_model');
    assert(!bad.length, `G-5 the read model through the service role: ${bad.map((c) => `${c.file}:${c.line}`).join(', ')}`);
    return r;
  };

  await test('G-1..G-5 every .rpc in app code is classified, the inventory equals the pin, the read model never via service role', async () => {
    const r = rule(sources, manifest);
    const files = new Set(r.raw.map((c) => c.file)).size;
    assert(r.raw.length >= 120 && files >= 50, `coverage floor: ${r.raw.length} calls in ${files} files`);
    const by = (k) => r.resolved.filter((c) => c.client === k).length;
    const auto = r.resolved.filter((c) => c.via === 'auto').length;
    return `${r.raw.length} calls in ${files} files (${auto} auto, ${Object.keys(manifest.manual).length} manual keys); service_role ${by('service_role')}, session ${by('session')}, public ${by('public')}, quarantined ${by('quarantined')}; ${serviceRoleFns(r.resolved).size} functions via service_role`;
  });

  await test('N-1..N-5 negative controls: a new call, a flipped pin, an unresolvable client, a computed name, the 18 Dec read', async () => {
    const plus = (rel, src) => ({ ...sources, [rel]: src });
    fires(() => rule(plus('lib/zz-probe.ts', `import { ${ADMIN} } from "@/lib/supabase/server";\nexport async function p() { const a = ${ADMIN}(); return a.rpc("fn_zz_probe"); }\n`), manifest), 'a NEW service-role call');
    const flipped = { ...manifest, calls: manifest.calls.map((x, i) => (i === manifest.calls.findIndex((y) => y.startsWith('service_role\t')) ? x.replace('service_role\t', 'session\t') : x)) };
    fires(() => rule(sources, flipped), 'a service-role call pinned as session');
    fires(() => rule(plus('lib/zz-probe.ts', 'export async function p(db: any) { return db.rpc("fn_zz_probe"); }\n'), manifest), 'a client the parser cannot resolve');
    fires(() => rule(plus('lib/zz-probe.ts', `import { ${ADMIN} } from "@/lib/supabase/server";\nexport async function p(fn: string) { return ${ADMIN}().rpc(fn); }\n`), manifest), 'a computed rpc name outside the dispatcher');
    const READINESS = 'services/exam-onboarding/exam-readiness.service.ts';
    const old = sources[READINESS].replace('await readModel.rpc(\'fn_exam_syllabus_read_model\'', 'await supabase.rpc(\'fn_exam_syllabus_read_model\'');
    assert(old !== sources[READINESS], 'N-5 setup');
    fires(() => rule(plus(READINESS, old), manifest), 'the 18 Dec read (service role)');
    const unused = { ...manifest, manual: { ...manifest.manual, 'lib/nowhere.ts::fn_x': { client: 'session', why: 'probe' } } };
    fires(() => rule(sources, unused), 'an unused manual entry');
    return '6 controls fire';
  });

  if (LIVE) {
    require('./db/safe-net.cjs'); // SAFE-NET: masks hosts / keys / e-mails in every line below
    const { safeBegin } = require('./db/live-safety.cjs');
    const { Client } = require('pg');
    const { dbTarget } = require('./db/_db-env.cjs');
    const fns = serviceRoleFns(R.resolved);
    const known = manifest.known_denied;
    const c = new Client({ ...dbTarget().pg });
    c.on('error', () => {});
    await c.connect();
    try {
      await safeBegin(c, { readOnly: true });
      const q = async (names) =>
        (await c.query(
          `SELECT p.proname AS fn, bool_or(has_function_privilege('service_role', p.oid, 'EXECUTE')) AS ok
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = ANY($1::text[]) GROUP BY p.proname`,
          [names],
        )).rows;
      const check = async (names) => {
        const rows = await q(names);
        const ok = new Map(rows.map((r) => [r.fn, r.ok]));
        return { missing: names.filter((f) => !ok.has(f)), denied: names.filter((f) => ok.get(f) === false) };
      };
      await test('L-1 every function reached through the service role exists and service_role may EXECUTE it (known_denied exact)', async () => {
        const { missing, denied } = await check([...fns.keys()]);
        const where = (f) => (fns.get(f) ?? []).join(', ');
        for (const f of denied.filter((x) => known[x])) console.log(`        KNOWN-DENIED ${f} — ${where(f)}`);
        const errs = [
          ...missing.map((f) => `MISSING ${f} (not in public) — ${where(f)}`),
          ...denied.filter((f) => !known[f]).map((f) => `NEW DENIED ${f}: service_role has no EXECUTE — ${where(f)}`),
          ...Object.keys(known).filter((f) => !denied.includes(f)).map((f) => `known_denied ${f} is ${fns.has(f) ? 'now granted' : 'no longer called via service role'} — remove it from known_denied`),
        ];
        assert(!errs.length, errs.join('\n        '));
        return `${fns.size} functions checked; ${denied.length} known denied (reported, not fixed in this lane)`;
      });
      await test('L-2 negative control: a function the catalog denies to service_role is reported as denied by the same check', async () => {
        const r = await c.query(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                                  WHERE n.nspname = 'public' AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') ORDER BY 1 LIMIT 1`);
        assert(r.rows.length === 1, 'no denied function in the catalog to use as a control');
        const { denied } = await check([r.rows[0].proname, '__no_such_fn__']);
        const { missing } = await check(['__no_such_fn__']);
        assert(denied.includes(r.rows[0].proname) && missing.includes('__no_such_fn__'), `control not detected: ${denied}`);
        return 'denied + missing both detected';
      });
      await c.query('ROLLBACK');
    } finally {
      await c.end().catch(() => {});
    }
  }

  console.log(`SERVICE-ROLE-RPC-GRANTS${LIVE ? '-LIVE' : ''}: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`  FAIL  setup: ${String((e && e.message) || e).slice(0, 500)}`);
  console.log(`SERVICE-ROLE-RPC-GRANTS${LIVE ? '-LIVE' : ''}: ${passed}/${passed + failed + 1} passed`);
  process.exit(1);
});
