import type { Metadata, Viewport } from "next";
import { Anton, Inter } from "next/font/google";
import "./globals.css";
import Script from "next/script";
import ClientErrorReporter from "@/components/ClientErrorReporter";
import RegisterServiceWorker from "@/components/RegisterServiceWorker";
import VisitCounter from "@/components/VisitCounter";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

// Condensed heavy display face — stands in for the brush lettering on
// headings and the NOPE / LIKE callouts.
const anton = Anton({
  variable: "--font-anton",
  weight: "400",
  subsets: ["latin"],
});

const SITE = "https://app.musicontherox.com";

// Public by design: a publisher id appears in the page source of every site
// running AdSense. NEXT_PUBLIC_ so the browser bundle can read it, and absent
// in development so no ad calls are made while testing.
const ADSENSE_CLIENT = process.env.NEXT_PUBLIC_ADSENSE_CLIENT;
const DESCRIPTION =
  "Discover music before anyone tells you who made it. Thirty-second clips with no artist names. Swipe what moves you and keep what you love.";

export const metadata: Metadata = {
  // Required for the share image below: without it, social platforms get a
  // relative path they can't fetch, and the preview comes out blank.
  metadataBase: new URL(SITE),
  title: "MOTR — Music On The Rox",
  description: DESCRIPTION,

  // What Instagram, Facebook, iMessage, WhatsApp and the rest show when
  // someone pastes the link. Absent, they show nothing at all.
  openGraph: {
    type: "website",
    siteName: "MOTR",
    title: "MOTR — Music On The Rox",
    description: DESCRIPTION,
    url: SITE,
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "MOTR — find your next favorite song",
      },
    ],
  },

  // Each page names its own address on the real domain. "./" means "this
  // page"; "/" would tell Google every page is a copy of the home page, and
  // it would leave the rest out of search.
  alternates: { canonical: "./" },

  // Proves ownership of app.musicontherox.com to Search Console, which is
  // how we'd learn if Google ever flagged the domain — the thing that would
  // make a phone call an install unsafe. Deliberately the HTML-tag method:
  // the Domain property type asks for control of DNS, and the mail records
  // for musicontherox.com live there.
  verification: {
    google: "Mgyclzlsz9mgozalwt65ymeKIjLrG9PdNWzlparOV-Q",
  },

  twitter: {
    card: "summary_large_image",
    title: "MOTR — Music On The Rox",
    description: DESCRIPTION,
    images: ["/og-image.png"],
  },
  // Lets iOS install MOTR to the home screen and open it without Safari's
  // chrome; Android/desktop read the same intent from app/manifest.ts.
  appleWebApp: {
    capable: true,
    title: "MOTR",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#09090a",
  // Installed windows must clear the notch/home indicator themselves.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${anton.variable} h-full antialiased`}>
      {/* Browser extensions (Grammarly et al.) inject data-* attributes onto
          <body> after SSR, which React reports as a hydration mismatch. This
          suppresses that one-level diff only — it does not hide real
          mismatches inside the app. */}
      <head>
        {/*
          Applied before the first paint. Reading the saved theme in React
          would mean rendering the default first and correcting a frame later,
          which is a visible flash on every load for anyone who switched.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.getItem("motr_theme")==="dark")document.documentElement.setAttribute("data-theme","dark")}catch(e){}`,
          }}
        />
      </head>
      <body suppressHydrationWarning className="bg-bg text-ink flex min-h-full flex-col">
        {/* AdSense library. Loaded once for the app; individual ad slots are
            rendered by SponsoredCard pushing to the adsbygoogle queue. */}
        {ADSENSE_CLIENT && (
          <Script
            async
            src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`}
            crossOrigin="anonymous"
            strategy="afterInteractive"
          />
        )}
        <ClientErrorReporter />
        <RegisterServiceWorker />
        <VisitCounter />
        {children}
      </body>
    </html>
  );
}
