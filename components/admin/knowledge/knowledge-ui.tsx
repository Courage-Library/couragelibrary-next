import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { PillRouteTabs } from "@/components/admin/pill-tabs";
import { KNOWLEDGE_ROUTES, stepBar, type ChipKind, type DocStage } from "@/lib/admin/knowledge-view";

/**
 * ADMIN-UX-6 (decision 139): the shared bits of the Knowledge screens — route tabs (Modules · Write · Queue, pill tabs
 * §17), the status pill (text always present, never colour alone; no amber — BRAND-1 B-08), the step bar, and the ghost
 * button. One blue primary per screen is each screen's own job (btnPrimary from exams-ui).
 */
export function KnowledgeTabs({ current, queueCount }: { current: keyof typeof KNOWLEDGE_ROUTES | null; queueCount: number }) {
  return (
    <PillRouteTabs
      label="Knowledge"
      current={current ? KNOWLEDGE_ROUTES[current] : null}
      tabs={[
        { href: KNOWLEDGE_ROUTES.modules, label: "Modules" },
        { href: KNOWLEDGE_ROUTES.write, label: "Write" },
        { href: KNOWLEDGE_ROUTES.queue, label: "Queue", count: queueCount > 0 ? queueCount : undefined },
      ]}
      data-knowledge-tabs=""
    />
  );
}

const PILL = "inline-flex items-center whitespace-nowrap rounded-badge border px-2.5 py-0.5 text-caption font-semibold";
export const CHIP_CLASS: Record<ChipKind, string> = {
  published: cn(PILL, "border-success-200 bg-success-50 text-success-800"),
  review: cn(PILL, "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text"),
  approved: cn(PILL, "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text"),
  draft: cn(PILL, "border-cl-line bg-cl-white text-cl-charcoal"),
  none: cn(PILL, "border-cl-line bg-cl-cloud text-cl-slate"),
  rejected: cn(PILL, "border-danger-200 bg-danger-50 text-danger-800"),
};

export function KnowledgePill({ kind, children }: { kind: ChipKind; children: React.ReactNode }) {
  return (
    <span className={CHIP_CLASS[kind]} data-knowledge-pill={kind}>
      {children}
    </span>
  );
}

export const btnGhost =
  "adm-btn-text focus-ring inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control px-4 text-body-sm font-semibold text-cl-blue-text transition-colors duration-120 ease-standard hover:bg-cl-blue-tint disabled:cursor-not-allowed disabled:text-cl-slate";

export function StepBar({ stage }: { stage: DocStage }) {
  const steps = stepBar(stage);
  return (
    <ol className="flex min-w-0 flex-wrap items-center gap-y-2" aria-label="Progress" data-knowledge-steps={stage}>
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center" aria-current={s.state === "current" ? "step" : undefined} data-step-state={s.state}>
          <span className={cn("flex items-center gap-2 py-1.5 pr-3 text-body-sm", s.state === "current" ? "font-semibold text-cl-charcoal" : "text-cl-slate")}>
            <span
              aria-hidden="true"
              className={cn(
                "grid size-6 place-items-center rounded-full border text-caption font-bold",
                s.state === "done" && "border-transparent bg-success-50 text-success-800",
                s.state === "current" && "border-cl-blue bg-cl-blue text-cl-white",
                s.state === "todo" && "border-cl-line bg-cl-cloud text-cl-slate",
              )}
            >
              {s.state === "done" ? <Check className="size-3.5" /> : i + 1}
            </span>
            {s.label}
            <span className="sr-only">{s.state === "done" ? " (done)" : s.state === "current" ? " (current step)" : ""}</span>
          </span>
          {i < steps.length - 1 && <span aria-hidden="true" className="mr-3 h-0.5 w-7 bg-cl-line" />}
        </li>
      ))}
    </ol>
  );
}

export function KnowledgeHeader({ title, lead, children }: { title: string; lead?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        <h1 className="text-h1 font-semibold text-cl-charcoal">{title}</h1>
        {lead && <p className="mt-1 text-body-sm text-cl-slate">{lead}</p>}
      </div>
      {children && <div className="flex min-w-0 flex-wrap items-end gap-2.5">{children}</div>}
    </div>
  );
}

export function Notice({ kind, children }: { kind: "ok" | "error"; children: React.ReactNode }) {
  return (
    <p
      role={kind === "error" ? "alert" : "status"}
      className={cn(
        "rounded-control border px-4 py-3 text-body-sm",
        kind === "ok" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800",
      )}
    >
      {children}
    </p>
  );
}
