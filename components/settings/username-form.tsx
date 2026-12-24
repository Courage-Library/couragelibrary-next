"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { checkUsername, normalizeUsername, nextChangeAllowedAt, USERNAME_CHANGE_DAYS, USERNAME_COPY } from "@/lib/profile/username";
import { formatDateShort } from "@/lib/format";
import { checkUsernameAvailabilityAction, setUsernameAction } from "@/app/(site)/settings/profile/actions";
import { ScreenTitle, btnPrimary } from "./settings-frame";

const C = SETTINGS_COPY.username;

/**
 * ONBOARD-1 Phase C — Change username (mockup screen 3; decision 120). The rules are checked on the server (fn_set_username:
 * format, blocked words, 30-day limit, the 30-day hold on old names); the screen only gives an early answer. The live
 * check runs when typing pauses (the F8 / USERNAME-1 availability action: yes / no only, rate-limited). A blocked name gets
 * one plain line — never the rule or word that caught it.
 */
export function UsernameForm({ username, usernameChangedAt }: { username: string | null; usernameChangedAt: string | null }) {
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

  return (
    <section aria-labelledby="username-title">
      <ScreenTitle id="username-title" title={C.title} sub={lockedUntil ? C.subLocked(formatDateShort(lockedUntil)) : C.subFree} />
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
        <label htmlFor="new-username" className="mb-1 mt-3 block text-body-sm font-semibold text-cl-charcoal">
          {C.label}
        </label>
        <div className={cn("flex min-h-12 items-center gap-2 rounded-control border-[1.5px] px-3", local !== "OK" || (avail && avail !== "AVAILABLE") ? "border-cl-line" : "border-cl-blue")}>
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
            className="min-h-11 w-full min-w-0 bg-transparent text-body text-cl-charcoal outline-none placeholder:text-cl-slate disabled:cursor-not-allowed"
          />
          <span aria-live="polite" className="shrink-0 text-body-sm font-semibold text-cl-result-green-text">
            {checking ? <span className="font-normal text-cl-slate">{C.checking}</span> : avail === "AVAILABLE" ? C.available : null}
          </span>
        </div>
        <p id="username-hint" className="mt-1.5 min-h-5 text-caption text-cl-charcoal">
          {hint}
        </p>
        <ul id="username-rules" className="my-2 list-disc pl-4 text-caption text-cl-slate">
          {C.rules.map((r) => (
            <li key={r} className="my-0.5">
              {r}
            </li>
          ))}
        </ul>
        {username && <p className="my-2 rounded-card border border-cl-line p-3 text-body-sm text-cl-slate">{C.oldName(username)}</p>}
        <button type="submit" className={cn(btnPrimary, "mt-3")} disabled={!canSave}>
          {pending ? SETTINGS_COPY.saving : C.save}
        </button>
        <p role="status" className="mt-2 text-body-sm text-cl-charcoal">
          {message}
        </p>
      </form>
    </section>
  );
}
