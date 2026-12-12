import { UndoListener } from "@/components/UndoListener";
import { DraftKeeper } from "@/components/DraftKeeper";
import { BusyGuard } from "@/components/BusyGuard";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Nav } from "@/components/Nav";
import { ViewAsFrame } from "@/components/ViewAsFrame";
import { UpdateBar } from "@/components/UpdateBar";
import { FeedbackFab } from "@/components/FeedbackFab";
import { ClickOutside } from "@/components/ClickOutside";
import { TabScroller } from "@/components/TabScroller";
import { SpeedrunReturn } from "@/components/SpeedrunReturn";
import { TableZoom } from "@/components/TableZoom";
import { OneTimeNotice } from "@/components/OneTimeNotice";
import "./globals.css";


export const metadata: Metadata = {
  title: { default: "Avant HQ", template: "%s · Avant HQ" },
  description: "Avant Climbing Innovations internal team app",
  // "Add to Home Screen" opens the app full screen, like an installed app.
  appleWebApp: { capable: true, title: "Avant HQ", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#ffffff", viewportFit: "cover", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        {/* The app sits behind Google sign-in (IAP), so the manifest must be fetched with the sign-in cookie. */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        <header className="topbar">
          <Link href="/" className="brand" aria-label="Avant HQ home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/avant-logo.png" alt="Avant Climbing Innovations" width={92} height={34} />
            <span>HQ</span>
          </Link>
          <Suspense fallback={<nav />}>
            <Nav />
          </Suspense>
          <form action="/ask" className="askbar" role="search">
            <input name="q" type="search" placeholder="Ask Claude…" aria-label="Ask Claude a question" enterKeyHint="search" />
          </form>
        </header>
        <UpdateBar />
        <Suspense fallback={null}>
          <UndoListener />
        </Suspense>
        <Suspense fallback={null}>
          <DraftKeeper />
        </Suspense>
        <BusyGuard />
        <ClickOutside />
        <Suspense fallback={null}>
          <TabScroller />
        </Suspense>
        <main className="content">{children}</main>
        <Suspense fallback={null}>
          <SpeedrunReturn />
        </Suspense>
        <Suspense fallback={null}>
          <ViewAsFrame />
        </Suspense>
        <TableZoom />
        <Suspense fallback={null}>
          <OneTimeNotice />
        </Suspense>
        <Suspense fallback={null}>
          <FeedbackFab />
        </Suspense>
      </body>
    </html>
  );
}
