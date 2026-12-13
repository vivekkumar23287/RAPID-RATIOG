import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Scanner History",
  description: "Private historical scanner export dashboard.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function ScannerHistoryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
