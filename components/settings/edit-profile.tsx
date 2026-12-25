"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { FIELD_ERROR_CLASS, FieldError, FormError } from "@/components/forms/form-error";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { ANIMAL_NAME, AVATAR_ANIMALS, resolveAvatar, usernameInitials, type AvatarChoice } from "@/lib/settings/avatar";
import { DISPLAY_NAME_MAX, cleanDisplayName } from "@/lib/settings/nav";
import { saveProfileAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import { Popup, PopupActions, PopupText } from "./popup";
import { btn, btnPrimary, fieldLabel, hint, inputCls } from "./settings-ui";

const C = SETTINGS_COPY.editProfile;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };

/**
 * ONBOARD-FIX-1 (mockup v4) — the pencil on the Profile page (aria-label "Edit profile") and its popup: the Courage animal
 * (the 10 student animals or initials from the Courage ID — never the tiger, never the real name) and the display name
 * ("Not shown to other students", owner 25 Dec 2026). Saved on the student's own row (saveProfileAction); the page stays.
 */
export function EditProfile({ avatarChoice, username, displayName, initiallyOpen }: { avatarChoice: string | null; username: string | null; displayName: string | null; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <button
        type="button"
        aria-label={C.title}
        title={C.title}
        onClick={() => setOpen(true)}
        className="focus-ring absolute right-[18px] top-[18px] grid size-[42px] place-items-center rounded-[12px] border border-cl-line bg-cl-white text-cl-slate hover:border-cl-blue-text hover:text-cl-blue-text"
        data-edit-profile=""
      >
        <Icon icon={Pencil} size={18} />
      </button>
      <Popup name="edit-profile" open={open} onClose={() => setOpen(false)} icon={Pencil} title={C.title}>
        <EditProfileForm avatarChoice={avatarChoice} username={username} displayName={displayName} onClose={() => setOpen(false)} />
      </Popup>
    </>
  );
}

function EditProfileForm({ avatarChoice, username, displayName, onClose }: { avatarChoice: string | null; username: string | null; displayName: string | null; onClose: () => void }) {
  const router = useRouter();
  const current = resolveAvatar(avatarChoice, username);
  const [picked, setPicked] = useState<AvatarChoice>(current.kind === "animal" ? current.animal : "initials");
  const [name, setName] = useState(displayName ?? "");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nameOk = cleanDisplayName(name) !== null;
  const showNameError = tried && !nameOk;
  const choices: AvatarChoice[] = [...AVATAR_ANIMALS, "initials"];
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!nameOk) {
          document.getElementById("display-name")?.focus();
          return;
        }
        setError(null);
        start(async () => {
          const r = await saveProfileAction({ choice: picked, displayName: name }).catch(() => ({ code: "FAILED" as const }));
          if (r.code === "SAVED") {
            router.refresh();
            onClose();
          } else setError(r.code === "INVALID" ? C.displayNameBad : (ERR[r.code] ?? SETTINGS_COPY.error));
        });
      }}
    >
      <PopupText>{C.sub}</PopupText>
      <p id="avatar-label" className={fieldLabel}>
        {C.avatar}
      </p>
      <div role="radiogroup" aria-labelledby="avatar-label" className="mb-3.5 grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2.5">
        {choices.map((c) => {
          const on = picked === c;
          const label = c === "initials" ? `${C.initials} (${usernameInitials(username)})` : ANIMAL_NAME[c];
          return (
            <button key={c} type="button" role="radio" aria-checked={on} aria-label={label} onClick={() => setPicked(c)} className={cn("focus-ring grid aspect-square place-items-center rounded-full border-2 p-0.5", on ? "border-cl-blue" : "border-transparent hover:border-cl-line")} data-avatar-choice={c}>
              <CourageAvatar resolved={c === "initials" ? { kind: "initials", text: usernameInitials(username) } : { kind: "animal", animal: c }} size={56} decorative />
            </button>
          );
        })}
      </div>
      <label htmlFor="display-name" className={fieldLabel}>
        {C.displayName}
      </label>
      <input
        id="display-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={DISPLAY_NAME_MAX}
        autoComplete="name"
        aria-invalid={showNameError || undefined}
        aria-describedby={showNameError ? "display-name-error" : "display-name-hint"}
        className={cn(inputCls, showNameError && FIELD_ERROR_CLASS)}
      />
      {showNameError ? (
        <div className="mt-1.5">
          <FieldError id="display-name-error">{C.displayNameBad}</FieldError>
        </div>
      ) : (
        <p id="display-name-hint" className={hint}>
          {C.displayNameHint}
        </p>
      )}
      {error && (
        <FormError id="edit-profile-error" className="mt-3">
          {error}
        </FormError>
      )}
      <PopupActions>
        <button type="button" className={btn} onClick={onClose}>
          {SETTINGS_COPY.cancel}
        </button>
        <button type="submit" className={btnPrimary} disabled={pending}>
          {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
        </button>
      </PopupActions>
    </form>
  );
}
