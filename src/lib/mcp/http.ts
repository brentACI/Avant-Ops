import { NotSetUpError } from "./config";
import { OAuthError } from "./oauth";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A plain page for sign-in problems the person has to see (never a redirect to an unchecked address). */
export function errorPage(title: string, detail: string, status = 400): Response {
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Avant HQ connector</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#1f1f21">
<h1 style="font-size:22px;color:#930519">${esc(title)}</h1><p>${esc(detail)}</p><p style="color:#6b6b70">Avant HQ · Claude connector</p></body>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

/** OAuth's JSON error shape for the token and register endpoints. */
export function oauthJsonError(e: unknown): Response {
  if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers: { "cache-control": "no-store" } });
  if (e instanceof NotSetUpError) return Response.json({ error: "temporarily_unavailable", error_description: e.message }, { status: 503 });
  console.error("connector oauth", e);
  return Response.json({ error: "server_error", error_description: "Something went wrong. Try again." }, { status: 500 });
}
