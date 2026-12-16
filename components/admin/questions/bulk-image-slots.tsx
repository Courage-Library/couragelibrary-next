"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, RotateCcw } from "lucide-react";
import { StudioPanel, studioControl, studioQuietAction } from "@/components/admin/studio/studio-page";
import { btnSecondary } from "@/components/admin/exam-onboarding/exams-ui";
import { SquareTag } from "@/components/admin/questions/question-ui";
import { parseCSV } from "@/lib/admin/csv-parser";
import { prepareContentImage } from "@/lib/images/content-image-prepare";
import { questionImageSrc } from "@/lib/images/question-image";
import {
  rowLabel,
  SAVED_KEY,
  blockText,
  markerText,
  packSaved,
  readSaved,
  resolveMarkers,
  rowIssues,
  rowSignature,
  samePictures,
  scanMarkers,
  slotStates,
  type Fills,
  type SlotState,
} from "@/lib/admin/image-markers";
import type { uploadBulkImportImageAction } from "@/app/(site)/admin/actions";
import { UnderlineText } from "@/components/questions/underline-text";

/**
 * IMAGE-SLOTS (decision 158, stage A; mockup approved 16 Dec 2026) — step 2 of the bulk importer: the pasted CSV and one slot
 * per image marker. The rules are in lib/admin/image-markers.ts; here: the state (what is in each slot), the upload (the
 * EXISTING prepareContentImage + upload action, as the old panel) and the view. Nothing is imported from here.
 */

type UploadAction = typeof uploadBulkImportImageAction;
const keepPage = (e: React.DragEvent) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
};
const imagesOf = (files: ArrayLike<File>) => Array.from(files).filter((f) => f.type.startsWith("image/"));

