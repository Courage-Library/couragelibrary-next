"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontal, Search } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { MAX_EXAMS, filterExams, makeMain, type ListedExam } from "@/lib/onboarding/schema";
import type { SetupCategory } from "@/lib/onboarding/server";
import { saveMyExamsAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { ScreenTitle, btnSecondary } from "./settings-frame";

const C = SETTINGS_COPY.exams;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };

/**
 * ONBOARD-1 Phase C — My exams (mockup screen 2). Up to 3, one main, always. Each change saves at once (no Save button in
 * the approved mockup); a failed save puts the list back. Removing an exam keeps its attempts and mistakes (the goal is
 * only deactivated). The only exam cannot be removed (there is always a main exam). Same search as the setup.
 */
export function MyExamsForm({ exams, categories, initialPicks, dateLines }: { exams: ListedExam[]; categories: SetupCategory[]; initialPicks: string[]; dateLines: Record<string, string> }) {
  const router = useRouter();
  const [picks, setPicks] = useState(initialPicks);
  const [menu, setMenu] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("popular");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bySlug = useMemo(() => new Map(exams.map((e) => [e.slug, e])), [exams]);
  const shown = useMemo(() => filterExams(exams, query, category).filter((e) => !picks.includes(e.slug)), [exams, query, category, picks]);

  const save = (next: string[], done: string) => {
    const before = picks;
    setPicks(next);
    setMenu(null);
    setError(null);
    setStatus(null);
    start(async () => {
      const r = await saveMyExamsAction({ examSlugs: next }).catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SAVED") {
        setStatus(done);
        router.refresh();
      } else {
        setPicks(before);
        setError(ERR[r.code] ?? SETTINGS_COPY.error);
      }
    });
  };

  return (
    <section aria-labelledby="exams-title">
      <ScreenTitle id="exams-title" title={C.title} sub={C.sub} />
      {picks.length === 0 && <p className="mb-2 rounded-control bg-cl-cloud px-3 py-3 text-sm text-cl-slate">{C.none}</p>}
      <ul className="grid gap-2.5">
        {picks.map((slug, i) => {
          const e = bySlug.get(slug);
          if (!e) return null;
          const open = menu === slug;
          return (
            <li key={slug} className="relative rounded-card border border-cl-line p-3" data-exam-row={slug}>
              <div className="flex items-center gap-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-cl-charcoal">{e.title}</p>
                  <p className="text-caption text-cl-slate">{dateLines[slug] ?? SETTINGS_COPY.dates.none}</p>
                </div>
                {e.status === "SOON" && <span className="shrink-0 rounded-badge bg-cl-line px-2 py-0.5 text-xs font-semibold text-cl-slate">{C.soon}</span>}
                {i === 0 && <span className="shrink-0 rounded-badge bg-cl-blue-tint px-2 py-0.5 text-xs font-semibold text-cl-blue-text">{C.main}</span>}
                <button
                  type="button"
                  aria-label={C.menuLabel(e.title)}
                  aria-expanded={open}
                  aria-controls={`menu-${slug}`}
                  disabled={pending}
                  onClick={() => setMenu(open ? null : slug)}
                  className="focus-ring grid size-12 shrink-0 place-items-center rounded-control text-cl-slate hover:bg-cl-cloud"
                >
                  <MoreHorizontal aria-hidden="true" className="size-5" />
                </button>
              </div>
              {open && (
                <div id={`menu-${slug}`} className="mt-2 grid gap-1.5 border-t border-cl-line pt-2">
                  {i > 0 && (
                    <button type="button" className="focus-ring min-h-12 rounded-control px-3 text-left text-sm font-semibold text-cl-blue-text hover:bg-cl-cloud" onClick={() => save(makeMain(picks, slug), `${e.title} is now your main exam.`)}>
                      {C.makeMain}
                    </button>
                  )}
                  {picks.length > 1 ? (
                    <button type="button" className="focus-ring min-h-12 rounded-control px-3 text-left text-sm font-semibold text-cl-charcoal hover:bg-cl-cloud" onClick={() => save(picks.filter((x) => x !== slug), C.removed(e.title))}>
                      {C.remove}
                    </button>
                  ) : (
                    <p className="px-3 py-2 text-body-sm text-cl-slate">{C.onlyOne}</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!adding ? (
        picks.length < MAX_EXAMS ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => setAdding(true)}
            className="focus-ring mt-2.5 min-h-12 w-full rounded-card border-[1.5px] border-dashed border-cl-line text-sm font-semibold text-cl-blue-text hover:bg-cl-cloud"
          >
            {C.add(picks.length)}
          </button>
        ) : (
          <p className="mt-2.5 text-body-sm text-cl-slate">{C.full}</p>
        )
      ) : (
        <div className="mt-3 rounded-card border border-cl-line p-3" data-exam-search="">
          <label className="flex min-h-12 items-center gap-2 rounded-control border border-cl-line px-3 focus-within:border-cl-blue">
            <Search aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
            <span className="sr-only">{C.searchLabel}</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={C.searchPlaceholder} className="min-h-11 w-full bg-transparent text-sm text-cl-charcoal outline-none placeholder:text-cl-slate" />
          </label>
          <div role="group" aria-label={C.categoriesLabel} className="-mx-1 my-2.5 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {[{ slug: "popular", name: C.popular }, ...categories].map((c) => (
              <button
                key={c.slug}
                type="button"
                aria-pressed={category === c.slug}
                onClick={() => setCategory(c.slug)}
                className={cn("focus-ring min-h-10 shrink-0 rounded-full border px-3.5 text-body-sm", category === c.slug ? "border-transparent bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line text-cl-charcoal hover:bg-cl-cloud")}
              >
                {c.name}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="rounded-control bg-cl-cloud px-3 py-3 text-sm text-cl-slate">{C.noResults}</p>
          ) : (
            <ul className="grid max-h-80 gap-1.5 overflow-y-auto">
              {shown.map((e) => (
                <li key={e.slug}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setAdding(false);
                      setQuery("");
                      save([...picks, e.slug], `${e.title} added.`);
                    }}
                    className="focus-ring flex min-h-12 w-full items-center justify-between gap-2 rounded-control border border-cl-line px-3 text-left text-sm text-cl-charcoal hover:bg-cl-cloud"
                  >
                    <span>{e.title}</span>
                    <span className="shrink-0 text-caption text-cl-slate">{e.status === "SOON" ? C.soon : e.categoryName}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className={cn(btnSecondary, "mt-2.5")} onClick={() => setAdding(false)}>
            {C.cancel}
          </button>
        </div>
      )}

      <p className="mt-3 rounded-control bg-cl-cloud px-3 py-2.5 text-body-sm text-cl-slate">{C.keepNote}</p>
      <p aria-live="polite" className="mt-2 text-body-sm text-cl-slate">
        {pending ? SETTINGS_COPY.saving : status}
      </p>
      {error && (
        <p role="alert" className="text-body-sm font-medium text-cl-charcoal">
          {error}
        </p>
      )}
    </section>
  );
}
