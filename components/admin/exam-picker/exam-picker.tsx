"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Search } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { RECENT_KEY, cleanRecent, filterExams, groupExams, pickerCategories, pickerValue, pushRecent, type PickerExam, type PickerValueKey } from "@/lib/admin/exam-picker-core";

/**
 * ADMIN-UX-2 fixes (decision 134): the reusable exam picker. A button showing the exam and its Live / Draft tag opens a
 * popover: type to search, category chips, exams grouped by category, "Recent" (the last 5 picked in this browser —
 * convenience only, never trusted). Combobox + listbox pattern: arrows, Home / End, Enter, Esc.
 * Without JavaScript (and before hydration) a native <select> is shown, so the page always works.
 * Internal (QA) exams are left out by the page on the server; this component never decides who sees what.
 *
 * ADMIN-UX-5 (owner decision 137, "exam picker everywhere"): one picker for every admin exam choice, in one of three modes —
 *   - navigate (`action` + `param`): pushes `<action>?<param>=<value>` (GET form without JS) — the ADMIN-UX-2 behaviour;
 *   - form field (`name`): a hidden input `<name>=<value>` inside the page's own form (a named native select without JS);
 *   - change (`onChange`): hands the value to the page's existing handler (its own URL / state logic, unchanged).
 * `valueKey` keeps each page's value format (an exam id, or the exam slug where the page used slugs); `allowAll` adds the
 * page's existing "All exams" option with its existing value; `hideTag` hides the Live / Draft tag where the page shows
 * its own status. The picker never changes a field name or a value format: the page passes today's.
 */
export type AdminPath = `/admin/${string}`;

interface PickerBase {
  exams: PickerExam[];
  /** the selected VALUE (an exam id, or a slug with valueKey "slug"), or the allowAll value */
  selectedId: string;
  valueKey?: PickerValueKey;
  label?: string;
  /** hide the Live / Draft tag (pages that show their own status) */
  hideTag?: boolean;
  /** an "All exams" option with the page's existing value (e.g. "ALL") */
  allowAll?: { value: string; label: string };
}
interface NavigateMode {
  /** the GET form action and the page the picker navigates to (?<param>=<value>) — an admin page only (typed), so the
   * picker never leaves admin on the client (ADMIN-SHELL AS-4) */
  action: AdminPath;
  param?: string;
  name?: never;
  onChange?: never;
}
interface FieldMode {
  /** the form field name the page's form submits (unchanged from the control it replaces) */
  name: string;
  onChange?: (value: string) => void;
  action?: never;
  param?: never;
}
interface ChangeMode {
  onChange: (value: string) => void;
  action?: never;
  param?: never;
  name?: never;
}
export type ExamPickerProps = PickerBase & (NavigateMode | FieldMode | ChangeMode);

const tagClass = (live: boolean) =>
  cn(
    "inline-flex shrink-0 items-center rounded-badge border px-1.5 py-0.5 text-caption font-semibold",
    live ? "border-cl-result-green-text/30 bg-cl-result-green-surface text-cl-result-green-text" : "border-warning-200 bg-warning-50 text-warning-800",
  );

export function StatusTag({ live }: { live: boolean }) {
  return (
    <span className={tagClass(live)} data-exam-tag={live ? "live" : "draft"}>
      {live ? "Live" : "Draft"}
    </span>
  );
}

type Opt = { key: string; value: string; label: string; exam: PickerExam | null };

