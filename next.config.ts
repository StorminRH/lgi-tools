import type { NextConfig } from "next";

const SECURITY_HEADERS = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
];

// Public filenames are stable across releases, so bound browser and CDN staleness.
const ASSET_HEADERS = [
  { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  experimental: {
    turbopackRustReactCompiler: true,
    optimizePackageImports: ["@visx/scale", "@visx/shape", "@visx/event", "@visx/tooltip", "@xyflow/react"],
    // Validate every page's navigations for instant UI in development and
    // report what would block. Pinned so a framework default change cannot
    // quietly switch it off.
    instantInsights: { validationLevel: "warning" },
  },
  images: {
    imageSizes: [32, 64, 128, 256, 512],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.evetech.net",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: SECURITY_HEADERS,
      },
      { source: "/backdrops/:path*", headers: ASSET_HEADERS },
      { source: "/icons/ccp/:path*", headers: ASSET_HEADERS },
    ];
  },
  async redirects() {
    return [
      {
        // Active jobs moved from a tab on /industry to its own section.
        source: "/industry",
        has: [{ type: "query", key: "tab", value: "jobs" }],
        destination: "/industry/jobs",
        permanent: false,
      },
      // Legacy industry URLs land on their workspace sections before any page
      // renders. Their query strings carry across.
      {
        source: "/jobs",
        destination: "/industry/jobs",
        permanent: false,
      },
      {
        source: "/structures",
        destination: "/industry?panel=structures",
        permanent: false,
      },
      {
        // Build templates are set aside for now.
        source: "/industry/templates",
        destination: "/industry",
        permanent: false,
      },
      {
        source: "/settings",
        destination: "/settings/characters",
        permanent: false,
      },
      {
        source: "/characters",
        destination: "/settings/characters",
        permanent: false,
      },
      {
        source: "/admin/access/:path*",
        destination: "/admin/users/:path*",
        permanent: false,
      },
      {
        source: "/settings/access/:path*",
        destination: "/admin/users/:path*",
        permanent: false,
      },
      {
        source: "/skills",
        destination: "/",
        permanent: true,
      },
      {
        source: "/admin/usage",
        destination: "/admin",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
