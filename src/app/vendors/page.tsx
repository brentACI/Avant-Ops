import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Vendors" };

export default function VendorsPage() {
  return (
    <section>
      <div className="page-head">
        <h1>Vendors</h1>
        <Link href="/vendors/new" className="button">New vendor</Link>
      </div>
      <Suspense fallback={<p className="muted">Loading vendors…</p>}>
        <VendorList />
      </Suspense>
    </section>
  );
}

async function VendorList() {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  let rows, prods;
  try {
    const db = getDb();
    [rows, prods] = await Promise.all([db.readTable(vendors), db.readTable(products)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const count = (name: unknown) => prods.filter((p) => p.values.primaryVendor === name).length;
  return (
    <div className="table-wrap">
      <table className="grid">
        <thead>
          <tr><th>Vendor</th><th>Contact</th><th>Email</th><th>Phone / WhatsApp</th><th>Payment terms</th><th className="num">Products</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rowNumber}>
              <td><Link className="po-link" href={`/vendors/${encodeURIComponent(String(r.values.name))}`}>{r.values.name}</Link></td>
              <td>{r.values.contactName}</td>
              <td>{r.values.email}</td>
              <td>{r.values.phone}</td>
              <td>{r.values.paymentTerms}</td>
              <td className="num">{count(r.values.name)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
