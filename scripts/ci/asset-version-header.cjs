/**
 * RELEASE-1 (owner, 2026-12-07): static assets are served by Cloudflare BEFORE the Worker runs, so worker.ts cannot add
 * `x-cl-version` to them. This writes (or appends) a `_headers` rule to the OpenNext assets directory at deploy time:
 *     /*
 *       x-cl-version: <short sha>
 * so every static response of that Worker VERSION carries the same header as its dynamic responses. The staged smoke
 * asserts the header on every request (DEPLOY-GATE-1 G-15). Only the 7-character sha (public: /api/health shows it).
 * Usage: node scripts/ci/asset-version-header.cjs <40-hex sha> [assetsDir=.open-next/assets]   | --self-test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const RULE_MARK = '# RELEASE-1 x-cl-version';

function rule(sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new Error('needs a 40-hex commit sha');
  return `${RULE_MARK}\n/*\n  x-cl-version: ${sha.slice(0, 7)}\n`;
}

function write(sha, dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('the assets directory does not exist (build first)');
  const file = path.join(dir, '_headers');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (before.includes(RULE_MARK)) throw new Error('_headers already has an x-cl-version rule (run once per build)');
  fs.writeFileSync(file, (before && !before.endsWith('\n') ? before + '\n' : before) + rule(sha));
  return file;
}

function selfTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avh-'));
  try {
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    fs.writeFileSync(path.join(dir, '_headers'), '/_next/static/*\n  Cache-Control: public, max-age=31536000, immutable');
    write(sha, dir);
    const t = fs.readFileSync(path.join(dir, '_headers'), 'utf8');
    const kept = t.startsWith('/_next/static/*\n  Cache-Control: public, max-age=31536000, immutable\n');
    const added = /\n\/\*\n {2}x-cl-version: abcdef0\n$/.test(t);
    let twice = false;
    try { write(sha, dir); } catch { twice = true; }
    let bad = false;
    try { rule('abc1234'); } catch { bad = true; }
    return kept && added && twice && bad;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv[2] === '--self-test') {
    const ok = selfTest();
    console.log(`${ok ? 'PASS' : 'FAIL'}  asset-version-header self-test (append keeps existing rules; once per build; 40-hex only)`);
    process.exit(ok ? 0 : 1);
  }
  try {
    const f = write(process.argv[2], process.argv[3] || path.join('.open-next', 'assets'));
    console.log(`PASS  x-cl-version rule written to ${path.basename(path.dirname(f))}/_headers (${String(process.argv[2]).slice(0, 7)})`);
  } catch (e) {
    console.log(`FAIL  asset-version-header: ${e.message}`);
    process.exit(1);
  }
}
module.exports = { rule, write, selfTest, RULE_MARK };
