/**
 * OPS-LEAN-1 C2 (owner, 2026-12-08): presence check of the Google sign-in config in the /auth/login page data.
 * The login form receives `google` as a server prop (lib/auth/google-config.ts): null when Google sign-in is off or the
 * client id is malformed, an object { clientId, nonceHash } when it renders. PRESENCE ONLY: the client id / nonce hash
 * are never read out or printed.
 *
 * SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15) — root-cause fix of the two GOOGLE-CONFIG flakes (deploys 49297772505,
 * 49496216534): the check now reads what the BROWSER reads. Next.js inlines the RSC payload as many
 * `self.__next_f.push([1,"…"])` scripts — one per Flight chunk (next/dist/server/app-render/use-flight-response.js) —
 * and React cuts those chunks at 2048-byte buffer edges, mid-row (react-server-dom-webpack server, writeChunkAndReturn).
 * The browser joins every chunk into ONE stream before parsing (next/dist/client/app-index.js nextServerDataCallback),
 * so a cut inside `"google":{` costs a student nothing, but a regex over the raw HTML saw neither an object nor a null
 * there. The counts now come from the JOINED stream; strictness is unchanged (≥ 1 non-null config, no null one).
 * A page with no Flight data, or a chunk that cannot be decoded, is NOT present (fail closed).
 */

const GOOGLE_RX = /\\?"google\\?"\s*:\s*(null|\{)/g;
// one inline Flight script: self.__next_f.push(<htmlEscapeJsonString(JSON.stringify([type, data]))>)</script> — "<" is
// escaped inside the JSON (\u003c), so the first "])</script>" ends the segment. The bootstrap
// "(self.__next_f=self.__next_f||[]).push([0])" does not match (its receiver is not "self.__next_f.push(").
const SEGMENT_RX = /self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g;

/** Pure: { objects, nulls } of the google prop in a text. */
function countGoogle(text) {
  let objects = 0;
  let nulls = 0;
  for (const m of String(text || '').matchAll(GOOGLE_RX)) {
    if (m[1] === 'null') nulls++;
    else objects++;
  }
  return { objects, nulls };
}

/**
 * Pure: the RSC stream exactly as the browser rebuilds it — every [1, text] and [3, base64] segment in document order,
 * as bytes, decoded once. { text, segments, bad }: segments = Flight data segments joined; bad = segments that did not
 * parse / decode (any → the caller fails closed).
 */
function joinedFlight(html) {
  const parts = [];
  let segments = 0;
  let bad = 0;
  for (const m of String(html || '').matchAll(SEGMENT_RX)) {
    let seg;
    try {
      seg = JSON.parse(m[1]);
    } catch {
      bad++;
      continue;
    }
    if (!Array.isArray(seg)) { bad++; continue; }
    if (seg[0] === 1 && typeof seg[1] === 'string') { parts.push(Buffer.from(seg[1], 'utf8')); segments++; }
    else if (seg[0] === 3 && typeof seg[1] === 'string') { parts.push(Buffer.from(seg[1], 'base64')); segments++; }
    else if (seg[0] !== 0 && seg[0] !== 2) bad++; // 0 = bootstrap, 2 = form state: not Flight data
  }
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts));
  } catch {
    bad++;
  }
  return { text, segments, bad };
}

/**
 * Pure: { present, objects, nulls, rawObjects, rawNulls, segments, bad }.
 *   objects / nulls       — in the JOINED Flight stream (what decides)
 *   rawObjects / rawNulls — in the raw HTML (diagnostics only: raw 0/0 with joined 1/0 = a chunk cut through the prop)
 *   present = no bad segment, ≥ 1 non-null config and no null one — the same rule as before, on the joined stream.
 */
function googleConfigPresent(html) {
  const j = joinedFlight(html);
  const joined = countGoogle(j.text);
  const raw = countGoogle(html);
  return {
    present: j.bad === 0 && joined.objects >= 1 && joined.nulls === 0,
    objects: joined.objects,
    nulls: joined.nulls,
    rawObjects: raw.objects,
    rawNulls: raw.nulls,
    segments: j.segments,
    bad: j.bad,
  };
}

