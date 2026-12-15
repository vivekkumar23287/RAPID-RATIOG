import { getISTMarketTime, NSE_HOLIDAYS } from "./nse-calendar";

export interface Candle15m {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  isComplete?: boolean;
}

export interface Bullish3CandleEvaluation {
  bullish: boolean;
  candle1: Candle15m;
  candle3: Candle15m;
  completedCount: number;
}

export interface Evaluate15mOptions {
  nowMs?: number;
  finalizationDelayMs?: number;
  tradingDateIST?: string;
}

const FIFTEEN_MIN_SEC = 15 * 60;

export function formatISTDateAndTime(date: Date = new Date()): {
  dateStr: string;
  timeStr: string;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const hour = parseInt(map.hour || "0", 10) % 24;
  const minute = parseInt(map.minute || "0", 10);
  const second = parseInt(map.second || "0", 10);

  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`,
    hour,
    minute,
    second,
  };
}

export function is15mCandleComplete(
  candle: Candle15m,
  nowMs: number = Date.now(),
  finalizationDelayMs: number = 30_000,
  tradingDateIST?: string
): boolean {
  if (candle.isComplete === false) return false;

  const ist = formatISTDateAndTime(new Date(candle.timestamp * 1000));
  if (tradingDateIST && ist.dateStr !== tradingDateIST) {
    return false;
  }

  const totalMin = ist.hour * 60 + ist.minute;
  if (totalMin < 9 * 60 + 15 || totalMin > 15 * 60 + 15) {
    return false;
  }

  if ((totalMin - (9 * 60 + 15)) % 15 !== 0) {
    return false;
  }

  if (candle.isComplete === true) {
    return true;
  }

  const candleCloseMs = (candle.timestamp + FIFTEEN_MIN_SEC) * 1000;
  return nowMs >= candleCloseMs + finalizationDelayMs;
}

export function evaluate15mBullish3CandleGap(
  candles: Candle15m[],
  options: Evaluate15mOptions = {}
): Bullish3CandleEvaluation | null {
  if (!Array.isArray(candles) || candles.length < 3) {
    return null;
  }

  const nowMs = options.nowMs ?? Date.now();
  const finalizationDelayMs = options.finalizationDelayMs ?? 30_000;

  const completedCandles = candles
    .filter((c) => {
      if (
        c == null ||
        !Number.isFinite(c.timestamp) ||
        !Number.isFinite(c.high) ||
        !Number.isFinite(c.low)
      ) {
        return false;
      }
      return is15mCandleComplete(c, nowMs, finalizationDelayMs, options.tradingDateIST);
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  if (completedCandles.length < 3) {
    return null;
  }

  const candle1 = completedCandles.at(-3)!;
  const candle3 = completedCandles.at(-1)!;

  const bullish = candle3.low > candle1.high;

  return {
    bullish,
    candle1,
    candle3,
    completedCount: completedCandles.length,
  };
}

export interface BullishGapSignal {
  signal: "BULLISH";
  gap: number;
  candle1High: number;
  candle3Low: number;
  candleTime: number;
}

export function detectBullishGap(
  candles: Candle15m[],
  options: Evaluate15mOptions = {}
): BullishGapSignal | null {
  const evaluated = evaluate15mBullish3CandleGap(candles, options);
  if (!evaluated || !evaluated.bullish) return null;

  return {
    signal: "BULLISH",
    gap: Number((evaluated.candle3.low - evaluated.candle1.high).toFixed(4)),
    candle1High: evaluated.candle1.high,
    candle3Low: evaluated.candle3.low,
    candleTime: evaluated.candle3.timestamp,
  };
}

export async function scanFuturesUniverse15mBullishOHLC(
  universe: Array<{ nse_symbol: string; company_name: string; yahoo_symbol: string }>,
  options: {
    nowMs?: number;
    finalizationDelayMs?: number;
    tradingDateIST?: string;
    concurrency?: number;
  } = {}
): Promise<{
  matches: Array<{
    nse_symbol: string;
    company_name: string;
    signal: BullishGapSignal;
  }>;
  scannedCount: number;
  failedSymbols: string[];
}> {
  const nowMs = options.nowMs ?? Date.now();
  const concurrency = options.concurrency ?? 12;
  const matches: Array<{ nse_symbol: string; company_name: string; signal: BullishGapSignal }> = [];
  const failedSymbols: string[] = [];

  for (let i = 0; i < universe.length; i += concurrency) {
    const batch = universe.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (item) => {
        try {
          const candles = await retryWithBackoff(
            async () => {
              const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.yahoo_symbol)}?interval=15m&range=5d`;
              const res = await fetch(url, {
                headers: { "User-Agent": "Mozilla/5.0" },
                signal: AbortSignal.timeout(8000),
              });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const json = await res.json();
              const result = json?.chart?.result?.[0];
              if (!result?.timestamp || !result?.indicators?.quote?.[0]) {
                throw new Error("Missing chart data");
              }
              const ts: number[] = result.timestamp;
              const q = result.indicators.quote[0];
              const parsed: Candle15m[] = [];
              for (let idx = 0; idx < ts.length; idx++) {
                if (
                  q.open[idx] != null &&
                  q.high[idx] != null &&
                  q.low[idx] != null &&
                  q.close[idx] != null
                ) {
                  parsed.push({
                    timestamp: ts[idx],
                    open: q.open[idx],
                    high: q.high[idx],
                    low: q.low[idx],
                    close: q.close[idx],
                  });
                }
              }
              return parsed;
            },
            { maxAttempts: 2, baseDelayMs: 250 }
          );

          const signal = detectBullishGap(candles, {
            nowMs,
            finalizationDelayMs: options.finalizationDelayMs,
            tradingDateIST: options.tradingDateIST,
          });
          if (signal) {
            matches.push({
              nse_symbol: item.nse_symbol,
              company_name: item.company_name,
              signal,
            });
          }
        } catch {
          failedSymbols.push(item.nse_symbol);
        }
      })
    );
  }

  return {
    matches: deduplicateBySymbol(matches),
    scannedCount: universe.length,
    failedSymbols,
  };
}

