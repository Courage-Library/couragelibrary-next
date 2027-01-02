import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import type { TestResultSummary } from "@/services/assessment.service";
import { CandidateSecurityWatermark } from "@/components/assessment/candidate-security-watermark";
import { ResultReview } from "@/components/assessment/result-review";
import { PrimaryButton, SecondaryButton } from "@/components/student/buttons";
import { RewardRow } from "@/components/student/finish-screen";
import { Row, RowCard, RowList, SectionHead } from "@/components/student/row-list";
import { formatDateShort } from "@/lib/format";
import { fmtClock, fmtDelta, fmtNum, fmtPct, fmtScore, fmtShort, nextSteps, scoreDelta, sectionPace, topicStats, uxCounts, weakTopics } from "@/lib/assessment/result-ux";
import { percentileBand } from "@/lib/assessment/rank-band";
import type { ReviewFilter } from "@/lib/assessment/review-filter";
import "@/components/student/student-ui.css";
import r from "./result.module.css";

/**
 * UI-3 (approved mockup tab "Mock result", owner D1–D10, 1 Jan 2027) — THE mock result page, SERVER-rendered; only the
 * answer review below it runs in the browser (components/assessment/result-review.tsx). Result page cap 147,968 B
 * (ROUTE-JS-BUDGET, no raise): no trend chart, jump bar, tiles or step cards — the finish-screen pattern instead:
 *   summary    meta · ONE big number (marks of max) · the change vs the last comparable mock (coral only when up) · the
 *              position as a BAND only (D1: "Top 25%", ≥ 30 real first attempts; never a rank number, never the
 *              percentile number) · right / wrong (with the negative marks lost) / skipped · coins only when the coins
 *              switch is on, as the ledger recorded them with their reasons (D2)
 *   next step  ONE bordered row with the page's one blue button (practice the weakest practicable topic, else learn it,
 *              else revise the Mistake Vault)
 *   by topic   accuracy and, when recorded, time per question; the slowest topic named
 *   by section score · accuracy · pace (only for a mock with more than one section)
 *   review     filters, grid, one question (client)
 *   past       the comparable attempts, folded (a native <details>: no script)
 * Every number is the server-loaded, owner-scoped result (RESULT-SEC-1); derived values are the pure functions of
 * lib/assessment/result-ux.ts. The security watermark stays on the summary.
 */
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

