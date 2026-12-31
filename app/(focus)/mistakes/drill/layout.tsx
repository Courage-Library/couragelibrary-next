import { FocusFrame } from "@/components/student/focus-frame";

/* UI-0 FOUNDATION: this session runs in the focus frame (no student shell); "Close" goes back to /mistakes */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <FocusFrame exitHref="/mistakes" exitLabel="Close and go to Mistake Vault">
      {children}
    </FocusFrame>
  );
}
