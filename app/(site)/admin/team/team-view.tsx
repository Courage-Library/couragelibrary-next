"use client";

import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Lock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/ui/cn";
import { PillTabs } from "@/components/admin/pill-tabs";
import { CountTiles, StudioPanel, studioTableHead } from "@/components/admin/studio/studio-page";
import { groupCatalog, type TeamOverview, type TeamPerson, type TeamRole } from "@/lib/admin/team-access";
import {
  addTeamMemberAction,
  archiveTeamRoleAction,
  findTeamAccountAction,
  removeTeamMemberAction,
  saveTeamRoleAction,
  setTeamMemberRoleAction,
} from "./actions";

/**
 * RBAC-RB — the Team & roles page (owner mockup 127): Members (counts, table, side panel: change role / remove, each
 * confirmed), Add member (an EXISTING account by exact email, a role, a confirm — no invite email), Roles (presets +
 * custom; the editor ticks permissions by area; owner-only rows are grey, locked and never sent), Activity (team changes
 * in plain sentences). Every button calls an Owner-only server action; the server checks everything again.
 */
export type TeamTab = "members" | "roles" | "activity";
export type PersonRow = TeamPerson & { roleLabel: string; permissionCount: number; lastActive: string; memberSinceLabel: string | null };
export type ActivityRow = { id: string; when: string; who: string; what: string };

const MFA_NOTE = "They must set up an authenticator before opening any admin page.";
const NEXT_CLICK = "A change works on their next click. They don't need to sign out.";

type Result = { ok: true; message: string } | { ok: false; error?: string; message?: string };
const errorOf = (r: Result) => (r.ok ? "" : (r.error ?? r.message ?? "That didn't work. Try again."));

export function TeamView({ initialTab, overview, people, activity }: { initialTab: TeamTab; overview: TeamOverview; people: PersonRow[]; activity: ActivityRow[] | null }) {
  const router = useRouter();
  const [tab, setTab] = useState<TeamTab>(initialTab);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | "new" | null>(null);

  const activeRoles = overview.roles.filter((r) => !r.archived);
  const select = (t: string) => {
    const next = (t === "roles" || t === "activity" ? t : "members") as TeamTab;
    setTab(next);
    window.history.replaceState(null, "", next === "members" ? "/admin/team" : `/admin/team?tab=${next}`);
  };
  const done = (r: Result) => {
    setNotice(r.ok ? { tone: "ok", text: r.message } : { tone: "error", text: errorOf(r) });
    if (r.ok) router.refresh();
    return r.ok;
  };

  return (
    <div className="flex flex-col gap-4" data-team-page="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillTabs
          label="Team & roles"
          idPrefix="team-tab"
          controls="team-panel"
          selected={tab}
          onSelect={select}
          tabs={[
            { key: "members", label: "Members", count: people.length },
            { key: "roles", label: "Roles", count: activeRoles.length + 1 },
            { key: "activity", label: "Activity" },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => { select("roles"); setEditing("new"); }} data-team-new-role="">
            New role
          </Button>
          <Button variant="primary" leadingIcon={<Plus aria-hidden="true" className="size-4" />} onClick={() => setAdding(true)} data-team-add="">
            Add member
          </Button>
        </div>
      </div>

      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={cn("rounded-card border px-4 py-3 text-body-sm", notice.tone === "error" ? "border-danger-200 bg-danger-50 text-danger-800" : "border-success-200 bg-success-50 text-success-800")} data-team-notice={notice.tone}>
          {notice.text}
        </p>
      )}

      <div id="team-panel" role="tabpanel" aria-labelledby={`team-tab-${tab}`} className="flex flex-col gap-4">
        {tab === "members" && <MembersTab overview={overview} people={people} activeRoles={activeRoles} onDone={done} />}
        {tab === "roles" && <RolesTab overview={overview} editing={editing} setEditing={setEditing} onDone={done} />}
        {tab === "activity" && <ActivityTab rows={activity} />}
      </div>

      <AddMemberDialog open={adding} onClose={() => setAdding(false)} roles={activeRoles} onDone={(r) => { if (done(r)) setAdding(false); }} />
    </div>
  );
}

