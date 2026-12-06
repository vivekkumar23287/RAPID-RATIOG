import {
  saveGapSignals,
  save3CGapSignals,
  save3CCurrentSnapshot,
  loadCurrent3CSnapshot,
  get3CGapSignals,
  resetDaily3CSnapshotIfNeeded,
  logScanExecution,
  GapSignalRecord,
  ThreeCandleGapRecord,
  Trick2SnapshotData,
  Trick2ScannerMeta,
} from "./new-trick-db";
import { getISTMarketTime } from "./nse-calendar";
import {
  formatISTDateAndTime,
  ScanExecutionGuard,
  retryWithBackoff,
  scanFuturesUniverse15mBullishOHLC,
} from "./trick2-15m-bullish";
import {
  scanFuturesUniverse15mBearishOHLC,
  scanFuturesUniverse1hOHLC,
} from "./trick2-remaining-scanners";
import {
  getNSEFuturesUniverse,
  isSingleStockFuture,
  normalizeNseSymbol,
} from "./nse-futures-universe";
import { mergeAddOnlyCompanies } from "./daily-add-only";
import { recordScannerExecution } from "./scanner-monitor";

const trick2ScanGuard = new ScanExecutionGuard();

export interface ChartinkRawItem {
  sr?: number;
  name: string;
  nsecode: string;
  per_chg?: number;
  close?: number;
  volume?: number;
}

export interface ChartinkScanResult {
  success: boolean;
  signals: GapSignalRecord[];
  error?: string;
  dataSource: string;
  rawCount?: number;
  httpStatus?: number;
}

// Chartink Watchlist ID for Futures segment is 33489
export const CHARTINK_CLAUSE_GAP_UP = "( {33489} ( [=1] 15 minute low > 1 day ago high ) )";
export const CHARTINK_CLAUSE_GAP_DOWN = "( {33489} ( [=1] 15 minute high < 1 day ago low ) )";

// Trick 2 — Four Independent Scanner Configurations (Futures segment 33489)
export interface Trick2ScannerConfig {
  id: "bullish15m" | "bearish15m" | "bullish1h" | "bearish1h";
  name: string;
  timeframe: "15m" | "1h";
  direction: "BULLISH" | "BEARISH";
  leftOffset: number;
  leftField: "low" | "high";
  operator: ">" | "<";
  rightOffset: number;
  rightField: "high" | "low";
  clause: string;
}

export const trick2Scanners = {
  bullish15m: {
    id: "bullish15m" as const,
    name: "15-Minute Bullish",
    timeframe: "15m" as const,
    direction: "bullish" as const,
    leftOffset: -1,
    leftField: "low" as const,
    operator: ">" as const,
    rightOffset: -3,
    rightField: "high" as const,
    clause: "( {33489} ( [-1] 15 minute low > [-3] 15 minute high ) )",
  },

  bearish15m: {
    id: "bearish15m" as const,
    name: "15-Minute Bearish",
    timeframe: "15m" as const,
    direction: "bearish" as const,
    leftOffset: -1,
    leftField: "high" as const,
    operator: "<" as const,
    rightOffset: -3,
    rightField: "low" as const,
    clause: "( {33489} ( [-1] 15 minute high < [-3] 15 minute low ) )",
  },

  bullish1h: {
    id: "bullish1h" as const,
    name: "1-Hour Bullish",
    timeframe: "1h" as const,
    direction: "bullish" as const,
    leftOffset: -1,
    leftField: "low" as const,
    operator: ">" as const,
    rightOffset: -3,
    rightField: "high" as const,
    clause: "( {33489} ( [-1] 1 hour low > [-3] 1 hour high ) )",
  },

  bearish1h: {
    id: "bearish1h" as const,
    name: "1-Hour Bearish",
    timeframe: "1h" as const,
    direction: "bearish" as const,
    leftOffset: -1,
    leftField: "high" as const,
    operator: "<" as const,
    rightOffset: -3,
    rightField: "low" as const,
    clause: "( {33489} ( [-1] 1 hour high < [-3] 1 hour low ) )",
  },
};

