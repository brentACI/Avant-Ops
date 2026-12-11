import Link from "next/link";

export default function Home() {
  return (
    <section>
      <h1>Avant Ops</h1>
      <p className="muted">Operations tools for Avant Climbing, backed by the Avant Ops Database sheet.</p>
      <ul className="cards">
        <li>
          <Link href="/po">
            <strong>PO Lines</strong>
            <span>Every purchase order line, filterable by status. Open a PO to edit it.</span>
          </Link>
        </li>
        <li>
          <Link href="/changes">
            <strong>Order changes</strong>
            <span>Customer requests to add, remove or swap products, or cancel. Auto-done within guardrails.</span>
          </Link>
        </li>
        <li>
          <Link href="/admin/import">
            <strong>Import</strong>
            <span>One-time copy from the old Product MASTER and PO Tracker, with a totals check.</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}
