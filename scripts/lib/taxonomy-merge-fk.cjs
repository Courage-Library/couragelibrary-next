/**
 * TAXONOMY-MERGE-FK-CLASSIFIED (migration 165; owner forward fix 2026-12-09, incident TAXONOMY-MERGE-164) — shared, pure
 * helpers for the offline gate (scripts/test_taxonomy_merge_fk.cjs) and the live gate
 * (scripts/live/test_taxonomy_merge_fk_live.cjs). No database, no network. Lives outside scripts/live so the LIVE-WRITE-SCOPE
 * scanner never scans it.
 *   migrationFks(files)    every <table>.<first FK column> that a migration gives a foreign key to
 *                          public.canonical_taxonomy_nodes (inline column REFERENCES, ADD COLUMN … REFERENCES, table-level and
 *                          ADD CONSTRAINT … FOREIGN KEY (…) REFERENCES), minus tables a LATER migration moved out of public
 *                          (ALTER TABLE … SET SCHEMA): the merge only sees the public schema
 *   classification(def)    the UPDATE / SKIP keys of fn_taxonomy_merge_nodes, parsed from its definition text (the
 *                          migration's CREATE block or pg_get_functiondef) — comments ignored; problems when a list is
 *                          missing, a key is malformed, listed twice or in both lists
 *   failClosedProblems(def) the fail-closed refusal: the catalogue loop that RAISEs "… is not classified UPDATE/SKIP …" for a
 *                          column in neither list runs BEFORE the first lock / write of the merge, and step 5 skips SKIP
 *                          columns and refuses unclassified ones; the old implicit NOT IN list is gone
 *   unclassified(keys, c)  the keys in neither list
 */
'use strict';

const NOT_CLASSIFIED = 'is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes';
const KEY_RX = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;
const stripComments = (s) => s.replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));

