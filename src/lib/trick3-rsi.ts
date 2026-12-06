import fs from "fs";
import path from "path";
import { sql } from "./db";
import {
  getChartinkSession,
  queryChartinkScreener,
  type ChartinkRawItem,
} from "./chartink-scanner";
import { isSingleStockFuture, normalizeNseSymbol } from "./nse-futures-universe";
import { retryWithBackoff, formatISTDateAndTime } from "./trick2-15m-bullish";
import { getMostRecentTradingDate } from "./smart-refresh-helpers";
import {
  saveScannerHistoryRecords,
  formatISTTime12h,
  type ScannerHistoryInput,
} from "./scanner-history";
import { recordScannerExecution } from "./scanner-monitor";
import {
  TRICK3_SCANNERS,
  isWithinNSETradingHours,
  type Trick3CompanyItem,
  type Trick3ScannerMeta,
  type Trick3TimeframeId,
} from "./trick3-rsi-helpers";

export {
  TRICK3_SCANNERS,
  buildTrick3TimeframeCounts,
  prioritizeTrick3CommonStocks,
  isWithinNSETradingHours,
  type Trick3CompanyItem,
  type Trick3PrioritizedItem,
  type Trick3ScannerMeta,
  type Trick3TimeframeId,
} from "./trick3-rsi-helpers";

export interface Trick3SnapshotData {
  tradingDate: string;
  updatedAt: string;
  lastScannedAtIST?: string;
  rsi5m: Trick3CompanyItem[];
  rsi15m: Trick3CompanyItem[];
  rsi30m: Trick3CompanyItem[];
  rsi1h: Trick3CompanyItem[];
  scannerMeta: Record<Trick3TimeframeId, Trick3ScannerMeta>;
}

const LOCAL_TRICK3_FILE = path.resolve(process.cwd(), "data", "new_trick_3_rsi_current.json");
let trick3DbInitialized = false;
let activeTrick3ScanPromise: Promise<Trick3SnapshotData> | null = null;

