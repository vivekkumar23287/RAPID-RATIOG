import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Figtree, Inter } from "next/font/google";
import "./globals.css";
import SmoothScroll from "@/components/SmoothScroll";
import LoadingScreen from "@/components/LoadingScreen";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const figtree = Figtree({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-figtree",
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://rapid-ratiog.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Rapid RatioG | Stock Market Scanners & Trading Tools",
    template: "%s | Rapid RatioG",
  },
  description:
    "Explore Rapid RatioG, a trading platform featuring stock market scanners, gap-up and gap-down analysis, technical trading tools, and market insights.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    siteName: "Rapid RatioG",
    title: "Rapid RatioG | Stock Market Scanners & Trading Tools",
    description:
      "Explore Rapid RatioG, a trading platform featuring stock market scanners, gap-up and gap-down analysis, technical trading tools, and market insights.",
    url: "/",
    images: [{ url: "/logo1.png", width: 512, height: 512, alt: "Rapid RatioG Logo" }],
  },
  twitter: {
    card: "summary",
    title: "Rapid RatioG | Stock Market Scanners & Trading Tools",
    description:
      "Explore Rapid RatioG, a trading platform featuring stock market scanners, gap-up and gap-down analysis, and interactive NSE charts.",
    images: ["/logo1.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: "/logo1.png",
    shortcut: "/logo1.png",
    apple: "/logo1.png",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const orgJsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Rapid RatioG",
      alternateName: ["RapidRatioG", "Rapid Ratio G"],
      url: SITE_URL,
      description:
        "Stock market scanners, gap-up and gap-down analysis, interactive candlestick charts, and technical trading tools for Indian markets.",
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Rapid RatioG",
      alternateName: "RapidRatioG",
      url: SITE_URL,
      logo: `${SITE_URL}/logo1.png`,
    },
  ];

  return (
    <ClerkProvider
      appearance={{
        elements: {
          devModeHelpBanner: { display: "none" },
          internalDeveloperModeHelpBanner: { display: "none" },
        },
      }}
    >
      <html lang="en" className={`${inter.variable} ${figtree.variable}`}>
        <body style={{ margin: 0, padding: 0, fontFamily: "var(--font-inter), Satoshi, sans-serif" }}>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd) }}
          />
          <LoadingScreen />
          <SmoothScroll>{children}</SmoothScroll>
        </body>
      </html>
    </ClerkProvider>
  );
}
