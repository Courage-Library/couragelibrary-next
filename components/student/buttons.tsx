import Link from "next/link";
import type { ReactNode } from "react";
import s from "./student-ui.module.css";

/**
 * UI-0 FOUNDATION — THE student buttons. PrimaryButton = Space Blue, 12 px radius (--radius-control), 48 px tall; ONE per
 * screen (the rest are SecondaryButton). A link when it has an href, otherwise a native button. Server components.
 */
interface Common {
  children: ReactNode;
  /** a link target; without one the button is a native <button> */
  href?: string;
  type?: "button" | "submit";
}

function Base({ kind, children, href, type = "button" }: Common & { kind: "primary" | "secondary" }) {
  const cls = kind === "primary" ? s.primary : s.secondary;
  if (href) {
    return (
      <Link className={cls} href={href} data-student-button={kind}>
        {children}
      </Link>
    );
  }
  return (
    <button className={cls} type={type} data-student-button={kind}>
      {children}
    </button>
  );
}

export function PrimaryButton(props: Common) {
  return <Base kind="primary" {...props} />;
}

export function SecondaryButton(props: Common) {
  return <Base kind="secondary" {...props} />;
}
