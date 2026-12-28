'use strict';
/**
 * MOCK-RULES 2a (migration 193): mock_templates.mock_kind is NOT NULL once 193 is applied; every writer names the kind
 * (no name logic). Its DEFAULT 'OTHER' is temporary (owner option 1; MOCK-KIND-DEFAULT-DROP) and is never relied on. Gate fixtures that insert a template add the columns only when they exist, so each
 * gate runs both before the apply (--pre) and after it. Kinds come from the fixed list — never from input.
 */
const KINDS = new Set(['DAILY', 'CA10', 'SERIES', 'SECTIONAL', 'PYQ', 'OTHER']);
const EXISTS_SQL = `select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'mock_templates' and column_name = 'mock_kind') e`;

/** run once per gate: `const mk = mockKind(await hasMockKind(sql => q(sql)))` */
async function hasMockKind(run) {
  const r = await run(EXISTS_SQL);
  const row = Array.isArray(r) ? r[0] : r && Array.isArray(r.rows) ? r.rows[0] : r;
  return Boolean(row && row.e);
}

/** → { cols, vals } to append to an INSERT's column list and VALUES list (both empty before 193) */
function mockKind(has) {
  return (kind = 'OTHER', weekday = null) => {
    if (!KINDS.has(kind)) throw new Error(`unknown mock kind ${kind}`);
    if (!has) return { cols: '', vals: '' };
    const wd = kind === 'DAILY' ? Number(weekday) : null;
    if (kind === 'DAILY' && !(wd >= 1 && wd <= 7)) throw new Error('a DAILY template needs a weekday 1-7');
    return { cols: ', mock_kind, daily_weekday', vals: `, '${kind}', ${wd === null ? 'null' : wd}` };
  };
}

const seen = new WeakMap();
/** one call per insert: `const k = await kindSql(q, 'OTHER')` → append k.cols / k.vals (column existence cached per query fn) */
async function kindSql(run, kind = 'OTHER', weekday = null) {
  if (!seen.has(run)) seen.set(run, await hasMockKind(run));
  return mockKind(seen.get(run))(kind, weekday);
}

module.exports = { hasMockKind, mockKind, kindSql, EXISTS_SQL };
