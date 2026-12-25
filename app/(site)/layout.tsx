import { AppShell } from "@/components/shell/app-shell";

/**
 * PERF-HOME-1: every route except the cached public pages lives in this group and keeps the session-aware shell
 * (header with the account, the student bottom nav). The URLs are unchanged — a route group adds no path segment.
 * ONBOARD-FIX-1: `modal` = the popup slot (app/(site)/@modal): the Settings window over the current page; empty otherwise.
 */
export default function SiteLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  return (
    <AppShell>
      {children}
      {modal}
    </AppShell>
  );
}