export function ResultView({
  data,
  attempts = null,
  coinsEnabled,
  initialFilter,
  initialQ,
}: {
  data: TestResultSummary;
  /** MOCK-RULES 2a: the server-rendered attempts panel (re-attempt / the plain Pro note) */
  attempts?: ReactNode;
  coinsEnabled: boolean;
  initialFilter: ReviewFilter;
  initialQ: number | null;
}) {
  const { result, test, standing, unrankedPractice, security, sections, reviewQuestions, analysis, rewards } = data;
  const counts = uxCounts(reviewQuestions);
  const group = analysis.trendGroup ?? null;
  const delta = scoreDelta(group);
  const band = percentileBand(standing);
  const weak = weakTopics(reviewQuestions);
  const idealSeconds = test.durationMinutes > 0 && test.totalQuestions > 0 ? Math.round((test.durationMinutes * 60) / test.totalQuestions) : null;
  const steps = nextSteps({ weak, wrongCount: counts.wrong, practiceEnabled: Boolean(analysis.practiceEnabled), practiceTopicIds: new Set(analysis.practiceTopicIds ?? []), examSlug: analysis.examSlug, idealSeconds });
  const step = steps.find((x) => x.kind === "practice") ?? steps[0] ?? null;
  const topics = topicStats(reviewQuestions).sort((a, b) => a.accuracy - b.accuracy || b.wrong - a.wrong || a.topicName.localeCompare(b.topicName));
  const timed = topics.filter((t) => t.avgSeconds !== null);
  const slowest = timed.length > 1 ? timed.reduce((m, t) => ((t.avgSeconds ?? 0) > (m.avgSeconds ?? 0) ? t : m)) : null;
  const pace = sectionPace(sections, { durationMinutes: test.durationMinutes, totalQuestions: test.totalQuestions });
  const past = group && group.points.length > 1 ? [...group.points].reverse() : null;
  const coinReasons = [
    [rewards?.completionCoins, rewards?.completionReason],
    [rewards?.accuracyBonusCoins, rewards?.accuracyReason],
    [rewards?.streakCoins, rewards?.streakReason],
  ]
    .filter(([c, why]) => Number(c) > 0 && typeof why === "string" && why)
    .map(([c, why]) => `${why} ${c}`)
    .join(" · ");

  return (
    <div className={r.page} data-result-ux="v2">
      <div className={r.column}>
        <div>
          <Link href="/mock-tests" prefetch={false} className={r.back}>
            <Icon icon={ArrowLeft} size={16} /> Mock tests
          </Link>
          <h1 className={r.title}>{test.title}</h1>
        </div>

        <section aria-labelledby="summary-title" className={r.card} data-result-section="summary">
          <CandidateSecurityWatermark examTitle={test.title} maskedCandidateId={security.maskedId} attemptIdShort={security.attemptIdShort} timestamp={security.timestamp} isLighter />
          <div className={r.inner}>
            <p className="sui-finish-meta" data-result-meta="">
              {`Submitted ${security.timestamp} · ${test.durationMinutes} min · ${test.totalQuestions} questions · time used ${fmtClock(result.timeSpentSeconds)}`}
            </p>
            <h2 id="summary-title" className="sui-big" data-score="">
              {fmtNum(result.totalScore)}
              <span className="sui-big-label">{`of ${fmtNum(result.maxScore)} marks`}</span>
            </h2>
            <p className={r.sub}>
              {delta && (
                <span data-delta={delta.delta > 0 ? "up" : delta.delta < 0 ? "down" : "same"}>
                  <span className={delta.delta > 0 ? r.up : undefined}>{fmtDelta(delta.delta)}</span>
                  {` ${delta.label} (${fmtNum(delta.previous)})`}
                </span>
              )}
              {band ? (
                <span className={r.band} data-standing="" data-band={band}>
                  {band}
                </span>
              ) : unrankedPractice ? (
                // MOCK-RULES-1 P1 (decision 105): a later attempt is practice — plain text, never a position
                <span data-rank-note="practice">Practice attempt, unranked. Only your first attempt of a mock is ranked.</span>
              ) : (
                <span data-rank-note="">Your position shows once enough students take this mock.</span>
              )}
            </p>
            <dl className={r.split} data-split="">
              <div>
                <dt>right</dt>
                <dd>{result.correctCount}</dd>
              </div>
              <div>
                <dt>{analysis.negativeMarksLost > 0 ? `wrong (${fmtNum(-analysis.negativeMarksLost)})` : "wrong"}</dt>
                <dd>{result.incorrectCount}</dd>
              </div>
              <div>
                <dt>skipped</dt>
                <dd>{result.unansweredCount}</dd>
              </div>
            </dl>
            {coinsEnabled && rewards && rewards.totalCoinsEarned > 0 && (
              <div data-coin-ui="">
                <RewardRow title={`+${rewards.totalCoinsEarned} coins`} reason={coinReasons || null} />
              </div>
            )}
          </div>
        </section>

        {attempts}

        {step && (
          <div data-result-section="next-step" data-step={step.kind}>
            <RowCard title={`Next: ${lowerFirst(step.title.replace(/^Learn: /, "Learn "))}`} meta={step.detail} end={<PrimaryButton href={step.href}>{step.cta}</PrimaryButton>} />
          </div>
        )}

        {topics.length > 0 && (
          <section aria-labelledby="topics-title" className={r.card} data-result-section="topics">
            <SectionHead id="topics-title" title="By topic" />
            <RowList labelledBy="topics-title">
              {topics.map((t) => (
                <li key={t.topicId} className="sui-row" data-topic-row="">
                  <span className={r.topicText}>
                    <span className="sui-row-title">{t.topicName}</span>
                    <span className="sui-row-meta">
                      {`${t.correct} of ${t.attempted} right${t.avgSeconds !== null ? ` · ${fmtShort(t.avgSeconds)} per question` : ""}${slowest && slowest.topicId === t.topicId ? " · slowest" : ""}`}
                    </span>
                    <span className={r.meter} aria-hidden="true">
                      <span style={{ width: `${Math.max(2, t.accuracy)}%` }} />
                    </span>
                  </span>
                </li>
              ))}
            </RowList>
          </section>
        )}

        {sections.length > 1 && (
          <section aria-labelledby="sections-title" className={r.card} data-result-section="sections">
            <SectionHead id="sections-title" title="By section" />
            <RowList labelledBy="sections-title">
              {pace.rows.map((x) => (
                <Row
                  key={x.sectionName}
                  title={x.sectionName}
                  meta={`${fmtScore(x.sectionScore, x.maxScore)} · ${fmtPct(x.accuracyPercentage)} accuracy${x.secondsPerQuestion !== null ? ` · ${fmtShort(x.secondsPerQuestion)} per question` : ""}${x.pace ? ` · ${x.pace}` : ""}`}
                />
              ))}
            </RowList>
          </section>
        )}

        <div className={r.card}>
          <ResultReview questions={reviewQuestions} passages={data.passages ?? {}} memoryLockEnabled={analysis.memoryLockEnabled} initialFilter={initialFilter} initialQ={initialQ} />
        </div>

        {past && group && (
          <details className={`${r.card} ${r.past}`} data-result-section="past-attempts">
            <summary>
              Past attempts <span className={r.pastMeta}>{`${group.examTitle ? `${group.examTitle} ` : ""}${group.kindLabel} mocks · ${past.length}`}</span>
            </summary>
            <RowList label="Past attempts">
              {past.map((p) => (
                <Row key={p.attemptId} title={`${p.mockTitle}${p.isCurrent ? " (this attempt)" : ""}`} meta={`${formatDateShort(p.submittedAt)} · ${fmtPct(p.pct)} (${fmtScore(p.score, p.maxScore)})`} />
              ))}
            </RowList>
          </details>
        )}

        <div className={r.actions}>
          <SecondaryButton href="/mock-tests">Mock tests</SecondaryButton>
          <SecondaryButton href="/mistakes">Mistake Vault</SecondaryButton>
        </div>
      </div>
    </div>
  );
}
