"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FIELD_ERROR_CLASS, FieldError, FormError } from "@/components/forms/form-error";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { PHONE_INPUT_MAX, formatPhone, normalisePhone } from "@/lib/settings/phone";
import { savePhoneAction } from "@/app/(site)/settings/actions";
import { PopupActions, PopupText } from "./popup";
import { btn, btnDanger, btnPrimary, fieldLabel, hint, inputCls } from "./settings-ui";

const P = SETTINGS_COPY.phonePopup;

/**
 * ONBOARD-FIX-1 Part B (migration 187) — the phone popup: the owner-approved purpose text (EN; + HI for a Hindi
 * student), one tel input (+91 shown in front; the number is checked here, again on the server and by the database),
 * Save, and "Remove number" when one is saved. Shown only while the v2 legal text is live (the Account pane decides).
 */
export function PhoneForm({ phone, hindi, onClose }: { phone: string | null; hindi: boolean; onClose: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(phone ? formatPhone(phone).slice(4) : "");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const parsed = normalisePhone(value);
  const bad = tried && parsed === null;
  const save = (next: string | null) => {
    setError(null);
    start(async () => {
      const r = await savePhoneAction({ phone: next }).catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SAVED") {
        onClose();
        router.refresh();
      } else setError(r.code === "INVALID" ? P.bad : r.code === "NOT_SIGNED_IN" ? SETTINGS_COPY.signedOut : SETTINGS_COPY.error);
    });
  };
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (parsed) save(parsed);
      }}
      data-phone-form=""
    >
      <PopupText>{P.purpose}</PopupText>
      {hindi && (
        <p lang="hi" className="mb-3 text-body-sm text-cl-slate" data-phone-purpose-hi="">
          {P.purposeHi}
        </p>
      )}
      <label htmlFor="phone-number" className={fieldLabel}>
        {P.label}
      </label>
      <div className="flex items-stretch gap-2">
        <span className="inline-flex min-h-12 items-center rounded-control border border-cl-line bg-cl-cloud px-3 text-base text-cl-slate" aria-hidden="true">
          +91
        </span>
        <input
          id="phone-number"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          maxLength={PHONE_INPUT_MAX}
          placeholder={P.placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? "phone-number-error" : "phone-number-hint"}
          className={cn(inputCls, "flex-1", bad && FIELD_ERROR_CLASS)}
        />
      </div>
      {bad ? (
        <div className="mt-1.5">
          <FieldError id="phone-number-error">{P.bad}</FieldError>
        </div>
      ) : (
        <p id="phone-number-hint" className={hint}>
          {P.hint}
        </p>
      )}
      {error && (
        <FormError id="phone-error" className="mt-3">
          {error}
        </FormError>
      )}
      <PopupActions>
        {phone ? (
          <button type="button" className={btnDanger} disabled={pending} onClick={() => save(null)} data-phone-remove="">
            {P.remove}
          </button>
        ) : (
          <button type="button" className={btn} onClick={onClose}>
            {SETTINGS_COPY.cancel}
          </button>
        )}
        <button type="submit" className={btnPrimary} disabled={pending}>
          {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
        </button>
      </PopupActions>
    </form>
  );
}
