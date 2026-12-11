import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { SortTh } from "@/components/SortTh";
import { ExternalLink } from "@/components/ExternalLink";
import { FillWebsitesButton } from "@/components/FillWebsitesButton";
import { parseSort, sortBy } from "@/lib/sort";
import { ProductsNav } from "@/components/ProductsNav";

export const metadata: Metadata = { title: "Vendors" };

export default function VendorsPage({ searchParams }: PageProps<"/vendors">) {
  return (
    <section>
      <div className="page-head">
        <h1>Vendors</h1>
        <Link href="/vendors/new" className="button">New vendor</Link>
      </div>
      <ProductsNav active="/vendors" />
      <Suspense fallback={<p className="muted">Loading vendors…</p>}>
        <VendorList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function VendorList({ searchParams }: { searchParams: PageProps<"/vendors">["searchParams"] }) {
  const params = await searchParams;
  const user = await getCurrentUser("vendors.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let rows, prods;
  try {
    const db = getDb();
    [rows, prods] = await Promise.all([db.readTable(vendors), db.readTable(products)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const count = (name: unknown) => prods.filter((p) => p.values.primaryVendor === name).length;
  const cols = { name: "name", capabilities: "capabilities", contact: "contactName", email: "email", phone: "phone", terms: "paymentTerms", website: "website" } as const;
  const sort = parseSort(params, ["name", "capabilities", "website", "contact", "email", "phone", "terms", "products"] as const, "name");
  const ordered = sortBy(rows, (r) => (sort.key === "products" ? count(r.values.name) : String(r.values[cols[sort.key]] ?? "")), sort.dir);
  const th = (label: string, col: typeof sort.key, num?: boolean) => (
    <SortTh label={label} col={col} path="/vendors" params={params} sort={sort} num={num} />
  );
  const blankSites = rows.filter((r) => !String(r.values.website ?? "").trim()).length;
  return (
    <>
    {user.can("vendors.edit") && <FillWebsitesButton blank={blankSites} />}
    <div className="table-wrap">
      <table className="grid">
        <thead>
          <tr>{th("Vendor", "name")}{th("Capabilities", "capabilities")}{th("Website / store", "website")}{th("Contact", "contact")}{th("Email", "email")}{th("Phone / WhatsApp", "phone")}{th("Payment terms", "terms")}{th("Products", "products", true)}</tr>
        </thead>
        <tbody>
          {ordered.map((r) => (
            <tr key={r.rowNumber}>
              <td className="wrap"><Link className="po-link" href={`/vendors/${encodeURIComponent(String(r.values.name))}`}>{r.values.name}</Link></td>
              <td className="wrap small">{r.values.capabilities}</td>
              <td><ExternalLink url={r.values.website} /></td>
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
    </>
  );
}
