import type { Metadata } from "next";
import Link from "next/link";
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
            <span>Ops</span>
          </Link>
          <nav>
            <Link href="/po">POs</Link>
            <Link href="/changes">Order changes</Link>
            <Link href="/reorder">Reorder</Link>
            <Link href="/products">Products</Link>
            <Link href="/vendors">Vendors</Link>
            <Link href="/notes">Notes</Link>
            <Link href="/settings">Settings</Link>
          </nav>
        </header>
        <main className="content">{children}</main>
      </body>
    </html>
  );
}