// ---------------------------------------------------------------- Members
function MembersTab({ overview, people, activeRoles, onDone }: { overview: TeamOverview; people: PersonRow[]; activeRoles: TeamRole[]; onDone: (r: Result) => boolean }) {
  const [selectedId, setSelectedId] = useState<string | null>(people.find((p) => !p.isOwner)?.userId ?? null);
  const selected = people.find((p) => p.userId === selectedId) ?? null;
  const pick = (id: string) => {
    setSelectedId(id);
    if (window.matchMedia("(max-width: 1023px)").matches) requestAnimationFrame(() => document.getElementById("team-side")?.scrollIntoView({ block: "start" }));
  };
  return (
    <>
      <CountTiles
        label="Team counts"
        className="grid-cols-3"
        data-team-counts=""
        tiles={[
          { key: "members", label: "Team members", value: people.length },
          { key: "mfa", label: "With MFA on", value: people.filter((p) => p.mfaOn).length },
          { key: "roles", label: "Roles", value: overview.roles.filter((r) => !r.archived).length + 1 },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <StudioPanel className="overflow-x-auto p-0" data-team-members="">
          <table className="w-full border-collapse text-body-sm">
            <caption className="sr-only">Team members</caption>
            <thead>
              <tr className="border-b border-cl-line">
                {["Member", "Role", "MFA", "Last active"].map((h, i) => (
                  <th key={h} scope="col" className={cn(studioTableHead, "px-4 py-2.5 text-left", i > 1 && "hidden sm:table-cell")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((p) => {
                const on = p.userId === selectedId;
                return (
                  <tr key={p.userId} className={cn("border-b border-cl-line last:border-b-0", on && "bg-cl-blue-tint")} data-team-row={p.isOwner ? "owner" : "member"} aria-selected={on}>
                    <td className="px-4 py-2.5">
                      <button type="button" className="focus-ring -mx-1 flex min-h-11 flex-col items-start rounded-control px-1 text-left" onClick={() => pick(p.userId)} aria-pressed={on} aria-controls="team-side">
                        <span className="font-semibold text-cl-charcoal">
                          {p.name ?? "No name yet"}
                          {p.isOwner ? " (you)" : ""}
                        </span>
                        <span className="text-caption text-cl-slate" data-team-email="">
                          {p.isOwner ? "Owner account" : p.emailMasked}
                        </span>
                        <span className="text-caption text-cl-slate sm:hidden">
                          MFA {p.mfaOn ? "on" : "not set up"} · {p.lastActive}
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      {p.isOwner ? <Badge tone="neutral" className="border-cl-charcoal bg-cl-charcoal text-cl-white">Owner</Badge> : <Badge tone={p.roleIds.length ? "primary" : "neutral"}>{p.roleLabel}</Badge>}
                    </td>
                    <td className="hidden px-4 py-2.5 sm:table-cell">{p.mfaOn ? <Badge tone="success">On</Badge> : <Badge tone="warning">Not set up</Badge>}</td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-cl-slate sm:table-cell">{p.lastActive}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </StudioPanel>
        <MemberPanel key={selected?.userId ?? "none"} person={selected} activeRoles={activeRoles} overview={overview} onDone={onDone} />
      </div>
    </>
  );
}

function MemberPanel({ person, activeRoles, overview, onDone }: { person: PersonRow | null; activeRoles: TeamRole[]; overview: TeamOverview; onDone: (r: Result) => boolean }) {
  const [roleId, setRoleId] = useState<string>(person?.roleIds.find((id) => activeRoles.some((r) => r.id === id)) ?? "");
  const [confirm, setConfirm] = useState<"role" | "remove" | null>(null);
  const [pending, start] = useTransition();
  if (!person) {
    return (
      <StudioPanel id="team-side" className="self-start text-body-sm text-cl-slate" data-team-side="">
        Pick a member to change their role or remove them from the team.
      </StudioPanel>
    );
  }
  const name = person.name ?? person.emailMasked;
  const role = activeRoles.find((r) => r.id === roleId);
  const kv = (k: string, v: ReactNode) => (
    <>
      <dt className="text-cl-slate">{k}</dt>
      <dd className="font-semibold text-cl-charcoal">{v}</dd>
    </>
  );
  return (
    <StudioPanel id="team-side" className="flex scroll-mt-4 flex-col gap-3 self-start" aria-labelledby="team-side-title" data-team-side={person.isOwner ? "owner" : "member"}>
      <div>
        <h2 id="team-side-title" className="text-h3 font-semibold text-cl-charcoal">{name}</h2>
        <p className="text-caption text-cl-slate">{person.isOwner ? "Owner account" : person.memberSinceLabel ? `Member since ${person.memberSinceLabel}` : "Team member"}</p>
      </div>
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body-sm">
        {kv("Role", person.roleLabel)}
        {kv("MFA", person.mfaOn ? "On" : "Not set up")}
        {kv("Can do", person.isOwner ? "Every permission" : `${person.permissionCount} permission${person.permissionCount === 1 ? "" : "s"}`)}
        {!person.emailVerified && kv("Email", "Not verified")}
      </dl>
      {person.isOwner ? (
        <p className="rounded-control bg-cl-cloud px-3 py-2 text-caption text-cl-slate">The Owner holds every permission and can&apos;t be changed or removed here.</p>
      ) : (
        <>
          {!person.mfaOn && <p className="rounded-control bg-warning-50 px-3 py-2 text-caption text-warning-800">{MFA_NOTE}</p>}
          <Field id="team-member-role" label="Change role">
            <Select value={roleId} onChange={(e) => setRoleId(e.target.value)} placeholder="Pick a role" options={activeRoles.map((r) => ({ value: r.id, label: r.name }))} />
          </Field>
          <p className="rounded-control bg-cl-cloud px-3 py-2 text-caption text-cl-slate">{NEXT_CLICK}</p>
          <Button variant="secondary" fullWidth disabled={!role || (person.roleIds.length === 1 && person.roleIds[0] === roleId)} onClick={() => setConfirm("role")} data-team-save-role="">
            Save role…
          </Button>
          <Button variant="dangerQuiet" fullWidth onClick={() => setConfirm("remove")} data-team-remove="">
            Remove from team…
          </Button>
          <Dialog
            open={confirm === "role"}
            onOpenChange={(o) => !o && setConfirm(null)}
            title={`Change ${name}'s role?`}
            description={role ? `From ${person.roleLabel} to ${role.name} (${role.permissions.filter((k) => !overview.catalog.find((c) => c.key === k)?.ownerOnly).length} permissions). ${NEXT_CLICK}` : ""}
            footer={
              <>
                <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button
                  variant="primary"
                  loading={pending}
                  onClick={() => start(async () => { if (onDone(await setTeamMemberRoleAction({ userId: person.userId, roleId }))) setConfirm(null); })}
                  data-team-confirm="role"
                >
                  Change role
                </Button>
              </>
            }
          />
          <Dialog
            open={confirm === "remove"}
            onOpenChange={(o) => !o && setConfirm(null)}
            title={`Remove ${name} from the team?`}
            description="They keep their student account but lose every admin permission on their next click. You can add them again later."
            footer={
              <>
                <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button
                  variant="danger"
                  loading={pending}
                  onClick={() => start(async () => { if (onDone(await removeTeamMemberAction({ userId: person.userId }))) setConfirm(null); })}
                  data-team-confirm="remove"
                >
                  Remove from team
                </Button>
              </>
            }
          />
        </>
      )}
    </StudioPanel>
  );
}

// ---------------------------------------------------------------- Add member
function AddMemberDialog({ open, onClose, roles, onDone }: { open: boolean; onClose: () => void; roles: TeamRole[]; onDone: (r: Result) => void }) {
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<{ ok: boolean; text: string } | null>(null);
  const [roleId, setRoleId] = useState("");
  const [step, setStep] = useState<"find" | "confirm">("find");
  const [pending, start] = useTransition();
  const reset = () => { setEmail(""); setFound(null); setRoleId(""); setStep("find"); };
  const close = () => { reset(); onClose(); };
  const role = roles.find((r) => r.id === roleId);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={step === "confirm" && role ? `Add this account as ${role.name}?` : "Add member"}
      description={step === "confirm" ? `${MFA_NOTE} ${NEXT_CLICK}` : "Search an existing account by its exact email. No invite email is sent: they must already have signed up."}
      footer={
        <>
          {/* one primary per step: "Add to team…" opens the confirm step, which adds */}
          <Button variant="secondary" onClick={step === "find" ? close : () => setStep("find")}>{step === "find" ? "Cancel" : "Back"}</Button>
          <Button
            variant="primary"
            disabled={step === "find" && (!found?.ok || !role)}
            loading={step === "confirm" && pending}
            onClick={step === "find" ? () => setStep("confirm") : () => start(async () => { const r = await addTeamMemberAction({ email, roleId }); onDone(r); if (r.ok) reset(); })}
            {...(step === "find" ? { "data-team-add-next": "" } : { "data-team-add-confirm": "" })}
          >
            {step === "find" ? "Add to team…" : `Add as ${role?.name ?? "member"}`}
          </Button>
        </>
      }
    >
      {step === "find" ? (
        <div className="flex flex-col gap-3" data-team-add-form="">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await findTeamAccountAction({ email });
                setFound(r.ok ? { ok: "reason" in r && r.reason === "OK", text: r.message } : { ok: false, text: errorOf(r) });
              });
            }}
          >
            <Field id="team-add-email" label="Email address" className="min-w-0 flex-1 basis-60">
              <Input type="email" inputMode="email" autoComplete="off" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); setFound(null); }} />
            </Field>
            <Button type="submit" variant="secondary" loading={pending} disabled={email.trim().length < 3} data-team-find="">
              Find account
            </Button>
          </form>
          {found && (
            <p role={found.ok ? "status" : "alert"} className={cn("rounded-control px-3 py-2 text-body-sm", found.ok ? "bg-success-50 text-success-800" : "bg-warning-50 text-warning-800")} data-team-find-result={found.ok ? "ok" : "refused"}>
              {found.text}
            </p>
          )}
          {found?.ok && (
            <Field id="team-add-role" label="Role">
              <Select value={roleId} onChange={(e) => setRoleId(e.target.value)} placeholder="Pick a role" options={roles.map((r) => ({ value: r.id, label: r.name }))} />
            </Field>
          )}
          <p className="rounded-control bg-cl-cloud px-3 py-2 text-caption text-cl-slate" data-team-mfa-note="">{MFA_NOTE}</p>
        </div>
      ) : (
        <p className="text-body-sm text-cl-charcoal">
          Account: <span className="font-semibold">{email.trim().toLowerCase()}</span>
          <br />
          Role: <span className="font-semibold">{role?.name}</span> · {role?.permissions.length ?? 0} permissions
        </p>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- Roles
function RolesTab({ overview, editing, setEditing, onDone }: { overview: TeamOverview; editing: string | "new" | null; setEditing: (v: string | "new" | null) => void; onDone: (r: Result) => boolean }) {
  const current = editing === "new" ? null : (overview.roles.find((r) => r.id === editing) ?? null);
  const showEditor = editing === "new" || current !== null;
  const assignable = overview.catalog.filter((c) => !c.ownerOnly).length;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="order-2 lg:order-1">
        {showEditor ? (
          <RoleEditor key={editing ?? "none"} overview={overview} role={current} onCancel={() => setEditing(null)} onSaved={(id) => setEditing(id)} onDone={onDone} />
        ) : (
          <StudioPanel className="text-body-sm text-cl-slate" data-team-role-hint="">
            Pick a role to see and change its permissions, or make a new role. Owner-only permissions are grey and can never be ticked.
          </StudioPanel>
        )}
      </div>
      <StudioPanel className="order-1 flex flex-col gap-2 self-start lg:order-2" aria-labelledby="team-roles-title" data-team-roles="">
        <h2 id="team-roles-title" className="text-h3 font-semibold text-cl-charcoal">Roles</h2>
        <div className="flex items-center justify-between gap-2 rounded-control border border-cl-line bg-cl-cloud px-3 py-2 text-body-sm" data-team-role-row="owner">
          <span>
            <span className="flex items-center gap-1.5 font-semibold text-cl-charcoal"><Lock aria-hidden="true" className="size-3.5" />Owner</span>
            <span className="block text-caption text-cl-slate">Every permission · can&apos;t be edited</span>
          </span>
          <Badge tone="neutral">1</Badge>
        </div>
        {overview.roles.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setEditing(r.id)}
            aria-pressed={editing === r.id}
            className={cn("focus-ring flex min-h-12 items-center justify-between gap-2 rounded-control border px-3 py-2 text-left text-body-sm", editing === r.id ? "border-cl-blue bg-cl-blue-tint" : "border-cl-line bg-cl-white hover:bg-cl-cloud", r.archived && "opacity-70")}
            data-team-role-row={r.builtin ? "preset" : "custom"}
          >
            <span className="min-w-0">
              <span className="block font-semibold text-cl-charcoal">{r.name}</span>
              <span className="block text-caption text-cl-slate">
                {r.archived ? "Archived" : r.builtin ? "Preset" : "Your role"} · {r.permissions.length} of {assignable} permissions
              </span>
            </span>
            <Badge tone={r.memberCount ? "primary" : "neutral"} aria-label={`${r.memberCount} member${r.memberCount === 1 ? "" : "s"}`}>{r.memberCount}</Badge>
          </button>
        ))}
        <p className="rounded-control bg-cl-cloud px-3 py-2 text-caption text-cl-slate">A role is never deleted: a custom role can be archived and restored. Presets can be edited, not archived.</p>
      </StudioPanel>
    </div>
  );
}

function RoleEditor({ overview, role, onCancel, onSaved, onDone }: { overview: TeamOverview; role: TeamRole | null; onCancel: () => void; onSaved: (id: string) => void; onDone: (r: Result) => boolean }) {
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(role?.permissions ?? []));
  const [confirm, setConfirm] = useState<"save" | "archive" | "restore" | null>(null);
  const [pending, start] = useTransition();
  const groups = useMemo(() => groupCatalog(overview.catalog), [overview.catalog]);
  // on a narrow screen the editor sits below the roles list: bring it into view when a role is picked
  useEffect(() => {
    if (window.matchMedia("(max-width: 1023px)").matches) document.getElementById("team-editor")?.scrollIntoView({ block: "start" });
  }, []);
  const ownerOnly = useMemo(() => new Set(overview.catalog.filter((c) => c.ownerOnly).map((c) => c.key)), [overview.catalog]);
  const readOnly = role?.archived === true;
  const before = new Set(role?.permissions ?? []);
  const added = [...ticked].filter((k) => !before.has(k)).length;
  const removed = [...before].filter((k) => !ticked.has(k)).length;
  const changed = !role || name.trim() !== role.name || (description.trim() || null) !== (role.description ?? null) || added + removed > 0;
  const toggle = (k: string) => setTicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const save = () =>
    start(async () => {
      // owner-only keys are never sent (the server and the database refuse them anyway)
      const r = await saveTeamRoleAction({ roleId: role?.id ?? null, name, description, permissions: [...ticked].filter((k) => !ownerOnly.has(k)) });
      if (onDone(r)) { setConfirm(null); if (!role && "roleId" in r && typeof r.roleId === "string") onSaved(r.roleId); }
    });
  return (
    <StudioPanel id="team-editor" className="flex scroll-mt-4 flex-col gap-4" aria-labelledby="team-editor-title" data-team-editor={role ? (role.builtin ? "preset" : "custom") : "new"}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="team-editor-title" className="text-h3 font-semibold text-cl-charcoal">{role ? `Edit ${role.name}` : "New role"}</h2>
          <p className="text-caption text-cl-slate">
            {role ? `${role.builtin ? "Preset" : "Your role"} · ${ticked.size} permission${ticked.size === 1 ? "" : "s"} · ${role.memberCount} member${role.memberCount === 1 ? "" : "s"}` : "Name it, tick what it may do, then save."}
          </p>
        </div>
        {readOnly && <Badge tone="warning">Archived</Badge>}
      </div>
      {readOnly && <p className="rounded-control bg-warning-50 px-3 py-2 text-body-sm text-warning-800">This role is archived: nobody holds its permissions and it can&apos;t be given to anyone. Restore it to edit or assign it.</p>}
      <fieldset disabled={readOnly || pending} className="flex flex-col gap-4">
        <div className="grid gap-3 md:grid-cols-2">
          <Field id="team-role-name" label="Role name">
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="team-role-description" label="What it is for (optional)">
            <Textarea rows={1} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        {groups.map((g) => {
          const items = g.items;
          const open = items.filter((c) => !c.ownerOnly);
          const on = open.filter((c) => ticked.has(c.key)).length;
          return (
            <section key={g.area} className="rounded-card border border-cl-line p-3.5" aria-labelledby={`team-area-${g.area}`} data-team-area={g.area}>
              <h3 id={`team-area-${g.area}`} className="mb-1 flex items-center justify-between text-body-sm font-semibold text-cl-charcoal">
                {g.label}
                <span className="text-caption font-medium text-cl-slate">{open.length ? `${on} of ${open.length}` : "Owner only"}</span>
              </h3>
              <div className="grid gap-x-4 md:grid-cols-2">
                {items.map((c) =>
                  c.ownerOnly ? (
                    <label key={c.key} className="flex min-h-11 cursor-not-allowed items-start gap-3 py-2 text-body-sm text-cl-slate" data-team-perm-locked={c.key}>
                      <input type="checkbox" checked={false} disabled readOnly className="mt-0.5 size-5 shrink-0 cursor-not-allowed" aria-describedby={`team-lock-${c.key}`} />
                      <span>
                        {c.label}
                        <span id={`team-lock-${c.key}`} className="ml-1 inline-flex items-center gap-1 text-caption"><Lock aria-hidden="true" className="size-3" />Owner only</span>
                      </span>
                    </label>
                  ) : (
                    <label key={c.key} className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-body-sm text-cl-charcoal" data-team-perm={c.key}>
                      <input type="checkbox" checked={ticked.has(c.key)} onChange={() => toggle(c.key)} className="focus-ring mt-0.5 size-5 shrink-0 cursor-pointer accent-primary-600" />
                      <span>{c.label}</span>
                    </label>
                  ),
                )}
              </div>
            </section>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {role && !role.builtin && !role.archived && (
            <Button variant="dangerQuiet" onClick={() => setConfirm("archive")} data-team-archive="">Archive role…</Button>
          )}
          {role?.archived && (
            <Button variant="secondary" onClick={() => setConfirm("restore")} data-team-restore="">Restore role…</Button>
          )}
        </div>
        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button variant="secondary" disabled={!changed || name.trim().length < 2} onClick={() => setConfirm("save")} data-team-role-save="">Save role…</Button>
          </div>
        )}
      </div>
      <Dialog
        open={confirm === "save"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={role ? `Save ${name.trim() || role.name}?` : `Create ${name.trim()}?`}
        description={
          role
            ? `${added} permission${added === 1 ? "" : "s"} added, ${removed} removed.${role.memberCount ? ` ${role.memberCount} member${role.memberCount === 1 ? "" : "s"} get the change on their next click.` : ""}`
            : `A new role with ${ticked.size} permission${ticked.size === 1 ? "" : "s"}. Nobody has it until you give it to a member.`
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" loading={pending} onClick={save} data-team-confirm="save-role">{role ? "Save role" : "Create role"}</Button>
          </>
        }
      />
      {role && (
        <Dialog
          open={confirm === "archive" || confirm === "restore"}
          onOpenChange={(o) => !o && setConfirm(null)}
          title={confirm === "restore" ? `Restore ${role.name}?` : `Archive ${role.name}?`}
          description={
            confirm === "restore"
              ? `Its ${role.memberCount} member${role.memberCount === 1 ? "" : "s"} get its permissions back on their next click.`
              : role.memberCount
                ? `${role.memberCount} member${role.memberCount === 1 ? " holds" : "s hold"} this role. They lose its permissions on their next click, and it can't be given to anyone until you restore it. Nothing is deleted.`
                : "It can't be given to anyone until you restore it. Nothing is deleted."
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button
                variant={confirm === "restore" ? "primary" : "danger"}
                loading={pending}
                onClick={() => start(async () => { if (onDone(await archiveTeamRoleAction({ roleId: role.id, archived: confirm === "archive" }))) setConfirm(null); })}
                data-team-confirm={confirm ?? ""}
              >
                {confirm === "restore" ? "Restore role" : "Archive role"}
              </Button>
            </>
          }
        />
      )}
    </StudioPanel>
  );
}

// ---------------------------------------------------------------- Activity
function ActivityTab({ rows }: { rows: ActivityRow[] | null }) {
  if (rows === null) return <p role="alert" className="rounded-card border border-cl-line bg-cl-white px-4 py-3 text-body-sm">The activity couldn&apos;t be loaded. Reload the page.</p>;
  return (
    <>
      <StudioPanel className="overflow-x-auto p-0" data-team-activity="">
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-body-sm text-cl-slate">No team changes yet.</p>
        ) : (
          <table className="w-full border-collapse text-body-sm">
            <caption className="sr-only">Team changes, newest first</caption>
            <thead>
              <tr className="border-b border-cl-line">
                {["When", "Who", "What happened"].map((h, i) => (
                  <th key={h} scope="col" className={cn(studioTableHead, "px-4 py-2.5 text-left", i < 2 && "hidden sm:table-cell")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-cl-line last:border-b-0">
                  <td className="hidden whitespace-nowrap px-4 py-2.5 text-caption text-cl-slate sm:table-cell">{r.when}</td>
                  <td className="hidden whitespace-nowrap px-4 py-2.5 text-cl-charcoal sm:table-cell">{r.who}</td>
                  <td className="px-4 py-2.5 text-cl-charcoal">
                    {r.what}
                    <span className="block text-caption text-cl-slate sm:hidden">
                      {r.who} · {r.when}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </StudioPanel>
      <p className="text-caption text-cl-slate">Team changes are shown only to you. The newest 100 are listed.</p>
    </>
  );
}
