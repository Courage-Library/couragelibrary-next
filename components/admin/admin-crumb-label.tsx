"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { clearCrumbLabel, setCrumbLabel } from "@/lib/admin/crumb-label";

/**
 * ADMIN-UX-8: a page names the LAST part of the top-bar path, e.g. <AdminCrumbLabel label="SSC CGL" />. Renders nothing;
 * the label belongs to this pathname only and is removed when the page unmounts (lib/admin/crumb-label.ts).
 */
export function AdminCrumbLabel({ label }: { label: string }) {
  const pathname = usePathname() || "/admin";
  useEffect(() => {
    setCrumbLabel(pathname, label);
    return () => clearCrumbLabel(pathname);
  }, [pathname, label]);
  return null;
}
