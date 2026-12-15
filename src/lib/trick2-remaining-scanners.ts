import { getISTMarketTime, NSE_HOLIDAYS } from "./nse-calendar";
import {
  Candle15m,
  formatISTDateAndTime,
  is15mCandleComplete,
  deduplicateBySymbol,
  retryWithBackoff,
} from "./trick2-15m-bullish";

export interface CandleOHLC {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  isComplete?: boolean;
  timeframe?: "15m" | "1h";
}

export interface EvaluateRemainingOptions {
  nowMs?: number;
  finalizationDelayMs?: number;
  tradingDateIST?: string;
}

const ONE_HOUR_SEC = 60 * 60;

export function isValidOHLC(c: CandleOHLC | null | undefined): c is CandleOHLC {
  return (
    c != null &&
    Number.isFinite(c.timestamp) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close) &&
    c.high >= c.low
  );
}

export function is1hCandleComplete(
  candle: CandleOHLC,
  nowMs: number = Date.now(),
  finalizationDelayMs: number = 30_000,
  tradingDateIST?: string
): boolean {
  if (!isValidOHLC(candle)) return false;
  if (candle.isComplete === false) return false;

  const ist = formatISTDateAndTime(new Date(candle.timestamp * 1000));
  if (tradingDateIST && ist.dateStr !== tradingDateIST) {
    return false;
  }

  const totalMin = ist.hour * 60 + ist.minute;
  if (totalMin < 9 * 60 || totalMin > 15 * 60 + 15) {
    return false;
  }

  if (candle.isComplete === true) {
    return true;
  }

  const minutesUntilClose =
    ist.hour === 15 ? Math.max(15, 30 - ist.minute) : 60;
  const candleCloseMs = (candle.timestamp + minutesUntilClose * 60) * 1000;
  return nowMs >= candleCloseMs + finalizationDelayMs;
}

