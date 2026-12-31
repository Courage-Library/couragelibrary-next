import { FocusFrame } from "@/components/student/focus-frame";

/* UI-0 FOUNDATION: this session runs in the focus frame (no student shell); "Close" goes back to /practice */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <FocusFrame exitHref="/practice" exitLabel="Close practice">
      {children}
    </FocusFrame>
  );
}
