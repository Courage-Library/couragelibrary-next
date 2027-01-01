import Link from "next/link";
import { Check } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { TwinIcon } from "@/components/icons/solid-twins";
import { PrimaryButton, SecondaryButton } from "@/components/student/buttons";
import { Row, RowList, SectionHead } from "@/components/student/row-list";
import { EmptyState, SectionError } from "@/components/student/states";
import { TopicRail } from "@/components/student/topic-rail";
import { formatMinutes, type ExamDateView } from "@/lib/settings/study-plan";
import type { PlanItem, TodayPlan } from "@/lib/study-plan/plan";
import type { WeakTopicRow } from "@/lib/study-plan/server";
import type { LiveStreak } from "@/lib/streak/live";
import s from "./today.module.css";

/**
 * UI-1 TODAY (owner D1–D9, 1 Jan 2027; mockup "Courage UI v1 · Today (home)") — the parts of the Today screen, in the
 * mockup's order: header (main exam + streak), the one big number (days to exam), one context line, Today's plan, then
 * Weak topics. Server components, no script. Honest by rule: a part whose data is unknown hides or says so (SectionError
 * for a failed read, EmptyState with WHEN for "none yet"); coins, level, badges, the week strip and the evening streak
 * reminder are not built, so they are not drawn. One Space Blue action: the first open plan item's Start.
 */

/** DAILY-STUDY-PLAN D6: the streak says what counts today (only a submitted mock records streak activity) */
const STREAK_RULE = "Submit a mock each day to keep your streak.";

/** D1: the main exam as a label; "Change" (Settings › Exams) only when the student picked more than one exam */
export function TodayHeader({ examTitle, examCount, streak }: { examTitle: string | null; examCount: number; streak: LiveStreak | null }) {
  const days = streak?.days ?? 0;
  return (
    <div className={s.top}>
      {examTitle ? (
        <p className={s.exam} data-today-exam="">
          <span>{examTitle}</span>
          {examCount > 1 && (
            <Link href="/settings/exams" data-today-change-exam="">
              Change
            </Link>
          )}
        </p>
      ) : (
        <span />
      )}
      {/* D2: only a live streak of 1+ (read OK, last qualifying day today or yesterday); 0 / unknown → nothing */}
      {days > 0 && (
        <span className={streak?.doneToday ? `${s.chip} ${s.chipOn}` : s.chip} data-today-streak={days} title={STREAK_RULE}>
          <TwinIcon name="flame" size={16} solid={streak?.doneToday === true} />
          {days}
          <span className={s.srOnly}>{`-day streak. ${STREAK_RULE}`}</span>
        </span>
      )}
    </div>
  );
}

/** the big number: days to the exam date the student sees (official first, then the own date), else an honest dash */
export function BigNumber({ plan, examDate }: { plan: TodayPlan; examDate: ExamDateView }) {
  const days = plan.daysToExam;
  const basis = examDate.kind === "official" ? `Official date${examDate.tentative ? " (not final)" : ""}` : examDate.kind === "own" ? "Your own date" : null;
  const minutes = plan.dailyMinutesSet ? `${formatMinutes(plan.dailyMinutes)} a day planned` : null;
  if (days === null) {
    return (
      <div data-today-big="none">
        <p className={s.big}>
          —<small>{examDate.kind === "none" ? "exam date not announced" : "no upcoming exam date"}</small>
        </p>
        <p className={s.sub}>
          <Link className={s.link} href="/settings/study-plan">
            Add your own target date in Settings
          </Link>
        </p>
      </div>
    );
  }
  return (
    <div data-today-big={days}>
      <p className={s.big}>
        {days}
        <small>{days === 0 ? "exam today" : days === 1 ? "day to exam" : "days to exam"}</small>
      </p>
      {(basis || minutes) && <p className={s.sub}>{[basis, minutes].filter(Boolean).join(" · ")}</p>}
    </div>
  );
}

/** one context line, only when it matters (the plan's own note: first day, welcome back, exam close) */
export function ContextLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className={s.note} data-today-note="">
      {text}
    </p>
  );
}