export const CHARTINK_CLAUSE_3C_15M_BULLISH = trick2Scanners.bullish15m.clause;
export const CHARTINK_CLAUSE_3C_15M_BEARISH = trick2Scanners.bearish15m.clause;
export const CHARTINK_CLAUSE_3C_1H_BULLISH = trick2Scanners.bullish1h.clause;
export const CHARTINK_CLAUSE_3C_1H_BEARISH = trick2Scanners.bearish1h.clause;

// Cached session state with 5-minute TTL to eliminate redundant homepage fetches
interface CachedSession {
  csrfToken: string;
  cookies: string;
  expiresAt: number;
}
let cachedSession: CachedSession | null = null;

/**
 * Fetch or reuse CSRF token and session cookies from Chartink
 */
export async function getChartinkSession(forceFresh = false): Promise<{ csrfToken: string; cookies: string } | null> {
  const now = Date.now();
  if (!forceFresh && cachedSession && cachedSession.expiresAt > now) {
    return { csrfToken: cachedSession.csrfToken, cookies: cachedSession.cookies };
  }

  const url = "https://chartink.com/screener";
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(6000),
      next: { revalidate: 0 }
    });

    if (!res.ok) {
      console.warn(`[CHARTINK] Screener homepage returned HTTP ${res.status}`);
      return null;
    }

    const html = await res.text();
    const tokenMatch = html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    const csrfToken = tokenMatch ? tokenMatch[1] : null;

    if (!csrfToken) {
      console.warn("[CHARTINK] Failed to locate CSRF token in homepage HTML.");
      return null;
    }

    const rawCookies: string[] = [];
    const getSetCookie = (res.headers as any).getSetCookie?.bind(res.headers);
    if (typeof getSetCookie === "function") {
      rawCookies.push(...getSetCookie());
    } else {
      const singleCookie = res.headers.get("set-cookie");
      if (singleCookie) rawCookies.push(singleCookie);
    }

    const cookieString = rawCookies
      .map(c => c.split(";")[0])
      .filter(Boolean)
      .join("; ");

    // Cache session for 5 minutes
    cachedSession = {
      csrfToken,
      cookies: cookieString,
      expiresAt: now + 5 * 60 * 1000,
    };

    return { csrfToken, cookies: cookieString };
  } catch (err: any) {
    console.error("[CHARTINK] Error obtaining session:", err.message);
    cachedSession = null;
    return null;
  }
}

/**
 * Query Chartink screener endpoint with a specific scan clause
 */
export async function queryChartinkScreener(
  clause: string,
  session?: { csrfToken: string; cookies: string } | null
): Promise<{ success: boolean; data: ChartinkRawItem[]; error?: string; httpStatus?: number }> {
  try {
    const activeSession = session || (await getChartinkSession());
    if (!activeSession) {
      return { success: false, data: [], error: "Failed to initialize Chartink session" };
    }

    const res = await fetch("https://chartink.com/screener/process", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "x-csrf-token": activeSession.csrfToken,
        "Cookie": activeSession.cookies,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": "https://chartink.com",
        "Referer": "https://chartink.com/screener",
      },
      body: new URLSearchParams({ scan_clause: clause }).toString(),
      signal: AbortSignal.timeout(10000),
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      return { success: false, data: [], error: `HTTP ${res.status}: ${res.statusText}`, httpStatus: res.status };
    }

    const json = await res.json();
    const rawList = Array.isArray(json?.data) ? json.data : [];

    return { success: true, data: rawList, httpStatus: res.status };
  } catch (err: any) {
    return { success: false, data: [], error: err.message };
  }
}

/**
 * Run Trick 1 (Gap Up & Down) concurrent scan
 */
