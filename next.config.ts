import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Force-include the Chromium brotli binaries: @sparticuz/chromium loads them
  // dynamically at runtime, so nft can't trace them from the import graph and
  // the receipts PDF route 404s in production without this.
  outputFileTracingIncludes: {
    "/api/receipts/approve": [
      "./node_modules/@sparticuz/chromium/**",
    ],
  },

  // Allow Node.js built-ins used by dev-server and local-site tools, plus the
  // headless-Chromium packages (must stay external so the binary isn't bundled)
  serverExternalPackages: ["child_process", "fs", "path", "@sparticuz/chromium", "puppeteer-core"],

  headers: async () => [
    {
      // Preview proxy is framed by the staging panel — allow same-origin framing only.
      source: "/api/preview-proxy/:path*",
      headers: [
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ],
    },
    {
      // Receipt previews are shown in same-origin iframes in Galaxia.
      source: "/api/receipts/preview",
      headers: [
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
    {
      // blob-view sets its own CSP per response; just allow same-origin framing.
      source: "/api/receipts/blob-view",
      headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
    },
    {
      // Statement previews render in a same-origin iframe in the Financials tab.
      source: "/api/financials/render",
      headers: [
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
    {
      source:
        "/((?!api/preview-proxy|api/receipts/preview|api/receipts/blob-view|api/financials/render).*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          // Mic + screen capture are allowed on our own origin for the Notes
          // audio-recording feature; geolocation and camera stay disabled.
          key: "Permissions-Policy",
          value: "geolocation=(), camera=(), microphone=(self), display-capture=(self)",
        },
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ],
    },
  ],
};

export default nextConfig;
