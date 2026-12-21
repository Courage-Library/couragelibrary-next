"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { QUALIFICATIONS, STATES, type Qualification } from "@/lib/onboarding/schema";
import { saveAboutAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { ScreenTitle, btnPrimary, btnSecondary, chip } from "./settings-frame";

const C = SETTINGS_COPY.about;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };

/**
 * ONBOARD-1 Phase C — Qualification and state (mockup screen 5; decision 119 D8). Both optional; "Clear these answers"
 * removes both and nothing else changes. Stored on the student's own profile row only (migration 183 column grants + RLS).
 */
export function AboutForm({ qualification, homeState }: { qualification: Qualification | null; homeState: string | null }) {
  const router = useRouter();
  const [q, setQ] = useState<Qualification | null>(qualification);
  const [st, setSt] = useState<string | null>(homeState);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = (nq: Qualification | null, ns: string | null, done: string) => {
    setStatus(null);
    setError(null);
    start(async () => {
      const r = await saveAboutAction({ qualification: nq, homeState: ns }).catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SAVED") {
        setQ(nq);
        setSt(ns);
        setStatus(done);
        router.refresh();
      } else setError(ERR[r.code] ?? SETTINGS_COPY.error);
    });
  };

  return (
    <section aria-labelledby="about-title">
      <ScreenTitle id="about-title" title={C.title} sub={C.sub} />
      <div role="radiogroup" aria-labelledby="q-label">
        <p id="q-label" className="mb-1.5 mt-2.5 text-body-sm font-semibold text-cl-charcoal">
          {C.qualification}
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {QUALIFICATIONS.map((x) => (
            <button key={x} type="button" role="radio" aria-checked={q === x} onClick={() => setQ(x)} className={chip(q === x)}>
              {C.qualifications[x]}
            </button>
          ))}
        </div>
      </div>
      <label htmlFor="home-state" className="mb-1.5 mt-3 block text-body-sm font-semibold text-cl-charcoal">
        {C.state}
      </label>
      <select id="home-state" value={st ?? ""} onChange={(e) => setSt(e.target.value || null)} className="focus-ring min-h-12 w-full rounded-control border border-cl-line bg-cl-white px-3 text-sm text-cl-charcoal">
        <option value="">{C.statePlaceholder}</option>
        {STATES.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <p className="my-3.5 rounded-card border border-cl-line p-3 text-body-sm text-cl-slate">{C.never}</p>
      <button type="button" className={btnPrimary} disabled={pending} onClick={() => save(q, st, SETTINGS_COPY.saved)}>
        {pending ? SETTINGS_COPY.saving : C.save}
      </button>
      <button type="button" className={cn(btnSecondary, "mt-2")} disabled={pending || (!qualification && !homeState && !q && !st)} onClick={() => save(null, null, C.cleared)}>
        {C.clear}
      </button>
      <p aria-live="polite" className="mt-2 text-body-sm text-cl-slate">
        {status}
      </p>
      {error && (
        <p role="alert" className="text-body-sm font-medium text-cl-charcoal">
          {error}
        </p>
      )}
    </section>
  );
}