export async function runFullChartinkScan(options: {
  isScheduled?: boolean;
  targetDate?: string;
  forceScan?: boolean;
} = {}): Promise<{
  success: boolean;
  tradingDate: string;
  gapUps: GapSignalRecord[];
  gapDowns: GapSignalRecord[];
  error?: string;
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  durationMs: number;
}> {
  const startMs = Date.now();
  const ist = getISTMarketTime();
  const tradingDate = options.targetDate || ist.dateStr;

  console.log(`[CHARTINK] Starting fast concurrent scan for ${tradingDate} (Futures segment)...`);

  const session = await getChartinkSession();
  if (!session) {
    const err = "Chartink session could not be established.";
    await logScanExecution({
      scan_type: "GAP_UP_DOWN_FUTURES",
      trading_date: tradingDate,
      status: "FAILED",
      gap_up_count: 0,
      gap_down_count: 0,
      data_source: "Chartink Futures",
      error_message: err,
    });
    return {
      success: false,
      tradingDate,
      gapUps: [],
      gapDowns: [],
      error: err,
      status: "FAILED",
      durationMs: Date.now() - startMs,
    };
  }

  const [resUp, resDown] = await Promise.all([
    queryChartinkScreener(CHARTINK_CLAUSE_GAP_UP, session),
    queryChartinkScreener(CHARTINK_CLAUSE_GAP_DOWN, session),
  ]);

  const bothSucceeded = resUp.success && resDown.success;
  const executionStatus = bothSucceeded ? "SUCCESS" : (resUp.success || resDown.success ? "PARTIAL" : "FAILED");
  const errorMessage = !bothSucceeded ? [resUp.error, resDown.error].filter(Boolean).join(" | ") : null;

  const gapUps: GapSignalRecord[] = [];
  const gapDowns: GapSignalRecord[] = [];

  if (resUp.success) {
    for (const item of resUp.data) {
      const sym = (item.nsecode || item.name || "").trim().toUpperCase();
      if (sym) {
        gapUps.push({
          company_name: item.name || sym,
          nse_symbol: sym,
          signal_type: "GAP_UP",
          trading_date: tradingDate,
          candle_time: "09:15 - 09:30 AM",
          status: "CONFIRMED",
          data_source: "Chartink Futures",
          price: item.close ? Number(item.close) : null,
          change_percent: item.per_chg ? Number(item.per_chg) : null,
        });
      }
    }
  }

  if (resDown.success) {
    for (const item of resDown.data) {
      const sym = (item.nsecode || item.name || "").trim().toUpperCase();
      if (sym) {
        gapDowns.push({
          company_name: item.name || sym,
          nse_symbol: sym,
          signal_type: "GAP_DOWN",
          trading_date: tradingDate,
          candle_time: "09:15 - 09:30 AM",
          status: "CONFIRMED",
          data_source: "Chartink Futures",
          price: item.close ? Number(item.close) : null,
          change_percent: item.per_chg ? Number(item.per_chg) : null,
        });
      }
    }
  }

  const durationMs = Date.now() - startMs;
  console.log(`[CHARTINK] Fast concurrent scan completed in ${durationMs}ms: ${gapUps.length} Gap Ups, ${gapDowns.length} Gap Downs.`);

  if (bothSucceeded) {
    await saveGapSignals([...gapUps, ...gapDowns]);
  }

  await Promise.allSettled([
    recordScannerExecution({
      trickNumber: 1,
      scannerCategory: "GAP_UP",
      scheduledTimeIST: "09:31 AM IST",
      actualTimeIST: `${ist.timeStr} IST`,
      status: resUp.success ? "SUCCESS" : "FAILED",
      rawCount: gapUps.length,
      newRecordsSaved: resUp.success ? gapUps.length : 0,
      clause: CHARTINK_CLAUSE_GAP_UP,
      errorDetails: resUp.error || null,
    }),
    recordScannerExecution({
      trickNumber: 1,
      scannerCategory: "GAP_DOWN",
      scheduledTimeIST: "09:31 AM IST",
      actualTimeIST: `${ist.timeStr} IST`,
      status: resDown.success ? "SUCCESS" : "FAILED",
      rawCount: gapDowns.length,
      newRecordsSaved: resDown.success ? gapDowns.length : 0,
      clause: CHARTINK_CLAUSE_GAP_DOWN,
      errorDetails: resDown.error || null,
    }),
  ]);

  await logScanExecution({
    scan_type: "GAP_UP_DOWN_FUTURES",
    trading_date: tradingDate,
    status: executionStatus,
    gap_up_count: gapUps.length,
    gap_down_count: gapDowns.length,
    data_source: "Chartink Futures",
    error_message: errorMessage,
    details: {
      segment: "Futures (33489)",
      durationMs,
      gapUpSymbols: gapUps.map(s => s.nse_symbol),
      gapDownSymbols: gapDowns.map(s => s.nse_symbol),
    }
  });

  return {
    success: bothSucceeded,
    tradingDate,
    gapUps,
    gapDowns,
    error: errorMessage || undefined,
    status: executionStatus,
    durationMs,
  };
}

