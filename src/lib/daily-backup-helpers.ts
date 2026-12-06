import { getISTMarketTime } from "./nse-calendar";
import { getMostRecentTradingDate } from "./smart-refresh-helpers";

/**
 * Determine which NSE trading date should be finalized at/after 4:00 PM IST.
 * - On an NSE trading day at or after 16:00 IST: returns today's trading date.
 * - Before 16:00 IST on a trading day, or on weekends/NSE holidays:
 *   returns the most recent completed trading day prior to today (so missed 4 PM backups can be recovered).
 */
export function getTargetBackupTradingDate(now: Date = new Date()): {
  isTradingDayNow: boolean;
  isAtOrAfter4PM: boolean;
  currentDayStr: string;
  latestFinalizableTradingDate: string;
} {
  const info = getISTMarketTime(now);
  const totalMin = info.hour * 60 + info.minute;
  const isAtOrAfter4PM = info.isTradingDay && totalMin >= 16 * 60;

  if (isAtOrAfter4PM) {
    return {
      isTradingDayNow: true,
      isAtOrAfter4PM: true,
      currentDayStr: info.dateStr,
      latestFinalizableTradingDate: info.dateStr,
    };
  }

  const prev = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const prevTradingDate = getMostRecentTradingDate(prev);
  return {
    isTradingDayNow: info.isTradingDay,
    isAtOrAfter4PM: false,
    currentDayStr: info.dateStr,
    latestFinalizableTradingDate: prevTradingDate,
  };
}