/** two response headers → one fixed token (never the headers' text) */
function cacheToken(headers) {
  const get = (n) => String((headers && typeof headers.get === 'function' ? headers.get(n) : '') || '').toLowerCase();
  const cc = get('cache-control');
  const cls = !cc ? 'none' : cc.includes('no-store') ? 'no-store' : /public|s-maxage/.test(cc) ? 'public' : cc.includes('private') ? 'private' : 'other';
  const cdn = get('cf-cache-status');
  const cdnTok = ['hit', 'miss', 'expired', 'stale', 'bypass', 'dynamic', 'revalidated', 'updating'].includes(cdn) ? cdn : cdn ? 'other' : 'none';
  return `${cls}.cdn-${cdnTok}`;
}

/**
 * Pure: the ONE diagnostic line printed on a GOOGLE-CONFIG failure, in run-quiet's R6-DIAG-1 format (echoed in the CI
 * log for a failing gate only). Counts, a status number, a 7-hex served version and fixed tokens — NEVER the client id,
 * the nonce hash, a header's text or any other value. `g` may be null (non-200: nothing parsed).
 */
function googleDiagLine({ phase, status, headers, g }) {
  const r = g || { objects: 0, nulls: 0, rawObjects: 0, rawNulls: 0, segments: 0, bad: 0 };
  const n = (x) => (Number.isInteger(x) && x >= 0 && x < 1e6 ? x : 0);
  const ph = ['staged', 'production', 'local'].includes(phase) ? phase : 'other';
  const st = Number.isInteger(status) && status >= 0 && status < 1000 ? status : 0;
  const v = String((headers && typeof headers.get === 'function' ? headers.get('x-cl-version') : '') || '').toLowerCase();
  const ver = /^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : 'none';
  return `DIAG GOOGLE-CONFIG phase=${ph} status=${st} version=${ver} cache=${cacheToken(headers)} objects=${n(r.objects)} nulls=${n(r.nulls)} raw=${n(r.rawObjects)}/${n(r.rawNulls)} segments=${n(r.segments)}/${n(r.bad)}`;
}

/** a Next-style inline Flight script, for the self-tests (synthetic data only) */
function pushScript(type, data) {
  const json = JSON.stringify([type, data]).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `<script>self.__next_f.push(${json})</script>`;
}
const BOOT = '<script>(self.__next_f=self.__next_f||[]).push([0])</script>';
const ROW = '7:["$","$L8",null,{"google":{"clientId":"000-synthetic.apps.googleusercontent.com","nonceHash":"' + 'a'.repeat(64) + '"},"captcha":null,"signupOpen":true}]\n';

function selfTest() {
  const cases = [
    [BOOT + pushScript(1, ROW), true],
    [BOOT + pushScript(1, '7:["$","$L8",null,{"google":null,"captcha":{}}]\n'), false], // the production state on 2026-12-08
    [BOOT + pushScript(1, ROW) + pushScript(1, '9:{"google":null}\n'), false], // mixed: a null config anywhere fails
    [BOOT + pushScript(1, '7:{"captcha":null}\n') + '<p>"google":{"clientId":"x"}</p>', false], // an object outside the Flight data does not count
    ['<a href="https://accounts.google.com">google</a>', false], // the word alone is not the config
    ['<script>{"google":{"clientId":"x","nonceHash":"y"}}</script>', false], // no Flight data → not what the browser gets
    [BOOT + pushScript(1, ROW.slice(0, 40)) + '<script>self.__next_f.push([1,"broken)</script>' + pushScript(1, ROW.slice(40)), false], // undecodable segment → fail closed
    ['', false],
  ];
  // SMOKE-GOOGLE-CONFIG-1: the config split across two chunks at EVERY byte is still found (the flake's cause)
  for (let cut = 1; cut < ROW.length; cut++) cases.push([BOOT + pushScript(1, ROW.slice(0, cut)) + pushScript(1, ROW.slice(cut)), true]);
  // …and so is a binary (base64, type 3) chunk carrying part of it
  cases.push([BOOT + pushScript(1, ROW.slice(0, 30)) + pushScript(3, Buffer.from(ROW.slice(30), 'utf8').toString('base64')), true]);
  let ok = true;
  cases.forEach(([html, want], i) => {
    const got = googleConfigPresent(html).present;
    if (got !== want) { ok = false; console.log(`google-config self-test FAIL: case ${i} want ${want} got ${got}`); }
  });
  return { ok, n: cases.length };
}

module.exports = { googleConfigPresent, joinedFlight, countGoogle, googleDiagLine, cacheToken, pushScript, selfTest, SYNTHETIC_ROW: ROW, BOOTSTRAP: BOOT };
