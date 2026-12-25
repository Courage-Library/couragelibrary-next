"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Eye, Trophy, type LucideIcon } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { IconBox } from "./settings-ui";
import { SETTINGS_COPY } from "@/content/settings";
import { setLeaderboardOptInAction, setProfileVisibilityAction } from "@/app/(site)/settings/profile/actions";

const C = SETTINGS_COPY.privacy;
const MSG: Record<string, string> = {
  PUBLIC: "Your profile is public.",
  PRIVATE: "Your profile is private.",
  OPTED_IN: "You are shown on mock leaderboards.",
  OPTED_OUT: "You are not shown on mock leaderboards.",
  NEED_USERNAME: C.usernameNeeded,
  NEED_ADULT_CONFIRMATION: C.adultNeeded,
  NOT_SIGNED_IN: SETTINGS_COPY.signedOut,
  FAILED: SETTINGS_COPY.error,
};

/**
 * ONBOARD-1 Phase C v3 → ONBOARD-FIX-1 (mockup v4: the same row style as every pane, with icons) — Settings › Privacy › Visibility: Public profile and mock leaderboards as switches, today's rules
 * unchanged (F8 + LEADERBOARD: both off by default, 18+ only — a student who has not confirmed sees the confirm box first —
 * boards of at least 30 students). The same server actions as before; the database decides.
 */
export function PrivacySwitches(props: { username: string | null; profilePublic: boolean; adultConfirmed: boolean; leaderboardOptIn: boolean }) {
  const [pub, setPub] = useState(props.profilePublic);
  const [lb, setLb] = useState(props.leaderboardOptIn);
  const [adult, setAdult] = useState(props.adultConfirmed);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const confirmed = props.adultConfirmed;

  const toggle = (which: "pub" | "lb") =>
    start(async () => {
      if (which === "pub") {
        const code = await setProfileVisibilityAction({ public: !pub, confirmAdult: !confirmed && adult }).catch(() => "FAILED" as const);
        if (code === "PUBLIC") setPub(true);
        if (code === "PRIVATE") setPub(false);
        setMsg(MSG[code] ?? MSG.FAILED);
      } else {
        const code = await setLeaderboardOptInAction({ optIn: !lb, confirmAdult: !confirmed && adult, keepPublic: pub }).catch(() => "FAILED" as const);
        if (code === "OPTED_IN") setLb(true);
        if (code === "OPTED_OUT") setLb(false);
        setMsg(MSG[code] ?? MSG.FAILED);
      }
    });
  const needsAdult = !confirmed && !adult;

  return (
    <>
      <ul className="overflow-hidden rounded-card border border-cl-line bg-cl-white" data-visibility="">
        <SwitchRow icon={Eye} label={C.publicProfile} note={C.publicNote} on={pub} disabled={pending || (!pub && (needsAdult || !props.username))} onToggle={() => toggle("pub")} id="sw-public" />
        <SwitchRow icon={Trophy} label={C.leaderboards} note={C.leaderboardsNote} on={lb} disabled={pending || (!lb && needsAdult)} onToggle={() => toggle("lb")} id="sw-boards" />
        {!confirmed && (
          <li className="border-t border-cl-line px-4 py-2">
            <label className="flex min-h-12 items-center gap-3 text-body-sm text-cl-charcoal">
              <input type="checkbox" className="size-5 accent-cl-blue" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
              {C.adultConfirm}
            </label>
          </li>
        )}
      </ul>
      {pub && props.username && (
        <Link href={`/u/${props.username}`} className="focus-ring mt-2 inline-flex min-h-12 items-center text-body-sm font-semibold text-cl-blue-text hover:underline">
          {C.seePublic}
        </Link>
      )}
      <p role="status" className="mt-2 text-body-sm text-cl-slate">
        {msg}
      </p>
    </>
  );
}

function SwitchRow({ id, icon, label, note, on, disabled, onToggle }: { id: string; icon: LucideIcon; label: string; note: string; on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <li className="flex min-h-[60px] items-center gap-3.5 border-b border-cl-line px-4 py-3.5 text-[14.5px] last:border-b-0" data-switch-row={id}>
      <IconBox icon={icon} />
      <span className="flex min-w-0 flex-1 flex-col">
        <b id={`${id}-label`} className="font-semibold text-cl-charcoal">
          {label}
        </b>
        <span className="text-[13px] text-cl-slate">{note}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={`${id}-label`}
        disabled={disabled}
        onClick={onToggle}
        className="focus-ring inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={cn("relative inline-block h-6 w-11 rounded-full", on ? "bg-cl-blue" : "bg-cl-line")}>
          <span className={cn("absolute top-[3px] size-[18px] rounded-full bg-cl-white shadow-e1", on ? "left-[23px]" : "left-[3px]")} />
        </span>
      </button>
    </li>
  );
}
