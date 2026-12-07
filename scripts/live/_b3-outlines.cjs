/**
 * DISPATCH-160-RED (owner 2026-12-07) — the B3 copy pin, shared by SYLLABUS-MAP-B1-LIVE D-0, SYLLABUS-MAP-B2-LIVE M-0,
 * SINGLE-SOURCE-LIVE S-0 / S-7 and EXAM-INTAKE-E1-LIVE E-0.
 * The production master outlines (public.taxonomy_node_outlines) hold the B3 copy (source MIGRATED_FROM_EXAM: 147 rows /
 * 512 lines, hash pinned) PLUS legitimate later data (e.g. EXAM_INTAKE: the owner's GD syllabus, 5 Dec). The pins count
 * ONLY the B3 copy — still exactly 147 / 512 with the same content hash, so a missing B3 row, a changed B3 line or an
 * intake row counted as B3 each fails; other sources are reported, not pinned. "The same before and after the run" stays
 * on the WHOLE table (the gates leave no trace). If the owner edits a migrated outline through intake its source changes,
 * the B3 count drops and the gates ask for review — the wanted signal.
 * Read-only SQL; no output of row content (counts, source names and hashes only).
 * Self-test: node scripts/live/_b3-outlines.cjs --self-test
 */
const B3 = { source: 'MIGRATED_FROM_EXAM', rows: 147, lines: 512, md5: '200beb9a62d69c54323e9893bcef61ce' };

const ROW = `node_id::text || ':' || array_to_string(items, '|') || ':' || source`;
const B3_SQL = `select count(*)::int rows, coalesce(sum(cardinality(items)), 0)::int lines,
    md5(coalesce(string_agg(${ROW}, ',' order by node_id), '')) h,
    (count(*) filter (where source = '${B3.source}'))::int b3_rows,
    (coalesce(sum(cardinality(items)) filter (where source = '${B3.source}'), 0))::int b3_lines,
    md5(coalesce(string_agg(${ROW}, ',' order by node_id) filter (where source = '${B3.source}'), '')) b3_h,
    (select coalesce(string_agg(o.source || ' ' || o.n || '/' || o.l, ', ' order by o.source), '') from
      (select source, count(*)::int n, coalesce(sum(cardinality(items)), 0)::int l from public.taxonomy_node_outlines
        where source <> '${B3.source}' group by source) o) others
  from public.taxonomy_node_outlines`;

/** Pure: what is wrong with the B3 copy in one totals row (empty = intact) */
function b3Problems(t) {
  const bad = [];
  if (!t) return ['no totals'];
  if (t.b3_rows !== B3.rows) bad.push(`B3 rows ${t.b3_rows} ≠ ${B3.rows}`);
  if (t.b3_lines !== B3.lines) bad.push(`B3 lines ${t.b3_lines} ≠ ${B3.lines}`);
  if (t.b3_h !== B3.md5) bad.push('B3 content hash changed');
  return bad;
}
const describe = (t) => `B3 copy ${t.b3_rows} rows / ${t.b3_lines} lines${t.b3_h === B3.md5 ? ', hash pinned' : ', HASH DIFFERS'} · other sources: ${t.others || 'none'} · whole table ${t.rows} / ${t.lines}`;
/** the whole table is exactly as before (rows, lines, hash) */
const sameWhole = (a, b) => !!a && !!b && a.rows === b.rows && a.lines === b.lines && a.h === b.h;

/** negative controls: each broken copy must be caught */
function selfTest() {
  const good = { rows: 159, lines: 627, h: 'x', b3_rows: 147, b3_lines: 512, b3_h: B3.md5, others: 'EXAM_INTAKE 12/115' };
  const cases = [
    ['the current state (B3 intact + intake rows) → pass', good, true],
    ['a missing B3 row → fail', { ...good, rows: 158, lines: 624, b3_rows: 146, b3_lines: 509, b3_h: 'f'.repeat(32) }, false],
    ['a changed B3 line (same counts) → fail', { ...good, b3_h: '0'.repeat(32) }, false],
    ['an intake row counted as B3 → fail', { ...good, b3_rows: 148, b3_lines: 520, b3_h: 'e'.repeat(32) }, false],
    ['no totals → fail', null, false],
  ];
  const out = cases.map(([name, t, want]) => [name, (b3Problems(t).length === 0) === want]);
  const wholeOk = sameWhole(good, { ...good }) && !sameWhole(good, { ...good, h: 'y' }) && !sameWhole(good, { ...good, rows: 160 });
  out.push(['whole-table before/after: same → pass, a changed hash / row count → fail', wholeOk]);
  return out;
}
const selfTestOk = () => selfTest().every(([, ok]) => ok);

if (require.main === module && process.argv.includes('--self-test')) {
  const r = selfTest();
  for (const [name, ok] of r) console.log(`${ok ? 'PASS' : 'FAIL'}  B3-OUTLINES self-test: ${name}`);
  console.log(`B3-OUTLINES self-test: ${r.filter(([, ok]) => ok).length}/${r.length} passed`);
  process.exit(r.every(([, ok]) => ok) ? 0 : 1);
}

module.exports = { B3, B3_SQL, b3Problems, describe, sameWhole, selfTest, selfTestOk };
