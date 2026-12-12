import { connection } from "next/server";

/**
 * Where a page goes in the iPhone app once its session has ended. The app watches for this address and
 * shows its own Sign in screen, so this page only shows for a moment (or in a plain browser).
 */
export async function GET() {
  await connection();
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Avant HQ</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:20vh auto;padding:0 20px;color:#1f1f21;text-align:center">
<h1 style="font-size:22px">Signed out</h1><p>Open the Avant HQ app and sign in with your Avant Google account.</p></body>`;
  return new Response(html, { status: 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
