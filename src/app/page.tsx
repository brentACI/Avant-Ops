import Link from "next/link";

export default function Home() {
  return (
    <section>
      <h1>Avant Ops</h1>
      <p className="muted">Operations tools for Avant Climbing, backed by the company Google Sheets.</p>
      <ul className="cards">
        <li>
          <Link href="/po">
            <strong>PO Lines</strong>
            <span>Every purchase order line from the PO Tracker, filterable by status.</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}
