"use client";

import { useState } from "react";
import Link from "next/link";
import { IdCard, Lock, LogOut, Mail, MonitorSmartphone, Plus, Smartphone } from "lucide-react";
import { SETTINGS_COPY } from "@/content/settings";
import { logoutAction } from "@/app/(site)/auth/actions";
import { needsUsernamePick } from "@/lib/settings/nav";
import type { SettingsWindowData } from "@/lib/settings/window-data";
import { Popup, PopupActions, PopupText } from "../popup";
import { PaneTitle, Row, RowCard, SettingsSection, btn, btnDanger, btnPrimary } from "../settings-ui";
import { UsernameForm } from "../username-form";
import { PhoneForm } from "../phone-form";
import { formatPhone } from "@/lib/settings/phone";

const C = SETTINGS_COPY.account;
type AccountPopup = "courageId" | "phone" | "password" | "signOutAll" | null;

/**
 * ONBOARD-FIX-1 (mockup v4) — Settings › Account. General: Courage ID (popup), the e-mail (masked, Primary), "Add another
 * e-mail · soon", phone (Part B, migration 187: a popup while the v2 legal text is live — LEGAL_V2_DATE; otherwise
 * "soon"; a saved number shows "Not verified"), password (popup: "soon" + today's reset-by-e-mail link —
 * owner 25 Dec 2026; the in-app change waits for EMAIL-OTP). Signed-in devices: this device, "See every device · soon",
 * "Sign out of all devices" (confirm popup → THE existing sign-out, logoutAction, unchanged). The danger zone is drawn by
 * the server (components/settings/danger-zone.tsx: the PRIVACY-1 switch decides what it shows).
 */
export function AccountPane({ data, dangerZone, arrival }: { data: SettingsWindowData; dangerZone: React.ReactNode; arrival: "courageId" | null }) {
  const [popup, setPopup] = useState<AccountPopup>(arrival);
  const close = () => setPopup(null);
  // Google-only = Google known and no e-mail identity; unknown → the neutral "Password" row (never a guess)
  const google = data.methods.google && !data.methods.email;
  return (
    <>
      <PaneTitle id="pane-account">{SETTINGS_COPY.categories.account}</PaneTitle>
      {needsUsernamePick(data.username) && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-card bg-warning-50 px-4 py-3 text-body-sm text-warning-800" data-username-banner="">
          <span>
            <b className="font-semibold">{C.banner.title}</b> {data.username ? C.banner.body(data.username) : null}
          </span>
          <button type="button" onClick={() => setPopup("courageId")} className="focus-ring inline-flex min-h-11 items-center rounded-control border border-cl-line bg-cl-white px-4 font-semibold text-cl-charcoal hover:bg-cl-cloud">
            {C.banner.action}
          </button>
        </div>
      )}
      <SettingsSection id="acc-general" title={C.general} sub={C.generalSub}>
        <RowCard>
          <Row icon={IdCard} label={C.courageId} value={data.username ? `@${data.username}` : C.noCourageId} onClick={() => setPopup("courageId")} data={{ row: "courage-id" }} />
          <Row icon={Mail} label={C.email} value={data.email} tag={C.primary} tagTone="blue" data={{ row: "email" }} />
          <Row icon={Plus} label={C.addEmail} value={C.addEmailNote} tag={SETTINGS_COPY.soon} data={{ row: "add-email" }} />
          {data.phoneEnabled ? (
            <Row icon={Smartphone} label={C.phone} value={data.phone ? formatPhone(data.phone) : C.phoneNotAdded} tag={data.phone ? C.phoneNotVerified : undefined} tagTone="warn" onClick={() => setPopup("phone")} data={{ row: "phone" }} />
          ) : (
            <Row icon={Smartphone} label={C.phone} value={C.phoneNotAdded} tag={SETTINGS_COPY.soon} data={{ row: "phone" }} />
          )}
          <Row icon={Lock} label={google ? C.setPassword : C.password} value={google ? C.passwordNotSet : C.passwordSet} onClick={() => setPopup("password")} data={{ row: "password" }} />
        </RowCard>
      </SettingsSection>
      <SettingsSection id="acc-devices" title={C.devices} sub={C.devicesSub}>
        <RowCard>
          <Row icon={MonitorSmartphone} label={C.thisDevice} value={C.thisDeviceNote(data.device)} tag={C.thisOne} tagTone="ok" data={{ row: "this-device" }} />
          <Row icon={MonitorSmartphone} label={C.everyDevice} value={C.everyDeviceNote} tag={SETTINGS_COPY.soon} data={{ row: "every-device" }} />
          <Row icon={LogOut} red label={C.signOutAll} value={C.signOutAllNote} onClick={() => setPopup("signOutAll")} data={{ row: "sign-out-all" }} />
        </RowCard>
      </SettingsSection>
      {dangerZone}

      <Popup name="courage-id" open={popup === "courageId"} onClose={close} icon={IdCard} title={SETTINGS_COPY.courageIdPopup.title}>
        <UsernameForm username={data.username} usernameChangedAt={data.usernameChangedAt} onClose={close} />
      </Popup>
      {data.phoneEnabled && (
        <Popup name="phone" open={popup === "phone"} onClose={close} icon={Smartphone} title={SETTINGS_COPY.phonePopup.title}>
          <PhoneForm phone={data.phone} hindi={data.language === "hi"} onClose={close} />
        </Popup>
      )}
      <Popup name="password" open={popup === "password"} onClose={close} icon={Lock} title={google ? SETTINGS_COPY.passwordPopup.titleSet : SETTINGS_COPY.passwordPopup.title}>
        <PopupText>{google ? SETTINGS_COPY.passwordPopup.bodySet : SETTINGS_COPY.passwordPopup.body}</PopupText>
        <PopupActions>
          <button type="button" className={btn} onClick={close}>
            {SETTINGS_COPY.close}
          </button>
          {/* today's reset-by-e-mail flow, unchanged (the only password change until EMAIL-OTP) */}
          <Link href="/auth/forgot-password" className={btnPrimary} data-password-reset-link="">
            {SETTINGS_COPY.passwordPopup.link}
          </Link>
        </PopupActions>
      </Popup>
      <Popup name="sign-out-all" open={popup === "signOutAll"} onClose={close} icon={LogOut} title={SETTINGS_COPY.signOutAll.title}>
        <PopupText>{SETTINGS_COPY.signOutAll.body}</PopupText>
        <form action={logoutAction}>
          <PopupActions>
            <button type="button" className={btn} onClick={close}>
              {SETTINGS_COPY.cancel}
            </button>
            <button type="submit" className={btnDanger} data-signout-all-confirm="">
              {SETTINGS_COPY.signOutAll.confirm}
            </button>
          </PopupActions>
        </form>
      </Popup>
    </>
  );
}
