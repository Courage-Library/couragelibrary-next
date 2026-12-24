"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { SETTINGS_COPY } from "@/content/settings";
import { logoutAction } from "@/app/(site)/auth/actions";
import { btnSecondary } from "./settings-frame";

const C = SETTINGS_COPY.account;

/**
 * ONBOARD-1 Phase C v3 — "Sign out of all devices", with a confirm step. It submits THE existing sign-out (logoutAction:
 * signOut({ scope: "global" }) — every session of this user ends, then the sign-in page). No new auth code.
 */
export function SignOutAll() {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="focus-ring flex min-h-14 w-full items-center gap-3.5 px-4 py-3 text-left hover:bg-cl-cloud sm:px-5" aria-expanded={false} data-signout-all="">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-body-sm">
          <span className="font-semibold text-danger-700">{C.signOutAll}</span>
          <span className="text-caption text-cl-slate">{C.signOutAllNote}</span>
        </span>
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-cl-slate" />
      </button>
    );
  }
  return (
    <div role="group" aria-labelledby="signout-all-title" className="flex flex-col gap-3 px-4 py-4 sm:px-5" data-signout-confirm="">
      <p id="signout-all-title" className="text-body-sm font-semibold text-cl-charcoal">
        {C.confirmTitle}
      </p>
      <p className="text-body-sm text-cl-slate">{C.confirmBody}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <form action={logoutAction} className="sm:w-auto">
          <button type="submit" className="focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-control bg-danger-700 px-5 text-body font-semibold text-white hover:bg-danger-800 sm:w-auto">
            {C.confirm}
          </button>
        </form>
        <button type="button" onClick={() => setOpen(false)} className={`${btnSecondary} sm:w-auto`}>
          {C.cancel}
        </button>
      </div>
    </div>
  );
}
