import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Self-contained server bundle for the Docker image (see Dockerfile).
  output: "standalone",
  // Logos and reply attachments are uploaded through server actions (default limit 1 MB).
  experimental: { serverActions: { bodySizeLimit: "20mb" } },
  async redirects() {
    // Reorder moved into Inventory (the "Create POs" view).
    return [
      { source: "/reorder", destination: "/inventory?view=order", permanent: false },
      // Brand assets moved out of App Notes to its own menu item.
      { source: "/notes/brand", destination: "/settings/brand", permanent: false },
      // The Sales tab is now Wholesale.
      { source: "/sales", destination: "/wholesale", permanent: false },
      { source: "/sales/:path*", destination: "/wholesale/:path*", permanent: false },
    ];
  },
};

export default nextConfig;
