"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { isJobName, runJob } from "@/lib/jobs";
import { jobDeps } from "@/lib/services";

export interface JobResult {
  ok: boolean;
  message: string;
}

/** "Run now" on the Jobs page. Same code the scheduler runs. */
export async function runJobAction(_prev: JobResult | null, form: FormData): Promise<JobResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "You need an Avant Climbing Google account to do this." };
  const name = String(form.get("job"));
  if (!isJobName(name)) return { ok: false, message: "Unknown job." };
  const { ok, summary } = await runJob(name, jobDeps(form.get("email") === "on"), `manual (${user.email})`);
  refresh();
  return { ok, message: summary };
}
