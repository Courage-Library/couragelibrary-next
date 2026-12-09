/**
 * LIVE-WRITE-SCOPE scanner (owner decision 2026-12-09) — static, offline. Finds every UPDATE / DELETE / TRUNCATE written
 * as a SQL string (string or template literal, parsed with the TypeScript parser — comments never count) in
 * scripts/live/*.cjs and scripts/e2e/*.cjs and classifies it:
 *   pinned     the statement has a WHERE with a bind parameter ($1 …): scoped to ids the gate passes (its fixtures, its
 *              QA identities, a QA exam) — reviewed in the sweep, not flagged here
 *   probe      a direct argument of a role helper call — as('anon' | 'authenticated' | 'service_role', …) or as(...ROLE, …):
 *              a privilege / RLS probe whose check expects the refusal (42501)
 *   local      `await assertLocalThrowaway(` (scripts/live/_local-throwaway.cjs) runs EARLIER IN THE SAME FUNCTION: the write
 *              refuses on the project database
 *   WIDE       anything else — a TRUNCATE, no WHERE, or a WHERE keyed only on literals / a status: it can touch real rows.
 *              Allowed only as a reviewed exception (EXCEPTIONS in scripts/test_qa_exam_guard.cjs Q-6).
 * Used by QA-EXAM-GUARD Q-6 (scripts/test_qa_exam_guard.cjs), with negative controls. Lives outside scripts/live so it
 * never scans itself.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const WRITE_RX = /\b(update\s+(?:only\s+)?[\w."]+\s+set\b|delete\s+from\b|truncate\b)/i;
const ROLES = new Set(['anon', 'authenticated', 'service_role']);
const norm = (s) => s.replace(/\s+/g, ' ').trim();

const isFn = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);
const enclosingFn = (n) => { for (let p = n.parent; p; p = p.parent) if (isFn(p)) return p; return null; };

/** the literal's text; a template's substitutions become ${…} */
function textOf(n) {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => '${…}' + s.literal.text).join('');
  return null;
}

function isProbe(n) {
  let x = n;
  while (x.parent && (ts.isParenthesizedExpression(x.parent) || ts.isAsExpression(x.parent))) x = x.parent;
  const call = x.parent;
  if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== 'as') return false;
  if (!call.arguments.includes(x)) return false;
  const a0 = call.arguments[0];
  return Boolean(a0 && ((ts.isStringLiteral(a0) && ROLES.has(a0.text)) || ts.isSpreadElement(a0)));
}

/** every write literal of one file → [{ file, line, cls, sql }] */
function scanFile(file, src) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const lits = [];
  const guards = [];
  const visit = (n) => {
    if (ts.isAwaitExpression(n) && ts.isCallExpression(n.expression) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === 'assertLocalThrowaway') {
      guards.push({ pos: n.getStart(sf), fn: enclosingFn(n) });
    }
    const t = textOf(n);
    if (t !== null && WRITE_RX.test(t)) lits.push({ n, sql: norm(t) });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return lits.map(({ n, sql }) => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const after = sql.slice(WRITE_RX.exec(sql).index);
    const where = /\bwhere\b([\s\S]*)$/i.exec(after);
    let cls;
    if (!/^truncate/i.test(after) && where && /\$\d/.test(where[1])) cls = 'pinned';
    else if (isProbe(n)) cls = 'probe';
    else if (guards.some((g) => g.pos < n.getStart(sf) && g.fn === enclosingFn(n))) cls = 'local';
    else cls = 'WIDE';
    return { file, line, cls, sql };
  });
}

/** { file: source } → [{ file, line, cls, sql }] */
const scan = (sources) => Object.entries(sources).flatMap(([file, src]) => scanFile(file, src));

/** the scanned files: scripts/live/*.cjs and scripts/e2e/*.cjs (helpers included) */
function readSources(root) {
  const out = {};
  for (const dir of ['scripts/live', 'scripts/e2e']) {
    for (const f of fs.readdirSync(path.join(root, dir)).filter((x) => x.endsWith('.cjs')).sort()) {
      out[`${dir}/${f}`] = fs.readFileSync(path.join(root, dir, f), 'utf8');
    }
  }
  return out;
}

module.exports = { WRITE_RX, scanFile, scan, readSources };
