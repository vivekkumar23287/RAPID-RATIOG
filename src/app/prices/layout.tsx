import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Live NSE & Nifty 50 Stock Prices",
  description:
    "View real-time NSE Nifty 50 stock prices, percentage changes, sector filters, and instant links to interactive candlestick charts.",
  alternates: {
    canonical: "/prices",
  },
  openGraph: {
    title: "Live NSE & Nifty 50 Stock Prices | RapidRatioG",
    description:
      "Real-time NSE Nifty 50 stock prices, sector filters, and interactive candlestick charts.",
    url: "/prices",
  },
};

export default function PricesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
