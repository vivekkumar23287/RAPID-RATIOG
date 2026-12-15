
export const NSE_HOLIDAYS = new Set([
  "2026-01-26",
  "2026-02-17",
  "2026-03-03",
  "2026-03-20",
  "2026-04-03",
  "2026-04-14",
  "2026-05-01",
  "2026-05-27",
  "2026-06-26",
  "2026-08-15",
  "2026-09-04",
  "2026-10-02",
  "2026-10-20",
  "2026-11-08",
  "2026-11-10",
  "2026-11-24",
  "2026-12-25",

  "2025-01-26", "2025-02-26", "2025-03-14", "2025-03-31",
  "2025-04-10", "2025-04-14", "2025-04-18", "2025-05-01",
  "2025-08-15", "2025-08-27", "2025-10-02", "2025-10-21",
  "2025-11-01", "2025-11-05", "2025-12-25"
]);

export interface MarketTimeInfo {
  dateStr: string;
  timeStr: string;
  hour: number;
  minute: number;
  weekday: string;
  isWeekday: boolean;
  isHoliday: boolean;
  isTradingDay: boolean;
  isPast931: boolean;
  isMarketHours: boolean;
}

export function getISTMarketTime(date: Date = new Date()): MarketTimeInfo {
  const istFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    weekday: "short"
  });

  const parts = istFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const hour = parseInt(map.hour || "0", 10);
  const minute = parseInt(map.minute || "0", 10);
  const timeStr = `${map.hour}:${map.minute}:${map.second || "00"}`;
  const weekday = map.weekday;

  const isWeekday = weekday !== "Sat" && weekday !== "Sun";
  const isHoliday = NSE_HOLIDAYS.has(dateStr);
  const isTradingDay = isWeekday && !isHoliday;

  const totalMinutes = hour * 60 + minute;
  const isPast931 = totalMinutes >= (9 * 60 + 31);
  const isMarketHours = isTradingDay && totalMinutes >= (9 * 60 + 15) && totalMinutes <= (15 * 60 + 30);

  return {
    dateStr,
    timeStr,
    hour,
    minute,
    weekday,
    isWeekday,
    isHoliday,
    isTradingDay,
    isPast931,
    isMarketHours
  };
}
