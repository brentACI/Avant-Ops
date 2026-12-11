import Link from "next/link";
import { fmtUsd, type GuardrailSettings } from "@/lib/order-changes/guardrails";

/** One line saying what auto-approves right now. */
export function GuardrailSummary({ s }: { s: GuardrailSettings }) {
  const cap = (v: number | null) => (v === null ? "no cap" : `up to ${fmtUsd(v)}`);
  return (
    <p className="guardrail-summary">
      Auto-approve is <strong>{s.autoApprove ? "on" : "off"}</strong>
      {s.autoApprove && (
        <>
          {" "}· Edits within {s.editWindowHours} h of the order, {cap(s.editCapUsd)} · Cancels within {s.cancelWindowHours} h,
          refund {cap(s.cancelCapUsd)}
        </>
      )}{" "}
      · <Link href="/changes/settings" className="po-link">Guardrail settings</Link>
    </p>
  );
}
