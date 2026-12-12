import { Suspense } from "react";
import { io } from "next/cache";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { readDevices } from "@/lib/phone/devices";
import { apnsConfig } from "@/lib/phone/apns";
import { parsePrefs, PREF_KEY } from "@/lib/phone/digest";
import { readPref } from "@/lib/prefs";
import { reportTimeZone } from "@/lib/reports";
import { SettingsTabs } from "@/components/SettingsTabs";
import { SheetError } from "@/components/SheetError";
import { ConfirmButton } from "@/components/ConfirmButton";
import { TestDigestButton } from "@/components/TestDigestButton";
import { signOutPhoneAction } from "./actions";

export const metadata: Metadata = { title: "iPhone app" };

export default function PhonePage() {
  return (
    <section>
      <h1>iPhone app</h1>
      <SettingsTabs current="phone" />
      <p className="muted">
        Phones signed in to the Avant HQ iPhone app, and the digest notifications. Each person picks their digest times in the app (Settings tab).
        Signing a phone out here cuts it off within a minute.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Phones />
      </Suspense>
    </section>
  );
}

const when = (iso: unknown) => {
  const d = new Date(String(iso ?? ""));
  return isNaN(d.getTime()) ? "" : d.toLocaleString("en-US", { timeZone: reportTimeZone(), month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};

const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

async function Phones() {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You don&apos;t have access to this page.</p>;
  await io(); // live device list; the secrets cache reads the clock
  const admin = user.can("users");
  let rows, push, prefs;
  try {
    const db = getDb();
    const [devices, settings, pref] = await Promise.all([readDevices(db), readSettings(db), readPref(db, user.email, PREF_KEY).catch(() => null)]);
    rows = devices.map((r) => r.values).filter((v) => !v.signedOutAt && (admin || String(v.email).toLowerCase() === user.email));
    push = await apnsConfig(settings.values).catch((e) => String(e));
    prefs = parsePrefs(pref);
  } catch (e) {
    return <SheetError error={e} />;
  }
  return (
    <>
      <p className={typeof push === "string" ? "fail" : "ok"}>
        {typeof push === "string" ? `Notifications aren't set up yet: ${push}` : "Notifications are set up: HQ can send to Apple."}
      </p>
      <p className="small">
        Your digest: {prefs.on ? `${prefs.hours.map(hourLabel).join(", ") || "no times picked"}, ${prefs.days === "weekdays" ? "weekdays" : "every day"}` : "off"}.
        Change it in the app under Settings → Notifications.
      </p>
      <TestDigestButton />
      <h2>Signed-in phones</h2>
      {rows.length === 0 ? (
        <p className="muted">No phones yet. Install the app from TestFlight and sign in with your Avant Google account (docs/SETUP.md §18).</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {admin && <th>Person</th>}
                <th>Phone</th>
                <th>App</th>
                <th>Signed in</th>
                <th>Last seen</th>
                <th>Notifications</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={String(v.id)}>
                  {admin && <td>{String(v.email)}</td>}
                  <td>{[v.name, v.model].filter(Boolean).join(" · ") || String(v.id)}</td>
                  <td>{String(v.appVersion ?? "")}</td>
                  <td>{when(v.createdAt)}</td>
                  <td>{when(v.lastSeenAt)}</td>
                  <td>{v.pushError ? <span className="fail">{String(v.pushError)}</span> : v.pushToken ? `On${v.pushEnv === "sandbox" ? " (test build)" : ""}` : "Off"}</td>
                  <td>
                    <ConfirmButton action={signOutPhoneAction} fields={{ id: String(v.id) }} label="Sign out" confirm="Sign this phone out" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
