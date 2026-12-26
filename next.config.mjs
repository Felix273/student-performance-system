import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  // Covers framing, injected base/plugin tags and form hijacking. A script-src policy needs per-request nonces.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  // Browsers ignore this over plain HTTP, so local development is unaffected.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: __dirname,
  // Its zip reader has an optional AWS import that webpack cannot resolve; Node only loads it if used.
  serverExternalPackages: ["exceljs"],
  poweredByHeader: false,
  // These documents are for platform admins only, so they are built into the route that checks access
  // rather than served from public/. Reading them from disk would not work on Cloudflare.
  webpack: (config) => {
    config.module.rules.push({
      test: /[\\/]docs[\\/]client-materials[\\/].*\.pdf$/,
      type: "asset",
      parser: { dataUrlCondition: { maxSize: 5 * 1024 * 1024 } },
    });
    return config;
  },
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
};

export default nextConfig;
