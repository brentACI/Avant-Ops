import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

/** The Avant Customer Service Desk (a Claude artifact for now; may move into this app later). */
const CUSTOMER_SERVICE_URL = "https://claude.ai/artifact/LVgnYXzNTQgbKqYUkWhq11";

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
          <nav>
            <Link href="/po">POs</Link>
            <Link href="/inventory">Inventory</Link>
            <Link href="/products">Products</Link>
            <Link href="/vendors">Vendors</Link>
            <Link href="/notes">App Notes</Link>
            <Link href="/settings">Settings</Link>
            <a href={CUSTOMER_SERVICE_URL} target="_blank" rel="noreferrer">Customer service ↗</a>
          </nav>
        </header>
        <main className="content">{children}</main>
      </body>
    </html>
  );
}
