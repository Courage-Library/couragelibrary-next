/**
 * OPS-LEAN-1 C2 (owner, 2026-12-08): presence check of the Google sign-in config in the /auth/login page data.
 * The login form receives `google` as a server prop (lib/auth/google-config.ts): null when Google sign-in is off or the
 * client id is malformed, an object { clientId, nonceHash } when it renders. In the HTML it sits in the RSC payload,
 * JSON-escaped (\"google\":{…}) or plain ("google":{…}). PRESENCE ONLY: the client id / nonce hash are never read out
 * or printed.
 */

/** Pure: { present, objects, nulls } — present = ≥ 1 non-null google config and no null one. */
function googleConfigPresent(html) {
  const t = String(html || '');
  let objects = 0;
  let nulls = 0;
  for (const m of t.matchAll(/\\?"google\\?"\s*:\s*(null|\{)/g)) {
    if (m[1] === 'null') nulls++;
    else objects++;
  }
  return { present: objects >= 1 && nulls === 0, objects, nulls };
}

function selfTest() {
  const cases = [
    ['self.__next_f.push([1,"{\\"google\\":{\\"clientId\\":\\"x.apps.googleusercontent.com\\",\\"nonceHash\\":\\"ab\\"},\\"captcha\\":null}"])', true],
    ['<script>{"google":{"clientId":"x","nonceHash":"y"}}</script>', true],
    ['self.__next_f.push([1,"{\\"google\\":null,\\"captcha\\":{}}"])', false], // the production state on 2026-12-08
    ['{"google":{"a":1}} … {"google":null}', false], // mixed: a null config anywhere fails
    ['<a href="https://accounts.google.com">google</a>', false], // the word alone is not the config
    ['', false],
  ];
  let ok = true;
  for (const [html, want] of cases) {
    const got = googleConfigPresent(html).present;
    if (got !== want) { ok = false; console.log(`google-config self-test FAIL: case ${cases.findIndex((c) => c[0] === html)} want ${want} got ${got}`); }
  }
  return { ok, n: cases.length };
}

module.exports = { googleConfigPresent, selfTest };
