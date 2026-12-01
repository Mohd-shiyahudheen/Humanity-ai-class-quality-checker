import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The page talks to the Render API directly from the browser. Nothing here proxies
  // recordings, transcripts or reports through Vercel.
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
