/**
 * ONBOARD-1 (#120 as amended 19 Dec 2026: D3, D5, Q1–Q3) — the username cases BOTH copies of the rules must answer the
 * same way: lib/profile/username.ts (offline gate ONBOARD-1) and fn_username_rule_check (DB gate ONBOARD-1-LIVE).
 * Each entry: [name, expected]. Owner-named cases are marked.
 */
'use strict';

const OK = 'OK';
const NO = 'NOT_ALLOWED';
const BAD = 'INVALID_FORMAT';

const CASES = [
  // Q1 (owner): real names that must pass
  ['navya', OK], ['navyashree', OK], ['veerendra', OK], ['veeru', OK], ['veera', OK], ['sbisht', OK], ['rrbhatia', OK],
  // D5 (owner): innocent names
  ['nitansh', OK], ['anshul', OK],
  // more real names and words that contain a blocked word
  ['armaan', OK], ['harshit', OK], ['harshita', OK], ['ishita', OK], ['akshita', OK], ['kshitij', OK], ['sheetal', OK], ['shital', OK],
  ['randive', OK], ['pornima', OK], ['grapes', OK], ['claude', OK], ['chodankar', OK], ['rahul_ssc', OK], ['priya_2027', OK],
  // Q2 (owner): the allow-list
  ['badminton_fan', OK], ['badminton', OK], ['badminton_admin', NO],
  // Q3 (owner): the animals stay; "cock" / "butt" only as whole words
  ['peacock', OK], ['butterfly', OK], ['peacock_1234', OK], ['butterfly_0042', OK], ['cock', NO], ['big_cock', NO], ['butt_99', NO], ['c0ck_12', NO],
  // Q1 (owner): blocked examples
  ['veer_official', NO], ['navy_officer', NO], ['ssc_topper', NO], ['upsc2027', NO], ['nta_help', NO],
  // D5: 5+ letters anywhere, shorter at the start; look-alikes
  ['the_admin', NO], ['sarkari_job', NO], ['police_bharti', NO], ['govt_exam', NO], ['staffy', NO], ['x_courage', NO], ['adm1n', NO],
  ['supp0rt_team', NO], ['s5c_topper', NO], ['55c_topper', BAD], ['veer', NO], ['army', NO], ['rbi_1', NO], ['railways', NO], ['my_airforce', NO],
  // reserved (exact)
  ['admin', NO], ['support', NO], ['courage_library', NO], ['courage', NO], ['dashboard', NO], ['aspirant', NO], ['mod', NO],
  // abuse (anywhere / whole word)
  ['shit', NO], ['sh1t_x', NO], ['bullshit', NO], ['fuck_you', NO], ['bhenchod', NO], ['lauda_x', NO], ['mc_rahul', NO], ['randi', NO],
  // contact details
  ['rahul_9876543', NO], ['a12_345_678', NO], ['rahul_gmail', NO], ['http_rahul', NO], ['rahul_123456', NO], ['rahul_12345', OK],
  // format (D3: "_" only; no "." any more)
  ['rahul.k', BAD], ['ab', BAD], ['1rahul', BAD], ['rahul__k', BAD], ['rahul_', BAD], ['Rahul_K', OK], ['a_very_long_name_123456', BAD],
  ['eagle_4821', OK], ['aspirant_123456', NO],
];

const ANIMALS = ['lion', 'eagle', 'elephant', 'owl', 'peacock', 'horse', 'rhino', 'dolphin', 'fox', 'butterfly'];

/**
 * The username_blocklist as it stands after migration 177, replayed from the SQL files (seeds of 096 + 134, then the
 * UPDATE … SET kind and INSERT … ON CONFLICT DO UPDATE statements of 177) → { term: kind }. Used by F8 PF-02 and
 * ONBOARD-1 to prove the database list equals lib/profile/username.ts.
 */
function blocklistAfter177(read) {
  const terms = new Map();
  const strip = (sql) => sql.replace(/--.*$/gm, "");
  for (const file of ["supabase/migrations/20261025000096_f8_profile_username.sql", "supabase/migrations/20261102000134_username_1.sql"]) {
    for (const m of strip(read(file)).matchAll(/\('([a-z_]+)', '(RESERVED|PROFANITY)'\)/g)) terms.set(m[1], m[2]);
  }
  const sql = strip(read("supabase/migrations/20261219000177_onboard_1.sql"));
  const stmts = sql.split(";").map((x) => x.trim()).filter((x) => /^(UPDATE|INSERT INTO) public\.username_blocklist/.test(x));
  for (const st of stmts) {
    if (st.startsWith("UPDATE")) {
      const m = st.match(/SET kind = '([A-Z_]+)'\s+WHERE kind = '([A-Z_]+)' AND term IN \(([^)]*)\)/);
      if (!m) throw new Error("unparsed blocklist UPDATE: " + st.slice(0, 80));
      for (const t of m[3].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1))) if (terms.get(t) === m[2]) terms.set(t, m[1]);
    } else {
      if (!/ON CONFLICT \(term\) DO UPDATE SET kind = EXCLUDED\.kind$/.test(st)) throw new Error("blocklist INSERT without the upsert: " + st.slice(0, 80));
      for (const m of st.matchAll(/\('([a-z_]+)', '([A-Z_]+)'\)/g)) terms.set(m[1], m[2]);
    }
  }
  return terms;
}

module.exports = { CASES, ANIMALS, OK, NO, BAD, blocklistAfter177 };