/** `save` = false in the screenshot fixture (made-up data is never kept or restored) */
export function useImageSlots({ csv, setCsv, uploadImage, save, initialFills }: { csv: string; setCsv: (csv: string) => void; uploadImage: UploadAction; save: boolean; initialFills?: Record<string, string> }) {
  const rows = useMemo(() => parseCSV(csv).data, [csv]);
  const scan = useMemo(() => scanMarkers(rows), [rows]);
  const [fills, setFills] = useState<Fills>(() => {
    const out: Fills = {};
    for (const s of initialFills ? scan.slots : []) if (initialFills?.[s.name]) out[s.name] = { url: initialFills[s.name], sig: rowSignature(rows[s.row]) };
    return out;
  });
  const states = useMemo(() => slotStates(scan, rows, fills), [scan, rows, fills]);
  const csvText = useMemo(() => resolveMarkers(csv, states), [csv, states]);
  const issues = useMemo(() => rowIssues(scan, states), [scan, states]);
  const warnings = useMemo(() => [...scan.warnings, ...samePictures(states)], [scan, states]);

  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  /** grows with every Start over: an upload that ends later belongs to the old batch */
  const batch = useRef(0);

  const uploading = Object.values(busy).filter(Boolean).length;
  const empty = states.filter((s) => !s.url && !busy[s.name]).length;
  const blocked = blockText(scan.problems.length, empty, uploading);
  const isOpen = (s: SlotState) => !busy[s.name] && (!s.url || replacing === s.name);
  /** where Ctrl V goes: the slot the person chose, else the first empty one */
  const target = states.find((s) => isOpen(s) && s.name === (replacing ?? chosen)) ?? states.find(isOpen) ?? null;

  async function upload(slot: SlotState, file: File) {
    const run = batch.current;
    const sig = rowSignature(rows[slot.row]);
    setBusy((b) => ({ ...b, [slot.name]: true }));
    setFailed((f) => ({ ...f, [slot.name]: "" }));
    setReplacing((r) => (r === slot.name ? null : r));
    setChosen((c) => (c === slot.name ? null : c));
    let error = "The upload could not be completed. Nothing was saved; try again.";
    try {
      const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const prepared = await prepareContentImage(new File([file], `${slot.name}.${ext}`, { type: file.type }));
      if (!prepared.ok) error = prepared.message;
      else {
        const form = new FormData();
        form.append("file", prepared.file);
        const res = await uploadImage(form);
        if (res.success && res.url) {
          const fill = { url: res.url, sig, ...((res.note ?? prepared.note) ? { note: res.note ?? prepared.note } : {}) };
          if (run === batch.current) setFills((f) => ({ ...f, [slot.name]: fill }));
          error = "";
        } else error = res.message ?? res.error ?? error;
      }
    } catch {
      // the message above
    }
    if (run !== batch.current) return;
    setFailed((f) => ({ ...f, [slot.name]: error }));
    setBusy((b) => ({ ...b, [slot.name]: false }));
  }

  /** pictures for a slot; more than one go on into the next empty slots. False = no slot can take them */
  function addPictures(files: ArrayLike<File>, name?: string): boolean {
    const pictures = imagesOf(files);
    const first = name ? states.find((s) => s.name === name && !busy[s.name]) : target;
    if (!first || pictures.length === 0) return false;
    const next = states.slice(states.indexOf(first) + 1).filter((s) => !s.url && !busy[s.name]);
    pictures.slice(0, 1 + next.length).forEach((f, i) => void upload(i === 0 ? first : next[i - 1], f));
    return true;
  }

  function clear(name: string) {
    setFills((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== name)));
    setFailed((f) => ({ ...f, [name]: "" }));
    setReplacing(null);
    setChosen(name);
  }

  /** the person looked: the old pictures still belong to this (changed) row */
  function keep(row: number) {
    const sig = rowSignature(rows[row]);
    setFills((f) => {
      const next = { ...f };
      for (const s of states) if (s.row === row && s.old && next[s.name]) next[s.name] = { ...next[s.name], sig };
      return next;
    });
  }

  const forget = useCallback(() => {
    try {
      window.localStorage.removeItem(SAVED_KEY);
    } catch {
      // private mode: nothing was kept
    }
  }, []);
  const reset = () => {
    batch.current += 1;
    setFills({});
    setBusy({});
    setFailed({});
    setChosen(null);
    setReplacing(null);
    setRestored(false);
    forget();
  };

  // the CSV and the links of its pictures stay in this browser, so a refresh keeps the work (only a CSV with markers)
  useEffect(() => {
    if (!save) return;
    try {
      const saved = readSaved(window.localStorage.getItem(SAVED_KEY), Date.now());
      if (!saved) return;
      setCsv(saved.csv);
      setFills(saved.fills);
      setRestored(true);
    } catch {
      // private mode: nothing was kept
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!save) return;
    if (scan.markers === 0) {
      if (csv.trim()) forget(); // another CSV, without markers: the old batch is not brought back
      return;
    }
    try {
      window.localStorage.setItem(SAVED_KEY, packSaved(csv, fills, Date.now()));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [save, scan, csv, fills, forget]);

  return { rows, scan, states, csvText, issues, warnings, blocked, uploading, busy, failed, target, replacing, restored, saveFailed, addPictures, clear, keep, choose: setChosen, replace: setReplacing, reset, forget };
}
export type ImageSlots = ReturnType<typeof useImageSlots>;

/** text with `code` parts */
export function CodeText({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((t, i) => (i % 2 ? <code key={i} className={`${t.length > 22 ? "break-words" : "whitespace-nowrap"} font-mono text-[12.5px] font-semibold text-fg`}>{t}</code> : <React.Fragment key={i}>{t}</React.Fragment>))}
    </>
  );
}

