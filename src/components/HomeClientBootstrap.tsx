"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import { fetchBatchPricesCached, markAppReady, prefetchAllNiftyPrices } from "@/lib/data-cache";

const EquiductBackground = dynamic(() => import("@/components/EquiductBackground"), { ssr: false });
const InteractiveDemo = dynamic(() => import("@/components/InteractiveDemo"), { ssr: false });

const CRITICAL_HOME_SYMBOLS = ["NIFTY50", "POLYCAB", "IFORGE", "IEX", "DEEPAKNI", "COCHINSHIP"];

export function HomeBackgroundAndPrefetch() {
  useEffect(() => {
    fetchBatchPricesCached(CRITICAL_HOME_SYMBOLS).finally(() => {
      markAppReady();
    });

    const idleTimer = setTimeout(() => {
      prefetchAllNiftyPrices();
    }, 1200);

    return () => clearTimeout(idleTimer);
  }, []);

  return <EquiductBackground />;
}

export function HomeInteractiveDemo() {
  return <InteractiveDemo />;
}
