import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Info, XCircle } from "lucide-react";
import { Container } from "@/components/ui/layout";
import { Icon } from "@/components/icons/icon";

/**
 * PRIVACY-1 Phase A — the shared pieces of the deletion screens (mockup 127). cl-* / semantic tokens only; 48 px
 * buttons; danger in coral, never a filled red button before the last step.
 */

export const PRIMARY_CLASS =
  "focus-ring inline-flex h-12 w-full items-center justify-center rounded-control bg-cl-blue px-5 text-body font-semibold text-cl-white shadow-e1 hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:opacity-60";
export const DANGER_OUTLINE_CLASS =
  "focus-ring inline-flex h-12 w-full items-center justify-center rounded-control border border-cl-coral-text bg-cl-white px-5 text-body font-semibold text-cl-coral-text hover:bg-cl-coral-tint disabled:cursor-not-allowed disabled:opacity-60";
export const DANGER_CLASS =
  "focus-ring inline-flex h-12 w-full items-center justify-center rounded-control bg-cl-coral-text px-5 text-body font-semibold text-cl-white shadow-e1 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";
export const QUIET_CLASS =
  "focus-ring inline-flex h-12 w-full items-center justify-center rounded-control border border-line bg-cl-white px-5 text-body font-semibold text-cl-charcoal hover:bg-cl-cloud";

export function DeletionScreen({ title, sub, children, marker }: { title: string; sub?: string; children: ReactNode; marker: string }) {
  return (
    <Container className="flex max-w-md flex-col gap-5 py-8 lg:py-12" data-account-deletion={marker}>
      <header className="flex flex-col gap-1.5">
        <h1 className="font-heading text-h1 font-semibold text-cl-charcoal">{title}</h1>
        {sub && <p className="text-body text-cl-slate">{sub}</p>}
      </header>
      {children}
    </Container>
  );
}

/** one line of the "What happens" list: lost (coral cross) or kept (info) */
export function HappensItem({ kind, children }: { kind: "lost" | "kept"; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-body text-cl-charcoal" data-happens={kind}>
      <Icon icon={kind === "lost" ? XCircle : Info} size={20} className={`mt-0.5 shrink-0 ${kind === "lost" ? "text-cl-coral-text" : "text-cl-blue-text"}`} />
      <span>{children}</span>
    </li>
  );
}

export function AmberBox({ title, children, marker }: { title: string; children?: ReactNode; marker?: string }) {
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-control border border-warning-300 bg-warning-50 px-4 py-3.5" data-amber-box={marker ?? ""}>
      <Icon icon={AlertTriangle} size={20} className="mt-0.5 shrink-0 text-warning-700" />
      <div className="flex flex-col gap-1">
        <p className="text-body font-semibold text-cl-charcoal">{title}</p>
        {children && <p className="text-body-sm text-cl-slate">{children}</p>}
      </div>
    </div>
  );
}

export function ErrorBox({ children, code }: { children: ReactNode; code?: string }) {
  return (
    <p role="alert" className="rounded-control border border-cl-coral-text bg-cl-coral-tint px-3.5 py-3 text-body-sm font-medium text-cl-coral-text" data-delete-error={code ?? ""}>
      {children}
    </p>
  );
}

/** Team members and the Owner (and anyone else the database refuses): no delete flow, "Ask the owner". */
export function AskTheOwner() {
  return (
    <DeletionScreen title="Ask the owner" sub="This account can't be deleted from here." marker="ask-owner">
      <p className="text-body text-cl-slate">
        Accounts that are part of the Courage Library team, or that run an institute, are closed by the owner. Ask the owner to close this account for you.
      </p>
      <Link href="/settings/profile" className={QUIET_CLASS}>
        Back to settings
      </Link>
    </DeletionScreen>
  );
}

export function TryAgain() {
  return (
    <DeletionScreen title="Something went wrong" sub="Nothing was changed." marker="unavailable">
      <Link href="/settings/profile" className={QUIET_CLASS}>
        Back to settings
      </Link>
    </DeletionScreen>
  );
}
