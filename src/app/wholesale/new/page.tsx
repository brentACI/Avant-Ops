import Link from "next/link";
import type { Metadata } from "next";
import { SHOP_EDITABLE_FIELDS, shops } from "@/schema/db";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";

export const metadata: Metadata = { title: "New shop" };

export default function NewShopPage() {
  return (
    <section>
      <p><Link href="/wholesale" className="back">← All shops</Link></p>
      <h1>New shop</h1>
      <RecordForm mode="create" table="shops" values={{ status: "Not Contacted" }} fields={fieldDefs(shops, SHOP_EDITABLE_FIELDS)} />
    </section>
  );
}
