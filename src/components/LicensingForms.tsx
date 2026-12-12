"use client";

import { useActionState } from "react";
import { addDealAction, editDealAction, royaltyBillAction, type LicResult } from "@/app/finance/licensing/actions";

const Status = ({ s }: { s: LicResult | null }) => (s ? <span className={s.ok ? "ok small" : "fail small"} role="status"> {s.message}</span> : null);

export function AddDealForm({ vendors, skus }: { vendors: string[]; skus: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState<LicResult | null, FormData>(addDealAction, null);
  return (
    <form key={state?.ok ? state.at : "add"} action={action} className="lic-form">
      <label>
        Licensor (vendor)
        <select name="licensor" required defaultValue="">
          <option value="" disabled>Pick…</option>
          {vendors.map((v) => <option key={v}>{v}</option>)}
        </select>
      </label>
      <label>
        SKU or family
        <input name="sku" list="lic-skus" required placeholder="1026 or 1026-BLK" size={14} />
        <datalist id="lic-skus">{skus.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</datalist>
      </label>
      <label>
        % of net sales
        <input name="ratePct" inputMode="decimal" required placeholder="10" size={5} />
      </label>
      <label>
        Start
        <input type="date" name="startDate" />
      </label>
      <label>
        End
        <input type="date" name="endDate" />
      </label>
      <label className="grow">
        Note
        <input name="note" placeholder="Contract, minimums, anything to remember" />
      </label>
      <button type="submit" disabled={pending}>{pending ? "Adding…" : "Add deal"}</button>
      <Status s={state} />
    </form>
  );
}

export function EditDealForm({ id, ratePct, startDate, endDate, note }: { id: string; ratePct: number; startDate: string; endDate: string; note: string }) {
  const [state, action, pending] = useActionState<LicResult | null, FormData>(editDealAction, null);
  return (
    <form action={action} className="lic-form">
      <input type="hidden" name="id" value={id} />
      <label>
        %
        <input name="ratePct" defaultValue={String(ratePct)} inputMode="decimal" size={5} />
      </label>
      <label>
        Start
        <input type="date" name="startDate" defaultValue={startDate} />
      </label>
      <label>
        End
        <input type="date" name="endDate" defaultValue={endDate} />
      </label>
      <label className="grow">
        Note
        <input name="note" defaultValue={note} />
      </label>
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
      <Status s={state} />
    </form>
  );
}

export function RoyaltyBillButton({ id, period, label, disabled }: { id: string; period: string; label: string; disabled?: string }) {
  const [state, action, pending] = useActionState<LicResult | null, FormData>(royaltyBillAction, null);
  if (state?.ok) return <span className="ok small" role="status">{state.message}</span>;
  if (disabled) return <span className="muted small">{disabled}</span>;
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="period" value={period} />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Adding…" : `Add ${label} royalty to Invoices to pay`}</button>
      <Status s={state} />
    </form>
  );
}
