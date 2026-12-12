import Link from "next/link";
import type { Metadata } from "next";
import { vendors } from "@/schema/db";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { PAYMENT_TERMS } from "@/lib/payment-terms";

export const metadata: Metadata = { title: "New vendor" };

export default function NewVendorPage() {
  return (
    <section>
      <p><Link href="/vendors" className="back">← All vendors</Link></p>
      <h1>New vendor</h1>
      <RecordForm mode="create" table="vendors" values={{}} fields={fieldDefs(vendors, vendors.columns.map((c) => c.key).filter((k) => k !== "wiseRecipient"), { paymentTerms: [...PAYMENT_TERMS] })} />
    </section>
  );
}