/** [{ name, text }] (sorted by name) → [{ file, key }] */
function migrationFks(files) {
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const found = [];
  const moved = new Map(); // table → index of the file that moved it out of public
  sorted.forEach(({ name, text }, idx) => {
    const t = stripComments(text.replace(/\r\n/g, '\n'));
    for (const m of t.matchAll(/ALTER TABLE\s+(?:IF EXISTS\s+)?(?:ONLY\s+)?public\."?(\w+)"?\s+SET SCHEMA\s+"?(\w+)"?/gi)) {
      if (m[2].toLowerCase() !== 'public') moved.set(m[1].toLowerCase(), idx);
    }
    const re = /REFERENCES\s+public\."?canonical_taxonomy_nodes"?\s*\(/gi;
    let m;
    while ((m = re.exec(t))) {
      const before = t.slice(0, m.index);
      const starts = [...before.matchAll(/(CREATE TABLE(?:\s+IF NOT EXISTS)?|ALTER TABLE(?:\s+IF EXISTS)?(?:\s+ONLY)?)\s+(?:public\.)?"?(\w+)"?/gi)];
      const s = starts[starts.length - 1];
      const tail = s ? before.slice(s.index) : '';
      let col = null;
      if (s && !tail.includes(';')) {
        col = (tail.match(/FOREIGN KEY\s*\(\s*"?(\w+)"?[^)]*\)\s*$/i) || [])[1] || (tail.match(/"?(\w+)"?\s+uuid\b[^,(]*$/i) || [])[1] || null;
      }
      found.push({ file: name, idx, key: s && col ? `${s[2].toLowerCase()}.${col.toLowerCase()}` : null, at: t.slice(m.index, m.index + 60) });
    }
  });
  return found
    .filter((f) => f.key === null || !(moved.has(f.key.split('.')[0]) && moved.get(f.key.split('.')[0]) >= f.idx))
    .map(({ file, key, at }) => ({ file, key, at }));
}

/** the quoted keys of one `<name> CONSTANT text[] := ARRAY[ … ];` declaration (null when absent) */
function listOf(code, name) {
  const i = code.indexOf(`${name} CONSTANT text[] := ARRAY[`);
  if (i < 0) return null;
  const j = code.indexOf('];', i);
  if (j < 0) return null;
  const body = code.slice(code.indexOf('ARRAY[', i) + 'ARRAY['.length, j);
  const items = body.split(',').map((x) => x.trim()).filter(Boolean);
  return items.map((x) => { const m = x.match(/^'([^']*)'$/); return m ? m[1] : `<malformed ${x.slice(0, 40)}>`; });
}

/** def text → { update: string[], skip: string[], problems: string[] } */
function classification(def) {
  const code = stripComments(String(def || '').replace(/\r\n/g, '\n'));
  const update = listOf(code, 'v_fk_update');
  const skip = listOf(code, 'v_fk_skip');
  const problems = [];
  if (!update) problems.push('the UPDATE list (v_fk_update CONSTANT text[] := ARRAY[ … ];) is missing');
  if (!skip) problems.push('the SKIP list (v_fk_skip CONSTANT text[] := ARRAY[ … ];) is missing');
  const all = [...(update || []), ...(skip || [])];
  for (const k of all) if (!KEY_RX.test(k)) problems.push(`malformed key ${k}`);
  const dup = all.filter((k, i) => all.indexOf(k) !== i);
  if (dup.length) problems.push(`listed twice / in both lists: ${[...new Set(dup)].join(', ')}`);
  return { update: update || [], skip: skip || [], problems };
}

function unclassified(keys, c) {
  const known = new Set([...c.update, ...c.skip]);
  return [...new Set(keys)].filter((k) => !known.has(k)).sort();
}

/** def text → problems ([] = fail closed as specified) */
function failClosedProblems(def) {
  const code = stripComments(String(def || '').replace(/\r\n/g, '\n'));
  const p = [];
  const body = code.slice(Math.max(0, code.indexOf('AS $function$'))); // the DECLARE section holds no lock / write
  const raiseRx = /RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE\/SKIP in fn_taxonomy_merge_nodes', v_ref\.fk_key;/g;
  const raises = [...body.matchAll(raiseRx)].map((m) => m.index);
  const pre = body.match(/FOR v_ref IN\n\s+SELECT cl\.relname::text \|\| '\.' \|\| a\.attname::text AS fk_key\n[\s\S]*?WHERE c\.contype = 'f' AND c\.confrelid = 'public\.canonical_taxonomy_nodes'::regclass\n\s+AND cl\.relnamespace = 'public'::regnamespace\n\s+ORDER BY 1\n\s+LOOP\n\s+IF NOT \(v_ref\.fk_key = ANY \(v_fk_update\) OR v_ref\.fk_key = ANY \(v_fk_skip\)\) THEN\n\s+RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE\/SKIP in fn_taxonomy_merge_nodes', v_ref\.fk_key;\n\s+END IF;\n\s+END LOOP;/);
  const firstWrite = (() => {
    const xs = [/\bFOR UPDATE\b/, /\bUPDATE\s+public\./, /\bINSERT\s+INTO\b/, /\bDELETE\s+FROM\b/, /\bPERFORM\s+public\.fn_taxonomy_outline_set\b/, /\bPERFORM\s+public\.fn_taxonomy_audit\b/, /\bEXECUTE\s+format\b/, /fn_syllabus__repointed_draft\(/]
      .map((rx) => { const m = body.match(rx); return m ? m.index : Infinity; });
    return Math.min(...xs);
  })();
  if (!pre) p.push('the fail-closed catalogue loop (every FK classified, else RAISE … not classified UPDATE/SKIP …) is missing');
  else if (!(pre.index < firstWrite)) p.push('the fail-closed loop does not run before the first lock / write');
  if (raises.length < 1) p.push(`the refusal "${NOT_CLASSIFIED}" is missing`);
  const step5 = body.indexOf('-- 5.') >= 0 ? body.slice(body.indexOf('-- 5.')) : body;
  if (!/LOOP\n\s+CONTINUE WHEN v_ref\.fk_key = ANY \(v_fk_skip\);\n\s+IF NOT \(v_ref\.fk_key = ANY \(v_fk_update\)\) THEN\n\s+RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE\/SKIP in fn_taxonomy_merge_nodes', v_ref\.fk_key;\n\s+END IF;\n\s+BEGIN\n/.test(step5)) {
    p.push('step 5 does not skip SKIP columns and refuse unclassified ones before its UPDATE');
  }
  if (/c\.conrelid NOT IN \(/.test(body)) p.push('the implicit NOT IN exclusion list is still there');
  return p;
}

module.exports = { NOT_CLASSIFIED, migrationFks, classification, unclassified, failClosedProblems, stripComments };
