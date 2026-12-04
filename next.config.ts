import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sync routes spawn scripts/*.mjs. Turbopack cannot trace those paths
  // (see the turbopackIgnore comments), so list them explicitly.
  outputFileTracingIncludes: {
    "/api/bokun/sync": ["./scripts/sync-bokun.mjs", "./scripts/bokun-db.mjs"],
    "/api/hqrental/sync": ["./scripts/sync-hqrental.mjs", "./scripts/hqrental-db.mjs"],
    "/api/meepshop/sync": ["./scripts/sync-meepshop.mjs", "./scripts/meepshop-db.mjs"],
  },
};

export default nextConfig;
