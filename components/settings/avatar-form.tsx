"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { ANIMAL_NAME, ANIMAL_STRENGTH, AVATAR_ANIMALS, resolveAvatar, usernameInitials, type AvatarChoice } from "@/lib/settings/avatar";
import { saveAvatarAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import { ScreenTitle, btnPrimary } from "./settings-frame";

const C = SETTINGS_COPY.avatar;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };

/**
 * ONBOARD-1 Phase C — Your Courage animal (mockup screen 6; decision 131). The 10 student animals (the tiger is Veer's) or
 * initials from the username (never the real name). Cub stage only: no stage label until levels exist. Switching never
 * changes a stage. Saved on the student's own profile row only (migration 183).
 */
export function AvatarForm({ choice, username }: { choice: string | null; username: string | null }) {
  const router = useRouter();
  const current = resolveAvatar(choice, username);
  const currentChoice: AvatarChoice = current.kind === "animal" ? current.animal : "initials";
  const [picked, setPicked] = useState<AvatarChoice>(currentChoice);
  const [saved, setSaved] = useState<AvatarChoice>(currentChoice);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const initials = usernameInitials(username);

  const option = (c: AvatarChoice, wide = false) => {
    const on = picked === c;
    const label = c === "initials" ? C.initials : ANIMAL_NAME[c];
    const note = c === "initials" ? C.initialsNote : ANIMAL_STRENGTH[c];
    return (
      <button
        key={c}
        type="button"
        role="radio"
        aria-checked={on}
        onClick={() => setPicked(c)}
        className={cn(
          "focus-ring flex min-h-12 flex-col items-center justify-center gap-1 rounded-control border px-1 py-2 text-center",
          wide && "col-span-2",
          on ? "border-cl-blue bg-cl-blue-tint" : "border-cl-line hover:bg-cl-cloud",
        )}
        data-avatar-option={c}
      >
        <CourageAvatar resolved={c === "initials" ? { kind: "initials", text: initials } : { kind: "animal", animal: c }} size={44} decorative />
        <span className={cn("text-body-sm", on ? "font-semibold text-cl-blue-text" : "font-medium text-cl-charcoal")}>{label}</span>
        <span className="text-xs leading-tight text-cl-slate">
          {note}
          {saved === c && <span className="sr-only"> ({C.current})</span>}
        </span>
      </button>
    );
  };

  return (
    <section aria-labelledby="avatar-title">
      <ScreenTitle id="avatar-title" title={C.title} sub={C.sub} />
      <div role="radiogroup" aria-label={C.gridLabel} className="grid grid-cols-3 gap-2">
        {AVATAR_ANIMALS.map((a) => option(a))}
        {option("initials", true)}
      </div>
      <button
        type="button"
        className={cn(btnPrimary, "mt-4")}
        disabled={pending || picked === saved}
        onClick={() => {
          setStatus(null);
          setError(null);
          start(async () => {
            const r = await saveAvatarAction({ choice: picked }).catch(() => ({ code: "FAILED" as const }));
            if (r.code === "SAVED") {
              setSaved(picked);
              setStatus(SETTINGS_COPY.saved);
              router.refresh();
            } else setError(ERR[r.code] ?? SETTINGS_COPY.error);
          });
        }}
      >
        {pending ? SETTINGS_COPY.saving : picked === "initials" ? C.useInitials : C.pickAnimal(ANIMAL_NAME[picked])}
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
