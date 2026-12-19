"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, GripVertical, Search, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { ONBOARDING_COPY as C } from "@/content/onboarding";
import {
  MAX_EXAMS,
  QUALIFICATIONS,
  STATES,
  TOTAL_STEPS,
  examTile,
  filterExams,
  makeMain,
  movePick,
  togglePick,
  validateAnswers,
  type Language,
  type ListedExam,
  type OnboardingAnswers,
  type Qualification,
} from "@/lib/onboarding/schema";
import type { SetupCategory } from "@/lib/onboarding/server";
import { saveOnboardingAction } from "./actions";

/**
 * ONBOARD-1 Phase A setup (mockup decision 127). Design v3: buttons + fills cl-blue, text + links cl-blue-text
 * 12 px buttons (rounded-xl), 16 px cards (rounded-2xl), 48 px targets (min-h-12), no animation.
 * State is never shown by colour alone (check / radio marks + text tags).
 */
export type Screen = "exam" | "notSure" | "medium";

const btnPrimary = "focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-cl-blue px-5 text-[15px] font-semibold text-white hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:opacity-60";
const btnLink = "focus-ring mx-auto mt-1 inline-flex min-h-12 items-center justify-center rounded-xl px-4 text-sm font-semibold text-cl-blue-text hover:underline";

function StepHeader({ n }: { n: number }) {
  return (
    <div className="mb-3 flex items-center justify-between text-[13px] text-cl-slate">
      <span>{C.progress(n, TOTAL_STEPS)}</span>
      <span className="flex gap-1.5" aria-hidden="true">
        {Array.from({ length: TOTAL_STEPS }, (_, i) => (
          <i key={i} className={cn("h-1.5 w-6 rounded-full", i < n ? "bg-cl-blue" : "bg-cl-line")} />
        ))}
      </span>
    </div>
  );
}

function Tag({ kind }: { kind: "main" | "live" | "soon" }) {
  const cls = kind === "main" ? "bg-cl-blue text-white" : kind === "live" ? "bg-cl-state-answered-tint text-cl-result-green-text" : "bg-cl-line text-cl-slate";
  return <span className={cn("shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold", cls)}>{kind === "main" ? C.exam.main : kind === "live" ? C.exam.live : C.exam.soon}</span>;
}

