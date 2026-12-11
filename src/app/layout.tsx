import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Nav } from "@/components/Nav";
import { ViewAsFrame } from "@/components/ViewAsFrame";
import { UpdateBar } from "@/components/UpdateBar";
import { FeedbackFab } from "@/components/FeedbackFab";
import "./globals.css";


export const metadata: Metadata = {
  title: { default: "Avant HQ", template: "%s · Avant HQ" },
  description: "Avant Climbing Innovations internal team app",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand" aria-label="Avant HQ home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/avant-logo.png" alt="Avant Climbing Innovations" width={92} height={34} />
            <span>HQ</span>
          </Link>
          <Suspense fallback={<nav />}>
            <Nav />
          </Suspense>
        </header>
        <UpdateBar />
        <main className="content">{children}</main>
        <Suspense fallback={null}>
          <ViewAsFrame />
        </Suspense>
        <Suspense fallback={null}>
          <FeedbackFab />
        </Suspense>
      </body>
    </html>
  );
}