function PlanRow({ item, n, primary }: { item: PlanItem; n: number; primary: boolean }) {
  if (item.done) {
    return (
      <li className={`${s.item} ${s.done}`} data-plan-item={item.kind} data-done="true">
        <span className={s.tick}>
          <Icon icon={Check} size={16} />
        </span>
        <span className={s.text}>
          <span className={s.title}>
            {item.title}
            <span className={s.srOnly}> (done)</span>
          </span>
          <span className={s.meta}>{item.reason}</span>
        </span>
      </li>
    );
  }
  const Button = primary ? PrimaryButton : SecondaryButton;
  return (
    <li className={s.item} data-plan-item={item.kind} data-done="false">
      <span className={s.num} aria-hidden="true">
        {n}
      </span>
      <span className={s.text}>
        <span className={s.title}>{item.title}</span>
        <span className={s.meta}>{`${item.reason} · ${item.minutes} min`}</span>
      </span>
      <span className={s.start} data-start={primary ? "primary" : "secondary"}>
        <Button href={item.href}>
          Start<span className={s.srOnly}>{`: ${item.title}`}</span>
        </Button>
      </span>
    </li>
  );
}

/** D4: Today's plan — register rows (number or tick, title, reason · minutes), one blue Start on the first open item */
export function PlanSection({ plan }: { plan: TodayPlan }) {
  const n = plan.items.length;
  const label = plan.mode === "new" ? "Your first plan" : "Today’s plan";
  const count = plan.allDone ? "all done" : `${plan.doneCount} of ${n} done`;
  const practice = `/practice?${new URLSearchParams({ exam: plan.examSlug }).toString()}`;
  if (n === 0) {
    return (
      <section aria-labelledby="today-plan-h" data-today-plan="empty">
        <SectionHead id="today-plan-h" title={label} link={{ href: "/plan", label: "Full plan →" }} />
        <EmptyState title="Nothing planned yet" when="Your plan fills in as today's mocks, quizzes and lessons open." action={{ href: practice, label: "Practice" }} />
      </section>
    );
  }
  const first = plan.items.findIndex((it) => !it.done);
  const pct = Math.round((plan.doneCount / n) * 100);
  return (
    <section aria-labelledby="today-plan-h" data-today-plan={plan.allDone ? "done" : plan.mode}>
      <SectionHead id="today-plan-h" title={`${label} · ${count}`} link={{ href: "/plan", label: "Full plan →" }} />
      <div className={s.progress} role="progressbar" aria-label="Today's plan progress" aria-valuemin={0} aria-valuemax={n} aria-valuenow={plan.doneCount} aria-valuetext={`${plan.doneCount} of ${n} done`}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <ol className={s.items} aria-label="Today's plan">
        {plan.items.map((it, i) => (
          <PlanRow key={it.kind} item={it} n={i + 1} primary={i === first} />
        ))}
      </ol>
      {plan.allDone && (
        <div className={s.doneNote} data-plan-all-done="">
          <p>
            <b>Plan done for today</b>
            Come back tomorrow for a new plan.
          </p>
          <SecondaryButton href={practice}>Practice</SecondaryButton>
        </div>
      )}
    </section>
  );
}

/** D5: Weak topics — top 3 by open mistakes (visible, servable); a row opens practice on that topic; the rail draws
 *  only "learned" until TM-1b (unknown → not drawn); no accuracy figure (no per-topic data on this screen yet) */
export function WeakTopicsSection({ topics, newStudent }: { topics: WeakTopicRow[]; newStudent: boolean }) {
  return (
    <section aria-labelledby="today-weak-h" data-today-weak={topics.length}>
      <SectionHead id="today-weak-h" title="Weak topics" />
      {topics.length ? (
        <RowList labelledBy="today-weak-h">
          {topics.map((t) => (
            <Row
              key={t.id}
              title={t.name}
              meta={`${t.openMistakes} open ${t.openMistakes === 1 ? "mistake" : "mistakes"}`}
              href={t.href}
              end={t.learned === null ? undefined : <TopicRail steps={{ learned: t.learned }} topic={t.name} />}
            />
          ))}
        </RowList>
      ) : (
        <EmptyState
          title={newStudent ? "No weak topics yet" : "No weak topics right now"}
          when={newStudent ? "They appear after your diagnostic or first mock." : "Topics with open mistakes show here after practice or a mock."}
        />
      )}
    </section>
  );
}

/** D9: a failed plan read — only this part says so, with Retry; the rest of Today keeps working */
export function PlanError() {
  return (
    <section aria-labelledby="today-plan-h" data-today-plan="error">
      <SectionHead id="today-plan-h" title="Today’s plan" />
      <SectionError what="today’s plan" retryHref="/dashboard" />
    </section>
  );
}

export { s as todayStyles };