export function prepareCompleted15mCandles(
  candles: CandleOHLC[],
  options: EvaluateRemainingOptions = {}
): CandleOHLC[] {
  if (!Array.isArray(candles)) return [];
  const nowMs = options.nowMs ?? Date.now();
  const delay = options.finalizationDelayMs ?? 30_000;

  return candles
    .filter((c) => {
      if (!isValidOHLC(c)) return false;
      if (c.timeframe && c.timeframe !== "15m") return false;
      return is15mCandleComplete(c as Candle15m, nowMs, delay, options.tradingDateIST);
    })
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function prepareCompleted1hCandles(
  candles: CandleOHLC[],
  options: EvaluateRemainingOptions = {}
): CandleOHLC[] {
  if (!Array.isArray(candles)) return [];
  const nowMs = options.nowMs ?? Date.now();
  const delay = options.finalizationDelayMs ?? 30_000;

  return candles
    .filter((c) => {
      if (!isValidOHLC(c)) return false;
      if (c.timeframe && c.timeframe !== "1h") return false;
      return is1hCandleComplete(c, nowMs, delay, options.tradingDateIST);
    })
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function detect15mBearish(candles: CandleOHLC[]): boolean {
  if (!Array.isArray(candles) || candles.length < 3) return false;
  const c1 = candles.at(-3);
  const c3 = candles.at(-1);

  if (!isValidOHLC(c1) || !isValidOHLC(c3)) return false;
  return c3.high < c1.low;
}

export function detect1hBullish(candles: CandleOHLC[]): boolean {
  if (!Array.isArray(candles) || candles.length < 3) return false;
  const c1 = candles.at(-3);
  const c3 = candles.at(-1);

  if (!isValidOHLC(c1) || !isValidOHLC(c3)) return false;
  return c3.low > c1.high;
}

export function detect1hBearish(candles: CandleOHLC[]): boolean {
  if (!Array.isArray(candles) || candles.length < 3) return false;
  const c1 = candles.at(-3);
  const c3 = candles.at(-1);

  if (!isValidOHLC(c1) || !isValidOHLC(c3)) return false;
  return c3.high < c1.low;
}

export function evaluate15mBearish(
  rawCandles: CandleOHLC[],
  options: EvaluateRemainingOptions = {}
): { matched: boolean; candle3Time?: number } {
  const completed = prepareCompleted15mCandles(rawCandles, options);
  if (completed.length < 3) return { matched: false };
  const matched = detect15mBearish(completed);
  return { matched, candle3Time: completed.at(-1)?.timestamp };
}

export function evaluate1hBullish(
  rawCandles: CandleOHLC[],
  options: EvaluateRemainingOptions = {}
): { matched: boolean; candle3Time?: number } {
  const completed = prepareCompleted1hCandles(rawCandles, options);
  if (completed.length < 3) return { matched: false };
  const matched = detect1hBullish(completed);
  return { matched, candle3Time: completed.at(-1)?.timestamp };
}

export function evaluate1hBearish(
  rawCandles: CandleOHLC[],
  options: EvaluateRemainingOptions = {}
): { matched: boolean; candle3Time?: number } {
  const completed = prepareCompleted1hCandles(rawCandles, options);
  if (completed.length < 3) return { matched: false };
  const matched = detect1hBearish(completed);
  return { matched, candle3Time: completed.at(-1)?.timestamp };
}

export function isEligible1hScanTime(
  date: Date = new Date(),
  options: {
    specialTradingSessions?: Set<string>;
    delaySeconds?: number;
  } = {}
): { eligible: boolean; reason?: string; tradingDate: string } {
  const marketTime = getISTMarketTime(date);
  const isSpecial = options.specialTradingSessions?.has(marketTime.dateStr) ?? false;
  const isTradingDay =
    isSpecial || (marketTime.isWeekday && !NSE_HOLIDAYS.has(marketTime.dateStr));

  if (!isTradingDay) {
    return {
      eligible: false,
      reason: marketTime.isHoliday ? "NSE Holiday" : "Weekend",
      tradingDate: marketTime.dateStr,
    };
  }

  const ist = formatISTDateAndTime(date);
  const totalSec = ist.hour * 3600 + ist.minute * 60 + ist.second;
  const delaySec = options.delaySeconds ?? 30;
  const minSec = 10 * 3600 + delaySec;
  const maxSec = (15 * 60 + 35) * 60;

  if (totalSec < minSec || totalSec > maxSec) {
    return {
      eligible: false,
      reason: "Outside 1h scan window",
      tradingDate: marketTime.dateStr,
    };
  }

  return { eligible: true, tradingDate: marketTime.dateStr };
}

async function fetchYahooCandles(
  yahooSymbol: string,
  interval: "15m" | "1h",
  range: string = "5d"
): Promise<CandleOHLC[]> {
  return retryWithBackoff(
    async () => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${interval}&range=${range}`;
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
      const parsed: CandleOHLC[] = [];
      for (let i = 0; i < ts.length; i++) {
        if (q.open[i] != null && q.high[i] != null && q.low[i] != null && q.close[i] != null) {
          parsed.push({
            timestamp: ts[i],
            open: q.open[i],
            high: q.high[i],
            low: q.low[i],
            close: q.close[i],
            timeframe: interval,
          });
        }
      }
      return parsed;
    },
    { maxAttempts: 2, baseDelayMs: 250 }
  );
}

export async function scanFuturesUniverse15mBearishOHLC(
  universe: Array<{ nse_symbol: string; company_name: string; yahoo_symbol: string }>,
  options: EvaluateRemainingOptions & { concurrency?: number } = {}
) {
  const concurrency = options.concurrency ?? 12;
  const matches: Array<{ nse_symbol: string; company_name: string; candle3Time?: number }> = [];
  const failedSymbols: string[] = [];

  for (let i = 0; i < universe.length; i += concurrency) {
    const batch = universe.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (item) => {
        try {
          const candles = await fetchYahooCandles(item.yahoo_symbol, "15m");
          const ev = evaluate15mBearish(candles, options);
          if (ev.matched) {
            matches.push({
              nse_symbol: item.nse_symbol,
              company_name: item.company_name,
              candle3Time: ev.candle3Time,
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

export async function scanFuturesUniverse1hOHLC(
  universe: Array<{ nse_symbol: string; company_name: string; yahoo_symbol: string }>,
  options: EvaluateRemainingOptions & { concurrency?: number } = {}
) {
  const concurrency = options.concurrency ?? 12;
  const bullishMatches: Array<{ nse_symbol: string; company_name: string; candle3Time?: number }> = [];
  const bearishMatches: Array<{ nse_symbol: string; company_name: string; candle3Time?: number }> = [];
  const failedSymbols: string[] = [];

  for (let i = 0; i < universe.length; i += concurrency) {
    const batch = universe.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (item) => {
        try {
          const candles = await fetchYahooCandles(item.yahoo_symbol, "1h");
          const bull = evaluate1hBullish(candles, options);
          if (bull.matched) {
            bullishMatches.push({
              nse_symbol: item.nse_symbol,
              company_name: item.company_name,
              candle3Time: bull.candle3Time,
            });
          }
          const bear = evaluate1hBearish(candles, options);
          if (bear.matched) {
            bearishMatches.push({
              nse_symbol: item.nse_symbol,
              company_name: item.company_name,
              candle3Time: bear.candle3Time,
            });
          }
        } catch {
          failedSymbols.push(item.nse_symbol);
        }
      })
    );
  }

  return {
    bullishMatches: deduplicateBySymbol(bullishMatches),
    bearishMatches: deduplicateBySymbol(bearishMatches),
    scannedCount: universe.length,
    failedSymbols,
  };
}
