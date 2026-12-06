import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // Small build machines (Render starter): build with one CPU so it doesn't run out of memory.
  ...(process.env.EBIKE_LOW_RESOURCE_BUILD === '1' ? { experimental: { cpus: 1 } } : {}),
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
});
