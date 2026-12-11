import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Nav } from "@/components/Nav";
import { ViewAsFrame } from "@/components/ViewAsFrame";
import "./globals.css";


export const metadata: Metadata = {
  title: { default: "Avant Ops", template: "%s · Avant Ops" },
  description: "Avant Climbing Innovations internal operations app",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand" aria-label="Avant Ops home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/avant-logo.png" alt="Avant Climbing Innovations" width={92} height={34} />
            <span>Ops App</span>
          </Link>
          <Suspense fallback={<nav />}>
            <Nav />
          </Suspense>
        </header>
        <main className="content">{children}</main>
        <Suspense fallback={null}>
          <ViewAsFrame />
        </Suspense>
      </body>
    </html>
  );
}