export function ExamPicker(props: ExamPickerProps) {
  const { exams, selectedId, valueKey = "id", label = "Exam", hideTag = false, allowAll } = props;
  const action = "action" in props ? props.action : undefined;
  const param = ("param" in props ? props.param : undefined) ?? "exam";
  const name = "name" in props ? props.name : undefined;
  const onChange = props.onChange;
  const mode: "navigate" | "field" | "change" = action ? "navigate" : name ? "field" : "change";

  const router = useRouter();
  const uid = useId();
  const [pending, start] = useTransition();
  const [enhanced, setEnhanced] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [value, setValue] = useState(selectedId);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => setValue(selectedId), [selectedId]);

  const valueOf = (e: PickerExam) => pickerValue(e, valueKey);
  const isAll = Boolean(allowAll && value === allowAll.value);
  const selected = isAll ? null : (exams.find((e) => valueOf(e) === value) ?? null);
  const known = useMemo(() => new Set(exams.map((e) => e.id)), [exams]);
  const byId = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);
  const chips = useMemo(() => pickerCategories(exams), [exams]);

  useEffect(() => {
    setEnhanced(true);
    try {
      setRecent(cleanRecent(JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]"), known));
    } catch {
      setRecent([]);
    }
  }, [known]);

  const matches = useMemo(() => filterExams(exams, query, category), [exams, query, category]);
  const unfiltered = !query.trim() && !category;
  const groups = useMemo(() => {
    const g = groupExams(matches);
    const rec = unfiltered && recent.length > 0 ? recent.map((id) => byId.get(id)).filter((e): e is PickerExam => Boolean(e)) : [];
    return rec.length ? [{ key: "__recent", label: "Recent", exams: rec }, ...g] : g;
  }, [matches, unfiltered, recent, byId]);
  // option ids are unique per group (an exam can show in Recent and in its category); "All exams" first when offered
  const flat = useMemo<Opt[]>(
    () => [
      ...(allowAll && unfiltered ? [{ key: "__all", value: allowAll.value, label: allowAll.label, exam: null }] : []),
      ...groups.flatMap((g) => g.exams.map((e) => ({ key: `${g.key}:${e.id}`, value: pickerValue(e, valueKey), label: e.title, exam: e }))),
    ],
    [allowAll, unfiltered, groups, valueKey],
  );
  const optionId = (key: string) => `${uid}-opt-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  useEffect(() => {
    if (!open) return;
    setActive((cur) => (cur && flat.some((o) => o.key === cur) ? cur : (flat[0]?.key ?? null)));
  }, [open, flat]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open || !active) return;
    document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    setQuery("");
    if (refocus) buttonRef.current?.focus();
  };
  const choose = (o: Opt) => {
    if (o.exam) {
      const id = o.exam.id;
      try {
        const next = pushRecent(recent, id);
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        setRecent(next);
      } catch {
        /* storage blocked: Recent is convenience only */
      }
    }
    close();
    if (o.value === value) return;
    setValue(o.value);
    if (mode === "navigate" && action) {
      const href: AdminPath = `${action}?${param}=${encodeURIComponent(o.value)}`;
      start(() => router.push(href));
      return;
    }
    onChange?.(o.value);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const i = flat.findIndex((o) => o.key === active);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(flat[Math.min(flat.length - 1, i + 1)]?.key ?? null);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(flat[Math.max(0, i - 1)]?.key ?? null);
    } else if (e.key === "Home" && flat.length) {
      e.preventDefault();
      setActive(flat[0].key);
    } else if (e.key === "End" && flat.length) {
      e.preventDefault();
      setActive(flat[flat.length - 1].key);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = flat[i];
      if (o) choose(o);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  const labelId = `${uid}-label`;
  const listId = `${uid}-list`;
  const count = flat.filter((o) => o.exam).length;
  const dataAttrs = { "data-exam-picker": "", "data-exam-picker-mode": mode, "data-exam-picker-value-key": valueKey };

  // no JavaScript (or not hydrated yet): a native select — in a GET form (navigate), named inside the page's form (field)
  if (!enhanced) {
    const options = (
      <>
        {allowAll && <option value={allowAll.value}>{allowAll.label}</option>}
        {groupExams(exams).map((g) => (
          <optgroup key={g.key} label={g.label}>
            {g.exams.map((e) => (
              <option key={e.id} value={valueOf(e)}>
                {hideTag ? e.title : `${e.title} · ${e.isActive ? "Live" : "Draft"}`}
              </option>
            ))}
          </optgroup>
        ))}
      </>
    );
    const selectClass = "focus-ring h-12 w-full rounded-control border border-cl-line bg-cl-white px-3 text-body font-medium text-cl-charcoal sm:w-64";
    const labelEl = (
      <label htmlFor={`${uid}-select`} className="text-caption font-medium text-cl-slate">
        {label}
      </label>
    );
    if (mode === "navigate") {
      return (
        <form method="get" action={action} className="flex w-full flex-col gap-1.5 sm:w-auto" {...dataAttrs} data-exam-picker-fallback="">
          {labelEl}
          <div className="flex gap-2">
            <select id={`${uid}-select`} name={param} defaultValue={value} className={selectClass}>
              {options}
            </select>
            <button type="submit" className="focus-ring h-12 rounded-control border border-cl-line bg-cl-white px-4 text-body font-medium text-cl-charcoal">
              Show
            </button>
          </div>
        </form>
      );
    }
    return (
      <div className="flex w-full flex-col gap-1.5 sm:w-auto" {...dataAttrs} data-exam-picker-fallback="">
        {labelEl}
        <select
          id={`${uid}-select`}
          name={name}
          required={mode === "field" || undefined}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            onChange?.(e.target.value);
          }}
          className={selectClass}
        >
          {options}
        </select>
      </div>
    );
  }

  return (
    <div ref={boxRef} className="relative flex w-full flex-col gap-1.5 sm:w-auto" {...dataAttrs} aria-busy={pending || undefined}>
      <span id={labelId} className="text-caption font-medium text-cl-slate">
        {label}
      </span>
      {/* the form gets only a value the picker shows (never a hidden / unknown exam) */}
      {mode === "field" && <input type="hidden" name={name} value={selected || isAll ? value : ""} data-exam-picker-field={name} />}
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${uid}-value`}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="focus-ring flex h-12 w-full items-center gap-2 rounded-control border border-cl-line bg-cl-white px-3 text-left text-body font-medium text-cl-charcoal hover:border-cl-slate sm:w-72"
        data-exam-picker-button=""
      >
        <span id={`${uid}-value`} className="min-w-0 flex-1 truncate">
          {isAll ? allowAll?.label : (selected?.title ?? "Choose an exam")}
        </span>
        {!hideTag && selected && <StatusTag live={selected.isActive} />}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={`Choose ${label.toLowerCase()}`}
          className="absolute left-0 top-full z-40 mt-2 flex max-h-[min(32rem,55dvh)] w-[min(24rem,calc(100vw-2rem))] flex-col rounded-card border border-cl-line bg-cl-white p-3 shadow-e2"
          data-exam-picker-popover=""
        >
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label={`Search ${label.toLowerCase()}s`}
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active ? optionId(active) : undefined}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKey}
              placeholder="Search exams"
              autoComplete="off"
              className="focus-ring h-12 w-full rounded-control border border-cl-line bg-cl-white pl-9 pr-3 text-body text-cl-charcoal placeholder:text-cl-slate"
              data-exam-picker-search=""
            />
          </div>
          {chips.length > 1 && (
            <div role="group" aria-label="Category" className="mt-2 flex flex-wrap gap-1.5" data-exam-picker-chips="">
              {[{ id: null as string | null, name: "All" }, ...chips].map((c) => {
                const on = category === c.id;
                return (
                  <button
                    key={c.id ?? "all"}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setCategory(c.id);
                      inputRef.current?.focus();
                    }}
                    className={cn(
                      "focus-ring inline-flex min-h-12 min-w-12 items-center justify-center rounded-full border px-3.5 text-body-sm font-medium", // ADMIN-UX-5: "All" was 47 px wide
                      on ? "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text" : "border-cl-line bg-cl-white text-cl-charcoal hover:bg-cl-cloud",
                    )}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          )}
          <p className="sr-only" aria-live="polite">
            {count === 0 ? "No exams match." : `${count} ${count === 1 ? "exam" : "exams"}`}
          </p>
          <div id={listId} role="listbox" aria-label={`${label}s`} className="mt-2 min-h-0 flex-1 overflow-y-auto" data-exam-picker-list="">
            {allowAll && unfiltered && (
              <div
                id={optionId("__all")}
                role="option"
                aria-selected={isAll}
                onMouseDown={(ev) => ev.preventDefault()}
                onMouseMove={() => setActive("__all")}
                onClick={() => choose(flat[0])}
                className={cn("flex min-h-12 cursor-pointer items-center gap-2 rounded-control px-2 text-body-sm text-cl-charcoal", active === "__all" && "bg-cl-cloud", isAll && "font-semibold")}
                data-exam-option-all=""
              >
                {allowAll.label}
              </div>
            )}
            {count === 0 ? (
              <p className="px-2 py-3 text-body-sm text-cl-slate">No exams match.</p>
            ) : (
              groups.map((g) => (
                <div key={g.key} role="group" aria-labelledby={`${uid}-g-${g.key.replace(/[^A-Za-z0-9_-]/g, "_")}`} data-exam-picker-group={g.key === "__recent" ? "recent" : g.label}>
                  <p id={`${uid}-g-${g.key.replace(/[^A-Za-z0-9_-]/g, "_")}`} className="px-2 pb-1 pt-2 text-caption font-semibold uppercase tracking-wide text-cl-slate">
                    {g.label}
                  </p>
                  {g.exams.map((e) => {
                    const key = `${g.key}:${e.id}`;
                    const isActive = key === active;
                    const isSelected = !isAll && valueOf(e) === value;
                    return (
                      <div
                        key={key}
                        id={optionId(key)}
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(ev) => ev.preventDefault()}
                        onMouseMove={() => setActive(key)}
                        onClick={() => choose({ key, value: valueOf(e), label: e.title, exam: e })}
                        className={cn(
                          "flex min-h-12 cursor-pointer items-center gap-2 rounded-control px-2 text-body-sm text-cl-charcoal",
                          isActive && "bg-cl-cloud",
                          isSelected && "font-semibold",
                        )}
                        data-exam-option={e.id}
                      >
                        <span className="min-w-0 flex-1 truncate">{e.title}</span>
                        {!hideTag && <StatusTag live={e.isActive} />}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
