"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ADMIN_SWITCH_COPY, FREE_LIMITS_CONFIRM, FREE_LIMITS_SUMMARY } from "@/lib/mocks/rules";
import { setFreeLimitsAction, type AccessActionResult } from "./actions";

/**
 * MOCK-RULES 2a (mockup tab 5): the Free limits switch. OWNER ONLY: everyone else sees it disabled with a plain note
 * (the action and the database function refuse them as well). Turning ON needs the typed phrase; turning OFF opens
 * everything again and needs no phrase. `enabled === null`: the setting could not be read — nothing can be changed.
 */
export function FreeLimitsPanel({ enabled, isOwner }: { enabled: boolean | null; isOwner: boolean }) {
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [pending, start] = useTransition();
  const show = (r: AccessActionResult) => setMsg(r.ok ? { tone: "success", text: r.message } : { tone: "danger", text: "message" in r && r.message ? r.message : r.error });
  const send = (next: boolean) =>
    start(async () => {
      const r = await setFreeLimitsAction({ enabled: next, confirm: confirm.trim() });
      show(r);
      if (r.ok) {
        setAsking(false);
        setConfirm("");
      }
    });
  const locked = !isOwner || enabled === null;

  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-6" aria-labelledby="fl-switch" data-free-limits={enabled === null ? "unknown" : enabled ? "on" : "off"} data-owner={isOwner ? "yes" : "no"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="fl-switch" className="text-h3 font-semibold text-fg">
          {ADMIN_SWITCH_COPY.label}: {enabled === null ? "unknown" : enabled ? "ON" : "OFF"}
        </h2>
        {!asking && (
          <Button
            variant={enabled ? "secondary" : "primary"}
            size="md"
            disabled={locked || pending}
            loading={pending}
            onClick={() => (enabled ? send(false) : setAsking(true))}
            aria-describedby="fl-owner"
          >
            {enabled ? "Turn off" : ADMIN_SWITCH_COPY.turnOn}
          </Button>
        )}
      </div>
      <p className="text-body-sm text-fg-secondary">{FREE_LIMITS_SUMMARY}</p>
      <p className="text-body-sm text-fg-secondary">{enabled ? ADMIN_SWITCH_COPY.on : ADMIN_SWITCH_COPY.off}</p>
      <p id="fl-owner" className="text-body-sm text-fg-secondary" data-owner-note="">
        {isOwner ? ADMIN_SWITCH_COPY.ownerOnly : ADMIN_SWITCH_COPY.notOwner}
      </p>
      {enabled === null && <Alert tone="danger">The switch could not be read. Nothing can be changed; please reload.</Alert>}
      {asking && isOwner && (
        <div className="flex flex-col gap-3 rounded-control border border-line bg-surface-sunken p-4" data-free-limits-confirm="">
          <p className="text-body-sm text-fg">{ADMIN_SWITCH_COPY.confirmLead}</p>
          <Field id="fl-confirm" label={ADMIN_SWITCH_COPY.confirmTitle}>
            <Input id="fl-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="md" onClick={() => send(true)} loading={pending} disabled={confirm.trim() !== FREE_LIMITS_CONFIRM}>
              {ADMIN_SWITCH_COPY.turnOn}
            </Button>
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setAsking(false);
                setConfirm("");
              }}
            >
              {ADMIN_SWITCH_COPY.cancel}
            </Button>
          </div>
        </div>
      )}
      {msg && (
        <Alert tone={msg.tone} live>
          {msg.text}
        </Alert>
      )}
    </section>
  );
}