/** step 2: the CSV on the left, the slots on the right; `children` = the old upload panel, folded (for a CSV without markers) */
export function BulkImageSlots({ slots, csv, onCsv, onStartOver, onNext, children }: { slots: ImageSlots; csv: string; onCsv: (csv: string) => void; onStartOver: () => void; onNext: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const { rows, scan, states, warnings, blocked } = slots;
  const added = states.filter((s) => s.url).length;
  const questions = [...new Set(states.map((s) => s.row))];

  function showInCsv({ text, nth }: { text: string; nth: number }) {
    const el = box.current;
    let at = -1;
    for (let i = 0; i <= nth; i++) at = csv.indexOf(text, at + 1);
    if (!el || at < 0) return;
    el.focus();
    el.setSelectionRange(at, at + text.length);
    el.scrollTop = Math.max(0, el.scrollHeight * (at / csv.length) - el.clientHeight / 2);
  }

  return (
    <div
      className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]"
      data-image-slots=""
      // a picture dropped beside a slot must not replace the page
      onDragOver={keepPage}
      onDrop={keepPage}
    >
      <StudioPanel className="flex min-w-0 flex-col gap-2 lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold text-fg">Paste the CSV</h2>
          <button type="button" onClick={onStartOver} className={studioQuietAction}>
            <RotateCcw aria-hidden="true" className="size-3.5" /> Start over
          </button>
        </div>
        <p className="text-[13px] text-fg-secondary" data-slots-count="">
          {rows.length} row{rows.length === 1 ? "" : "s"}, {scan.markers} image marker{scan.markers === 1 ? "" : "s"}
        </p>
        {slots.restored && (
          <p role="status" className="text-[13px] text-fg-secondary">
            Your last CSV and its pictures are back. Start over clears them.
          </p>
        )}
        <textarea
          ref={box}
          value={csv}
          onChange={(e) => onCsv(e.target.value)}
          aria-label="The CSV with its image markers"
          placeholder="Paste the AI's CSV here (the first line is the header row)."
          spellCheck={false}
          className={`${studioControl} h-52 py-2 font-mono text-[12px] lg:h-auto lg:min-h-0 lg:flex-1`}
        />
        <p className="text-[13px] text-fg-secondary">No figures in this batch? Go straight to step 3.</p>
      </StudioPanel>

      <StudioPanel className="flex min-w-0 flex-col gap-3 lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold text-fg">Add the pictures</h2>
          <span aria-live="polite">{states.length > 0 && <SquareTag tone={added === states.length ? "green" : "amber"}>{`${added} of ${states.length} added`}</SquareTag>}</span>
        </div>

        <div className="space-y-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {scan.problems.length > 0 && (
            <ul role="alert" className="space-y-1 rounded-control border border-warning-200 bg-warning-50 px-3 py-2 text-[13.5px] text-fg" data-slots-problems="">
              {scan.problems.map((p) => (
                <li key={`${p.kind}-${p.rows[0].row}-${p.find.text}-${p.find.nth}`} className="flex flex-wrap items-center justify-between gap-x-3" data-slots-problem={p.kind}>
                  <p className="min-w-0 flex-1 basis-72">
                    <span className="font-semibold text-warning-900">{p.lead}</span> <CodeText text={p.rest} />
                  </p>
                  <button type="button" onClick={() => showInCsv(p.find)} className={studioQuietAction}>
                    Show in CSV
                  </button>
                </li>
              ))}
            </ul>
          )}
          {warnings.length > 0 && (
            <div className="rounded-control border border-line px-3 py-2 text-[13px] text-fg-secondary" data-slots-warnings="">
              <p className="font-semibold text-fg">Worth a look (the import is not blocked by these)</p>
              <ul className="mt-1 space-y-1">
                {warnings.map((w) => (
                  <li key={`${w.kind}-${w.row}-${w.text}`}>
                    {rowLabel(w.rows ?? [w.row])}: <CodeText text={w.text} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {questions.map((row) => {
            const mine = states.filter((s) => s.row === row);
            return (
              <section key={row} aria-label={`Pictures for row ${row + 1}`} data-slots-row={row + 1}>
                <p className="mb-2 text-[14px] text-fg-secondary">
                  <span className="font-semibold text-fg">{mine[0].name.replace(/^[A-Z]+-(Q\d+).*$/, "$1")}</span>
                  {/-Q(\d+)/.exec(mine[0].name)?.[1] === String(row + 1) ? "" : ` (row ${row + 1})`} <UnderlineText text={rows[row].question_text} />
                </p>
                {mine.some((s) => s.old) && (
                  <p className="mb-2 flex flex-wrap items-center gap-x-2 text-[13px] text-warning-800" data-slots-changed="">
                    This row changed after its pictures were added. Are they still right?
                    <button type="button" onClick={() => slots.keep(row)} className={studioQuietAction}>
                      Keep the pictures
                    </button>
                  </p>
                )}
                <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]">
                  {mine.map((s) => (
                    <SlotCard key={s.name} s={s} slots={slots} />
                  ))}
                </ul>
              </section>
            );
          })}
          {states.length === 0 && scan.problems.length === 0 && (
            <p className="text-[14px] text-fg-secondary" data-slots-none="">
              {csv.trim() ? "This CSV has no image markers. Go on to step 3." : "Paste the CSV first. One slot appears here for each image marker."}
            </p>
          )}

          <details className="group rounded-control border border-line px-3" data-old-upload="">
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-[14px] font-semibold text-fg">
              <ChevronRight aria-hidden="true" className="size-4 text-fg-secondary group-open:rotate-90" />
              Upload a picture without a marker
            </summary>
            <p className="mb-3 text-[13px] text-fg-secondary">For a CSV that has no markers. Upload here, then paste the copied link into the CSV yourself, as before.</p>
            <div className="pb-3">{children}</div>
          </details>
        </div>

        <div className="-mx-[18px] -mb-[18px] flex flex-none flex-wrap items-center justify-between gap-3 rounded-b-card border-t border-line bg-surface px-[18px] py-3 max-lg:sticky max-lg:bottom-0" data-slots-bar="">
          <p className="min-w-0 flex-1 basis-64 text-[13px] text-fg-secondary">
            <span aria-live="polite" className={`block text-[14px] font-semibold ${blocked ? "text-danger-700" : states.length > 0 ? "text-success-800" : "text-fg"}`} data-slots-blocked={blocked ? "" : undefined}>
              {blocked ?? (states.length > 0 ? `${states.length === 1 ? "The picture is" : `All ${states.length} pictures are`} added` : csv.trim() ? "No pictures needed" : "No CSV yet")}
            </span>
            {scan.markers > 0 && (slots.saveFailed ? "This browser cannot keep your work: do not refresh this page." : "Pictures are saved in this browser, so a refresh keeps them.")}
          </p>
          <button type="button" onClick={onNext} disabled={!csv.trim()} className={`${btnSecondary} max-sm:w-full`} data-slots-next="">
            Next: Check &amp; import <ArrowRight aria-hidden="true" className="size-4" />
          </button>
        </div>
      </StudioPanel>
    </div>
  );
}

function SlotCard({ s, slots }: { s: SlotState; slots: ImageSlots }) {
  const busy = !!slots.busy[s.name];
  const replacing = slots.replacing === s.name;
  const failed = slots.failed[s.name];
  const open = !busy && (!s.url || replacing);
  const isTarget = open && slots.target?.name === s.name;
  const what = `${s.label}, ${markerText(s.name)}`;
  const picker = (label: React.ReactNode, className: string) => (
    <label className={`${className} cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-cl-blue`}>
      {label}
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label={`Choose a file for ${what}`}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) slots.addPictures(e.target.files, s.name);
          e.target.value = "";
        }}
      />
    </label>
  );
  const tile = "flex h-28 w-full flex-col items-center justify-center gap-0.5 px-2 text-center";

  return (
    <li
      className={`flex min-w-0 flex-col overflow-hidden rounded-control bg-surface ${open ? `border-2 border-dashed ${isTarget ? "border-cl-blue" : "border-line"}` : "border border-line"}`}
      data-slot={s.name}
      data-slot-state={busy ? "uploading" : open ? "empty" : "filled"}
      onDrop={(e) => {
        e.preventDefault();
        if (!busy) slots.addPictures(e.dataTransfer.files, s.name);
      }}
    >
      {busy ? (
        <p role="status" className={`${tile} bg-ink-50 text-[13px] text-fg-secondary`}>
          Uploading…
        </p>
      ) : open ? (
        <>
          <button type="button" onClick={() => slots.choose(s.name)} aria-pressed={isTarget} aria-label={`Paste into ${what}`} className={`focus-ring ${tile} ${isTarget ? "bg-primary-50" : "bg-ink-50"} text-[13px] text-fg-secondary max-sm:hidden`}>
            <span className="text-[14px] font-semibold text-primary-800">{isTarget ? "Press Ctrl V" : "Click, then Ctrl V"}</span>
            or drop the picture here
          </button>
          {picker(
            <>
              <span className="text-[14px] font-semibold text-primary-800">Tap to add</span>a photo or screenshot
            </>,
            `${tile} bg-primary-50 text-[13px] text-fg-secondary sm:hidden`,
          )}
        </>
      ) : (
        <Picture url={s.url as string} alt={`Picture for ${what}`} className="h-28 w-full p-2" />
      )}
      <div className="flex flex-1 flex-col border-t border-line px-2.5 pb-1 pt-2">
        <p className="flex flex-wrap items-center justify-between gap-1 text-[13.5px] font-semibold text-fg">
          {s.label}
          {open && !s.url && <SquareTag tone="red">Empty</SquareTag>}
        </p>
        {s.old && (
          <span className="mt-1 flex items-center gap-2 text-[12.5px] text-fg-secondary">
            <Picture url={s.old} alt={`Earlier picture for ${what}`} className="size-10 rounded-control border border-line" /> Earlier picture
          </span>
        )}
        {failed && (
          <p role="alert" className="mt-1 text-[12.5px] font-semibold text-danger-700">
            Not uploaded. {failed}
          </p>
        )}
        {s.note && !open && <p className="mt-1 text-[12.5px] text-fg-secondary">{s.note}</p>}
        {!busy && (
          <div className="-mx-2.5 mt-auto flex flex-wrap">
            {open ? (
              <>
                {picker("Choose file", `${studioQuietAction} px-2.5`)}
                {replacing && (
                  <button type="button" onClick={() => slots.replace(null)} className={`${studioQuietAction} px-2.5`}>
                    Keep the old one
                  </button>
                )}
              </>
            ) : (
              <>
                <button type="button" onClick={() => slots.replace(s.name)} aria-label={`Replace the picture for ${what}`} className={`${studioQuietAction} px-2.5`}>
                  Replace
                </button>
                <button type="button" onClick={() => slots.clear(s.name)} aria-label={`Clear the picture for ${what}`} className={`${studioQuietAction} px-2.5`}>
                  Clear
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** only our own stored pictures are loaded, from our own address (as every screen that shows a question) */
function Picture({ url, alt, className }: { url: string; alt: string; className: string }) {
  const src = questionImageSrc(url);
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden bg-white ${className}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- stored at its final size, cached for a year
        <img src={src} alt={alt} loading="lazy" decoding="async" className="size-full object-scale-down" />
      ) : (
        <span className="text-[12px] text-ink-700">No preview</span>
      )}
    </span>
  );
}

/** step 3: a row's pictures under its question, as small thumbnails; a marker without a picture is a red box */
export function RowPictures({ row, states }: { row: Record<string, string>; states: ReadonlyArray<SlotState> }) {
  const cells: Array<{ key: string; url: string | null }> = [];
  const open = (option: string | null) => states.some((s) => s.option === option && !s.url);
  const figure = (row.question_image ?? "").trim();
  if (open(null)) cells.push({ key: "Figure", url: null });
  else if (questionImageSrc(figure)) cells.push({ key: "Figure", url: figure });
  let options: Record<string, unknown> = {};
  try {
    options = (JSON.parse(row.options ?? "") as Record<string, unknown>) ?? {};
  } catch {
    // the structural check reports it
  }
  for (const k of ["A", "B", "C", "D"]) {
    const v = options[k];
    const url = String((v && typeof v === "object" ? (v as { image?: unknown }).image : v) ?? "").trim();
    if (open(k)) cells.push({ key: k, url: null });
    else if (questionImageSrc(url)) cells.push({ key: k, url });
  }
  if (cells.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1" data-row-pictures="">
      {cells.map((c) => {
        const name = c.key === "Figure" ? "Question figure" : `Option ${c.key}`;
        const size = c.key === "Figure" ? "h-9 w-24" : "size-9";
        return c.url ? (
          <Picture key={c.key} url={c.url} alt={name} className={`${size} rounded-control border border-line p-0.5`} />
        ) : (
          <span key={c.key} role="img" aria-label={`${name}: no picture yet`} className={`${size} flex items-center justify-center rounded-control border border-dashed border-danger-700 bg-danger-50 text-[12px] font-semibold text-danger-700`}>
            {c.key}
          </span>
        );
      })}
    </span>
  );
}
