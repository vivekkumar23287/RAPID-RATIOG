import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "New Trick Scanners",
  description: "Private intraday NSE Futures scanner dashboard.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function NewTrickLayout({ children }: { children: React.ReactNode }) {
  return children;
}
