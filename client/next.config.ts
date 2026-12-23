import type { NextConfig } from "next";

/**
 * Security headers.
 *
 * The admin dashboard is the thing worth protecting: without frame
 * protection someone can load it invisibly inside their own page and trick a
 * signed-in admin into clicking buttons they can't see.
 *
 * Kept as headers rather than middleware so they apply to static assets and
 * error pages too, which middleware would miss.
 */
const securityHeaders = [
  // No embedding anywhere — nothing here is meant to be iframed.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },

  // Don't let a browser second-guess a response's declared type.
  { key: "X-Content-Type-Options", value: "nosniff" },

  // Don't leak the admin path (or any full URL) to third parties in Referer.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },

  // Nothing in MOTR needs these.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },

  // Refuse plain HTTP for a year. Vercel already redirects, but this stops
  // the first insecure request from ever leaving the browser.
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  // The submit page was /artists, one letter from the artist page at
  // /artist, and the two were constantly confused. It is /submit now; the
  // old address forwards, query and all, so every link already sent works.
  async redirects() {
    return [
      { source: "/artists", destination: "/submit", permanent: true },
      // Listener badges were removed on 22 Dec 2026. Links people had already
      // shared or saved land on Discover instead of an error page.
      { source: "/badges", destination: "/", permanent: true },
      { source: "/b/:path*", destination: "/", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // A cached service worker is a stuck service worker: the browser would
      // keep using an old copy and any fix shipped here would never reach a
      // phone that already had it.
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
