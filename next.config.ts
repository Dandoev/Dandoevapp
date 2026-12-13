import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  experimental: {
    // Every request passes through src/proxy.ts, which by default reads only the first 10 MB of a
    // body: a guarantor's or rider's photos sent together were cut off ("Invalid form."). The
    // largest single private file is 50 MB (a screen recording), so allow a little more.
    proxyClientMaxBodySize: '60mb',
    // Small build machines (Render starter): build with one CPU so it doesn't run out of memory.
    ...(process.env.EBIKE_LOW_RESOURCE_BUILD === '1' ? { cpus: 1 } : {}),
  },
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
