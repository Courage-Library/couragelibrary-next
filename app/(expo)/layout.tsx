/**
 * EXPO-2 route group for /expo (spec §1): its OWN layout — no AppShell, so no site header, footer or student bottom nav.
 * The root layout (fonts, tokens, theme scripts) still applies. Reads no cookie, no header and no session.
 */
export default function ExpoLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
