import { forwardRef, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { errorFix } from "@/components/auth/auth-errors";

/**
 * DESIGN-V2-1 P2 — THE form error (owner 20 Dec 2026, option B; DESIGN_SYSTEM.md "Form errors"). No filled or bordered
 * alert box:
 *   - a field in error gets the locked red border (FIELD_ERROR_CLASS: cl-red, the locked D5 red, 1 px ring) and ONE short line
 *     UNDER it (FieldError): a 14 px icon + the message in cl-red-text (D5 status text); the fix is a real link where there is one
 *     ("… or reset your password" → /auth/forgot-password);
 *   - an error not tied to one field (network, rate limit, generic) is ONE quiet line in the same style just above the
 *     submit button (FormError), never a box.
 * Screen readers: the field points at its line with aria-describedby (aria-invalid), every line is role="alert"; a
 * form-level line takes focus after a failed submit (tabIndex -1). P2 uses it in sign-in, sign-up and password reset;
 * P4 moves every other form to it.
 * Size (route JS budgets ratchet down only): no next/link (the fix is a plain same-site <a>: a full page load on an error
 * fix is fine) and no class-merge helper, so pages like /confirm-age do not gain the client router or tailwind-merge.
 */
export const FIELD_ERROR_CLASS = "border-cl-red ring-1 ring-cl-red";

function ErrorBody({ code, children }: { code?: string | null; children: ReactNode }) {
  const fix = typeof children === "string" ? errorFix(code, children) : null;
  return (
    <>
      <Icon icon={AlertCircle} size={14} className="mt-0.5 size-3.5 shrink-0 text-cl-red" />
      <span>
        {fix ? (
          <>
            {fix.before}
            <a href={fix.href} className="focus-ring rounded-sm font-semibold text-cl-blue-text underline underline-offset-2" data-error-fix="">
              {fix.link}
            </a>
            {fix.after}
          </>
        ) : (
          children
        )}
      </span>
    </>
  );
}

const LINE = "flex items-start gap-1.5 text-body-sm font-medium text-cl-red-text";

/** the line under a field: its id is the field's aria-describedby */
export function FieldError({ id, code, children }: { id: string; code?: string | null; children: ReactNode }) {
  return (
    <p id={id} role="alert" className={LINE} data-field-error="" data-auth-error={code || undefined}>
      <ErrorBody code={code}>{children}</ErrorBody>
    </p>
  );
}

/** the one quiet form-level line above the submit button; focusable so focus can move to it */
export const FormError = forwardRef<HTMLParagraphElement, { id: string; code?: string | null; className?: string; children: ReactNode }>(function FormError(
  { id, code, className, children },
  ref,
) {
  return (
    <p ref={ref} id={id} role="alert" tabIndex={-1} className={className ? `${LINE} outline-none ${className}` : `${LINE} outline-none`} data-form-error="" data-auth-error={code ?? ""}>
      <ErrorBody code={code}>{children}</ErrorBody>
    </p>
  );
});
