import { forwardRef, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { Icon } from "@/components/icons/icon";

/**
 * ADMIN ONLY (the /admin/mfa panel, pinned to palette B until ADMIN-PALETTE-V3; only admin files may import this): the old
 * coral alert box and field line,
 * moved here UNCHANGED from components/auth/auth-ui.tsx (DESIGN-V2-1 P2). auth-ui is a "use client" module, so every
 * export it holds ships to every sign-in / sign-up / reset page; the admin-only parts live here instead (route JS budgets
 * ratchet down only). Student forms use FormError / FieldError from components/forms/form-error.tsx (gate
 * DESIGN-V2-FORM-ERRORS).
 */
export const AuthAlert = forwardRef<HTMLDivElement, { id: string; code?: string; children: ReactNode }>(function AuthAlert({ id, code, children }, ref) {
  return (
    <div ref={ref} id={id} role="alert" tabIndex={-1} data-auth-error={code ?? ""} className="flex items-start gap-2 rounded-xl border border-cl-coral-text bg-cl-coral-tint px-3.5 py-3 text-body-sm font-medium text-cl-coral-text outline-none">
      <Icon icon={AlertCircle} size={18} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
});

export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-body-sm font-medium text-cl-coral-text" data-field-error="">
      <Icon icon={AlertCircle} size={16} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
