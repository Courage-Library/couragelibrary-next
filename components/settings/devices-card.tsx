"use client";

import { useState, useTransition } from "react";
import { ChevronDown, LogOut, MonitorSmartphone, Smartphone } from "lucide-react";
import { SETTINGS_COPY } from "@/content/settings";
import { signOutEverywhereAction } from "@/app/(site)/auth/actions";
import { signOutDeviceAction, signOutOtherDevicesAction } from "@/app/(site)/settings/devices-actions";
import { DEVICE_TEXTS, DEVICES_SHOWN, type DeviceRow, type DeviceSignOutCode, type DevicesView } from "@/lib/settings/devices";
import { Popup, PopupActions, PopupText } from "./popup";
import { Row, RowCard, btn, btnDanger } from "./settings-ui";

const C = SETTINGS_COPY.account;
const isPhone = (label: string) => / on (Android|iPhone)$/.test(label);

/**
 * SIGNED-IN-DEVICES (owner 26 Dec 2026; migration 189) — Settings › Account › Signed-in devices.
 *   - every device of the account as a label ("Chrome on Windows") with approximate last activity; This device first
 *     ("This one", no Sign out button); the first DEVICES_SHOWN (5), then "Show N more" (owner decision 4)
 *   - "Sign out" on one OTHER device (signOutDeviceAction); "Sign out all other devices" behind a confirm
 *     (signOutOtherDevicesAction, scope others); "Sign out of all devices" behind a confirm (signOutEverywhereAction,
 *     global — unchanged behaviour, this device included)
 *   - devices null (189 not applied / read failed): the card as before — "This device", "See every device · soon",
 *     "Sign out of all devices"
 * Only labels and fixed texts are shown; the raw browser string never reaches this component.
 */
export function DevicesCard({ devices, thisDevice }: { devices: DevicesView | null; thisDevice: string }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  const [popup, setPopup] = useState<"others" | "all" | null>(null);
  const [status, setStatus] = useState<DeviceSignOutCode | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const rows = devices ? devices.rows.filter((r) => !gone.has(r.id)) : [];
  const shown = expanded ? rows : rows.slice(0, DEVICES_SHOWN);
  const hidden = rows.length - shown.length;
  const older = devices ? Math.max(0, devices.total - devices.rows.length) : 0;
  const others = rows.some((r) => !r.current) || older > 0;

  const signOutOne = (row: DeviceRow) => {
    setBusy(row.id);
    setStatus(null);
    start(async () => {
      const r = await signOutDeviceAction({ id: row.id }).catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SIGNED_OUT" || r.code === "NOT_FOUND") setGone((g) => new Set(g).add(row.id));
      setStatus(r.code);
      setBusy(null);
    });
  };
  const signOutOthers = () => {
    setStatus(null);
    start(async () => {
      const r = await signOutOtherDevicesAction().catch(() => ({ code: "FAILED" as const }));
      if (r.code === "OTHERS_SIGNED_OUT") setGone(new Set(rows.filter((x) => !x.current).map((x) => x.id)));
      setStatus(r.code);
      setPopup(null);
    });
  };

  return (
    <>
      <RowCard data-devices={devices ? String(rows.length) : "unavailable"}>
        {devices ? (
          <>
            {shown.map((row) =>
              row.current ? (
                <Row key={row.id} icon={isPhone(row.label) ? Smartphone : MonitorSmartphone} label={row.label} value={`${row.lastActive} · ${row.signedIn}`} tag={C.thisOne} tagTone="ok" data={{ row: "this-device" }} />
              ) : (
                <Row
                  key={row.id}
                  icon={isPhone(row.label) ? Smartphone : MonitorSmartphone}
                  label={row.label}
                  value={`${row.lastActive} · ${row.signedIn}`}
                  data={{ row: "device" }}
                  trailing={
                    <button type="button" className={btn} disabled={pending} aria-label={C.signOutDeviceLabel(row.label)} onClick={() => signOutOne(row)} data-device-signout="">
                      {busy === row.id ? SETTINGS_COPY.saving : C.signOutDevice}
                    </button>
                  }
                />
              ),
            )}
            {hidden > 0 && <Row icon={ChevronDown} label={C.showMore(hidden)} onClick={() => setExpanded(true)} data={{ row: "show-more" }} />}
            {older > 0 && expanded && <Row icon={MonitorSmartphone} label={C.olderSessions(older)} data={{ row: "older-sessions" }} />}
            {others && <Row icon={LogOut} label={C.signOutOthers} value={C.signOutOthersNote} onClick={() => setPopup("others")} disabled={pending} data={{ row: "sign-out-others" }} />}
          </>
        ) : (
          <>
            <Row icon={MonitorSmartphone} label={C.thisDevice} value={C.thisDeviceNote(thisDevice)} tag={C.thisOne} tagTone="ok" data={{ row: "this-device" }} />
            <Row icon={MonitorSmartphone} label={C.everyDevice} value={C.everyDeviceNote} tag={SETTINGS_COPY.soon} data={{ row: "every-device" }} />
          </>
        )}
        <Row icon={LogOut} red label={C.signOutAll} value={C.signOutAllNote} onClick={() => setPopup("all")} data={{ row: "sign-out-all" }} />
      </RowCard>
      {status && (
        <p role="status" className="mt-2 text-body-sm text-cl-charcoal" data-devices-status={status}>
          {DEVICE_TEXTS[status]}
        </p>
      )}

      <Popup name="sign-out-others" open={popup === "others"} onClose={() => setPopup(null)} icon={LogOut} title={SETTINGS_COPY.signOutOthers.title}>
        <PopupText>{SETTINGS_COPY.signOutOthers.body}</PopupText>
        <PopupActions>
          <button type="button" className={btn} onClick={() => setPopup(null)}>
            {SETTINGS_COPY.cancel}
          </button>
          <button type="button" className={btnDanger} disabled={pending} onClick={signOutOthers} data-signout-others="">
            {SETTINGS_COPY.signOutOthers.confirm}
          </button>
        </PopupActions>
      </Popup>
      <Popup name="sign-out-all" open={popup === "all"} onClose={() => setPopup(null)} icon={LogOut} title={SETTINGS_COPY.signOutAll.title}>
        <PopupText>{SETTINGS_COPY.signOutAll.body}</PopupText>
        <form action={signOutEverywhereAction}>
          <PopupActions>
            <button type="button" className={btn} onClick={() => setPopup(null)}>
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
