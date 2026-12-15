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

export function getLatestRequiredTrick1Date(now: Date = new Date()): string {
  const info = getISTMarketTime(now);
  const totalMin = info.hour * 60 + info.minute;
  if (info.isTradingDay && totalMin >= 9 * 60 + 31) {
    return info.dateStr;
  }
  const prev = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return getMostRecentTradingDate(prev);
}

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

export function isTrick2ScannerFresh(
  meta: ScannerFreshnessMeta | undefined,
  expectedSlotKey: string
): boolean {
  if (!meta) return false;
  return meta.status === "SUCCESS" && meta.candleSlotKey === expectedSlotKey;
}

export function getNextExpectedScanIST(now: Date = new Date()): string {
  const info = getISTMarketTime(now);
  if (!info.isTradingDay) {
    return "Next trading day 09:31:00 IST";
  }

  const totalMin = info.hour * 60 + info.minute;
  if (totalMin < 9 * 60 + 31) {
    return "Today 09:31:00 IST (Trick 1)";
  }
  if (totalMin >= 15 * 60 + 31) {
    return "Next trading day 09:31:00 IST";
  }

  const currentSlot = Math.floor(totalMin / 15) * 15;
  const nextClose = currentSlot + 15;
  const nextScanMin = Math.min(nextClose + 1, 15 * 60 + 31);
  const hh = String(Math.floor(nextScanMin / 60)).padStart(2, "0");
  const mm = String(nextScanMin % 60).padStart(2, "0");
  return `Today ${hh}:${mm}:00 IST`;
}

export function getMissedScanWarning(params: {
  now?: Date;
  m15Meta?: ScannerFreshnessMeta;
  h1Meta?: ScannerFreshnessMeta;
}): string | null {
  const now = params.now ?? new Date();
  const info = getISTMarketTime(now);
  if (!info.isTradingDay) return null;

  const totalMin = info.hour * 60 + info.minute;
  if (totalMin < 10 * 60 + 2 || totalMin > 15 * 60 + 35) return null;

  const slot15m = getLatestCompleted15mSlot(now);
  const slot1h = getLatestCompleted1hSlot(now);

  const missed15m =
    params.m15Meta?.candleSlotKey &&
    params.m15Meta.candleSlotKey !== slot15m.slotKey &&
    info.minute % 15 >= 2;
  const missed1h =
    params.h1Meta?.candleSlotKey &&
    params.h1Meta.candleSlotKey !== slot1h.slotKey &&
    totalMin >= 10 * 60 + 2;

  if (missed15m && missed1h) {
    return `Scheduled 15m (${slot15m.candleLabel}) and 1h (${slot1h.candleLabel}) scans are pending/missed. Click Refresh Data to sync.`;
  }
  if (missed15m) {
    return `Scheduled 15m scan (${slot15m.candleLabel}) is pending/missed. Click Refresh Data to sync.`;
  }
  if (missed1h) {
    return `Scheduled 1h scan (${slot1h.candleLabel}) is pending/missed. Click Refresh Data to sync.`;
  }
  return null;
}