function ExamRow({ exam, rank, onToggle }: { exam: ListedExam; rank: number; onToggle: () => void }) {
  const selected = rank >= 0;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={onToggle}
      data-exam-slug={exam.slug}
      className={cn(
        "focus-ring flex min-h-12 w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left text-sm",
        selected ? "border-cl-blue bg-cl-blue-tint" : "border-cl-line bg-cl-white hover:bg-cl-cloud",
      )}
    >
      <span aria-hidden="true" className={cn("grid size-5 shrink-0 place-items-center rounded-md border-2", selected ? "border-cl-blue bg-cl-blue text-white" : "border-cl-line")}>
        {selected && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-cl-blue-tint text-[11px] font-bold text-cl-blue-text">
        {examTile(exam.title)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-cl-charcoal">{exam.title}</span>
        <span className="block text-xs text-cl-slate">{exam.categoryName}</span>
      </span>
      {rank === 0 ? <Tag kind="main" /> : <Tag kind={exam.status === "LIVE" ? "live" : "soon"} />}
    </button>
  );
}

function ExamList({ exams, picks, onToggle, twoCols }: { exams: ListedExam[]; picks: string[]; onToggle: (slug: string) => void; twoCols?: boolean }) {
  return (
    <ul className={cn("grid gap-2", twoCols && "lg:grid-cols-2")}>
      {exams.map((e) => (
        <li key={e.slug}>
          <ExamRow exam={e} rank={picks.indexOf(e.slug)} onToggle={() => onToggle(e.slug)} />
        </li>
      ))}
    </ul>
  );
}

/** Desktop side panel: the picks in order; drag (or "Make main") to change the main exam. */
function PicksPanel({ picks, bySlug, setPicks, children }: { picks: string[]; bySlug: Map<string, ListedExam>; setPicks: (p: string[]) => void; children: ReactNode }) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  return (
    <aside aria-labelledby="your-exams" className="hidden self-start rounded-2xl border border-cl-line p-4 lg:block">
      <h2 id="your-exams" className="font-heading text-base font-semibold text-cl-charcoal">
        {C.exam.yourExams(picks.length)}
      </h2>
      {picks.length === 0 ? (
        <p className="mt-2 text-sm text-cl-slate">{C.exam.noneYet}</p>
      ) : (
        <ol className="mt-2 grid gap-2">
          {picks.map((slug, i) => {
            const e = bySlug.get(slug);
            if (!e) return null;
            return (
              <li
                key={slug}
                draggable
                onDragStart={() => setDragFrom(i)}
                onDragOver={(ev) => ev.preventDefault()}
                onDrop={() => {
                  if (dragFrom !== null) setPicks(movePick(picks, dragFrom, i));
                  setDragFrom(null);
                }}
                className="flex min-h-12 items-center gap-2 rounded-2xl border border-cl-blue bg-cl-blue-tint px-2 py-1.5 text-sm"
              >
                <GripVertical aria-hidden="true" className="size-4 shrink-0 cursor-grab text-cl-slate" />
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-cl-white text-[11px] font-bold text-cl-blue-text">
                  {examTile(e.title)}
                </span>
                <span className="min-w-0 flex-1 font-medium text-cl-charcoal">{e.title}</span>
                {i === 0 ? (
                  <Tag kind="main" />
                ) : (
                  <button type="button" onClick={() => setPicks(makeMain(picks, slug))} aria-label={C.exam.makeMainLabel(e.title)} className="focus-ring min-h-10 rounded-lg px-2 text-xs font-semibold text-cl-blue-text hover:underline">
                    {C.exam.makeMain}
                  </button>
                )}
                <button type="button" onClick={() => setPicks(picks.filter((x) => x !== slug))} aria-label={C.exam.removeLabel(e.title)} className="focus-ring grid size-10 place-items-center rounded-lg text-cl-slate hover:bg-cl-white">
                  <X aria-hidden="true" className="size-4" />
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-3 text-[13.5px] text-cl-slate">{C.exam.dragHint}</p>
      {children}
    </aside>
  );
}

export function OnboardingWizard({
  exams,
  categories,
  initial,
  username,
  next,
  startScreen = "exam",
}: {
  exams: ListedExam[];
  categories: SetupCategory[];
  initial: OnboardingAnswers;
  username: string | null;
  next: string | null;
  /** the first screen shown (fixtures only: the page always starts at "exam") */
  startScreen?: Screen;
}) {
  const router = useRouter();
  const [screen, setScreen] = useState<Screen>(startScreen);
  const [picks, setPicks] = useState<string[]>(initial.examSlugs);
  const [language, setLanguage] = useState<Language>(initial.language);
  const [qualification, setQualification] = useState<Qualification | null>(initial.qualification);
  const [homeState, setHomeState] = useState<string | null>(initial.homeState);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("popular");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const bySlug = useMemo(() => new Map(exams.map((e) => [e.slug, e])), [exams]);
  const shown = useMemo(() => filterExams(exams, query, category), [exams, query, category]);
  const liveOnly = useMemo(() => filterExams(exams.filter((e) => e.status === "LIVE"), "", "popular"), [exams]);
  const categoryName = categories.find((c) => c.slug === category)?.name ?? "";

  const toggle = (slug: string) => {
    const r = togglePick(picks, slug);
    setPicks(r.picks);
    setNotice(r.full ? C.exam.max : null);
    setError(null);
  };
  const continueFromExam = () => {
    if (picks.length === 0) {
      setError(C.exam.pickOne);
      return;
    }
    setError(null);
    setScreen("medium");
  };
  const save = () => {
    const raw = { language, examSlugs: picks, qualification, homeState };
    if (!validateAnswers(raw).ok) {
      setError(C.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await saveOnboardingAction(raw);
      if (!res.ok) {
        setError(C.error);
        return;
      }
      router.push(next ?? "/onboarding/start");
      router.refresh();
    });
  };

  const actions = (
    <>
      <button type="button" className={cn(btnPrimary, "mt-3")} onClick={continueFromExam}>
        {C.exam.continue}
      </button>
      <button type="button" className={cn(btnLink, "flex")} onClick={() => setScreen("notSure")}>
        {C.exam.notSure}
      </button>
    </>
  );

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-cl-cloud px-4 py-6 sm:py-10">
      <div className={cn("mx-auto rounded-2xl bg-cl-white p-4 shadow-sm sm:p-6", screen === "exam" ? "max-w-5xl" : "max-w-lg")} data-onboarding-screen={screen}>
        {screen === "exam" && (
          <>
            <StepHeader n={1} />
            <div className="grid grid-cols-[minmax(0,1fr)] gap-7 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <section aria-labelledby="exam-title">
                <h1 id="exam-title" className="font-heading text-[21px] font-semibold leading-tight text-cl-charcoal sm:text-2xl">
                  {C.exam.title}
                </h1>
                <p className="mb-3 mt-1.5 text-[13.5px] text-cl-slate">{C.exam.sub}</p>
                <label className="flex min-h-12 items-center gap-2 rounded-xl border border-cl-line px-3 focus-within:border-cl-blue">
                  <Search aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
                  <span className="sr-only">{C.exam.searchLabel}</span>
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={C.exam.searchPlaceholder} className="min-h-11 w-full bg-transparent text-sm text-cl-charcoal outline-none placeholder:text-cl-slate" />
                </label>
                <div role="group" aria-label={C.exam.categoriesLabel} className="-mx-1 my-2.5 flex gap-1.5 overflow-x-auto px-1 pb-1">
                  {[{ slug: "popular", name: C.exam.popular }, ...categories].map((c) => (
                    <button
                      key={c.slug}
                      type="button"
                      aria-pressed={category === c.slug}
                      onClick={() => setCategory(c.slug)}
                      className={cn(
                        "focus-ring min-h-10 shrink-0 rounded-full border px-3.5 text-[13px]",
                        category === c.slug ? "border-transparent bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line text-cl-charcoal hover:bg-cl-cloud",
                      )}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
                {shown.length === 0 ? (
                  <p className="rounded-xl bg-cl-cloud px-3 py-3 text-sm text-cl-slate">{query ? C.exam.noResults : C.exam.emptyCategory(categoryName)}</p>
                ) : (
                  <ExamList exams={shown} picks={picks} onToggle={toggle} twoCols />
                )}
                <p aria-live="polite" className="mt-2 text-[13px] text-cl-slate">
                  {notice}
                </p>
                {error && (
                  <p role="alert" className="text-[13px] font-medium text-cl-charcoal">
                    {error}
                  </p>
                )}
                <div className="lg:hidden">{actions}</div>
              </section>
              <PicksPanel picks={picks} bySlug={bySlug} setPicks={setPicks}>
                {actions}
              </PicksPanel>
            </div>
          </>
        )}

        {screen === "notSure" && (
          <section aria-labelledby="ns-title">
            <StepHeader n={1} />
            <h1 id="ns-title" className="font-heading text-[21px] font-semibold leading-tight text-cl-charcoal">
              {C.notSure.title}
            </h1>
            <p className="mb-3 mt-1.5 text-[13.5px] text-cl-slate">{C.notSure.sub}</p>
            <div role="radiogroup" aria-labelledby="q-label">
              <p id="q-label" className="mb-1.5 mt-2.5 text-[13px] font-semibold text-cl-charcoal">
                {C.notSure.qualification}
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {QUALIFICATIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    role="radio"
                    aria-checked={qualification === q}
                    onClick={() => setQualification(q)}
                    className={cn("focus-ring min-h-12 rounded-xl border text-sm", qualification === q ? "border-cl-blue bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line text-cl-charcoal")}
                  >
                    {C.notSure.qualifications[q]}
                  </button>
                ))}
              </div>
            </div>
            <label className="mb-1.5 mt-3 block text-[13px] font-semibold text-cl-charcoal" htmlFor="home-state">
              {C.notSure.state}
            </label>
            <select id="home-state" value={homeState ?? ""} onChange={(e) => setHomeState(e.target.value || null)} className="focus-ring min-h-12 w-full rounded-xl border border-cl-line bg-cl-white px-3 text-sm text-cl-charcoal">
              <option value="">{C.notSure.statePlaceholder}</option>
              {STATES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
            <p className="my-3 rounded-[10px] bg-cl-cloud px-3 py-2 text-[12.5px] text-cl-slate">{C.notSure.note}</p>
            <ExamList exams={liveOnly} picks={picks} onToggle={toggle} />
            <p aria-live="polite" className="mt-2 text-[13px] text-cl-slate">
              {notice}
            </p>
            {error && (
              <p role="alert" className="text-[13px] font-medium text-cl-charcoal">
                {error}
              </p>
            )}
            <button type="button" className={cn(btnPrimary, "mt-3")} onClick={continueFromExam}>
              {C.notSure.continue}
            </button>
            <button
              type="button"
              className={cn(btnLink, "flex")}
              onClick={() => {
                setPicks([]);
                setNotice(null);
                setError(null);
                setScreen("medium");
              }}
            >
              {C.notSure.decideLater}
            </button>
          </section>
        )}

        {screen === "medium" && (
          <section aria-labelledby="medium-title">
            <StepHeader n={2} />
            <h1 id="medium-title" className="font-heading text-[21px] font-semibold leading-tight text-cl-charcoal">
              {C.medium.title}
            </h1>
            <p className="mb-3 mt-1.5 text-[13.5px] text-cl-slate">{C.medium.sub}</p>
            <div role="radiogroup" aria-labelledby="medium-title" className="grid gap-2.5">
              {(["en", "hi"] as const).map((l) => {
                const on = language === l;
                const o = C.medium[l];
                return (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setLanguage(l)}
                    className={cn("focus-ring flex min-h-12 items-center gap-3 rounded-2xl border-[1.5px] p-3.5 text-left", on ? "border-cl-blue bg-cl-blue-tint" : "border-cl-line bg-cl-white")}
                  >
                    <span aria-hidden="true" lang={l} className="grid size-11 shrink-0 place-items-center rounded-xl border border-cl-line bg-cl-white font-heading text-[22px] font-semibold text-cl-charcoal">
                      {l === "en" ? "A" : "अ"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span lang={l} className="block font-medium text-cl-charcoal">
                        {o.label}
                      </span>
                      <span className="block text-[12.5px] text-cl-slate">{o.note}</span>
                    </span>
                    <span aria-hidden="true" className={cn("size-5 shrink-0 rounded-full", on ? "border-[6px] border-cl-blue" : "border-2 border-cl-line")} />
                  </button>
                );
              })}
            </div>
            {username && (
              <p className="mt-6 rounded-xl border border-dashed border-cl-line px-3 py-2.5 text-[13px] text-cl-slate" data-public-name="">
                {C.medium.publicName} <b className="font-mono text-cl-charcoal">{username}</b>
                <br />
                {C.medium.publicNameNote}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-3 text-[13px] font-medium text-cl-charcoal">
                {error}
              </p>
            )}
            <button type="button" className={cn(btnPrimary, "mt-3")} onClick={save} disabled={pending}>
              {pending ? C.saving : C.medium.start}
            </button>
            <button type="button" className={cn(btnLink, "flex")} onClick={() => setScreen(picks.length ? "exam" : "notSure")} disabled={pending}>
              {C.back}
            </button>
          </section>
        )}
        <p className="sr-only" aria-live="polite">
          {picks.length > 0 ? `${picks.length} of ${MAX_EXAMS}` : ""}
        </p>
      </div>
    </div>
  );
}
