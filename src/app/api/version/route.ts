import { connection } from "next/server";

/** Which deploy is serving: Cloud Run's revision name. Open tabs poll this to offer a reload. */
export async function GET() {
  await connection();
  return Response.json({ version: process.env.K_REVISION ?? "dev" }, { headers: { "cache-control": "no-store" } });
}
