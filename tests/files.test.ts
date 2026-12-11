import { describe, expect, it } from "vitest";
import { brandLogos, MemoryFiles, safeName, validPath } from "@/lib/files";
import { mimeMessage } from "@/lib/cs/gmail";

describe("file storage", () => {
  it("makes safe names and only accepts the app's own paths", () => {
    expect(safeName("My Logo (v2).png")).toBe("My-Logo-v2.png");
    expect(safeName("../../etc/passwd")).toBe("passwd");
    expect(validPath("brand/web/Avant-logo.png")).toBe(true);
    expect(validPath("cs/demo-maya/abc-logo.png")).toBe(true);
    expect(validPath("brand/../secrets.txt")).toBe(false);
    expect(validPath("other/x.png")).toBe(false);
  });

  it("picks one web and one print logo, preferring names with 'logo'", async () => {
    const s = new MemoryFiles();
    await s.put("brand/web/banner.png", Buffer.from("b"), "image/png");
    await s.put("brand/web/Avant-logo.png", Buffer.from("l"), "image/png");
    await s.put("brand/print/Avant-logo.pdf", Buffer.from("p"), "application/pdf");
    await s.put("brand/bw/Avant-logo-bw.svg", Buffer.from("k"), "image/svg+xml");
    expect((await brandLogos(s)).map((f) => f.path)).toEqual(["brand/web/Avant-logo.png", "brand/print/Avant-logo.pdf", "brand/bw/Avant-logo-bw.svg"]);
    expect(await brandLogos(null)).toEqual([]);
  });

  it("builds a multipart message when a reply has files", () => {
    const m = mimeMessage("support@avantclimbing.com", "Avant Climbing", { to: ["a@example.com"], subject: "Re: Logo", body: "Hi!\n", attachments: [{ name: "Avant-logo.png", type: "image/png", data: Buffer.from("PNGDATA") }] });
    expect(m).toMatch(/Content-Type: multipart\/mixed; boundary="([^"]+)"/);
    expect(m).toContain('Content-Disposition: attachment; filename="Avant-logo.png"');
    expect(m).toContain(Buffer.from("PNGDATA").toString("base64"));
    expect(m).toContain(Buffer.from("Hi!\n").toString("base64"));
    // No files: a plain single-part message, as before.
    expect(mimeMessage("s@x.com", "A", { to: ["a@example.com"], subject: "s", body: "b" })).not.toContain("multipart");
  });
});
