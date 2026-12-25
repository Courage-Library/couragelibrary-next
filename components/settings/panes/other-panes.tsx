import { Bell, CalendarDays, CircleHelp, CreditCard, FileText, MessageCircle, Receipt } from "lucide-react";
import { SETTINGS_COPY } from "@/content/settings";
import { PaneTitle, Row, RowCard, SettingsSection } from "../settings-ui";

/**
 * ONBOARD-FIX-1 (mockup v4) — Plan & billing, Notifications and Help: the same rows, now with icons. Honest: no plan
 * changes, no reminders yet ("Coming soon"); the legal pages are the real ones.
 */
export function BillingPane() {
  const C = SETTINGS_COPY.billing;
  return (
    <>
      <PaneTitle id="pane-billing">{SETTINGS_COPY.categories.billing}</PaneTitle>
      <SettingsSection id="bill">
        <RowCard>
          <Row icon={CreditCard} label={C.free} value={C.freeNote} tag={C.current} tagTone="blue" data={{ row: "plan" }} />
          <Row icon={Receipt} label={C.orders} value={C.ordersNote} data={{ row: "orders" }} />
        </RowCard>
      </SettingsSection>
    </>
  );
}

const NOTIF_ICON = { daily: Bell, dates: CalendarDays, whatsapp: MessageCircle } as const;

export function NotificationsPane() {
  const C = SETTINGS_COPY.notifications;
  return (
    <>
      <PaneTitle id="pane-notifications">{SETTINGS_COPY.categories.notifications}</PaneTitle>
      <SettingsSection id="notif" sub={C.sub}>
        <RowCard>
          {C.rows.map((r) => (
            <Row key={r.key} icon={NOTIF_ICON[r.key]} label={r.label} value={r.note || undefined} tag={SETTINGS_COPY.comingSoon} data={{ row: `notif-${r.key}` }} />
          ))}
        </RowCard>
      </SettingsSection>
    </>
  );
}

export function HelpPane({ reportHref }: { reportHref: string }) {
  const C = SETTINGS_COPY.help;
  return (
    <>
      <PaneTitle id="pane-help">{SETTINGS_COPY.categories.help}</PaneTitle>
      <SettingsSection id="help">
        <RowCard>
          <Row icon={CircleHelp} label={C.centre} value={C.centreNote} href="/help" data={{ row: "help-centre" }} />
          <Row icon={MessageCircle} label={C.contact} value={C.contactNote} href={reportHref} data={{ row: "contact" }} />
          <Row
            icon={FileText}
            label={C.legal}
            value={
              <span className="flex flex-wrap gap-x-3">
                <a href="/privacy" className="focus-ring font-semibold text-cl-blue-text hover:underline">
                  {C.privacy}
                </a>
                <a href="/terms" className="focus-ring font-semibold text-cl-blue-text hover:underline">
                  {C.terms}
                </a>
                <a href="/refund-policy" className="focus-ring font-semibold text-cl-blue-text hover:underline">
                  {C.refunds}
                </a>
              </span>
            }
            data={{ row: "legal" }}
          />
        </RowCard>
      </SettingsSection>
    </>
  );
}
