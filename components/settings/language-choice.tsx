"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { saveLanguageAction } from "@/app/(site)/settings/actions";

const C = SETTINGS_COPY.preparation;

/**
 * ONBOARD-1 Phase C v3 (owner 21 + 24 Dec 2026) — the Language row: a simple English / हिंदी choice in Settings (never the
 * setup). Writes language_preference only (the content medium, decision 82: menus stay English).
 */
export function LanguageChoice({ value }: { value: "en" | "hi" }) {
  const router = useRouter();
  const [lang, setLang] = useState(value);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const pick = (next: "en" | "hi") => {
    if (next === lang || pending) return;
    const before = lang;
    setLang(next);
    setMsg("");
    start(async () => {
      const r = await saveLanguageAction({ language: next }).catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SAVED") {
        setMsg(C.languageSaved);
        router.refresh();
      } else {
        setLang(before);
        setMsg(r.code === "NOT_SIGNED_IN" ? SETTINGS_COPY.signedOut : SETTINGS_COPY.error);
      }
    });
  };
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span role="radiogroup" aria-label={C.languageLabel} className="inline-flex rounded-full border border-cl-line p-[3px]">
        {(["en", "hi"] as const).map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={lang === l}
            lang={l === "hi" ? "hi" : undefined}
            onClick={() => pick(l)}
            className={cn("focus-ring min-h-11 rounded-full px-4 text-body-sm", lang === l ? "bg-cl-blue-tint font-semibold text-cl-blue-text" : "text-cl-charcoal hover:bg-cl-cloud")}
          >
            {SETTINGS_COPY.languageValue[l]}
          </button>
        ))}
      </span>
      <span role="status" className="text-caption text-cl-slate">
        {msg}
      </span>
    </span>
  );
}
