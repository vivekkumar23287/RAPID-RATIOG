import fs from "fs";
import path from "path";
import { sql } from "./db";
import { getISTMarketTime } from "./nse-calendar";
import {
  formatISTTime12h,
  initScannerHistoryTable,
  queryScannerHistory,
  saveScannerHistoryRecords,
  type ScannerCategory,
  type ScannerHistoryInput,
} from "./scanner-history";
import { getGapSignals, get3CGapSignals } from "./new-trick-db";
import { loadTrick3Snapshot } from "./trick3-rsi";
import { getTargetBackupTradingDate } from "./daily-backup-helpers";

export { getTargetBackupTradingDate } from "./daily-backup-helpers";

export interface DailyBackupRecord {
  trading_date: string;
  status: "FINALIZED" | "INCOMPLETE" | "FAILED";
  counts: Record<ScannerCategory, number>;
  total_count: number;
  finalized_at: string | null;
  finalized_at_ist: string | null;
  error_message?: string | null;
}

const LOCAL_BACKUPS_FILE = path.resolve(process.cwd(), "data", "scanner_daily_backups.json");
let backupTableInitialized = false;
const activeBackupPromises = new Map<string, Promise<DailyBackupRecord>>();

async function initDailyBackupTable(): Promise<void> {
  if (backupTableInitialized) return;
  try {
    await initScannerHistoryTable();
    await sql`
      CREATE TABLE IF NOT EXISTS scanner_daily_backups (
        trading_date VARCHAR(20) PRIMARY KEY,
        status VARCHAR(20) NOT NULL,
        trick1_gap_up_count INTEGER NOT NULL DEFAULT 0,
        trick1_gap_down_count INTEGER NOT NULL DEFAULT 0,
        trick2_15m_bullish_count INTEGER NOT NULL DEFAULT 0,
        trick2_15m_bearish_count INTEGER NOT NULL DEFAULT 0,
        trick2_1h_bullish_count INTEGER NOT NULL DEFAULT 0,
        trick2_1h_bearish_count INTEGER NOT NULL DEFAULT 0,
        trick3_5m_rsi_count INTEGER NOT NULL DEFAULT 0,
        trick3_15m_rsi_count INTEGER NOT NULL DEFAULT 0,
        trick3_30m_rsi_count INTEGER NOT NULL DEFAULT 0,
        trick3_1h_rsi_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0,
        finalized_at TIMESTAMP WITH TIME ZONE,
        finalized_at_ist VARCHAR(40),
        error_message TEXT,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    backupTableInitialized = true;
  } catch (err: any) {
    console.warn("[DAILY-BACKUP] Table init warning:", err?.message);
  }
}

function loadLocalBackups(): Record<string, DailyBackupRecord> {
  try {
    if (fs.existsSync(LOCAL_BACKUPS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_BACKUPS_FILE, "utf8"));
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {}
  return {};
}

function saveLocalBackup(record: DailyBackupRecord): void {
  try {
    const dir = path.dirname(LOCAL_BACKUPS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const existing = loadLocalBackups();
    existing[record.trading_date] = record;
    fs.writeFileSync(LOCAL_BACKUPS_FILE, JSON.stringify(existing, null, 2), "utf8");
  } catch (err: any) {
    console.warn("[DAILY-BACKUP] Local backup write warning:", err?.message);
  }
}

export async function getDailyBackupStatus(tradingDate: string): Promise<DailyBackupRecord | null> {
  try {
    await initDailyBackupTable();
    const rows = await sql`
      SELECT * FROM scanner_daily_backups WHERE trading_date = ${tradingDate} LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      const r = rows[0] as any;
      return {
        trading_date: r.trading_date,
        status: r.status,
        counts: {
          GAP_UP: Number(r.trick1_gap_up_count || 0),
          GAP_DOWN: Number(r.trick1_gap_down_count || 0),
          "15M_BULLISH": Number(r.trick2_15m_bullish_count || 0),
          "15M_BEARISH": Number(r.trick2_15m_bearish_count || 0),
          "1H_BULLISH": Number(r.trick2_1h_bullish_count || 0),
          "1H_BEARISH": Number(r.trick2_1h_bearish_count || 0),
          "5M_RSI_60": Number(r.trick3_5m_rsi_count || 0),
          "15M_RSI_60": Number(r.trick3_15m_rsi_count || 0),
          "30M_RSI_60": Number(r.trick3_30m_rsi_count || 0),
          "1H_RSI_60": Number(r.trick3_1h_rsi_count || 0),
        },
        total_count: Number(r.total_count || 0),
        finalized_at: r.finalized_at ? new Date(r.finalized_at).toISOString() : null,
        finalized_at_ist: r.finalized_at_ist || null,
        error_message: r.error_message || null,
      };
    }
  } catch (err: any) {
    console.warn("[DAILY-BACKUP] Status query warning:", err?.message);
  }

  const local = loadLocalBackups();
  return local[tradingDate] || null;
}

