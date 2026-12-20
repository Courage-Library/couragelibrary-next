import { requireAdminPage } from "@/lib/auth/require-admin";
import { Container } from "@/components/ui/layout";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { readTeamActivity, readTeamOverview } from "@/services/team-access.service";
import { describeTeamActivity, lastActiveLabel, memberPermissionCount, roleNames } from "@/lib/admin/team-access";
import { TeamView, type TeamTab } from "./team-view";

export const dynamic = "force-dynamic";

/**
 * RBAC-RB — Settings › Team & roles (owner mockup #127). OWNER ONLY: roles.manage is an owner-only permission, so staff,
 * admins and students get the site 404 (here and in the admin layout's ROUTE_PERMISSIONS check). The reads run as the
 * Owner's own session (migration 180 + the TEAM_* audit rows); every change is a migration-178 Owner-only function.
 * Nothing on this page holds an e-mail address: the database masks them, and the activity sentences never name one.
 */
export default async function AdminTeamPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireAdminPage({ permission: "roles.manage", path: "/admin/team" });
  const [{ tab }, ov, activity] = await Promise.all([searchParams, readTeamOverview(), readTeamActivity()]);
  const initialTab: TeamTab = tab === "roles" || tab === "activity" ? tab : "members";
  const now = new Date();
  return (
    <Container className="flex max-w-6xl flex-col gap-6 py-8">
      <StudioPageHeader title="Team & roles" description="Who can do what in the admin. Only you can change this." />
      {!ov ? (
        <p role="alert" className="rounded-card border border-cl-line bg-cl-white px-4 py-3 text-body-sm text-cl-charcoal" data-team-load-error="">
          The team couldn&apos;t be loaded. Nothing was changed — reload the page.
        </p>
      ) : (
        <TeamView
          initialTab={initialTab}
          overview={ov}
          people={ov.people.map((p) => ({
            ...p,
            roleLabel: roleNames(ov, p),
            permissionCount: memberPermissionCount(ov, p),
            lastActive: lastActiveLabel(p.lastSignInAt, now),
            memberSinceLabel: p.memberSince ? new Date(p.memberSince).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : null,
          }))}
          activity={
            activity === null
              ? null
              : activity.map((a) => ({
                  id: a.id,
                  when: lastActiveLabel(a.at, now) === "Now" ? "Just now" : lastActiveLabel(a.at, now),
                  ...describeTeamActivity(a, ov, ctx.userId),
                }))
          }
        />
      )}
    </Container>
  );
}
