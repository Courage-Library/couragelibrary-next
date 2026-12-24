/**
 * W-1 code-only search (owner 23 Dec 2026, "W-1 ignores SQL comments only"): RBAC-SWITCH-LIVE W-1 asks whether any
 * function still USES the old role checks (app_metadata / fn_jwt_is_*). A word inside a SQL comment is not a use, so the
 * search runs on the function with its comments removed — and on nothing else removed: string literals ('…', E'…',
 * "…" identifiers, $tag$…$tag$ strings) are kept whole, so a use inside a string still counts, and a '--' or '/*' inside
 * a string never starts a comment.
 *   codeOnly(src)              src without -- line comments and (nested) block comments; newlines kept
 *   oldRoleUse(def, src)       true when the function (pg_get_functiondef = def, its body prosrc = src) uses the old checks
 *                              in code; the body inside def is replaced by codeOnly(body); if the body cannot be found
 *                              in def, the whole def is searched (strict)
 *   CONTROLS / selfTest()      the owner's required cases: each FAIL case must be found, the PASS case must not
 * Pure (no database). Run alone: node scripts/live/_sql-code-only.cjs (prints the controls).
 */
'use strict';

const OLD_ROLE = /(fn_jwt_is_|app_metadata)/;

function codeOnly(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const nx = src[i + 1];
    if (ch === '-' && nx === '-') { // line comment → up to (not including) the newline
      while (i < n && src[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (ch === '/' && nx === '*') { // block comment, nested as in PostgreSQL
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; } else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; } else { if (src[i] === '\n') out += '\n'; i++; }
      }
      out += ' ';
      continue;
    }
    if (ch === "'") { // '…' with '' escapes; E'…' also with backslash escapes
      const esc = /[eE]/.test(src[i - 1] || '') && !/[A-Za-z0-9_$]/.test(src[i - 2] || '');
      let j = i + 1;
      while (j < n) {
        if (esc && src[j] === '\\') { j += 2; continue; }
        if (src[j] === "'") { if (src[j + 1] === "'") { j += 2; continue; } break; }
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '"') { // quoted identifier, "" escapes
      let j = i + 1;
      while (j < n) { if (src[j] === '"') { if (src[j + 1] === '"') { j += 2; continue; } break; } j++; }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '$' && !/[A-Za-z0-9_]/.test(src[i - 1] || '')) { // $tag$…$tag$ (not a $1 parameter)
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(src.slice(i));
      if (m) {
        const end = src.indexOf(m[0], i + m[0].length);
        const stop = end < 0 ? n : end + m[0].length;
        out += src.slice(i, stop);
        i = stop;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function oldRoleUse(def, src) {
  const d = String(def || '');
  const s = String(src || '');
  const k = s ? d.indexOf(s) : -1;
  const text = k < 0 ? d : d.slice(0, k) + codeOnly(s) + d.slice(k + s.length);
  return OLD_ROLE.test(text);
}

// the owner's list (23 Dec 2026): every FAIL case must be found by the search, the PASS case must not
const CONTROLS = Object.freeze([
  { name: 'real app_metadata use in code', expect: 'FAIL', src: `BEGIN\n  SELECT (v.app_metadata ->> 'role') INTO r FROM jwt v;\n  RETURN r = 'admin';\nEND` },
  { name: 'use on the line after a -- comment', expect: 'FAIL', src: `BEGIN\n  -- harmless note\n  SELECT v.app_metadata INTO r FROM jwt v;\n  RETURN true;\nEND` },
  { name: "use inside a string literal ('…app_metadata…')", expect: 'FAIL', src: `BEGIN\n  RETURN (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin';\nEND` },
  { name: "a '--' inside a string followed by real use", expect: 'FAIL', src: `BEGIN\n  RETURN '--' || (v.app_metadata ->> 'role');\nEND` },
  { name: 'use after a /* */ block', expect: 'FAIL', src: `BEGIN\n  /* a block\n     comment /* nested */ still comment */ SELECT v.app_metadata INTO r FROM jwt v;\n  RETURN true;\nEND` },
  { name: 'fn_jwt_is_* in code', expect: 'FAIL', src: `BEGIN\n  RETURN public.fn_jwt_is_admin_or_staff();\nEND` },
  { name: "an E'…' string with \\' and '--' followed by real use", expect: 'FAIL', src: `BEGIN\n  RETURN E'it\\'s -- ' || v.app_metadata;\nEND` },
  { name: 'the word only inside comments', expect: 'PASS', src: `BEGIN\n  -- the server-written flag the middleware reads (users cannot write app_metadata)\n  /* nor fn_jwt_is_admin */\n  RETURN true;\nEND` },
]);

function selfTest() {
  const wrong = [];
  for (const c of CONTROLS) {
    const def = `CREATE OR REPLACE FUNCTION public.w1_control()\n RETURNS boolean\n LANGUAGE plpgsql\nAS $function$${c.src}$function$\n`;
    const got = oldRoleUse(def, c.src) ? 'FAIL' : 'PASS';
    if (got !== c.expect) wrong.push(`${c.name}: ${got}, wanted ${c.expect}`);
  }
  return { total: CONTROLS.length, fail: CONTROLS.filter((c) => c.expect === 'FAIL').length, wrong };
}

module.exports = { OLD_ROLE, codeOnly, oldRoleUse, CONTROLS, selfTest };

if (require.main === module) {
  const r = selfTest();
  console.log(r.wrong.length ? `W-1 controls: WRONG — ${r.wrong.join('; ')}` : `W-1 controls: ${r.fail} FAIL cases found, ${r.total - r.fail} PASS case clean`);
  process.exit(r.wrong.length ? 1 : 0);
}