/**
 * Finalize & verify all collected intraday Trick 1, Trick 2, and Trick 3 records
 * for `tradingDate` at 4:00 PM IST (or during missed-job recovery).
 * - Preserves ALL intraday Trick 1, Trick 2, and Trick 3 detections already collected.
 * - Never overwrites full day's history with a single scan.
 * - Stamps `daily_snapshot_finalized_at` on `scanner_detection_history`.
 * - Uses single-flight concurrency lock + atomic DB upserts.
 */
export async function runDaily4PMBackup(options?: {
  tradingDate?: string;
  force?: boolean;
  now?: Date;
}): Promise<DailyBackupRecord> {
  const now = options?.now || new Date();
  const tradingDate = options?.tradingDate || getISTMarketTime(now).dateStr;

  const inFlight = activeBackupPromises.get(tradingDate);
  if (inFlight) return inFlight;

  const job = (async (): Promise<DailyBackupRecord> => {
    const emptyCounts: Record<ScannerCategory, number> = {
      GAP_UP: 0,
      GAP_DOWN: 0,
      "15M_BULLISH": 0,
      "15M_BEARISH": 0,
      "1H_BULLISH": 0,
      "1H_BEARISH": 0,
      "5M_RSI_60": 0,
      "15M_RSI_60": 0,
      "30M_RSI_60": 0,
      "1H_RSI_60": 0,
    };

    try {
      await initDailyBackupTable();

      if (!options?.force) {
        const existing = await getDailyBackupStatus(tradingDate);
        if (existing && existing.status === "FINALIZED") {
          return existing;
        }
      }

      const nowIST = `${formatISTTime12h(now)} IST`;
      const toSync: ScannerHistoryInput[] = [];

      // 1. Collect Trick 1 records for tradingDate
      const t1 = await getGapSignals({ date: tradingDate });
      for (const s of t1.gapUps || []) {
        toSync.push({
          tradingDate,
          companyName: s.company_name,
          nseSymbol: s.nse_symbol,
          trickNumber: 1,
          scannerCategory: "GAP_UP",
          timeframe: "15m",
          firstDetectedIST: s.scan_time || nowIST,
          lastScannedIST: nowIST,
        });
      }
      for (const s of t1.gapDowns || []) {
        toSync.push({
          tradingDate,
          companyName: s.company_name,
          nseSymbol: s.nse_symbol,
          trickNumber: 1,
          scannerCategory: "GAP_DOWN",
          timeframe: "15m",
          firstDetectedIST: s.scan_time || nowIST,
          lastScannedIST: nowIST,
        });
      }

      // 2. Collect Trick 2 daily add-only records for tradingDate
      const t2 = await get3CGapSignals({ date: tradingDate });
      const t2Sets: Array<{ list: any[]; cat: ScannerCategory; tf: "15m" | "1h" }> = [
        { list: t2.m15Up || [], cat: "15M_BULLISH", tf: "15m" },
        { list: t2.m15Down || [], cat: "15M_BEARISH", tf: "15m" },
        { list: t2.h1Up || [], cat: "1H_BULLISH", tf: "1h" },
        { list: t2.h1Down || [], cat: "1H_BEARISH", tf: "1h" },
      ];
      for (const s of t2Sets) {
        for (const item of s.list) {
          toSync.push({
            tradingDate,
            companyName: item.company_name,
            nseSymbol: item.nse_symbol,
            trickNumber: 2,
            scannerCategory: s.cat,
            timeframe: s.tf,
            firstDetectedIST: item.added_at || nowIST,
            lastScannedIST: nowIST,
          });
        }
      }

      // 3. Collect Trick 3 latest live snapshot (intraday detections are ALREADY in scanner_detection_history!)
      const t3 = await loadTrick3Snapshot(now);
      if (t3.tradingDate === tradingDate) {
        const t3Sets: Array<{ list: any[]; cat: ScannerCategory; tf: "5m" | "15m" | "30m" | "1h" }> = [
          { list: t3.rsi5m || [], cat: "5M_RSI_60", tf: "5m" },
          { list: t3.rsi15m || [], cat: "15M_RSI_60", tf: "15m" },
          { list: t3.rsi30m || [], cat: "30M_RSI_60", tf: "30m" },
          { list: t3.rsi1h || [], cat: "1H_RSI_60", tf: "1h" },
        ];
        for (const s of t3Sets) {
          for (const item of s.list) {
            toSync.push({
              tradingDate,
              companyName: item.company_name,
              nseSymbol: item.nse_symbol,
              trickNumber: 3,
              scannerCategory: s.cat,
              timeframe: s.tf,
              rsiValue: item.rsi_value ?? null,
              firstDetectedIST: t3.lastScannedAtIST || nowIST,
              lastScannedIST: nowIST,
            });
          }
        }
      }

      // Sync any unpersisted records atomically (never overwrites first_detected_at)
      if (toSync.length > 0) {
        await saveScannerHistoryRecords(toSync);
      }

      // Stamp daily_snapshot_finalized_at on all historical rows for this tradingDate
      await sql`
        UPDATE scanner_detection_history
        SET daily_snapshot_finalized_at = CURRENT_TIMESTAMP
        WHERE trading_date = ${tradingDate};
      `;

      // Read back verified counts across all 10 categories from historical storage
      const verified = await queryScannerHistory({ fromDate: tradingDate, toDate: tradingDate });
      const counts: Record<ScannerCategory, number> = {
        GAP_UP: verified.byCategory.GAP_UP.length,
        GAP_DOWN: verified.byCategory.GAP_DOWN.length,
        "15M_BULLISH": verified.byCategory["15M_BULLISH"].length,
        "15M_BEARISH": verified.byCategory["15M_BEARISH"].length,
        "1H_BULLISH": verified.byCategory["1H_BULLISH"].length,
        "1H_BEARISH": verified.byCategory["1H_BEARISH"].length,
        "5M_RSI_60": verified.byCategory["5M_RSI_60"].length,
        "15M_RSI_60": verified.byCategory["15M_RSI_60"].length,
        "30M_RSI_60": verified.byCategory["30M_RSI_60"].length,
        "1H_RSI_60": verified.byCategory["1H_RSI_60"].length,
      };
      const totalCount = verified.rows.length;
      const finalizedAtIso = now.toISOString();

      await sql`
        INSERT INTO scanner_daily_backups (
          trading_date, status,
          trick1_gap_up_count, trick1_gap_down_count,
          trick2_15m_bullish_count, trick2_15m_bearish_count,
          trick2_1h_bullish_count, trick2_1h_bearish_count,
          trick3_5m_rsi_count, trick3_15m_rsi_count,
          trick3_30m_rsi_count, trick3_1h_rsi_count,
          total_count, finalized_at, finalized_at_ist, error_message, updated_at
        ) VALUES (
          ${tradingDate}, 'FINALIZED',
          ${counts.GAP_UP}, ${counts.GAP_DOWN},
          ${counts["15M_BULLISH"]}, ${counts["15M_BEARISH"]},
          ${counts["1H_BULLISH"]}, ${counts["1H_BEARISH"]},
          ${counts["5M_RSI_60"]}, ${counts["15M_RSI_60"]},
          ${counts["30M_RSI_60"]}, ${counts["1H_RSI_60"]},
          ${totalCount}, CURRENT_TIMESTAMP, ${nowIST}, ${null}, CURRENT_TIMESTAMP
        )
        ON CONFLICT (trading_date)
        DO UPDATE SET
          status = 'FINALIZED',
          trick1_gap_up_count = EXCLUDED.trick1_gap_up_count,
          trick1_gap_down_count = EXCLUDED.trick1_gap_down_count,
          trick2_15m_bullish_count = EXCLUDED.trick2_15m_bullish_count,
          trick2_15m_bearish_count = EXCLUDED.trick2_15m_bearish_count,
          trick2_1h_bullish_count = EXCLUDED.trick2_1h_bullish_count,
          trick2_1h_bearish_count = EXCLUDED.trick2_1h_bearish_count,
          trick3_5m_rsi_count = EXCLUDED.trick3_5m_rsi_count,
          trick3_15m_rsi_count = EXCLUDED.trick3_15m_rsi_count,
          trick3_30m_rsi_count = EXCLUDED.trick3_30m_rsi_count,
          trick3_1h_rsi_count = EXCLUDED.trick3_1h_rsi_count,
          total_count = EXCLUDED.total_count,
          finalized_at = CURRENT_TIMESTAMP,
          finalized_at_ist = EXCLUDED.finalized_at_ist,
          error_message = NULL,
          updated_at = CURRENT_TIMESTAMP;
      `;

      const result: DailyBackupRecord = {
        trading_date: tradingDate,
        status: "FINALIZED",
        counts,
        total_count: totalCount,
        finalized_at: finalizedAtIso,
        finalized_at_ist: nowIST,
        error_message: null,
      };
      saveLocalBackup(result);
      console.log(`[DAILY-BACKUP] Finalized ${tradingDate} (${totalCount} total records across 10 scanners) at ${nowIST}`);
      return result;
    } catch (err: any) {
      const msg = err?.message || "Daily 4 PM backup failed";
      console.error(`[DAILY-BACKUP] ERROR finalizing ${tradingDate}:`, msg);
      const failedRecord: DailyBackupRecord = {
        trading_date: tradingDate,
        status: "FAILED",
        counts: emptyCounts,
        total_count: 0,
        finalized_at: null,
        finalized_at_ist: null,
        error_message: msg,
      };
      try {
        await sql`
          INSERT INTO scanner_daily_backups (trading_date, status, error_message, updated_at)
          VALUES (${tradingDate}, 'FAILED', ${msg}, CURRENT_TIMESTAMP)
          ON CONFLICT (trading_date)
          DO UPDATE SET status = 'FAILED', error_message = EXCLUDED.error_message, updated_at = CURRENT_TIMESTAMP;
        `;
      } catch (_) {}
      saveLocalBackup(failedRecord);
      return failedRecord;
    }
  })();

  activeBackupPromises.set(tradingDate, job);
  try {
    return await job;
  } finally {
    activeBackupPromises.delete(tradingDate);
  }
}

/**
 * Startup / request-time recovery check: if the latest finalizable NSE trading day
 * was missed (e.g., server offline at 4:00 PM IST), finalize its collected records automatically.
 */
export async function recoverMissedDailyBackupIfNeeded(now: Date = new Date()): Promise<DailyBackupRecord | null> {
  try {
    const { latestFinalizableTradingDate } = getTargetBackupTradingDate(now);
    const existing = await getDailyBackupStatus(latestFinalizableTradingDate);
    if (!existing || existing.status !== "FINALIZED") {
      return await runDaily4PMBackup({ tradingDate: latestFinalizableTradingDate, now });
    }
    return existing;
  } catch (err: any) {
    console.warn("[DAILY-BACKUP] Recovery check warning:", err?.message);
    return null;
  }
}
