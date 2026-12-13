"use client";

import React, { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { studioControl, studioQuietAction } from "@/components/admin/studio/studio-page";
import { CategoryIcon } from "@/components/exams/category-icon";
import { LogoDrawer } from "@/components/admin/logos/logo-drawer";
import { CategoryMenu } from "@/components/admin/exam-onboarding/category-menu";
import { btnIcon, btnPrimary, btnSecondary, pillDraft, pillLive } from "@/components/admin/exam-onboarding/exams-ui";
import { cn } from "@/components/ui/cn";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { deleteCategoryAction, saveCategoryAction } from "@/app/(site)/admin/exams/logo-actions";
import { bodySlug } from "@/lib/logos/logo-upload-guard";
import type { AdminCategory } from "@/lib/exams/category-admin";

/**
 * HOME-1: exam categories (the home tiles and /exams/<category>). Card grid like Conducting bodies: icon (64 px), name,
 * address, exam counts, status. Admins open a card to edit it (one primary "Save category"), change its icon (the
 * LogoDrawer, same safe pipeline) and move it up / down; the internal category is shown but locked. Staff: read-only.
 * ADMIN-UX-5 (approved mockup section 1): green only for Live; position numbers; ↑ off on the first card, ↓ off on the
 * last; the icon kind as small text; the internal card top-aligned with "Never shown on the student site"; a ⋯ menu with
 * Edit name and address, View on student site ↗ and (ADMIN-DATA-1) Delete category… — admins, 0 exams, never internal;
 * the confirm names the category and its address, says the student page stops working, and needs the address typed;
 * the exam count opens the Exams tab filtered by the category.
 * Every action call is wrapped (a failure is an inline message, never the error boundary — LOGO-P0b).
 */
type Draft = { id: string | null; name: string; slug: string; slugTouched: boolean; shortDesc: string; displayOrder: number; isActive: boolean };
const FAILED = "The change could not be saved, so nothing was changed. Check your connection and try again.";
async function guarded<T>(call: () => Promise<T>): Promise<T | { success: false; message: string }> {
  try {
    return await call();
  } catch {
    return { success: false, message: FAILED };
  }
}
const failText = (r: { message?: string; error?: string }) => r.message || r.error || FAILED;

export function CategoriesPanel(props: { categories: AdminCategory[]; canEdit: boolean }) {
  return (
    <ToastProvider>
      <Panel {...props} />
    </ToastProvider>
  );
}

function Panel({ categories, canEdit }: { categories: AdminCategory[]; canEdit: boolean }) {
  const router = useRouter();
  const { show } = useToast();
  const uid = useId();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [iconFor, setIconFor] = useState<AdminCategory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveMsg, setMoveMsg] = useState<string | null>(null);
  // ADMIN-DATA-1: the delete confirm (the typed address must equal the category address)
  const [deleteFor, setDeleteFor] = useState<AdminCategory | null>(null);
  const [typed, setTyped] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const editable = categories.filter((c) => !c.isInternal);

  const open = (c: AdminCategory | null) => {
    setError(null);
    setDraft(c ? { id: c.id, name: c.name, slug: c.slug, slugTouched: true, shortDesc: c.shortDesc, displayOrder: c.displayOrder, isActive: c.isActive }
      : { id: null, name: "", slug: "", slugTouched: false, shortDesc: "", displayOrder: (editable.at(-1)?.displayOrder ?? 0) + 1, isActive: true });
  };
  const slugOf = (d: Draft) => (d.slugTouched ? d.slug : bodySlug(d.name));

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    const r = await guarded(() => saveCategoryAction({ id: draft.id, slug: slugOf(draft), name: draft.name, shortDesc: draft.shortDesc, displayOrder: draft.displayOrder, isActive: draft.isActive }));
    setBusy(false);
    if (!r.success) return setError(failText(r as { message?: string; error?: string }));
    setDraft(null);
    show({ tone: "success", title: draft.id ? "Category saved" : `${draft.name.trim()} added`, description: draft.id ? undefined : "Add its icon from its card, or keep the built-in one." });
    router.refresh();
  };

  const askDelete = (c: AdminCategory) => {
    setTyped("");
    setDeleteError(null);
    setDeleteFor(c);
  };
  const confirmDelete = async () => {
    if (!deleteFor) return;
    setBusy(true);
    setDeleteError(null);
    const r = await guarded(() => deleteCategoryAction({ id: deleteFor.id, confirmSlug: typed.trim().toLowerCase() }));
    setBusy(false);
    if (!r.success) return setDeleteError(failText(r as { message?: string; error?: string }));
    show({ tone: "success", title: `${deleteFor.name} deleted`, description: `/exams/${deleteFor.slug} no longer works.` });
    setDeleteFor(null);
    router.refresh();
  };

  // swap the order with the neighbour (two audited saves)
  const move = async (c: AdminCategory, dir: -1 | 1) => {
    const i = editable.findIndex((x) => x.id === c.id);
    const other = editable[i + dir];
    if (!other) return;
    setMoveMsg(null);
    const a = await guarded(() => saveCategoryAction({ id: c.id, slug: c.slug, name: c.name, shortDesc: c.shortDesc, displayOrder: other.displayOrder, isActive: c.isActive }));
    const b = a.success ? await guarded(() => saveCategoryAction({ id: other.id, slug: other.slug, name: other.name, shortDesc: other.shortDesc, displayOrder: c.displayOrder, isActive: other.isActive })) : a;
    if (!a.success || !b.success) setMoveMsg(failText((a.success ? b : a) as { message?: string; error?: string }));
    router.refresh();
  };

  // ADMIN-UX-5 (approved mockup section 1): the card's status — green ONLY for Live (shown, with an active exam);
  // Coming soon, Hidden and Internal are neutral
  const statusOf = (c: AdminCategory): "live" | "soon" | "hidden" | "internal" =>
    c.isInternal ? "internal" : !c.isActive ? "hidden" : c.activeExams > 0 ? "live" : "soon";
  const STATUS_LABEL = { live: "Live", soon: "Coming soon", hidden: "Hidden", internal: "Internal" } as const;
  // the Exams tab filtered by this category (?category=<id>; internal exams are listed only with ?internal=1)
  const examsHref = (c: AdminCategory) => `/admin/exams?category=${c.id}${c.isInternal ? "&internal=1" : ""}`;

  return (
    <section aria-labelledby="categories-title" data-categories-panel="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="categories-title" className="text-base font-semibold text-fg">
            Exam categories
          </h2>
          <p className="mt-1 text-[13px] text-fg-secondary">
            Shown as tiles on the home page in this order. A category with no active exam shows &quot;Coming soon&quot;.
            {canEdit ? "" : " Only admins can change categories."}
          </p>
        </div>
        {canEdit && (
          <button type="button" className={btnSecondary} onClick={() => open(null)} data-add-category="">
            <Plus aria-hidden="true" className="size-4" /> Add category
          </button>
        )}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-fg-secondary" data-category-legend="">
        <span>
          <Chip tone="ok">Live</Chip> students can take exams
        </span>
        <span>
          <Chip tone="neutral">Coming soon</Chip> visible, no active exam
        </span>
      </p>
      {moveMsg && (
        <p role="alert" className="mt-3 rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-800">
          {moveMsg}
        </p>
      )}
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Exam categories">
        {categories.map((c) => {
          const pos = editable.findIndex((x) => x.id === c.id);
          const status = statusOf(c);
          const first = pos <= 0;
          const last = pos < 0 || pos >= editable.length - 1;
          return (
            <li key={c.id} className={`flex flex-col rounded-card border border-line ${c.isInternal ? "bg-ink-50/60" : "bg-white"}`} data-category={c.slug} data-category-status={status}>
              <div className="flex flex-1 items-start gap-3.5 p-4" data-category-body="">
                <CategoryIcon category={c} px={52} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {pos >= 0 && (
                      <span className="rounded-badge bg-ink-50 px-1.5 text-[12px] font-semibold text-fg-secondary" data-category-pos={pos + 1}>
                        <span className="sr-only">Position </span>
                        {pos + 1}
                      </span>
                    )}
                    <h3 className="min-w-0 flex-1 truncate text-[16px] font-semibold text-fg">{c.name}</h3>
                    {!c.isInternal && (
                      <CategoryMenu
                        name={c.name}
                        slug={c.slug}
                        live={status === "live"}
                        onEdit={canEdit ? () => open(c) : null}
                        onDelete={canEdit && c.totalExams === 0 ? () => askDelete(c) : null}
                      />
                    )}
                  </div>
                  <p className="font-mono text-[12px] text-fg-secondary">/exams/{c.slug}</p>
                  <p className="text-[13px] text-fg-secondary">
                    {c.activeExams} active ·{" "}
                    <Link href={examsHref(c)} className="focus-ring inline-flex min-h-12 items-center rounded-badge font-semibold text-link underline-offset-2 hover:underline" data-category-exams="">
                      {c.totalExams} total exam{c.totalExams === 1 ? "" : "s"}
                      <span aria-hidden="true">&nbsp;↗</span>
                      <span className="sr-only"> (the Exams tab, filtered by {c.name})</span>
                    </Link>
                  </p>
                  <Chip tone={status === "live" ? "ok" : "neutral"}>{STATUS_LABEL[status]}</Chip>
                </div>
              </div>
              <div className="flex min-h-12 items-center gap-1 border-t border-line px-2" data-category-footer="">
                {c.isInternal ? (
                  <span className="px-2 text-[12px] text-fg-secondary">Never shown on the student site</span>
                ) : (
                  <>
                    {canEdit ? (
                      <button type="button" className={cn(studioQuietAction, "min-h-12")} onClick={() => setIconFor(c)} data-category-icon-edit="">
                        {c.icon ? "Change icon" : "Upload icon"}
                      </button>
                    ) : null}
                    <span className={`text-[12px] text-fg-secondary ${canEdit ? "" : "px-2"}`} data-category-icon-kind={c.icon ? "upload" : "built-in"}>
                      {canEdit ? "· " : ""}
                      {c.icon ? "uploaded" : "built-in"}
                      {canEdit ? "" : " icon"}
                    </span>
                    {canEdit && (
                      <span className="ml-auto flex gap-1">
                        <button type="button" className={cn(btnIcon, "disabled:border-cl-line disabled:text-cl-fog")} aria-label={`Move ${c.name} up`} disabled={first} onClick={() => move(c, -1)} data-category-up="">
                          <ArrowUp aria-hidden="true" className="size-4" />
                        </button>
                        <button type="button" className={cn(btnIcon, "disabled:border-cl-line disabled:text-cl-fog")} aria-label={`Move ${c.name} down`} disabled={last} onClick={() => move(c, 1)} data-category-down="">
                          <ArrowDown aria-hidden="true" className="size-4" />
                        </button>
                      </span>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {canEdit && draft && (
        <StudioDrawer
          open
          onClose={() => setDraft(null)}
          title={draft.id ? `Edit ${draft.name || "category"}` : "Add a category"}
          subtitle="Shown on the home page and at /exams/<address>."
          footer={
            <>
              <button type="button" className={btnSecondary} onClick={() => setDraft(null)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} onClick={save} disabled={busy || draft.name.trim().length < 2 || !slugOf(draft)} data-category-save="">
                {busy ? "Saving…" : "Save category"}
              </button>
            </>
          }
        >
          <div className="grid gap-4" data-category-drawer="">
            <label className="text-[13px] font-semibold text-fg" htmlFor={`${uid}-name`}>
              Name
              <input id={`${uid}-name`} value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={`${studioControl} mt-1 min-h-12`} placeholder="Railway" />
            </label>
            <label className="text-[13px] font-semibold text-fg" htmlFor={`${uid}-slug`}>
              Address
              <span className="mt-1 flex items-center gap-1 font-mono text-[13px] font-normal text-fg-secondary">
                /exams/
                <input id={`${uid}-slug`} value={slugOf(draft)} maxLength={40} onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase(), slugTouched: true })} className={`${studioControl} min-h-12 font-mono`} />
              </span>
            </label>
            <label className="text-[13px] font-semibold text-fg" htmlFor={`${uid}-desc`}>
              One line (optional)
              <input id={`${uid}-desc`} value={draft.shortDesc} maxLength={140} onChange={(e) => setDraft({ ...draft, shortDesc: e.target.value })} className={`${studioControl} mt-1 min-h-12`} placeholder="Railway recruitment exams: NTPC, Group D, ALP and more." />
            </label>
            <label className="text-[13px] font-semibold text-fg" htmlFor={`${uid}-order`}>
              Order on the home page
              <input id={`${uid}-order`} type="number" min={0} max={999} value={draft.displayOrder} onChange={(e) => setDraft({ ...draft, displayOrder: Number(e.target.value) || 0 })} className={`${studioControl} mt-1 min-h-12 w-28`} />
            </label>
            <label className="flex min-h-12 items-center gap-2 text-[14px] font-semibold text-fg">
              <input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} className="size-5" />
              Shown on the site
            </label>
            {error && (
              <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-800" data-category-error="">
                {error}
              </p>
            )}
          </div>
        </StudioDrawer>
      )}

      {canEdit && deleteFor && (
        <StudioDrawer
          open
          onClose={() => setDeleteFor(null)}
          title={`Delete ${deleteFor.name}?`}
          subtitle="This cannot be undone."
          footer={
            <>
              <button type="button" className={btnSecondary} onClick={() => setDeleteFor(null)} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className={cn(btnSecondary, "border-danger-200 text-danger-800 hover:bg-danger-50")}
                onClick={confirmDelete}
                disabled={busy || typed.trim().toLowerCase() !== deleteFor.slug}
                data-category-delete-confirm=""
              >
                {busy ? "Deleting…" : "Delete category"}
              </button>
            </>
          }
        >
          <div className="grid gap-4" data-category-delete-drawer="">
            <div role="alert" className="rounded-card border border-danger-200 bg-danger-50 p-3 text-[13px] text-danger-800" data-category-delete-warning="">
              <p className="font-semibold">
                Delete the category “{deleteFor.name}” (/exams/{deleteFor.slug})?
              </p>
              <p className="mt-1">The student page /exams/{deleteFor.slug} will stop working. The category has no exams.</p>
            </div>
            <label className="text-[13px] font-semibold text-fg" htmlFor={`${uid}-delete`}>
              Type the address <span className="font-mono">{deleteFor.slug}</span> to confirm
              <input
                id={`${uid}-delete`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={`${studioControl} mt-1 min-h-12 font-mono`}
                data-category-delete-input=""
              />
            </label>
            {deleteError && (
              <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-800" data-category-delete-error="">
                {deleteError}
              </p>
            )}
          </div>
        </StudioDrawer>
      )}

      {canEdit && iconFor && (
        <LogoDrawer
          open
          onClose={() => setIconFor(null)}
          mode={{ kind: "CATEGORY", id: iconFor.id, name: iconFor.name }}
          current={iconFor.icon}
          previewExamTitle={iconFor.name}
          canRemove
          onDone={(d) => {
            setIconFor(null);
            show({ tone: "success", title: d.action === "removed" ? `${iconFor.name}: built-in icon again` : `${iconFor.name}: icon saved` });
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

/** ADMIN-UX-5: the shared Design System v2 pills — green ONLY for Live, every other status neutral */
function Chip({ tone, children }: { tone: "ok" | "neutral"; children: React.ReactNode }) {
  return (
    <span className={tone === "ok" ? pillLive : pillDraft} data-category-pill={tone}>
      {children}
    </span>
  );
}
