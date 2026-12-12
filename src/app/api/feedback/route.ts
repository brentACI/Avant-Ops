import { submitFeedbackForm } from "@/lib/feedback-submit";

/**
 * The + button posts here with a plain fetch instead of a server action, so a deploy in the middle of
 * a session (new action ids) or a dropped connection can't crash the page: the form shows the error
 * and keeps the text. (Brent, 2026-12-12: "Form fails on submit".)
 */
export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ ok: false, message: "The upload didn't arrive in one piece. Try again, or with fewer screenshots." }, { status: 400 });
  }
  const result = await submitFeedbackForm(form);
  return Response.json(result, { status: result.ok ? 200 : 400, headers: { "cache-control": "no-store" } });
}
