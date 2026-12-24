import { useState, type FormEvent } from "react";

/**
 * FORM-VALIDATION-STYLE (owner 24 Dec 2026, mockup "Form validation style"): every student form is noValidate, so the
 * browser never draws its own tooltip; these checks show OUR message in error style B instead (components/forms/
 * form-error.tsx: red border + icon + one line under the field, aria-invalid + aria-describedby via the field).
 *   - shown on submit, or when the student leaves a FILLED field — never while typing;
 *   - a field already in error is re-checked as it changes, so the message clears as soon as it is fixed;
 *   - submit: every field is checked, focus moves to the first problem and nothing is sent.
 * The server checks everything again (unchanged). type="email", autoComplete and inputMode stay for the mobile
 * keyboard and autofill. Size: one small hook, wired once per form (blur / change bubble to the <form>), so the auth
 * pages stay inside their route caps.
 */
export const CHECK_MESSAGES = {
  emailEmpty: "Enter your e-mail",
  emailFormat: "Enter a full e-mail address, like name@gmail.com",
  nameEmpty: "Enter your full name",
  passwordEmpty: "Enter a password",
  passwordRule: "Use at least 8 characters, with a letter and a number",
} as const;
// the owner's sixth message (Terms unticked) is CONSENT_ERROR in components/auth/consent-checkbox.tsx; the deletion tick's
// (PROPOSED) is UNDERSTOOD_ERROR in components/privacy/understood-form.tsx — kept out of this object so the auth pages do
// not ship them (ROUTE-JS-BUDGET)

type Field = HTMLInputElement;
/** blur / change bubble up from the field to the <form>: only the field (the target) matters */
type FieldEvent = { target: EventTarget };
/** "" = fine, otherwise the message */
export type FieldRule = (el: Field) => string;

const M = CHECK_MESSAGES;
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const checkEmail: FieldRule = (el) => {
  const v = el.value.trim();
  return !v ? M.emailEmpty : EMAIL_SHAPE.test(v) ? "" : M.emailFormat;
};
export const checkName: FieldRule = (el) => (el.value.trim() ? "" : M.nameEmpty);
/** a password the student already has (sign-in, delete): only "not empty" — older accounts may predate the rule */
export const checkPassword: FieldRule = (el) => (el.value ? "" : M.passwordEmpty);
/** a NEW password: the same rule as the server's isAcceptablePassword (≥ 8, a letter and a digit) */
export const checkNewPassword: FieldRule = (el) => {
  const v = el.value;
  return !v ? M.passwordEmpty : v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v) ? "" : M.passwordRule;
};

/**
 * rules by the input's name. Wire: <form noValidate onBlur={c.onBlur} onChange={c.onChange} onSubmit={(e) => c.guard(e, gate.guard)}>
 * and error={c.errors.<name> || serverError}.
 */
export function useFieldCheck(rules: Record<string, FieldRule>) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const run = (el: Field) => {
    const rule = rules[el.name];
    if (rule) setErrors((p) => ({ ...p, [el.name]: rule(el) }));
  };
  const check = (form: HTMLFormElement): Field | null => {
    const next: Record<string, string> = {};
    let first: Field | null = null;
    for (const el of form.elements as HTMLCollectionOf<Field>) {
      const rule = rules[el.name];
      const m = rule ? rule(el) : "";
      if (m) {
        next[el.name] = m;
        first ??= el;
      }
    }
    setErrors(next);
    return first;
  };
  return {
    errors,
    onBlur: (e: FieldEvent) => {
      const el = e.target as Field;
      if (el.value) run(el);
    },
    onChange: (e: FieldEvent) => {
      const el = e.target as Field;
      if (errors[el.name]) run(el);
    },
    /** checks every field, shows every message; returns the first field with a problem (focus it) or null */
    check,
    /** the usual submit: a problem → nothing is sent, focus on the first one; otherwise `next` (e.g. the captcha gate) */
    guard: (e: FormEvent<HTMLFormElement>, next?: (e: FormEvent<HTMLFormElement>) => void) => {
      const bad = check(e.currentTarget);
      if (bad) {
        e.preventDefault();
        bad.focus();
      } else next?.(e);
    },
  };
}
