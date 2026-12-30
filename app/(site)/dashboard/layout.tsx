import type { ReactNode } from "react";
// CA-8.3: the dashboard's "Today's Current Affairs" card uses the route stylesheet of the Current Affairs pages. It is
// imported here (not in the card or the page) so the root stylesheet budget does not grow and page modules stay plain
// TypeScript for the offline gates that load them.
import "@/components/current-affairs/ca-student.css";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return children;
}
