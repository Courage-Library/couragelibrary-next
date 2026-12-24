import Link from "next/link";
import { SETTINGS_COPY } from "@/content/settings";
import { CATEGORY_PATHS, SETTINGS_PATHS, needsUsernamePick, type SignInMethods } from "@/lib/settings/nav";
import { CategoryTitle, Row, RowCard, RowLink, SettingsSection, SoonPill } from "./settings-frame";
import { SignOutAll } from "./sign-out-all";
import { LanguageChoice } from "./language-choice";
import { PrivacySwitches } from "./privacy-switches";

/**
 * ONBOARD-1 Phase C v3 (owner 24 Dec 2026) — the content of each Settings category. Presentational: the real pages and the
 * screenshot fixture render the SAME views (the pages read the data, these never do). Grouped rows: label, current value,
 * arrow. Honest: what does not exist yet says "Coming soon"; nothing is invented.
 */
const C = SETTINGS_COPY;

export function AccountView({ email, methods, username }: { email: string; methods: SignInMethods; username: string | null }) {
  const pill = [methods.google ? C.account.providers.google : null, methods.email ? C.account.providers.email : null].filter(Boolean).join(" · ");
  return (
    <>
      <CategoryTitle>{C.categories.account}</CategoryTitle>
      {needsUsernamePick(username) && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-card bg-warning-50 px-4 py-3 text-body-sm text-warning-800" data-username-banner="">
          <span>
            <b className="font-semibold">{C.account.banner.title}</b> {username ? C.account.banner.body(username) : null}
          </span>
          <Link href={SETTINGS_PATHS.username} className="focus-ring inline-flex min-h-12 items-center rounded-control border border-cl-line bg-cl-white px-4 font-semibold text-cl-charcoal hover:bg-cl-cloud">
            {C.account.banner.action}
          </Link>
        </div>
      )}
      <SettingsSection id="acc-general" title={C.account.general} sub={C.account.generalSub}>
        <RowCard>
          <Row label={C.account.email} value={email} />
          <Row label={C.account.signIn} pill={pill || undefined} />
          <RowLink href="/auth/forgot-password" label={C.account.password} value={methods.email ? C.account.passwordSet : C.account.passwordNotSet} note={C.account.passwordNote} />
        </RowCard>
      </SettingsSection>
      <SettingsSection id="acc-sessions" title={C.account.sessions} sub={C.account.sessionsSub}>
        <div className="overflow-hidden rounded-card border border-cl-line bg-cl-white">
          <SignOutAll />
        </div>
      </SettingsSection>
    </>
  );
}

export function PreparationView({ examsValue, studyValue, language, onboarding }: { examsValue: string; studyValue: string; language: "en" | "hi"; onboarding: boolean }) {
  return (
    <>
      <CategoryTitle>{C.preparation.title}</CategoryTitle>
      <SettingsSection id="prep" title={C.preparation.section} sub={C.preparation.sub}>
        {onboarding ? (
          <RowCard>
            <RowLink href={SETTINGS_PATHS.exams} label={C.nav.exams} value={examsValue} />
            <RowLink href={SETTINGS_PATHS.studyPlan} label={C.nav.studyPlan} value={studyValue} />
            <Row label={C.nav.language} note={C.preparation.languageNote} trailing={<LanguageChoice value={language} />} />
          </RowCard>
        ) : (
          <p className="rounded-card border border-cl-line bg-cl-white p-4 text-body-sm text-cl-slate">{C.preparation.prepOff}</p>
        )}
      </SettingsSection>
    </>
  );
}

export function VisibilitySection(props: { username: string | null; profilePublic: boolean; adultConfirmed: boolean; leaderboardOptIn: boolean }) {
  return (
    <SettingsSection id="privacy-visibility" title={C.privacy.visibility} sub={C.privacy.visibilitySub}>
      <PrivacySwitches {...props} />
    </SettingsSection>
  );
}

export function BillingView() {
  return (
    <>
      <CategoryTitle>{C.categories.billing}</CategoryTitle>
      <SettingsSection id="bill-plan" title={C.billing.plan}>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-cl-line bg-cl-white p-5">
          <div>
            <b className="block font-heading text-h3 font-semibold text-cl-charcoal">{C.billing.free}</b>
            <span className="text-body-sm text-cl-slate">{C.billing.freeNote}</span>
          </div>
          <span className="rounded-full bg-cl-blue-tint px-2.5 py-0.5 text-caption font-semibold text-cl-blue-text">{C.billing.current}</span>
        </div>
      </SettingsSection>
      <SettingsSection id="bill-orders" title={C.billing.orders}>
        <RowCard>
          <Row label={C.billing.noOrders} note={C.billing.noOrdersNote} />
        </RowCard>
      </SettingsSection>
    </>
  );
}

export function NotificationsView() {
  return (
    <>
      <CategoryTitle>{C.categories.notifications}</CategoryTitle>
      <SettingsSection id="notif" title={C.notifications.title} sub={C.notifications.sub}>
        <RowCard>
          {C.notifications.rows.map((r) => (
            <Row key={r} label={r} trailing={<SoonPill />} />
          ))}
        </RowCard>
      </SettingsSection>
    </>
  );
}

export function HelpView({ reportHref }: { reportHref: string }) {
  return (
    <>
      <CategoryTitle>{C.categories.help}</CategoryTitle>
      <SettingsSection id="help" title={C.help.title}>
        <RowCard>
          <RowLink href="/help" label={C.help.centre} />
          <RowLink href={reportHref} label={C.help.report} note={C.help.reportNote} />
        </RowCard>
        <p className="mt-3 flex flex-wrap gap-x-4 px-1 text-body-sm">
          <Link href="/terms" className="focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text hover:underline">
            {C.help.terms}
          </Link>
          <Link href="/privacy" className="focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text hover:underline">
            {C.help.privacyPolicy}
          </Link>
          <Link href="/refund-policy" className="focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text hover:underline">
            {C.help.refunds}
          </Link>
        </p>
      </SettingsSection>
    </>
  );
}

export { CATEGORY_PATHS };
