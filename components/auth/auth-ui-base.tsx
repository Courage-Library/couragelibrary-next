/**
 * AUTH-UI-SPLIT (owner 24 Dec 2026, backlog): the plain, server-safe pieces of the auth pages — NOT "use client", so a
 * server page or a small client form that needs only the heading or the two class strings no longer ships every client
 * piece of components/auth/auth-ui.tsx (the notice, the field, the divider, the form-error line). auth-ui re-exports
 * all three, so every existing import keeps working; markup and classes are unchanged.
 */

/** ADMIN-MFA-UX-1: optional `muted` tail for the two-tone heading (slate; only Poppins 600/700 are self-hosted); without it, unchanged markup */
export function AuthHeading({ title, sub, muted }: { title: string; sub: string; muted?: string }) {
  return (
    <header className="flex flex-col gap-1.5" data-auth-heading="">
      <h1 className="font-heading text-[28px] font-semibold leading-tight text-cl-charcoal">
        {title}
        {muted ? <span className="text-cl-slate"> {muted}</span> : null}
      </h1>
      <p className="text-body text-cl-slate">{sub}</p>
    </header>
  );
}

// FORM-VALIDATION-STYLE (owner 24 Dec 2026): a field in error stays red while focused (red border + soft red ring), never blue
export const FIELD_CLASS =
  "block h-12 w-full rounded-xl border bg-cl-white px-3.5 text-body text-cl-charcoal placeholder:text-cl-silver outline-none transition-[border-color,box-shadow] focus:border-cl-blue focus:ring-4 focus:ring-cl-blue-tint aria-invalid:focus:border-cl-red aria-invalid:focus:ring-cl-red-tint";

export const PRIMARY_BUTTON_CLASS =
  "focus-ring inline-flex h-12 w-full items-center justify-center rounded-xl bg-cl-blue px-5 text-body font-semibold text-cl-white shadow-sm hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:opacity-60";
