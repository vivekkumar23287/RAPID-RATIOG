import { getISTMarketTime } from "./nse-calendar";

export interface DailyCompanyRecord {
  company_name: string;
  nse_symbol: string;
  trading_date?: string;
}

export function normalizeDailySymbol(symbol: string): string {
  return String(symbol || "")
    .trim()
    .toUpperCase()
    .replace(/^NSE:/, "")
    .replace(/\.NS$/, "");
}

export function mergeAddOnlyCompanies<T extends DailyCompanyRecord>(
  existing: T[],
  incoming: T[],
  tradingDate: string
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];

  for (const item of existing || []) {
    if (item.trading_date && item.trading_date !== tradingDate) continue;
    const sym = normalizeDailySymbol(item.nse_symbol);
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      merged.push({ ...item, nse_symbol: sym });
    }
  }

  for (const item of incoming || []) {
    const sym = normalizeDailySymbol(item.nse_symbol);
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      merged.push({ ...item, nse_symbol: sym, trading_date: tradingDate });
    }
  }

  return merged;
}

export function shouldResetForNewTradingDay(
  storedTradingDate: string | null | undefined,
  now: Date = new Date()
): { shouldReset: boolean; currentTradingDate: string; reason?: string } {
  const info = getISTMarketTime(now);
  if (!info.isTradingDay) {
    return {
      shouldReset: false,
      currentTradingDate: info.dateStr,
      reason: info.isHoliday ? "NSE Holiday" : "Weekend",
    };
  }

  const totalMin = info.hour * 60 + info.minute;
  if (totalMin < 9 * 60 + 15) {
    return {
      shouldReset: false,
      currentTradingDate: info.dateStr,
      reason: "Before 9:15 AM IST",
    };
  }

  if (storedTradingDate !== info.dateStr) {
    return {
      shouldReset: true,
      currentTradingDate: info.dateStr,
      reason: `New trading day ${info.dateStr} (>= 9:15 AM IST)`,
    };
  }

  return {
    shouldReset: false,
    currentTradingDate: info.dateStr,
    reason: "Already initialized for today",
  };
}
