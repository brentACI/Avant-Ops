import { connection } from "next/server";
import { getCurrentUser } from "@/lib/user";
import { getFiles } from "@/lib/services";
import { fileName, validPath } from "@/lib/files";

/**
 * Downloads a stored file: brand assets for anyone signed in, desk attachments for
 * anyone on the desk, feedback screenshots for admins. ?download=1 saves it instead of opening it.
 */
export async function GET(req: Request, { params }: RouteContext<"/files/[...path]">) {
  await connection();
  const path = (await params).path.map(decodeURIComponent).join("/");
  if (!validPath(path)) return new Response("Not found", { status: 404 });
  // Brand assets are for everyone signed in; desk attachments for people on the desk.
  // Screenshots on feedback are for admins, who work the feedback list.
  const user = await getCurrentUser(path.startsWith("brand/") ? undefined : path.startsWith("feedback/") ? "users" : path.startsWith("notes/") ? "products.view" : path.startsWith("licensing/") ? "finance.view" : "cs.view");
  if (!user) return new Response("Your role doesn't include this file.", { status: 403 });
  const store = getFiles();
  if (!store) return new Response("File storage isn't set up.", { status: 404 });
  try {
    const { data, type } = await store.get(path);
    const download = new URL(req.url).searchParams.has("download");
    // SVGs and HTML could run script if opened inline, so only images, PDFs and text open in the tab.
    const inline = !download && /^(image\/(png|jpeg|gif|webp|heic)|application\/pdf|text\/plain)$/.test(type);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${fileName(path).replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
