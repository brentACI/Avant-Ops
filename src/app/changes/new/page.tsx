import { Suspense } from "react";
import Link from "next/link";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { FORM_LINES } from "@/lib/order-changes/service";
import { submitRequest } from "../actions";

export const metadata = { title: "New order change" };

export default function NewChangePage({ searchParams }: PageProps<"/changes/new">) {
  return (
    <section>
      <p><Link href="/changes" className="back">← Order changes</Link></p>
      <h1>New order change request</h1>
      <p className="muted">
        Add, remove or swap products, or cancel the order. Address and shipping-method changes aren&apos;t handled
        here. If every guardrail passes and auto-approve is on, the change is made in Shopify as soon as you save,
        and Shopify emails the customer.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <RequestForm searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function RequestForm({ searchParams }: { searchParams: PageProps<"/changes/new">["searchParams"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to do this.</p>;
  const params = await searchParams;
  const err = typeof params.err === "string" ? params.err : null;

  // SKU suggestions from the Products tab; the form still works without them.
  let skus: { sku: string; name: string }[] = [];
  try {
    skus = (await getDb().readTable(products)).map((r) => ({ sku: String(r.values.sku), name: String(r.values.name ?? "") }));
  } catch {
    skus = [];
  }

  return (
    <form action={submitRequest} className="change-form">
      {err && <p className="error" role="alert">{err}</p>}
      <div className="fields">
        <label>
          Order #
          <input name="orderNumber" required placeholder="#20301" />
        </label>
        <label>
          Customer email (who asked)
          <input name="email" type="email" placeholder="name@example.com" />
        </label>
        <label className="wide">
          Link to the email (Gmail)
          <input name="sourceLink" type="url" placeholder="https://mail.google.com/…" />
        </label>
        <label className="wide">
          What the customer asked for
          <input name="summary" placeholder="Wants to add a Rip-Strip HD before it ships" />
        </label>
      </div>

      <fieldset className="kind">
        <legend>Change</legend>
        <label><input type="radio" name="kind" value="Edit" defaultChecked /> Add / remove / swap products</label>
        <label><input type="radio" name="kind" value="Cancel" /> Cancel the whole order (full refund, can&apos;t be undone)</label>
      </fieldset>

      <table className="grid narrow lines">
        <thead><tr><th>Add or remove</th><th>SKU</th><th>Qty</th></tr></thead>
        <tbody>
          {Array.from({ length: FORM_LINES }, (_, i) => (
            <tr key={i}>
              <td>
                <select name={`op${i}`} defaultValue="add">
                  <option value="add">Add</option>
                  <option value="remove">Remove</option>
                </select>
              </td>
              <td><input name={`sku${i}`} list="skus" autoComplete="off" /></td>
              <td><input name={`qty${i}`} type="number" min="1" step="1" defaultValue="1" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">For a swap, remove one SKU and add the other. Product rows are ignored for a cancellation.</p>
      <datalist id="skus">
        {skus.map((s) => <option key={s.sku} value={s.sku}>{s.name}</option>)}
      </datalist>

      <label className="reply">
        Draft reply to the customer (you send it yourself, then mark it sent)
        <textarea name="replyDraft" rows={8} placeholder={"Hey …,\n\nI just added … to your order. …"} />
      </label>

      <button type="submit">Save and check guardrails</button>
    </form>
  );
}
