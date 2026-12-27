import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatDateShort } from "@/lib/format";
import { REATTEMPT_COPY, SEE_PRO, lockCopy, needsPro, type RefusalCode } from "@/lib/mocks/rules";

/**
 * MOCK-RULES 2a (approved mockup 127) — the plain lock box of a refused start ("what Free includes, what is used"),
 * with "See Pro →" only once payments are open, and the practice re-attempt control. Server-rendered, no client code.
 */
export function MockLockBox({
  code,
  paymentsOpen,
  seriesCount,
  taken,
  className,
}: {
  code: RefusalCode;
  paymentsOpen: boolean;
  seriesCount?: number | null;
  taken?: string | null;
  className?: string;
}) {
  const copy = lockCopy(code, { seriesCount, taken });
  if (!copy) return null;
  return (
    <div className={cn("flex flex-col gap-2", className)} data-mock-lock={code}>
      <div className="rounded-control border border-cl-line bg-cl-cloud px-3.5 py-3">
        <p className="text-body-sm font-semibold text-cl-charcoal">{copy.title}</p>
        <p className="text-body-sm text-cl-slate">{copy.detail}</p>
      </div>
      {paymentsOpen && needsPro(code) ? (
        <Link href={SEE_PRO.href} className="focus-ring inline-flex min-h-11 items-center self-start font-semibold text-cl-blue-text" data-see-pro="">
          {SEE_PRO.label}
        </Link>
      ) : null}
    </div>
  );
}

/** "Re-attempt (practice, not ranked)" + its note (the decision was PRACTICE) */
export function ReattemptControl({ href, className }: { href: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)} data-reattempt="">
      <ButtonLink href={href} variant="secondary" size="md" prefetch={false} className="self-start">
        {REATTEMPT_COPY.button}
      </ButtonLink>
      <p className="text-caption text-cl-slate">{REATTEMPT_COPY.note}</p>
    </div>
  );
}

export type MyAttempt = { id: string; at: string; practice: boolean; score: number | null };

/**
 * The result page's 2a card (mockup tab 2): the re-attempt control (PRACTICE) or the plain Pro note, and "Your attempts"
 * — the ranked one (the student's first non-practice submitted attempt, the ranking rule) tagged Ranked, every other one
 * Practice.
 */
export function MockAttemptsPanel({
  attempts,
  currentId,
  reattemptHref,
  lock,
  paymentsOpen,
}: {
  attempts: MyAttempt[];
  currentId: string;
  reattemptHref: string | null;
  lock: RefusalCode | null;
  paymentsOpen: boolean;
}) {
  const rankedId = attempts.find((a) => !a.practice)?.id ?? null;
  const fmtScore = (n: number | null) => (n === null ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
  return (
    <section aria-labelledby="attempts-title" className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-card border border-cl-line bg-white p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]" data-result-section="attempts">
      <div className="flex min-w-0 flex-col gap-2">
        {reattemptHref ? <ReattemptControl href={reattemptHref} /> : lock ? <MockLockBox code={lock} paymentsOpen={paymentsOpen} /> : null}
      </div>
      <div className="flex min-w-0 flex-col">
        <h2 id="attempts-title" className="font-heading text-body font-semibold text-cl-charcoal">
          {REATTEMPT_COPY.listTitle}
        </h2>
        <ol className="flex flex-col">
          {attempts.map((a, i) => {
            const ranked = a.id === rankedId;
            return (
              <li key={a.id} className="flex items-center justify-between gap-3 border-b border-cl-line py-2.5 last:border-b-0" data-attempt-row={ranked ? "ranked" : "practice"} aria-current={a.id === currentId ? "true" : undefined}>
                <div className="min-w-0">
                  <p className="text-body-sm font-semibold text-cl-charcoal">
                    {i + 1} · {formatDateShort(a.at)}
                  </p>
                  <p className="text-caption text-cl-slate">
                    {fmtScore(a.score)}
                    {ranked ? "" : ` · ${REATTEMPT_COPY.notRanked}`}
                  </p>
                </div>
                <Badge tone={ranked ? "success" : "neutral"}>{ranked ? REATTEMPT_COPY.ranked : REATTEMPT_COPY.practice}</Badge>
              </li>
            );
          })}
        </ol>
        <p className="mt-1 text-caption text-cl-slate">{REATTEMPT_COPY.listNote}</p>
      </div>
    </section>
  );
}
