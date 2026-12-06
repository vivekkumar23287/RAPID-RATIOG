import { formatISTDateAndTime } from "./trick2-15m-bullish";
import {
  getLatestRequiredTrick1Date,
  getLatestCompleted15mSlot,
  getLatestCompleted1hSlot,
  isTrick1DataFresh,
  isTrick2ScannerFresh,
  type CompletedSlotInfo,
} from "./smart-refresh-helpers";
export {
  getMostRecentTradingDate,
  getLatestRequiredTrick1Date,
  getLatestCompleted15mSlot,
  getLatestCompleted1hSlot,
  isTrick1DataFresh,
  isTrick2ScannerFresh,
} from "./smart-refresh-helpers";
import {
  getGapSignals,
  get3CGapSignals,
  getScannerStatusSummary,
  loadCurrent3CSnapshot,
  resetDaily3CSnapshotIfNeeded,
  save3CCurrentSnapshot,
  GapSignalRecord,
  ThreeCandleGapRecord,
  Trick2SnapshotData,
  Trick2ScannerMeta,
} from "./new-trick-db";
import {
  runFullChartinkScan,
  trick2Scanners,
  getChartinkSession,
  queryChartinkScreener,
  ChartinkRawItem,
} from "./chartink-scanner";
import { isSingleStockFuture, normalizeNseSymbol } from "./nse-futures-universe";
import { retryWithBackoff } from "./trick2-15m-bullish";
import { mergeAddOnlyCompanies } from "./daily-add-only";

export type RefreshScannerStatus = "cached" | "updated" | "failed" | "stale";

export interface SmartRefreshResponse {
  success: boolean;
  partialFailure: boolean;
  lastRefreshedAtIST: string;
  trick1: {
    status: RefreshScannerStatus;
    tradingDate: string;
    lastScannedAtIST?: string | null;
    gapUps: Array<{ company_name: string; nse_symbol: string }>;
    gapDowns: Array<{ company_name: string; nse_symbol: string }>;
    error?: string;
  };
  trick2: {
    tradingDate: string;
    lastScannedAtIST?: string | null;
    statuses: {
      m15Up: RefreshScannerStatus;
      m15Down: RefreshScannerStatus;
      h1Up: RefreshScannerStatus;
      h1Down: RefreshScannerStatus;
    };
    scannerMeta: {
      m15Up: Trick2ScannerMeta;
      m15Down: Trick2ScannerMeta;
      h1Up: Trick2ScannerMeta;
      h1Down: Trick2ScannerMeta;
    };
    m15Up: Array<{ company_name: string; nse_symbol: string }>;
    m15Down: Array<{ company_name: string; nse_symbol: string }>;
    h1Up: Array<{ company_name: string; nse_symbol: string }>;
    h1Down: Array<{ company_name: string; nse_symbol: string }>;
  };
}

let activeRefreshPromise: Promise<SmartRefreshResponse> | null = null;

/**
 * Execute Smart Refresh:
 * 1. Check Trick 1 freshness first -> reuse cache if fresh, else fetch Chartink & save.
 * 2. Check each of the 4 Trick 2 scanners independently -> reuse cache if current slot is already stored,
 *    else fetch only outdated scanners from Chartink and replace atomically.
 * Prevents duplicate concurrent refresh jobs via single-flight locking.
 */
