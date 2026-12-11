"use client";

import { useActionState } from "react";
import { fillWebsitesAction, type FillResult } from "@/app/vendors/actions";

export function FillWebsitesButton({ blank }: { blank: number }) {
  const [state, action, pending] = useActionState<FillResult | null, FormData>(() => fillWebsitesAction(), null);
  return (
    <form action={action} className="inline-form">
      <button type="submit" className="secondary" disabled={pending || blank === 0} title="Only fills blank websites; company email domains only">
        {pending ? "Filling…" : blank === 0 ? "Every vendor has a website" : `Fill ${blank} blank website${blank === 1 ? "" : "s"} from email domains`}
      </button>
      {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
    </form>
  );
}
