"use client";

import React, { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { saveTopicMasteryRulesAction, type MasteryRulesResult } from "@/app/(site)/admin/system/mastery-actions";
import { DEFAULT_RULES, RULE_KEYS, RULE_LABELS, RULE_RANGES, rulesFromForm, validateRules, type RuleKey, type RulesSource, type TopicMasteryRules } from "@/lib/mastery/rules";
import s from "./mastery-rules.module.css";

/**
 * TOPIC-MASTERY-1b — Settings › Topic mastery rules: the 11 numbers behind the students' topic statuses (decision #112,
 * fn_topic_status). The form checks the values exactly as the database does (lib/mastery/rules.ts) and the server checks
 * them again; every change is written to the admin activity log first (D5). "Use defaults" turns the stored rules off.
 * Without adaptive.configure the panel shows the values only. Every action call is wrapped: a failure is inline.
 */
type Props = {
  rules: TopicMasteryRules;
  source: RulesSource;
  rowEnabled: boolean;
  updatedAt: string | null;
  lastChangedAt: string | null;
  canEdit: boolean;
  /** the screenshot fixture only; every real page uses the real action */
  saveAction?: typeof saveTopicMasteryRulesAction;
};

const toFields = (r: TopicMasteryRules) => Object.fromEntries(RULE_KEYS.map((k) => [k, String(r[k])])) as Record<RuleKey, string>;
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function MasteryRulesPanel({ rules, source, rowEnabled, updatedAt, lastChangedAt, canEdit, saveAction = saveTopicMasteryRulesAction }: Props) {
  const uid = useId();
  const router = useRouter();
  const [fields, setFields] = useState<Record<RuleKey, string>>(() => toFields(rules));
  const [errors, setErrors] = useState<Partial<Record<RuleKey | "form", string>>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDefaults, setConfirmDefaults] = useState(false);
  const invalidRow = rowEnabled && source === "default";

  async function run(mode: "save" | "defaults") {
    setMsg(null);
    if (mode === "save") {
      const c = validateRules(rulesFromForm(fields));
      if (!c.ok) {
        setErrors(c.errors);
        setMsg({ ok: false, text: "Some values are not allowed. Nothing was saved." });
        return;
      }
    }
    setErrors({});
    setBusy(true);
    let r: MasteryRulesResult;
    try {
      r = await saveAction({ mode, fields, expectedUpdatedAt: updatedAt });
    } catch {
      r = { ok: false, success: false, error: "DB_ERROR", code: "DB_ERROR", message: "The rules could not be saved. Nothing changed. Please try again." };
    }
    setBusy(false);
    setConfirmDefaults(false);
    if (r.ok) {
      setMsg({ ok: true, text: r.message });
      if (r.changed) router.refresh();
    } else {
      if ("fieldErrors" in r && r.fieldErrors) setErrors(r.fieldErrors);
      setMsg({ ok: false, text: r.message });
    }
  }

  return (
    <section aria-labelledby={`${uid}-title`} className="rounded-card border border-line bg-surface p-4" data-mastery-rules="">
      <h2 id={`${uid}-title`} className="text-body font-semibold text-fg">
        Topic mastery rules
      </h2>
      <p className="mt-1 text-[13px] text-fg-secondary">
        How a student&apos;s topic reads Not started, Not enough data, Weak, Improving, Strong or Mastered, and when each step of the topic rail is done.
        Changes apply to every student the next time a page loads.
      </p>
      <p className="mt-2 text-caption text-fg-secondary" data-rules-source={source}>
        {source === "setting" ? "Saved rules in force" : invalidRow ? "The stored rules are not valid, so the defaults are in force" : "Defaults in force — no rules saved"}
        {lastChangedAt ? ` · last changed ${when(lastChangedAt)}` : ""}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canEdit && !busy) void run("save");
        }}
        noValidate
      >
        <div className={s.grid}>
          {RULE_KEYS.map((k) => {
            const meta = RULE_LABELS[k];
            const [lo, hi] = RULE_RANGES[k];
            const err = errors[k];
            const id = `${uid}-${k}`;
            return (
              <div key={k} className={s.field} data-rule={k}>
                <label htmlFor={id} className="text-[13px] font-semibold text-fg">
                  {meta.label}
                </label>
                <div className={s.row}>
                  <input
                    id={id}
                    name={k}
                    inputMode="numeric"
                    autoComplete="off"
                    value={fields[k]}
                    disabled={!canEdit || busy}
                    aria-invalid={err ? true : undefined}
                    aria-describedby={`${id}-help${err ? ` ${id}-err` : ""}`}
                    onChange={(e) => setFields((f) => ({ ...f, [k]: e.target.value }))}
                    className={`${studioControl} ${s.num}`}
                  />
                  <span className="text-[13px] text-fg-secondary">{meta.unit}</span>
                </div>
                <p id={`${id}-help`} className="text-caption text-fg-secondary">
                  {meta.help} Allowed {lo}–{hi}; default {DEFAULT_RULES[k]}.
                </p>
                {err && (
                  <p id={`${id}-err`} className="text-[13px] font-semibold text-danger-800">
                    {err}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        {errors.form && <p className="mt-2 text-[13px] font-semibold text-danger-800">{errors.form}</p>}
        {canEdit ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="submit" className={studioPrimaryAction} disabled={busy}>
              {busy ? "Saving…" : "Save rules"}
            </button>
            {rowEnabled && (
              <button type="button" className={studioQuietAction} onClick={() => setConfirmDefaults(true)} disabled={busy}>
                Use defaults
              </button>
            )}
          </div>
        ) : (
          <p className="mt-3 text-caption text-fg-secondary">You can see these rules. Changing them needs the &ldquo;Change adaptive engine settings&rdquo; permission.</p>
        )}
      </form>
      {confirmDefaults && (
        <div role="alertdialog" aria-label="Use the default rules" className="mt-2 rounded-card border border-danger-200 bg-danger-50 p-3">
          <p className="text-[13px] font-semibold text-danger-800">Switch the saved rules off and use the defaults again? The saved values stay stored and can be saved again later.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={studioQuietAction} onClick={() => void run("defaults")} disabled={busy}>
              Use defaults
            </button>
            <button type="button" className={studioQuietAction} onClick={() => setConfirmDefaults(false)}>
              Keep saved rules
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`mt-2 rounded-card border px-3 py-2 text-[13px] ${msg.ok ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
