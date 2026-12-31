import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Client router cache (BIN-10): revisiting a screen within 30s renders
    // instantly from cache while the catalog SWR layer background-refreshes.
    // Mutations revalidate their paths, realtime patches catalog rows, and
    // authenticated HTML/RSC is never shared-cached — this is per-browser
    // memory only, so no cross-user data can leak.
    staleTimes: { dynamic: 30, static: 180 },
  },
};

export default nextConfig;
