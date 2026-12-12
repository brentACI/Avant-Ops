import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Self-contained server bundle for the Docker image (see Dockerfile).
  output: "standalone",
  // The database driver and Cloud SQL connector run as plain Node packages (pg has an optional native addon).
  serverExternalPackages: ["pg", "@google-cloud/cloud-sql-connector"],
  // Logos and reply attachments are uploaded through server actions (default limit 1 MB).
  // proxy.ts runs on every request and only buffers the first 10 MB of a body by default, which cut
  // off uploads of several phone screenshots (the + button's "failed submission"). Same cap as actions.
  experimental: { serverActions: { bodySizeLimit: "20mb" }, proxyClientMaxBodySize: "20mb" },
  async headers() {
    // Baseline browser protections on every page and file: no framing by other sites (clickjacking),
    // no MIME sniffing, no full URLs (PO numbers, ticket ids) leaked to sites people click through to,
    // and HTTPS only. SAMEORIGIN so the app may still frame its own pages if it ever needs to.
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
  },
  async redirects() {
    // Reorder moved into Inventory (the "Create POs" view).
    return [
      { source: "/reorder", destination: "/inventory?view=order", permanent: false },
      // Brand assets live in Team Notes (Brent, 2026-12-11).
      { source: "/settings/brand", destination: "/notes/brand", permanent: false },
      // The Sales tab is now Wholesale.
      { source: "/sales", destination: "/wholesale", permanent: false },
      { source: "/sales/:path*", destination: "/wholesale/:path*", permanent: false },
    ];
  },
};

export default nextConfig;
