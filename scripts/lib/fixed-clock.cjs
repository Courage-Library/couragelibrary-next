'use strict';
/**
 * FIXED-CLOCK preload (CI-HYGIENE-2, owner 1 Jan 2027; backlog DATE-BOUNDARY-GATES) — test tooling only, never app code.
 *   node -r ./scripts/lib/fixed-clock.cjs <gate>     with CL_FIXED_NOW=<ISO instant ending in Z>, e.g. 2027-01-31T18:31:00Z
 * In THAT process only, Date.now(), new Date() and Date() start at CL_FIXED_NOW and then run on at real speed (so
 * timeouts and elapsed-time checks still work). Dates built from a value (new Date(ms), Date.parse, Date.UTC) are
 * untouched. Without CL_FIXED_NOW nothing changes. A value that is not an ISO instant ending in Z refuses (exit 2).
 * It writes one line to stderr — `FIXED-CLOCK <ISO>` — so a runner can prove the clock was really fixed.
 * Gate: scripts/test_date_boundary.cjs (DATE-BOUNDARY).
 */
const raw = process.env.CL_FIXED_NOW;
if (raw !== undefined && raw !== '') {
  const parsed = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(raw) ? Date.parse(raw) : NaN;
  // a real calendar instant only: 2027-02-30 would roll over to March, so the parsed value must read back the same
  const fixed = Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 16) === raw.slice(0, 16) ? parsed : NaN;
  if (!Number.isFinite(fixed)) {
    process.stderr.write('FIXED-CLOCK REFUSED: CL_FIXED_NOW must be an ISO instant ending in Z (e.g. 2027-01-31T18:31:00Z)\n');
    process.exit(2);
  }
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  const offset = fixed - realNow();
  const now = () => realNow() + offset;
  global.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      return args.length === 0 ? Reflect.construct(target, [now()], newTarget) : Reflect.construct(target, args, newTarget);
    },
    apply() {
      return new RealDate(now()).toString();
    },
    get(target, prop, receiver) {
      if (prop === 'now') return now;
      return Reflect.get(target, prop, receiver);
    },
  });
  process.stderr.write(`FIXED-CLOCK ${new RealDate(fixed).toISOString()}\n`);
}
