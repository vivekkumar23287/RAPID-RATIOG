import { normalizeDailySymbol } from "./daily-add-only";
import { getISTMarketTime } from "./nse-calendar";

export type Trick3TimeframeId = "rsi5m" | "rsi15m" | "rsi30m" | "rsi1h";

export interface Trick3CompanyItem {
  company_name: string;
  nse_symbol: string;
  rsi_value?: number | null;
}

export interface Trick3PrioritizedItem extends Trick3CompanyItem {
  timeframeCount: number;
  isCommon: boolean;
}

export interface Trick3ScannerMeta {
  status: "SUCCESS" | "STALE" | "FAILED" | "PENDING";
  lastScannedAtIST?: string;
  error?: string;
}

export const TRICK3_SCANNERS: Array<{
  id: Trick3TimeframeId;
  title: string;
  timeframe: "5m" | "15m" | "30m" | "1h";
  clause: string;
  historyCategory: "5M_RSI_60" | "15M_RSI_60" | "30M_RSI_60" | "1H_RSI_60";
}> = [
  {
    id: "rsi5m",
    title: "5-Minute RSI Above 60",
    timeframe: "5m",
    clause: "( {33489} ( [0] 5 minute rsi(23) > 60 ) )",
    historyCategory: "5M_RSI_60",
  },
  {
    id: "rsi15m",
    title: "15-Minute RSI Above 60",
    timeframe: "15m",
    clause: "( {33489} ( [0] 15 minute rsi(23) > 60 ) )",
    historyCategory: "15M_RSI_60",
  },
  {
    id: "rsi30m",
    title: "30-Minute RSI Above 60",
    timeframe: "30m",
    clause: "( {33489} ( [0] 30 minute rsi(23) > 60 ) )",
    historyCategory: "30M_RSI_60",
  },
  {
    id: "rsi1h",
    title: "1-Hour RSI Above 60",
    timeframe: "1h",
    clause: "( {33489} ( [0] 1 hour rsi(23) > 60 ) )",
    historyCategory: "1H_RSI_60",
  },
];

/**
 * Compute how many distinct timeframes (1..4) each normalized NSE symbol appears in.
 */
export function buildTrick3TimeframeCounts(lists: {
  rsi5m: Trick3CompanyItem[];
  rsi15m: Trick3CompanyItem[];
  rsi30m: Trick3CompanyItem[];
  rsi1h: Trick3CompanyItem[];
}): Map<string, number> {
  const counts = new Map<string, number>();
  const allLists = [lists.rsi5m || [], lists.rsi15m || [], lists.rsi30m || [], lists.rsi1h || []];

  for (const list of allLists) {
    const seenInBox = new Set<string>();
    for (const item of list) {
      const sym = normalizeDailySymbol(item.nse_symbol);
      if (sym && !seenInBox.has(sym)) {
        seenInBox.add(sym);
        counts.set(sym, (counts.get(sym) || 0) + 1);
      }
    }
  }
  return counts;
}

/**
 * Deduplicate items inside a box, attach `timeframeCount` & `isCommon` (>= 2 timeframes),
 * and sort:
 *   1. timeframeCount === 4
 *   2. timeframeCount === 3
 *   3. timeframeCount === 2
 *   4. timeframeCount === 1
 * With stable alphabetical order by `nse_symbol` within each group.
 */
export function prioritizeTrick3CommonStocks(
  items: Trick3CompanyItem[],
  timeframeCounts: Map<string, number>
): Trick3PrioritizedItem[] {
  const seen = new Set<string>();
  const deduped: Trick3PrioritizedItem[] = [];

  for (const item of items || []) {
    const sym = normalizeDailySymbol(item.nse_symbol);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    const count = timeframeCounts.get(sym) || 1;
    deduped.push({
      company_name: item.company_name || sym,
      nse_symbol: sym,
      rsi_value: item.rsi_value ?? null,
      timeframeCount: count,
      isCommon: count >= 2,
    });
  }

  deduped.sort((a, b) => {
    if (b.timeframeCount !== a.timeframeCount) {
      return b.timeframeCount - a.timeframeCount;
    }
    return a.nse_symbol.localeCompare(b.nse_symbol);
  });

  return deduped;
}

/**
 * Check if `now` is within active NSE trading hours (Mon-Fri, non-holiday, 09:15 - 15:35 IST).
 */
export function isWithinNSETradingHours(now: Date = new Date()): boolean {
  const info = getISTMarketTime(now);
  if (!info.isTradingDay) return false;
  const totalMin = info.hour * 60 + info.minute;
  return totalMin >= 9 * 60 + 15 && totalMin <= 15 * 60 + 35;
}