export function isEligible15mScanTime(
  date: Date = new Date(),
  options: {
    specialTradingSessions?: Set<string>;
    requireSameDay3Candles?: boolean;
    delaySeconds?: number;
  } = {}
): {
  eligible: boolean;
  reason?: string;
  slotKey: string;
  tradingDate: string;
} {
  const marketTime = getISTMarketTime(date);
  const isSpecialSession = options.specialTradingSessions?.has(marketTime.dateStr) ?? false;
  const isTradingDay =
    isSpecialSession || (marketTime.isWeekday && !NSE_HOLIDAYS.has(marketTime.dateStr));

  if (!isTradingDay) {
    return {
      eligible: false,
      reason: marketTime.isHoliday ? "NSE Holiday" : "Weekend",
      slotKey: `${marketTime.dateStr}-CLOSED`,
      tradingDate: marketTime.dateStr,
    };
  }

  const ist = formatISTDateAndTime(date);
  const totalSeconds = ist.hour * 3600 + ist.minute * 60 + ist.second;
  const delaySec = options.delaySeconds ?? 30;

  const minMinute = options.requireSameDay3Candles ? 10 * 60 : 9 * 60 + 30;
  const minSeconds = minMinute * 60 + delaySec;
  const maxSeconds = (15 * 60 + 35) * 60;

  if (totalSeconds < minSeconds || totalSeconds > maxSeconds) {
    return {
      eligible: false,
      reason: "Outside 15m scan window",
      slotKey: `${marketTime.dateStr}-OUTSIDE`,
      tradingDate: marketTime.dateStr,
    };
  }

  const effectiveSec = totalSeconds - delaySec;
  const slotMinute = Math.floor(effectiveSec / 900) * 15;
  const slotHour = Math.floor(slotMinute / 60);
  const slotMin = slotMinute % 60;
  const slotKey = `${marketTime.dateStr}_${String(slotHour).padStart(2, "0")}:${String(slotMin).padStart(2, "0")}`;

  return {
    eligible: true,
    slotKey,
    tradingDate: marketTime.dateStr,
  };
}

export function deduplicateBySymbol<T extends { nse_symbol: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const sym = (item.nse_symbol || "").trim().toUpperCase();
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      result.push({ ...item, nse_symbol: sym });
    }
  }
  return result;
}

export class ScanExecutionGuard {
  private inFlight = false;
  private completedSlots = new Set<string>();

  async runGuarded<T>(
    slotKey: string,
    fn: () => Promise<T>,
    options: { allowDuplicateSlot?: boolean } = {}
  ): Promise<{ executed: boolean; skippedReason?: string; result?: T }> {
    if (this.inFlight) {
      return { executed: false, skippedReason: "Scan already in progress" };
    }
    if (!options.allowDuplicateSlot && this.completedSlots.has(slotKey)) {
      return { executed: false, skippedReason: `Slot ${slotKey} already scanned` };
    }

    this.inFlight = true;
    try {
      const result = await fn();
      this.completedSlots.add(slotKey);
      if (this.completedSlots.size > 100) {
        const first = this.completedSlots.values().next().value;
        if (first) this.completedSlots.delete(first);
      }
      return { executed: true, result };
    } finally {
      this.inFlight = false;
    }
  }
}

export async function retryWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 300;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
      }
    }
  }

  throw lastError;
}
