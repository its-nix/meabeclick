import path from "node:path";
import type { NextConfig } from "next";

const repoRoot = path.resolve(import.meta.dirname, "..");
const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  poweredByHeader: false,
  experimental: { authInterrupts: true, proxyClientMaxBodySize: 512 * 1024 },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
        ],
      },
      { source: "/enter", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/app/tutor-setup/:code", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/onboarding", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/confirm-booking", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
};

export default config;
