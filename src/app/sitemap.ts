import type { MetadataRoute } from "next";
import { NIFTY_50_STOCKS } from "@/lib/stocks";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://rapid-ratiog.vercel.app";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  const staticRoutes: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/`,
      lastModified: now,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/prices`,
      lastModified: now,
      changeFrequency: "hourly",
      priority: 0.9,
    },
  ];

  const stockRoutes: MetadataRoute.Sitemap = NIFTY_50_STOCKS.map((s) => ({
    url: `${SITE_URL}/stock/${encodeURIComponent(s.symbol)}`,
    lastModified: now,
    changeFrequency: "hourly",
    priority: 0.8,
  }));

  return [...staticRoutes, ...stockRoutes];
}
