import type { Metadata } from "next";
import { getStockName } from "@/lib/stocks";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ symbol: string }>;
}): Promise<Metadata> {
  const { symbol } = await params;
  const cleanSymbol = decodeURIComponent(symbol || "RELIANCE")
    .replace(/[^a-zA-Z0-9&\-]/g, "")
    .toUpperCase();
  const companyName = getStockName(cleanSymbol);
  const displayTitle =
    companyName !== cleanSymbol
      ? `${companyName} (${cleanSymbol}) Stock Chart & Analysis`
      : `${cleanSymbol} Live NSE Stock Chart & Analysis`;

  return {
    title: displayTitle,
    description: `Interactive ${cleanSymbol} (${companyName}) candlestick chart with multi-timeframe intervals (1m to 1M), RSI, EMA, Bollinger Bands, and Smart Money Concepts.`,
    alternates: {
      canonical: `/stock/${encodeURIComponent(cleanSymbol)}`,
    },
    openGraph: {
      title: `${displayTitle} | RapidRatioG`,
      description: `Live ${cleanSymbol} candlestick chart, RSI, and Smart Money Concepts overlay on RapidRatioG.`,
      url: `/stock/${encodeURIComponent(cleanSymbol)}`,
    },
  };
}

export default function StockSymbolLayout({ children }: { children: React.ReactNode }) {
  return children;
}
