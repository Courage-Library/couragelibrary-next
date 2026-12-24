import { SettingsChrome } from "@/components/settings/settings-chrome";

/** ONBOARD-1 Phase C v3: Settings and Profile are their own pages outside the dashboard shell (slim top bar). */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <SettingsChrome>{children}</SettingsChrome>;
}