export async function executeSmartRefresh(now: Date = new Date()): Promise<SmartRefreshResponse> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    const istNow = formatISTDateAndTime(now);
    const nowIST = `${istNow.timeStr} IST`;
    const requiredT1Date = getLatestRequiredTrick1Date(now);
    const slot15m = getLatestCompleted15mSlot(now);
    const slot1h = getLatestCompleted1hSlot(now);

    // ── STEP 1: CHECK TRICK 1 FIRST ──────────────────────────────────────────
    const [existingT1, statusSummary] = await Promise.all([
      getGapSignals({ date: requiredT1Date }),
      getScannerStatusSummary(),
    ]);

    const t1LogMatchesDate = statusSummary.latestTradingDate === requiredT1Date;
    const t1Fresh = isTrick1DataFresh({
      requiredDate: requiredT1Date,
      storedDate: existingT1.date,
      lastScanStatus: t1LogMatchesDate ? statusSummary.lastScanStatus : undefined,
      gapUpsCount: existingT1.gapUps.length,
      gapDownsCount: existingT1.gapDowns.length,
      isPending: existingT1.isPending,
    });

    let t1Status: RefreshScannerStatus = "cached";
    let t1GapUps: GapSignalRecord[] = existingT1.gapUps;
    let t1GapDowns: GapSignalRecord[] = existingT1.gapDowns;
    let t1Error: string | undefined;
    let t1ScannedAt: string | null | undefined = statusSummary.lastScanTime || null;

    if (!t1Fresh) {
      const t1Outcome = await runFullChartinkScan({
        targetDate: requiredT1Date,
        forceScan: true,
      });

      if (t1Outcome.success && t1Outcome.status === "SUCCESS") {
        t1Status = "updated";
        t1GapUps = t1Outcome.gapUps;
        t1GapDowns = t1Outcome.gapDowns;
        t1ScannedAt = nowIST;
      } else {
        t1Error = t1Outcome.error || "Trick 1 Chartink scan failed";
        if (existingT1.gapUps.length > 0 || existingT1.gapDowns.length > 0) {
          t1Status = "stale";
        } else {
          t1Status = "failed";
        }
      }
    }

    // ── STEP 2: CHECK & REFRESH TRICK 2 (DAILY ADD-ONLY + 9:15 AM RESET) ──
    resetDaily3CSnapshotIfNeeded(now);
    const t2TargetDate = slot15m.tradingDate;
    const prevSnapshotRaw = loadCurrent3CSnapshot();
    const prevSnapshot =
      prevSnapshotRaw && prevSnapshotRaw.tradingDate === t2TargetDate ? prevSnapshotRaw : null;

    const existingT2 = prevSnapshot
      ? {
          m15Up: prevSnapshot.m15Up || [],
          m15Down: prevSnapshot.m15Down || [],
          h1Up: prevSnapshot.h1Up || [],
          h1Down: prevSnapshot.h1Down || [],
          scannerMeta: prevSnapshot.scannerMeta,
        }
      : await get3CGapSignals({ date: t2TargetDate });

    const needM15Up = !isTrick2ScannerFresh(existingT2.scannerMeta?.m15Up, slot15m.slotKey);
    const needM15Down = !isTrick2ScannerFresh(existingT2.scannerMeta?.m15Down, slot15m.slotKey);
    const needH1Up = !isTrick2ScannerFresh(existingT2.scannerMeta?.h1Up, slot1h.slotKey);
    const needH1Down = !isTrick2ScannerFresh(existingT2.scannerMeta?.h1Down, slot1h.slotKey);

    let session: { csrfToken: string; cookies: string } | null = null;
    if (needM15Up || needM15Down || needH1Up || needH1Down) {
      session = await getChartinkSession();
      if (!session) session = await getChartinkSession(true);
    }

    const runSingleT2 = async (
      clause: string,
      dir: "BULLISH" | "BEARISH",
      tf: "15m" | "1h",
      candleLabel: string
    ): Promise<{ ok: boolean; items: ThreeCandleGapRecord[]; error?: string }> => {
      try {
        const res = await retryWithBackoff(
          async (attempt) => {
            if (attempt > 1 || !session) {
              session = await getChartinkSession(true);
            }
            const r = await queryChartinkScreener(clause, session);
            if (!r.success) {
              if (r.httpStatus === 419 || r.httpStatus === 403) {
                session = await getChartinkSession(true);
              }
              throw new Error(r.error || "Chartink query failed");
            }
            return r;
          },
          { maxAttempts: 3, baseDelayMs: 300 }
        );

        const rawSyms = (res.data || []).map((d) => normalizeNseSymbol(d.nsecode || d.name || "")).filter(Boolean);
        console.log(
          `[TRICK2-SMART-REFRESH] ${dir} ${tf} | ${nowIST} | Clause: ${clause} | RawCount: ${res.data?.length || 0} | Symbols: ${rawSyms.join(", ")}`
        );
        const seen = new Set<string>();
        const records: ThreeCandleGapRecord[] = [];
        for (const item of res.data as ChartinkRawItem[]) {
          const sym = normalizeNseSymbol(item.nsecode || item.name || "");
          if (!sym || !isSingleStockFuture(sym) || seen.has(sym)) continue;
          seen.add(sym);
          records.push({
            company_name: (item.name || sym).trim(),
            nse_symbol: sym,
            direction: dir,
            timeframe: tf,
            candle3_close_time: candleLabel,
            added_at: nowIST,
            trading_date: t2TargetDate,
            status: "CONFIRMED",
            data_source: "Chartink Futures",
            price: item.close ? Number(item.close) : null,
            change_percent: item.per_chg ? Number(item.per_chg) : null,
            is_new: true,
          });
        }
        return { ok: true, items: records };
      } catch (err: any) {
        return { ok: false, items: [], error: err?.message || "Chartink request failed" };
      }
    };

    const statuses = {
      m15Up: "cached" as RefreshScannerStatus,
      m15Down: "cached" as RefreshScannerStatus,
      h1Up: "cached" as RefreshScannerStatus,
      h1Down: "cached" as RefreshScannerStatus,
    };

    let m15Up = existingT2.m15Up;
    let m15Down = existingT2.m15Down;
    let h1Up = existingT2.h1Up;
    let h1Down = existingT2.h1Down;

    const scannerMeta: {
      m15Up: Trick2ScannerMeta;
      m15Down: Trick2ScannerMeta;
      h1Up: Trick2ScannerMeta;
      h1Down: Trick2ScannerMeta;
    } = {
      m15Up: existingT2.scannerMeta?.m15Up || { status: "PENDING" },
      m15Down: existingT2.scannerMeta?.m15Down || { status: "PENDING" },
      h1Up: existingT2.scannerMeta?.h1Up || { status: "PENDING" },
      h1Down: existingT2.scannerMeta?.h1Down || { status: "PENDING" },
    };

    const processT2 = async (
      key: "m15Up" | "m15Down" | "h1Up" | "h1Down",
      needed: boolean,
      clause: string,
      dir: "BULLISH" | "BEARISH",
      tf: "15m" | "1h",
      slot: CompletedSlotInfo,
      currentList: ThreeCandleGapRecord[]
    ): Promise<ThreeCandleGapRecord[]> => {
      if (!needed) {
        statuses[key] = "cached";
        return currentList;
      }
      const res = await runSingleT2(clause, dir, tf, slot.candleLabel);
      if (res.ok) {
        statuses[key] = "updated";
        scannerMeta[key] = {
          status: "SUCCESS",
          lastScannedAtIST: nowIST,
          latestCandleTime: slot.candleLabel,
          candleSlotKey: slot.slotKey,
        };
        // Daily Add-Only: keep all previously detected companies for today and append only new ones
        return mergeAddOnlyCompanies(currentList, res.items, t2TargetDate);
      } else {
        const hasPrev = currentList.length > 0;
        statuses[key] = hasPrev ? "stale" : "failed";
        scannerMeta[key] = {
          status: hasPrev ? "STALE" : "FAILED",
          lastScannedAtIST: scannerMeta[key]?.lastScannedAtIST,
          latestCandleTime: scannerMeta[key]?.latestCandleTime,
          candleSlotKey: scannerMeta[key]?.candleSlotKey,
          error: res.error,
        };
        return currentList;
      }
    };

    // Execute only outdated scanners sequentially with small delay to respect Chartink rate limits
    m15Up = await processT2("m15Up", needM15Up, trick2Scanners.bullish15m.clause, "BULLISH", "15m", slot15m, m15Up);
    if (needM15Up && (needM15Down || needH1Up || needH1Down)) await new Promise((r) => setTimeout(r, 200));
    m15Down = await processT2("m15Down", needM15Down, trick2Scanners.bearish15m.clause, "BEARISH", "15m", slot15m, m15Down);
    if (needM15Down && (needH1Up || needH1Down)) await new Promise((r) => setTimeout(r, 200));
    h1Up = await processT2("h1Up", needH1Up, trick2Scanners.bullish1h.clause, "BULLISH", "1h", slot1h, h1Up);
    if (needH1Up && needH1Down) await new Promise((r) => setTimeout(r, 200));
    h1Down = await processT2("h1Down", needH1Down, trick2Scanners.bearish1h.clause, "BEARISH", "1h", slot1h, h1Down);

    // Persist snapshot if any Trick 2 scanner was updated
    if (
      statuses.m15Up === "updated" ||
      statuses.m15Down === "updated" ||
      statuses.h1Up === "updated" ||
      statuses.h1Down === "updated"
    ) {
      const toSnapStatus = (s: RefreshScannerStatus): "SUCCESS" | "STALE" | "FAILED" =>
        s === "cached" || s === "updated" ? "SUCCESS" : s === "stale" ? "STALE" : "FAILED";

      const updatedSnapshot: Trick2SnapshotData = {
        tradingDate: t2TargetDate,
        updatedAt: now.toISOString(),
        lastScannedAtIST: nowIST,
        m15Up,
        m15Down,
        h1Up,
        h1Down,
        status: {
          m15Up: toSnapStatus(statuses.m15Up),
          m15Down: toSnapStatus(statuses.m15Down),
          h1Up: toSnapStatus(statuses.h1Up),
          h1Down: toSnapStatus(statuses.h1Down),
        },
        scannerMeta,
        errors: {
          m15Up: scannerMeta.m15Up.error,
          m15Down: scannerMeta.m15Down.error,
          h1Up: scannerMeta.h1Up.error,
          h1Down: scannerMeta.h1Down.error,
        },
      };
      await save3CCurrentSnapshot(updatedSnapshot);
    }

    const allStatuses: RefreshScannerStatus[] = [
      t1Status,
      statuses.m15Up,
      statuses.m15Down,
      statuses.h1Up,
      statuses.h1Down,
    ];
    const hasFailure = allStatuses.some((s) => s === "failed" || s === "stale");

    return {
      success: !allStatuses.every((s) => s === "failed"),
      partialFailure: hasFailure,
      lastRefreshedAtIST: nowIST,
      trick1: {
        status: t1Status,
        tradingDate: requiredT1Date,
        lastScannedAtIST: t1ScannedAt,
        gapUps: t1GapUps.map((s) => ({ company_name: s.company_name, nse_symbol: s.nse_symbol })),
        gapDowns: t1GapDowns.map((s) => ({ company_name: s.company_name, nse_symbol: s.nse_symbol })),
        error: t1Error,
      },
      trick2: {
        tradingDate: t2TargetDate,
        lastScannedAtIST: scannerMeta.m15Up.lastScannedAtIST || nowIST,
        statuses,
        scannerMeta,
        m15Up: m15Up.map((s) => ({ company_name: s.company_name, nse_symbol: s.nse_symbol })),
        m15Down: m15Down.map((s) => ({ company_name: s.company_name, nse_symbol: s.nse_symbol })),
        h1Up: h1Up.map((s) => ({ company_name: s.company_name, nse_symbol: s.nse_symbol })),
        h1Down: h1Down.map((s) => ({ company_name: s.company_name, nse_symbol: s.nse_symbol })),
      },
    };
  })();

  try {
    return await activeRefreshPromise;
  } finally {
    activeRefreshPromise = null;
  }
}
