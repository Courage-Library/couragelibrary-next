import Link from "next/link";
import { FOOTER_ROUTES } from "@/lib/site/footer-links";

/**
 * SIGNIN-REDESIGN-1 — THE small auth footer: one thin line (© year Courage Library · Privacy · Terms · Help) on the four
 * auth pages only (components/shell/app-shell.tsx picks it with isAuthFooterPage); every other visitor page keeps THE
 * public footer. English (auth pages are English). Server component, no client JS.
 */
const AUTH_FOOTER_LINKS: ReadonlyArray<{ label: string; href: string }> = [
  { label: "Privacy", href: FOOTER_ROUTES.privacy },
  { label: "Terms", href: FOOTER_ROUTES.terms },
  { label: "Help", href: FOOTER_ROUTES.help },
];

export function AuthFooter({ year = new Date().getFullYear() }: { year?: number }) {
  return (
    <footer className="cl-af" data-footer="auth">
      <p>© {year} Courage Library</p>
      <nav aria-label="Help and legal">
        <ul>
          {AUTH_FOOTER_LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href}>{l.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  );
}
