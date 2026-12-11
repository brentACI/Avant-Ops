import Link from "next/link";
import type { Metadata } from "next";
import { NOTE_EDITABLE_FIELDS, notes } from "@/schema/db";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";

export const metadata: Metadata = { title: "New note" };

export default function NewNotePage() {
  return (
    <section>
      <p><Link href="/notes" className="back">← All team notes</Link></p>
      <h1>New note</h1>
      <RecordForm mode="create" table="notes" values={{ category: "How-to" }} fields={fieldDefs(notes, NOTE_EDITABLE_FIELDS)} />
    </section>
  );
}
