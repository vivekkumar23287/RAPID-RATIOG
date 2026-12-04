import { getISTMarketTime } from "./nse-calendar";

export interface CompletedSlotInfo {
  slotKey: string;
  tradingDate: string;
  candleLabel: string;
}

export interface ScannerFreshnessMeta {
  status: "SUCCESS" | "STALE" | "FAILED" | "PENDING";
  candleSlotKey?: string;
}

/**
 * Step backward from `date` (in IST) to find the most recent active NSE trading day.
 */
export function getMostRecentTradingDate(date: Date = new Date()): string {
  const d = new Date(date.getTime());
  for (let i = 0; i < 15; i++) {
    const info = getISTMarketTime(d);
    if (info.isTradingDay) {
      return info.dateStr;
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return getISTMarketTime(date).dateStr;
}

/**
 * Determine the latest required Trick 1 trading date (9:15-9:30 AM candle must be closed).
 */
export function getLatestRequiredTrick1Date(now: Date = new Date()): string {
  const info = getISTMarketTime(now);
  const totalMin = info.hour * 60 + info.minute;
  if (info.isTradingDay && totalMin >= 9 * 60 + 31) {
    return info.dateStr;
  }
  const prev = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return getMostRecentTradingDate(prev);
}

/**
 * Determine the latest completed 15m candle slot in Asia/Kolkata.
 * Schedule: 09:30, 09:45, 10:00, ..., 15:30 IST.
 */
export function getLatestCompleted15mSlot(now: Date = new Date()): CompletedSlotInfo {
  const info = getISTMarketTime(now);
  const totalMin = info.hour * 60 + info.minute;

  if (info.isTradingDay && totalMin >= 9 * 60 + 30) {
    const cappedMin = Math.min(totalMin, 15 * 60 + 30);
    const slotMin = Math.floor(cappedMin / 15) * 15;
    const hh = String(Math.floor(slotMin / 60)).padStart(2, "0");
    const mm = String(slotMin % 60).padStart(2, "0");
    return {
      slotKey: `${info.dateStr}_15m_${hh}:${mm}`,
      tradingDate: info.dateStr,
      candleLabel: `${hh}:${mm} IST`,
    };
  }

  const prevDate = getMostRecentTradingDate(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  return {
    slotKey: `${prevDate}_15m_15:30`,
    tradingDate: prevDate,
    candleLabel: "15:30 IST",
  };
}

/**
 * Determine the latest completed 1h candle slot in Asia/Kolkata (Chartink clock-hour alignment).
 * Schedule: 10:00, 11:00, 12:00, 13:00, 14:00, 15:00, 15:30 IST.
 */
export function getLatestCompleted1hSlot(now: Date = new Date()): CompletedSlotInfo {
  const info = getISTMarketTime(now);
  const totalMin = info.hour * 60 + info.minute;

  if (info.isTradingDay && totalMin >= 10 * 60) {
    let label = "10:00";
    if (totalMin >= 15 * 60 + 30) label = "15:30";
    else {
      const hourFloor = Math.floor(totalMin / 60);
      label = `${String(hourFloor).padStart(2, "0")}:00`;
    }
    return {
      slotKey: `${info.dateStr}_1h_${label}`,
      tradingDate: info.dateStr,
      candleLabel: `${label} IST`,
    };
  }

  const prevDate = getMostRecentTradingDate(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  return {
    slotKey: `${prevDate}_1h_15:30`,
    tradingDate: prevDate,
    candleLabel: "15:30 IST",
  };
}

/**
 * Check Trick 1 freshness using trading date, scan status, and data completeness (not timestamp alone).
 */
export function isTrick1DataFresh(params: {
  requiredDate: string;
  storedDate?: string;
  lastScanStatus?: string;
  gapUpsCount: number;
  gapDownsCount: number;
  isPending: boolean;
}): boolean {
  if (params.isPending) return false;
  if (params.storedDate !== params.requiredDate) return false;
  if (params.lastScanStatus && params.lastScanStatus !== "SUCCESS") return false;
  return params.lastScanStatus === "SUCCESS" || params.gapUpsCount + params.gapDownsCount > 0;
}

/**
 * Check whether an individual Trick 2 scanner is already current for `expectedSlotKey`.
 */
export function isTrick2ScannerFresh(
  meta: ScannerFreshnessMeta | undefined,
  expectedSlotKey: string
): boolean {
  if (!meta) return false;
  return meta.status === "SUCCESS" && meta.candleSlotKey === expectedSlotKey;
}
