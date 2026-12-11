/**
 * "While you were away" on the desk: one sentence about what scheduled triage did since a time.
 * Built from the Job Runs tab (the triage summaries), so it needs no extra bookkeeping.
 */
import type { CellValue } from "@/schema/types";

const COUNTS: [key: string, re: RegExp, one: string, many: string][] = [
  ["new", /(\d+) new tickets?/, "new ticket", "new tickets"],
  ["reopened", /(\d+) updated by a new reply/, "ticket updated by a customer reply", "tickets updated by customer replies"],
  ["thanks", /(\d+) "thanks" repl/, '"thanks" reply archived', '"thanks" replies archived'],
  ["auto", /(\d+) order changes? done automatically/, "order change done automatically", "order changes done automatically"],
];

export function deskActivity(runs: Record<string, CellValue>[], since: string): string | null {
  const totals = new Map<string, number>();
  for (const r of runs) {
    if (r.job !== "cs-triage" || r.trigger !== "schedule" || String(r.startedAt ?? "") <= since) continue;
    const s = String(r.summary ?? "");
    for (const [key, re] of COUNTS) totals.set(key, (totals.get(key) ?? 0) + Number(s.match(re)?.[1] ?? 0));
  }
  const parts = COUNTS.flatMap(([key, , one, many]) => {
    const n = totals.get(key) ?? 0;
    return n ? [`${n} ${n === 1 ? one : many}`] : [];
  });
  if (!parts.length) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `Since your last visit: ${list}.`;
}
