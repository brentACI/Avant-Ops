"use client";

import { useActionState, useState } from "react";
import { addDealAction, editDealAction, removeDealFileAction, royaltyBillAction, uploadDealFilesAction, type LicResult } from "@/app/finance/licensing/actions";

/** End date with a "No end" box: an open-ended deal has no end date at all. */
function EndDate({ defaultValue }: { defaultValue?: string }) {
  const [noEnd, setNoEnd] = useState(!defaultValue);
  return (
    <>
      <label>
        End
        <input type="date" name="endDate" defaultValue={defaultValue} disabled={noEnd} required={!noEnd} />
      </label>
      <label className="check">
        <input type="checkbox" name="noEnd" checked={noEnd} onChange={(e) => setNoEnd(e.target.checked)} /> No end
      </label>
    </>
  );
}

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
      <EndDate />
      <label className="grow">
        Note
        <input name="note" placeholder="Contract, minimums, anything to remember" />
      </label>
      <label className="grow">
        Signed contract (optional)
        <input type="file" name="files" multiple accept="application/pdf,image/*,.doc,.docx,.txt" />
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
      <EndDate defaultValue={endDate} />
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

export function DealFileUpload({ id }: { id: string }) {
  const [state, action, pending] = useActionState<LicResult | null, FormData>(uploadDealFilesAction, null);
  return (
    <form key={state?.ok ? state.at : "up"} action={action} className="inline-form deal-upload">
      <input type="hidden" name="id" value={id} />
      <input type="file" name="files" multiple accept=".pdf,.doc,.docx,.txt,image/*" aria-label="Contract or other files" />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Uploading…" : "Upload"}</button>
      <Status s={state} />
    </form>
  );
}

export function RemoveDealFile({ path, name }: { path: string; name: string }) {
  const [state, action, pending] = useActionState<LicResult | null, FormData>(removeDealFileAction, null);
  if (state?.ok) return null;
  return (
    <details className="inline-confirm">
      <summary className="plain-link small" aria-label={`Remove ${name}`}>remove</summary>
      <form action={action} className="inline-form">
        <input type="hidden" name="path" value={path} />
        <span className="small">Remove {name} for good?</span>
        <button type="submit" className="secondary" disabled={pending}>{pending ? "Removing…" : "Yes, remove"}</button>
        <Status s={state} />
      </form>
    </details>
  );
}
