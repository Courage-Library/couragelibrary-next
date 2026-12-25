"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { FormError } from "@/components/forms/form-error";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { QUALIFICATIONS, STATES, type Qualification } from "@/lib/onboarding/schema";
import { aboutValue } from "@/lib/settings/nav";
import type { SettingsWindowData } from "@/lib/settings/window-data";
import { saveAboutAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { Popup, PopupActions, PopupText } from "../popup";
import { PaneTitle, Row, RowCard, SettingsSection, btn, btnPrimary, fieldLabel, hint, inputCls, opt } from "../settings-ui";
import { PrivacySwitches } from "../privacy-switches";

const C = SETTINGS_COPY.privacy;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };

/**
 * ONBOARD-FIX-1 (mockup v4) — Settings › Privacy. Visibility: Public profile and mock leaderboards as switches (today's
 * rules: both off by default, 18+, boards of 30+; the same server actions). Personal details: qualification and state,
 * private, in a popup (183 grants; own row). The delete entry moved to Account › Danger zone.
 */
export function PrivacyPane({ data, arrival }: { data: SettingsWindowData; arrival: "personal" | null }) {
  const [open, setOpen] = useState(arrival === "personal");
  return (
    <>
      <PaneTitle id="pane-privacy">{SETTINGS_COPY.categories.privacy}</PaneTitle>
      <SettingsSection id="privacy-visibility" title={C.visibility} sub={C.visibilitySub}>
        <PrivacySwitches username={data.username} profilePublic={data.profilePublic} adultConfirmed={data.adultConfirmed} leaderboardOptIn={data.leaderboardOptIn} />
      </SettingsSection>
      <SettingsSection id="privacy-personal" title={C.personal} sub={C.personalSub}>
        <RowCard>
          <Row icon={MapPin} label={C.personalRow} value={aboutValue(data.qualification, data.homeState)} onClick={() => setOpen(true)} disabled={!data.onboarding} data={{ row: "personal" }} />
        </RowCard>
      </SettingsSection>
      <Popup name="personal" open={open && data.onboarding} onClose={() => setOpen(false)} icon={MapPin} title={SETTINGS_COPY.personalPopup.title}>
        <PersonalDetails qualification={data.qualification} homeState={data.homeState} onClose={() => setOpen(false)} />
      </Popup>
    </>
  );
}

function PersonalDetails({ qualification, homeState, onClose }: { qualification: string | null; homeState: string | null; onClose: () => void }) {
  const P = SETTINGS_COPY.personalPopup;
  const router = useRouter();
  const [q, setQ] = useState<Qualification | null>((QUALIFICATIONS as readonly string[]).includes(qualification ?? "") ? (qualification as Qualification) : null);
  const [st, setSt] = useState(homeState ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (qualificationValue: Qualification | null, stateValue: string | null) =>
    start(async () => {
      setError(null);
      const r = await saveAboutAction({ qualification: qualificationValue, homeState: stateValue }).catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SAVED") {
        router.refresh();
        onClose();
      } else setError(ERR[r.code] ?? SETTINGS_COPY.error);
    });
  return (
    <>
      <PopupText>{P.sub}</PopupText>
      <p id="qual-label" className={fieldLabel}>
        {P.qualification}
      </p>
      <div role="radiogroup" aria-labelledby="qual-label" className="mb-3.5 flex flex-wrap gap-2">
        {QUALIFICATIONS.map((x) => (
          <button key={x} type="button" role="radio" aria-checked={q === x} className={cn(opt(q === x), "w-auto flex-[1_1_90px] justify-center")} onClick={() => setQ(x)}>
            {P.qualifications[x]}
          </button>
        ))}
      </div>
      <label htmlFor="home-state" className={fieldLabel}>
        {P.state}
      </label>
      <select id="home-state" value={st} onChange={(e) => setSt(e.target.value)} className={inputCls}>
        <option value="">{P.statePlaceholder}</option>
        {STATES.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <p className={hint}>{P.never}</p>
      {(qualification || homeState) && (
        <button type="button" disabled={pending} onClick={() => save(null, null)} className="focus-ring mt-2 inline-flex min-h-11 items-center rounded-control px-1 text-body-sm font-semibold text-cl-charcoal hover:underline">
          {P.clear}
        </button>
      )}
      {error && (
        <FormError id="personal-error" className="mt-3">
          {error}
        </FormError>
      )}
      <PopupActions>
        <button type="button" className={btn} onClick={onClose}>
          {SETTINGS_COPY.cancel}
        </button>
        <button type="button" className={btnPrimary} disabled={pending} onClick={() => save(q, st || null)}>
          {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
        </button>
      </PopupActions>
    </>
  );
}
