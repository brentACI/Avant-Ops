import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Self-contained server bundle for the Docker image (see Dockerfile).
  output: "standalone",
  async redirects() {
    // Reorder moved into Inventory (the "Create POs" view).
    return [{ source: "/reorder", destination: "/inventory?view=order", permanent: false }];
  },
};

export default nextConfig;