async function initTrick3DB(): Promise<void> {
  if (trick3DbInitialized) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS trick3_rsi_current (
        id SERIAL PRIMARY KEY,
        scanner_id VARCHAR(20) NOT NULL,
        company_name TEXT NOT NULL,
        nse_symbol TEXT NOT NULL,
        timeframe VARCHAR(10) NOT NULL,
        trading_date VARCHAR(20) NOT NULL,
        rsi_value DECIMAL,
        scanned_at_ist VARCHAR(30),
        status VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(scanner_id, nse_symbol, trading_date)
      );
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_trick3_rsi_cur_date
      ON trick3_rsi_current(trading_date, scanner_id);
    `;
    trick3DbInitialized = true;
  } catch (err: any) {
    console.warn("[TRICK3-DB] Table init warning:", err?.message);
  }
}

function loadLocalTrick3Snapshot(): Trick3SnapshotData | null {
  try {
    if (fs.existsSync(LOCAL_TRICK3_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_TRICK3_FILE, "utf8"));
      if (parsed && parsed.tradingDate) return parsed as Trick3SnapshotData;
    }
  } catch {}
  return null;
}

function saveLocalTrick3Snapshot(snapshot: Trick3SnapshotData): void {
  try {
    const dir = path.dirname(LOCAL_TRICK3_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_TRICK3_FILE, JSON.stringify(snapshot, null, 2), "utf8");
  } catch (err: any) {
    console.warn("[TRICK3-LOCAL] Write warning:", err?.message);
  }
}

export async function loadTrick3Snapshot(now: Date = new Date()): Promise<Trick3SnapshotData> {
  const targetDate = getMostRecentTradingDate(now);
  const local = loadLocalTrick3Snapshot();
  if (local && local.tradingDate === targetDate) {
    return local;
  }

  const emptyMeta: Record<Trick3TimeframeId, Trick3ScannerMeta> = {
    rsi5m: { status: "PENDING" },
    rsi15m: { status: "PENDING" },
    rsi30m: { status: "PENDING" },
    rsi1h: { status: "PENDING" },
  };

  try {
    await initTrick3DB();
    const rows = await sql`
      SELECT scanner_id, company_name, nse_symbol, rsi_value, scanned_at_ist, updated_at
      FROM trick3_rsi_current
      WHERE trading_date = ${targetDate}
      ORDER BY nse_symbol ASC;
    `;
    if (rows && rows.length > 0) {
      const grouped: Record<Trick3TimeframeId, Trick3CompanyItem[]> = {
        rsi5m: [],
        rsi15m: [],
        rsi30m: [],
        rsi1h: [],
      };
      let lastScannedAtIST: string | undefined;
      let latestUpdatedAtMs = 0;
      for (const r of rows as any[]) {
        const sid = r.scanner_id as Trick3TimeframeId;
        if (grouped[sid]) {
          grouped[sid].push({
            company_name: r.company_name,
            nse_symbol: r.nse_symbol,
            rsi_value: r.rsi_value != null ? Number(r.rsi_value) : null,
          });
          if (r.scanned_at_ist) {
            lastScannedAtIST = r.scanned_at_ist;
            emptyMeta[sid] = { status: "SUCCESS", lastScannedAtIST: r.scanned_at_ist };
          }
          if (r.updated_at) {
            const ms = new Date(r.updated_at).getTime();
            if (Number.isFinite(ms) && ms > latestUpdatedAtMs) latestUpdatedAtMs = ms;
          }
        }
      }
      return {
        tradingDate: targetDate,
        updatedAt: latestUpdatedAtMs > 0 ? new Date(latestUpdatedAtMs).toISOString() : new Date(0).toISOString(),
        lastScannedAtIST,
        ...grouped,
        scannerMeta: emptyMeta,
      };
    }
  } catch (err: any) {
    console.warn("[TRICK3-DB] Read warning:", err?.message);
  }

  return {
    tradingDate: targetDate,
    updatedAt: new Date().toISOString(),
    rsi5m: [],
    rsi15m: [],
    rsi30m: [],
    rsi1h: [],
    scannerMeta: emptyMeta,
  };
}

/**
 * Execute all four Trick 3 Chartink RSI(23) > 60 scanners (5m, 15m, 30m, 1h).
 * - Uses latest-snapshot replacement per timeframe on success.
 * - Preserves previous successful snapshot + marks STALE on Chartink failure.
 * - Persists all detections into `scanner_detection_history`.
 */
export async function runTrick3RsiScan(options?: {
  forceScan?: boolean;
  now?: Date;
}): Promise<Trick3SnapshotData> {
  if (activeTrick3ScanPromise) {
    return activeTrick3ScanPromise;
  }

  activeTrick3ScanPromise = (async () => {
    const now = options?.now || new Date();
    const targetDate = getMostRecentTradingDate(now);
    const istFmt = formatISTDateAndTime(now);
    const nowIST = `${istFmt.timeStr} IST`;
    const firstDetectedIST = formatISTTime12h(now);

    const prev = await loadTrick3Snapshot(now);
    const nextData: Record<Trick3TimeframeId, Trick3CompanyItem[]> = {
      rsi5m: prev.rsi5m || [],
      rsi15m: prev.rsi15m || [],
      rsi30m: prev.rsi30m || [],
      rsi1h: prev.rsi1h || [],
    };
    const nextMeta: Record<Trick3TimeframeId, Trick3ScannerMeta> = {
      rsi5m: { ...prev.scannerMeta.rsi5m },
      rsi15m: { ...prev.scannerMeta.rsi15m },
      rsi30m: { ...prev.scannerMeta.rsi30m },
      rsi1h: { ...prev.scannerMeta.rsi1h },
    };

    // If not forced and last scan was within 4.5 minutes on same trading date, return cached
    if (!options?.forceScan && prev.tradingDate === targetDate && prev.updatedAt) {
      const ageMs = now.getTime() - new Date(prev.updatedAt).getTime();
      const hasAnySuccess = Object.values(prev.scannerMeta).some((m) => m.status === "SUCCESS");
      if (hasAnySuccess && ageMs < 4.5 * 60 * 1000 && !isWithinNSETradingHours(now)) {
        return prev;
      }
      if (hasAnySuccess && ageMs < 4.5 * 60 * 1000) {
        return prev;
      }
    }

    let session = await getChartinkSession();
    if (!session) session = await getChartinkSession(true);

    const historyInputs: ScannerHistoryInput[] = [];

    for (let i = 0; i < TRICK3_SCANNERS.length; i++) {
      const sc = TRICK3_SCANNERS[i];
      try {
        const res = await retryWithBackoff(
          async (attempt) => {
            if (attempt > 1 || !session) {
              session = await getChartinkSession(true);
            }
            const r = await queryChartinkScreener(sc.clause, session);
            if (!r.success) {
              if (r.httpStatus === 419 || r.httpStatus === 403) {
                session = await getChartinkSession(true);
              }
              throw new Error(r.error || `Chartink ${sc.timeframe} RSI scan failed`);
            }
            return r;
          },
          { maxAttempts: 3, baseDelayMs: 300 }
        );

        const seen = new Set<string>();
        const items: Trick3CompanyItem[] = [];
        for (const raw of res.data as ChartinkRawItem[]) {
          const sym = normalizeNseSymbol(raw.nsecode || raw.name || "");
          if (!sym || !isSingleStockFuture(sym) || seen.has(sym)) continue;
          seen.add(sym);
          const companyName = (raw.name || sym).trim();
          items.push({
            company_name: companyName,
            nse_symbol: sym,
            rsi_value: null,
          });
          historyInputs.push({
            tradingDate: targetDate,
            companyName,
            nseSymbol: sym,
            trickNumber: 3,
            scannerCategory: sc.historyCategory,
            timeframe: sc.timeframe,
            rsiValue: null,
            firstDetectedIST,
            lastScannedIST: firstDetectedIST,
          });
        }

        // Latest-snapshot replacement for this timeframe
        nextData[sc.id] = items;
        nextMeta[sc.id] = {
          status: "SUCCESS",
          lastScannedAtIST: nowIST,
        };

        // Atomically replace this timeframe's live rows in DB
        try {
          await initTrick3DB();
          await sql`
            DELETE FROM trick3_rsi_current
            WHERE trading_date = ${targetDate} AND scanner_id = ${sc.id};
          `;
          for (const item of items) {
            await sql`
              INSERT INTO trick3_rsi_current (
                scanner_id, company_name, nse_symbol, timeframe,
                trading_date, rsi_value, scanned_at_ist, status
              ) VALUES (
                ${sc.id}, ${item.company_name}, ${item.nse_symbol}, ${sc.timeframe},
                ${targetDate}, ${item.rsi_value ?? null}, ${nowIST}, 'SUCCESS'
              )
              ON CONFLICT (scanner_id, nse_symbol, trading_date)
              DO NOTHING;
            `;
          }
        } catch (dbErr: any) {
          console.warn(`[TRICK3-DB] Save ${sc.id} warning:`, dbErr?.message);
        }

        await recordScannerExecution({
          trickNumber: 3,
          scannerCategory: sc.historyCategory,
          scheduledTimeIST: nowIST,
          actualTimeIST: nowIST,
          status: "SUCCESS",
          rawCount: items.length,
          newRecordsSaved: items.length,
          clause: sc.clause,
          errorDetails: null,
        });
      } catch (err: any) {
        // Preserve previous successful snapshot and mark STALE (or FAILED if empty)
        const hasPrev = nextData[sc.id].length > 0;
        const failStatus = hasPrev ? "STALE" : "FAILED";
        nextMeta[sc.id] = {
          status: failStatus,
          lastScannedAtIST: prev.scannerMeta[sc.id]?.lastScannedAtIST,
          error: err?.message || "Chartink request failed",
        };
        await recordScannerExecution({
          trickNumber: 3,
          scannerCategory: sc.historyCategory,
          scheduledTimeIST: nowIST,
          actualTimeIST: nowIST,
          status: failStatus,
          rawCount: 0,
          newRecordsSaved: 0,
          clause: sc.clause,
          errorDetails: err?.message || "Chartink request failed",
        });
      }

      if (i < TRICK3_SCANNERS.length - 1) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    const anySucceeded = Object.values(nextMeta).some((m) => m.status === "SUCCESS");
    const snapshot: Trick3SnapshotData = {
      tradingDate: targetDate,
      updatedAt: now.toISOString(),
      lastScannedAtIST: anySucceeded ? nowIST : prev.lastScannedAtIST,
      ...nextData,
      scannerMeta: nextMeta,
    };

    saveLocalTrick3Snapshot(snapshot);
    if (historyInputs.length > 0) {
      await saveScannerHistoryRecords(historyInputs);
    }

    return snapshot;
  })();

  try {
    return await activeTrick3ScanPromise;
  } finally {
    activeTrick3ScanPromise = null;
  }
}