/**
 * Run Trick 2 (3-Candle Gap) by executing four separate Chartink scanners in exact sequence:
 * Step 1: Scanner 1 — 15-Minute Bullish
 * Step 2: Scanner 2 — 15-Minute Bearish
 * Step 3: Scanner 3 — 1-Hour Bullish
 * Step 4: Scanner 4 — 1-Hour Bearish
 */
export async function run3CGapScan(options: {
  targetDate?: string;
  timeframe?: "15m" | "1h" | "ALL";
  forceScan?: boolean;
  slotKey?: string;
} = {}): Promise<{
  success: boolean;
  tradingDate: string;
  lastScannedAtIST?: string;
  m15UpStatus?: "SUCCESS" | "STALE" | "FAILED";
  m15UpError?: string;
  scannerMeta?: {
    m15Up: Trick2ScannerMeta;
    m15Down: Trick2ScannerMeta;
    h1Up: Trick2ScannerMeta;
    h1Down: Trick2ScannerMeta;
  };
  m15Up: ThreeCandleGapRecord[];
  m15Down: ThreeCandleGapRecord[];
  h1Up: ThreeCandleGapRecord[];
  h1Down: ThreeCandleGapRecord[];
  error?: string;
}> {
  const startMs = Date.now();
  const ist = getISTMarketTime();
  const istFull = formatISTDateAndTime();
  const tradingDate = options.targetDate || ist.dateStr;
  const lastScannedAtIST = `${istFull.timeStr} IST`;
  const slotKey = options.slotKey || `${tradingDate}_${istFull.timeStr.slice(0, 5)}`;

  const guarded = await trick2ScanGuard.runGuarded(
    slotKey,
    async () => {
      const nowIST = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }).format(new Date());

      console.log(`[CHARTINK-3C] Starting Trick 2 (3-Candle Gap) 4-scanner sequence for ${tradingDate} at ${lastScannedAtIST}...`);

      let session = await getChartinkSession();
      if (!session) {
        console.warn("[CHARTINK-3C] Initial session fetch failed. Retrying with fresh session...");
        session = await getChartinkSession(true);
      }

      resetDaily3CSnapshotIfNeeded();

      // Only reuse previous snapshot if it belongs to the SAME trading date; fall back to DB if local cache is missing
      const rawPrev = loadCurrent3CSnapshot();
      let prevSnapshot = rawPrev && rawPrev.tradingDate === tradingDate ? rawPrev : null;
      if (!prevSnapshot) {
        const dbPrev = await get3CGapSignals({ date: tradingDate });
        if (dbPrev && !dbPrev.isPending) {
          prevSnapshot = {
            tradingDate,
            updatedAt: new Date().toISOString(),
            lastScannedAtIST: dbPrev.lastScannedAtIST,
            m15Up: dbPrev.m15Up,
            m15Down: dbPrev.m15Down,
            h1Up: dbPrev.h1Up,
            h1Down: dbPrev.h1Down,
            scannerMeta: dbPrev.scannerMeta,
          };
        }
      }

      const parseAndDedupe = (
        rawItems: ChartinkRawItem[],
        dir: "BULLISH" | "BEARISH",
        tf: "15m" | "1h",
        excludeIndexFutures = false
      ): ThreeCandleGapRecord[] => {
        const seen = new Set<string>();
        const records: ThreeCandleGapRecord[] = [];
        for (const item of rawItems) {
          const sym = normalizeNseSymbol(item.nsecode || item.name || "");
          if (!sym) continue;
          if (excludeIndexFutures && !isSingleStockFuture(sym)) continue;
          const companyName = (item.name || sym).trim();
          if (!seen.has(sym)) {
            seen.add(sym);
            records.push({
              company_name: companyName,
              nse_symbol: sym,
              direction: dir,
              timeframe: tf,
              candle3_close_time: nowIST,
              added_at: nowIST,
              trading_date: tradingDate,
              status: "CONFIRMED",
              data_source: "Chartink Futures",
              price: item.close ? Number(item.close) : null,
              change_percent: item.per_chg ? Number(item.per_chg) : null,
              is_new: true,
            });
          }
        }
        return records;
      };

      const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

      // Helper with automatic retry on token/cookie expiry or transient network failures
      const executeScanner = async (
        scannerName: string,
        clause: string
      ): Promise<{ success: boolean; data: ChartinkRawItem[]; error?: string }> => {
        try {
          return await retryWithBackoff(
            async (attempt) => {
              if (attempt > 1 || !session) {
                session = await getChartinkSession(true);
              }
              const res = await queryChartinkScreener(clause, session);
              if (!res.success) {
                if (res.httpStatus === 419 || res.httpStatus === 403) {
                  session = await getChartinkSession(true);
                }
                throw new Error(res.error || `Scanner ${scannerName} failed`);
              }
              const rawSyms = (res.data || []).map((d) => normalizeNseSymbol(d.nsecode || d.name || "")).filter(Boolean);
              console.log(
                `[TRICK2-CHARTINK] ${scannerName} | ${nowIST} | Clause: ${clause} | RawCount: ${res.data?.length || 0} | Symbols: ${rawSyms.join(", ")}`
              );
              return res;
            },
            { maxAttempts: 3, baseDelayMs: 350 }
          );
        } catch (err: any) {
          return { success: false, data: [], error: err?.message || "Scanner failed after retries" };
        }
      };

      // Step 1: Execute Scanner 1 — 15-Minute Bullish on Chartink (all single-stock NSE Futures, excluding index futures)
      const res15Up = await executeScanner(
        trick2Scanners.bullish15m.name,
        trick2Scanners.bullish15m.clause
      );

      let m15UpStatus: "SUCCESS" | "STALE" | "FAILED";
      let m15Up: ThreeCandleGapRecord[];
      let m15UpError = res15Up.error;

      if (res15Up.success) {
        m15UpStatus = "SUCCESS";
        m15Up = parseAndDedupe(res15Up.data || [], "BULLISH", "15m", true);
        // Periodically refresh full NSE Futures universe in background
        getNSEFuturesUniverse().catch(() => {});
      } else {
        // Fallback: scan full ~218-stock NSE single-stock Futures universe via OHLC completed candles
        const universe = await getNSEFuturesUniverse();
        if (universe.length > 0) {
          const ohlcScan = await scanFuturesUniverse15mBullishOHLC(universe);
          // Require at least 80% of the Futures universe to succeed before atomic replacement
          if (ohlcScan.failedSymbols.length <= Math.floor(universe.length * 0.2)) {
            m15UpStatus = "SUCCESS";
            m15UpError = undefined;
            m15Up = ohlcScan.matches.map((m) => ({
              company_name: m.company_name,
              nse_symbol: m.nse_symbol,
              direction: "BULLISH",
              timeframe: "15m",
              candle3_close_time: nowIST,
              added_at: nowIST,
              trading_date: tradingDate,
              status: "CONFIRMED",
              data_source: "NSE Futures OHLC",
              price: m.signal.candle3Low,
              change_percent: null,
              is_new: true,
            }));
          } else {
            m15UpStatus = prevSnapshot ? "STALE" : "FAILED";
            m15Up = prevSnapshot?.m15Up || [];
            m15UpError = `Incomplete OHLC scan (${ohlcScan.failedSymbols.length}/${universe.length} failed)`;
          }
        } else {
          m15UpStatus = prevSnapshot ? "STALE" : "FAILED";
          m15Up = prevSnapshot?.m15Up || [];
        }
      }

      await delay(250);

      // Step 2: Execute Scanner 2 — 15-Minute Bearish on Chartink (all single-stock NSE Futures, excluding index futures)
      const res15Down = await executeScanner(
        trick2Scanners.bearish15m.name,
        trick2Scanners.bearish15m.clause
      );
      let m15DownStatus: "SUCCESS" | "STALE" | "FAILED" = res15Down.success ? "SUCCESS" : (prevSnapshot ? "STALE" : "FAILED");
      let m15DownError = res15Down.error;
      let m15Down: ThreeCandleGapRecord[];

      if (res15Down.success) {
        m15Down = parseAndDedupe(res15Down.data || [], "BEARISH", "15m", true);
      } else {
        const universe = await getNSEFuturesUniverse();
        if (universe.length > 0) {
          const ohlc15Down = await scanFuturesUniverse15mBearishOHLC(universe);
          if (ohlc15Down.failedSymbols.length <= Math.floor(universe.length * 0.2)) {
            m15DownStatus = "SUCCESS";
            m15DownError = undefined;
            m15Down = ohlc15Down.matches.map((m) => ({
              company_name: m.company_name,
              nse_symbol: m.nse_symbol,
              direction: "BEARISH",
              timeframe: "15m",
              candle3_close_time: nowIST,
              added_at: nowIST,
              trading_date: tradingDate,
              status: "CONFIRMED",
              data_source: "NSE Futures OHLC",
              price: null,
              change_percent: null,
              is_new: true,
            }));
          } else {
            m15Down = prevSnapshot?.m15Down || [];
          }
        } else {
          m15Down = prevSnapshot?.m15Down || [];
        }
      }

      await delay(250);

      // Step 3: Execute Scanner 3 — 1-Hour Bullish on Chartink
      const res1hUp = await executeScanner(
        trick2Scanners.bullish1h.name,
        trick2Scanners.bullish1h.clause
      );
      let h1UpStatus: "SUCCESS" | "STALE" | "FAILED" = res1hUp.success ? "SUCCESS" : (prevSnapshot ? "STALE" : "FAILED");
      let h1UpError = res1hUp.error;
      let h1Up: ThreeCandleGapRecord[] = res1hUp.success
        ? parseAndDedupe(res1hUp.data || [], "BULLISH", "1h", true)
        : (prevSnapshot?.h1Up || []);

      await delay(250);

      // Step 4: Execute Scanner 4 — 1-Hour Bearish on Chartink
      const res1hDown = await executeScanner(
        trick2Scanners.bearish1h.name,
        trick2Scanners.bearish1h.clause
      );
      let h1DownStatus: "SUCCESS" | "STALE" | "FAILED" = res1hDown.success ? "SUCCESS" : (prevSnapshot ? "STALE" : "FAILED");
      let h1DownError = res1hDown.error;
      let h1Down: ThreeCandleGapRecord[] = res1hDown.success
        ? parseAndDedupe(res1hDown.data || [], "BEARISH", "1h", true)
        : (prevSnapshot?.h1Down || []);

      // If either 1h Chartink scanner failed, run shared 1h OHLC fallback across full NSE Futures universe
      if (!res1hUp.success || !res1hDown.success) {
        const universe = await getNSEFuturesUniverse();
        if (universe.length > 0) {
          const ohlc1h = await scanFuturesUniverse1hOHLC(universe);
          if (ohlc1h.failedSymbols.length <= Math.floor(universe.length * 0.2)) {
            if (!res1hUp.success) {
              h1UpStatus = "SUCCESS";
              h1UpError = undefined;
              h1Up = ohlc1h.bullishMatches.map((m) => ({
                company_name: m.company_name,
                nse_symbol: m.nse_symbol,
                direction: "BULLISH",
                timeframe: "1h",
                candle3_close_time: nowIST,
                added_at: nowIST,
                trading_date: tradingDate,
                status: "CONFIRMED",
                data_source: "NSE Futures OHLC",
                price: null,
                change_percent: null,
                is_new: true,
              }));
            }
            if (!res1hDown.success) {
              h1DownStatus = "SUCCESS";
              h1DownError = undefined;
              h1Down = ohlc1h.bearishMatches.map((m) => ({
                company_name: m.company_name,
                nse_symbol: m.nse_symbol,
                direction: "BEARISH",
                timeframe: "1h",
                candle3_close_time: nowIST,
                added_at: nowIST,
                trading_date: tradingDate,
                status: "CONFIRMED",
                data_source: "NSE Futures OHLC",
                price: null,
                change_percent: null,
                is_new: true,
              }));
            }
          }
        }
      }

      const scannerMeta = {
        m15Up: {
          status: m15UpStatus,
          lastScannedAtIST: m15UpStatus === "SUCCESS" ? lastScannedAtIST : prevSnapshot?.scannerMeta?.m15Up?.lastScannedAtIST,
          latestCandleTime: nowIST,
          error: m15UpError,
        },
        m15Down: {
          status: m15DownStatus,
          lastScannedAtIST: m15DownStatus === "SUCCESS" ? lastScannedAtIST : prevSnapshot?.scannerMeta?.m15Down?.lastScannedAtIST,
          latestCandleTime: nowIST,
          error: m15DownError,
        },
        h1Up: {
          status: h1UpStatus,
          lastScannedAtIST: h1UpStatus === "SUCCESS" ? lastScannedAtIST : prevSnapshot?.scannerMeta?.h1Up?.lastScannedAtIST,
          latestCandleTime: nowIST,
          error: h1UpError,
        },
        h1Down: {
          status: h1DownStatus,
          lastScannedAtIST: h1DownStatus === "SUCCESS" ? lastScannedAtIST : prevSnapshot?.scannerMeta?.h1Down?.lastScannedAtIST,
          latestCandleTime: nowIST,
          error: h1DownError,
        },
      };

      // Daily Add-Only: merge newly detected companies into existing same-day lists (never remove during the day)
      const mergedM15Up = mergeAddOnlyCompanies(prevSnapshot?.m15Up || [], m15Up, tradingDate);
      const mergedM15Down = mergeAddOnlyCompanies(prevSnapshot?.m15Down || [], m15Down, tradingDate);
      const mergedH1Up = mergeAddOnlyCompanies(prevSnapshot?.h1Up || [], h1Up, tradingDate);
      const mergedH1Down = mergeAddOnlyCompanies(prevSnapshot?.h1Down || [], h1Down, tradingDate);

      // Save current active snapshot (Daily Add-Only Matches)
      const currentSnapshot: Trick2SnapshotData = {
        tradingDate,
        updatedAt: new Date().toISOString(),
        lastScannedAtIST: m15UpStatus === "SUCCESS" ? lastScannedAtIST : prevSnapshot?.lastScannedAtIST,
        m15Up: mergedM15Up,
        m15Down: mergedM15Down,
        h1Up: mergedH1Up,
        h1Down: mergedH1Down,
        status: {
          m15Up: m15UpStatus,
          m15Down: m15DownStatus,
          h1Up: h1UpStatus,
          h1Down: h1DownStatus,
        },
        scannerMeta,
        errors: {
          m15Up: m15UpError,
          m15Down: m15DownError,
          h1Up: h1UpError,
          h1Down: h1DownError,
        },
      };

      await save3CCurrentSnapshot(currentSnapshot);

      await Promise.allSettled([
        recordScannerExecution({
          trickNumber: 2,
          scannerCategory: "15M_BULLISH",
          scheduledTimeIST: lastScannedAtIST,
          actualTimeIST: lastScannedAtIST,
          status: m15UpStatus,
          rawCount: m15Up.length,
          newRecordsSaved: Math.max(0, mergedM15Up.length - (prevSnapshot?.m15Up?.length || 0)),
          clause: trick2Scanners.bullish15m.clause,
          errorDetails: m15UpError || null,
        }),
        recordScannerExecution({
          trickNumber: 2,
          scannerCategory: "15M_BEARISH",
          scheduledTimeIST: lastScannedAtIST,
          actualTimeIST: lastScannedAtIST,
          status: m15DownStatus,
          rawCount: m15Down.length,
          newRecordsSaved: Math.max(0, mergedM15Down.length - (prevSnapshot?.m15Down?.length || 0)),
          clause: trick2Scanners.bearish15m.clause,
          errorDetails: m15DownError || null,
        }),
        recordScannerExecution({
          trickNumber: 2,
          scannerCategory: "1H_BULLISH",
          scheduledTimeIST: lastScannedAtIST,
          actualTimeIST: lastScannedAtIST,
          status: h1UpStatus,
          rawCount: h1Up.length,
          newRecordsSaved: Math.max(0, mergedH1Up.length - (prevSnapshot?.h1Up?.length || 0)),
          clause: trick2Scanners.bullish1h.clause,
          errorDetails: h1UpError || null,
        }),
        recordScannerExecution({
          trickNumber: 2,
          scannerCategory: "1H_BEARISH",
          scheduledTimeIST: lastScannedAtIST,
          actualTimeIST: lastScannedAtIST,
          status: h1DownStatus,
          rawCount: h1Down.length,
          newRecordsSaved: Math.max(0, mergedH1Down.length - (prevSnapshot?.h1Down?.length || 0)),
          clause: trick2Scanners.bearish1h.clause,
          errorDetails: h1DownError || null,
        }),
      ]);

      console.log(`\nTRICK 2 SCAN SUMMARY (${lastScannedAtIST})`);
      console.log(`15m Bullish: ${m15Up.length} (${m15UpStatus}) | 15m Bearish: ${m15Down.length} (${m15DownStatus})`);
      console.log(`1h Bullish: ${h1Up.length} (${h1UpStatus}) | 1h Bearish: ${h1Down.length} (${h1DownStatus})`);

      const durationMs = Date.now() - startMs;
      console.log(`[CHARTINK-3C] Completed 4-scanner sequence in ${durationMs}ms`);

      return {
        success: m15UpStatus === "SUCCESS" || m15DownStatus === "SUCCESS" || h1UpStatus === "SUCCESS" || h1DownStatus === "SUCCESS",
        tradingDate,
        lastScannedAtIST: currentSnapshot.lastScannedAtIST,
        m15UpStatus,
        m15UpError: currentSnapshot.errors?.m15Up,
        scannerMeta,
        m15Up: mergedM15Up,
        m15Down: mergedM15Down,
        h1Up: mergedH1Up,
        h1Down: mergedH1Down,
      };
    },
    { allowDuplicateSlot: options.forceScan !== false }
  );

  if (!guarded.executed || !guarded.result) {
    const existing = loadCurrent3CSnapshot();
    return {
      success: true,
      tradingDate,
      lastScannedAtIST: existing?.lastScannedAtIST,
      m15UpStatus: existing?.status?.m15Up || "STALE",
      m15Up: existing?.tradingDate === tradingDate ? existing.m15Up : [],
      m15Down: existing?.tradingDate === tradingDate ? existing.m15Down : [],
      h1Up: existing?.tradingDate === tradingDate ? existing.h1Up : [],
      h1Down: existing?.tradingDate === tradingDate ? existing.h1Down : [],
      error: guarded.skippedReason,
    };
  }

  return guarded.result;
}
