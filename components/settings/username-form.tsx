"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { checkUsername, normalizeUsername, nextChangeAllowedAt, USERNAME_CHANGE_DAYS, USERNAME_COPY } from "@/lib/profile/username";
import { formatDateShort } from "@/lib/format";
import { checkUsernameAvailabilityAction, setUsernameAction } from "@/app/(site)/settings/profile/actions";
import { FIELD_ERROR_CLASS, FieldError } from "@/components/forms/form-error";
import { PopupActions, PopupText } from "./popup";
import { btn, btnPrimary, fieldLabel, hint as hintCls } from "./settings-ui";

const C = SETTINGS_COPY.username;

/**
 * ONBOARD-1 Phase C → ONBOARD-FIX-1 — Change Courage ID (decision 120; mockup v4: a popup in Settings › Account; students
 * see "Courage ID", the column stays username). The rules are checked on the server (fn_set_username:
 * format, blocked words, 30-day limit, the 30-day hold on old names); the screen only gives an early answer. The live
 * check runs when typing pauses (the F8 / USERNAME-1 availability action: yes / no only, rate-limited). A blocked name gets
 * one plain line — never the rule or word that caught it.
 */
export function UsernameForm({ username, usernameChangedAt, onClose }: { username: string | null; usernameChangedAt: string | null; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [avail, setAvail] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // owner 24 Dec 2026 (bug): no username error before the student edits — and none while still typing: a rule message shows
  // only after a pause in typing or when the field is left
  const [settled, setSettled] = useState(false);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockedUntil = username ? nextChangeAllowedAt(usernameChangedAt) : null;
  const local = name ? checkUsername(name) : "OK";
  const canSave = !lockedUntil && !pending && !!name && local === "OK" && name !== username && avail !== "NOT_AVAILABLE" && avail !== "NOT_ALLOWED";

  useEffect(() => {
    if (!name) return;
    const t = setTimeout(() => setSettled(true), 600);
    return () => clearTimeout(t);
  }, [name]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    setAvail(null);
    if (!name || local !== "OK" || name === username || lockedUntil) return;
    timer.current = setTimeout(async () => {
      setChecking(true);
      const a = await checkUsernameAvailabilityAction({ username: name }).catch(() => "FAILED" as const);
      setChecking(false);
      setAvail(a);
    }, 600);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [name, local, username, lockedUntil]);

  const hint = local !== "OK" ? (settled ? USERNAME_COPY.results[local] : null) : avail && avail !== "AVAILABLE" ? USERNAME_COPY.availability[avail] ?? USERNAME_COPY.availability.FAILED : null;

  const isError = !!hint;
  return (
    <>
      <PopupText>{lockedUntil ? C.subLocked(formatDateShort(lockedUntil)) : SETTINGS_COPY.courageIdPopup.sub}</PopupText>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSave) return;
          setMessage(null);
          start(async () => {
            const r = await setUsernameAction({ username: name }).catch(() => "FAILED" as const);
            if (r === "SET") {
              setMessage(C.nextChange(formatDateShort(new Date(Date.now() + USERNAME_CHANGE_DAYS * 86_400_000))));
              setName("");
              router.refresh();
            } else {
              setMessage(USERNAME_COPY.results[r] ?? USERNAME_COPY.results.FAILED);
            }
          });
        }}
      >
        <label htmlFor="new-username" className={fieldLabel}>
          {C.label}
        </label>
        <div className={cn("flex min-h-[46px] items-center gap-1 rounded-control border bg-cl-cloud px-3 focus-within:border-cl-blue", isError && settled ? FIELD_ERROR_CLASS : "border-cl-line")}>
          <span aria-hidden="true" className="text-body text-cl-slate">
            @
          </span>
          <input
            id="new-username"
            value={name}
            onChange={(e) => {
              setName(normalizeUsername(e.target.value));
              setSettled(false);
              setMessage(null);
            }}
            onBlur={() => setSettled(!!name)}
            placeholder={username ?? ""}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={!!lockedUntil || pending}
            aria-describedby="username-rules username-hint"
            aria-invalid={(settled && local !== "OK") || undefined}
            className="min-h-11 w-full min-w-0 bg-transparent text-base text-cl-charcoal outline-none placeholder:text-cl-slate disabled:cursor-not-allowed"
          />
          <span aria-live="polite" className="shrink-0 text-body-sm font-semibold text-cl-result-green-text">
            {checking ? <span className="font-normal text-cl-slate">{C.checking}</span> : avail === "AVAILABLE" ? C.available : null}
          </span>
        </div>
        <div className="mt-1.5 min-h-5">{hint ? <FieldError id="username-hint">{hint}</FieldError> : <span id="username-hint" />}</div>
        <ul id="username-rules" className={cn(hintCls, "list-disc pl-4")}>
          {C.rules.map((r) => (
            <li key={r} className="my-0.5">
              {r}
            </li>
          ))}
        </ul>
        {username && <p className={hintCls}>{C.oldName(username)}</p>}
        <p role="status" className="mt-2 text-body-sm text-cl-charcoal">
          {message}
        </p>
        <PopupActions>
          <button type="button" className={btn} onClick={onClose}>
            {SETTINGS_COPY.cancel}
          </button>
          <button type="submit" className={btnPrimary} disabled={!canSave}>
            {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
          </button>
        </PopupActions>
      </form>
    </>
  );
}
