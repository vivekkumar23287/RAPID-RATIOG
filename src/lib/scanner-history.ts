import fs from "fs";
import path from "path";
import { sql } from "./db";
import { normalizeDailySymbol } from "./daily-add-only";
import {
  formatISTTime12h,
  dedupeAndSortHistoryRows,
  type ScannerCategory,
  type ScannerHistoryInput,
  type ScannerHistoryRow,
} from "./scanner-history-helpers";

export {
  SCANNER_WORKSHEETS,
  formatISTTime12h,
  formatIndianDate,
  isValidISODate,
  validateDateRange,
  normalizeTrickFilter,
  dedupeAndSortHistoryRows,
  buildScannerHistoryWorkbook,
  type ScannerCategory,
  type HistoryTrickFilter,
  type ScannerHistoryInput,
  type ScannerHistoryRow,
} from "./scanner-history-helpers";

const LOCAL_HISTORY_FILE = path.resolve(process.cwd(), "data", "scanner_detection_history.json");
let historyTableInitialized = false;

function loadLocalHistory(): ScannerHistoryRow[] {
  try {
    if (fs.existsSync(LOCAL_HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_HISTORY_FILE, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function saveLocalHistoryRows(incoming: ScannerHistoryRow[]): void {
  try {
    const dir = path.dirname(LOCAL_HISTORY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const existing = loadLocalHistory();
    const map = new Map<string, ScannerHistoryRow>();

    for (const row of existing) {
      const key = `${row.trading_date}|${row.scanner_category}|${normalizeDailySymbol(row.normalized_symbol)}`;
      if (!map.has(key)) map.set(key, row);
    }

    for (const row of incoming) {
      const sym = normalizeDailySymbol(row.normalized_symbol);
      if (!sym) continue;
      const key = `${row.trading_date}|${row.scanner_category}|${sym}`;
      const prev = map.get(key);
      if (prev) {
        map.set(key, {
          ...prev,
          last_scanned_at: row.last_scanned_at,
          last_scanned_ist: row.last_scanned_ist,
        });
      } else {
        map.set(key, { ...row, normalized_symbol: sym });
      }
    }

    fs.writeFileSync(LOCAL_HISTORY_FILE, JSON.stringify(Array.from(map.values()), null, 2), "utf8");
  } catch (err: any) {
    console.warn("[SCANNER-HISTORY] Local save warning:", err?.message);
  }
}

export async function initScannerHistoryTable(): Promise<void> {
  if (historyTableInitialized) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS scanner_detection_history (
        id SERIAL PRIMARY KEY,
        trading_date VARCHAR(20) NOT NULL,
        company_name TEXT NOT NULL,
        normalized_symbol TEXT NOT NULL,
        trick_number INTEGER NOT NULL,
        scanner_category VARCHAR(30) NOT NULL,
        timeframe VARCHAR(10) NOT NULL,
        rsi_value DECIMAL,
        first_detected_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        first_detected_ist VARCHAR(30) NOT NULL,
        last_scanned_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        last_scanned_ist VARCHAR(30) NOT NULL,
        UNIQUE(trading_date, scanner_category, normalized_symbol)
      );
    `;
    try {
      await sql`ALTER TABLE scanner_detection_history ADD COLUMN IF NOT EXISTS rsi_value DECIMAL;`;
    } catch (_) {}
    await sql`
      CREATE INDEX IF NOT EXISTS idx_scanner_hist_date_cat
      ON scanner_detection_history(trading_date, scanner_category, first_detected_at);
    `;
    historyTableInitialized = true;
  } catch (err: any) {
    console.warn("[SCANNER-HISTORY] Table init warning:", err?.message);
  }
}

/**
 * Atomically store Trick 1 & Trick 2 detections in historical storage.
 * Unique on (trading_date, scanner_category, normalized_symbol).
 * Preserves original first_detected_at / first_detected_ist on conflict.
 */
export async function saveScannerHistoryRecords(records: ScannerHistoryInput[]): Promise<number> {
  if (!records || records.length === 0) return 0;

  const now = new Date();
  const nowIso = now.toISOString();
  const defaultIST = formatISTTime12h(now);

  const deduped = new Map<string, ScannerHistoryRow>();
  for (const r of records) {
    const sym = normalizeDailySymbol(r.nseSymbol);
    if (!sym || !r.tradingDate) continue;
    const key = `${r.tradingDate}|${r.scannerCategory}|${sym}`;
    if (!deduped.has(key)) {
      deduped.set(key, {
        trading_date: r.tradingDate,
        company_name: (r.companyName || sym).trim(),
        normalized_symbol: sym,
        trick_number: r.trickNumber,
        scanner_category: r.scannerCategory,
        timeframe: r.timeframe,
        rsi_value: r.rsiValue ?? null,
        first_detected_at: nowIso,
        first_detected_ist: r.firstDetectedIST || defaultIST,
        last_scanned_at: nowIso,
        last_scanned_ist: r.lastScannedIST || defaultIST,
      });
    }
  }

  const rowsToSave = Array.from(deduped.values());
  if (rowsToSave.length === 0) return 0;

  saveLocalHistoryRows(rowsToSave);

  let savedCount = 0;
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await initScannerHistoryTable();
      savedCount = 0;
      for (const row of rowsToSave) {
        await sql`
          INSERT INTO scanner_detection_history (
            trading_date, company_name, normalized_symbol, trick_number,
            scanner_category, timeframe, rsi_value, first_detected_at, first_detected_ist,
            last_scanned_at, last_scanned_ist
          ) VALUES (
            ${row.trading_date}, ${row.company_name}, ${row.normalized_symbol}, ${row.trick_number},
            ${row.scanner_category}, ${row.timeframe}, ${row.rsi_value ?? null}, CURRENT_TIMESTAMP, ${row.first_detected_ist},
            CURRENT_TIMESTAMP, ${row.last_scanned_ist}
          )
          ON CONFLICT (trading_date, scanner_category, normalized_symbol)
          DO UPDATE SET
            last_scanned_at = CURRENT_TIMESTAMP,
            last_scanned_ist = EXCLUDED.last_scanned_ist,
            rsi_value = COALESCE(EXCLUDED.rsi_value, scanner_detection_history.rsi_value);
        `;
        savedCount++;
      }
      return savedCount;
    } catch (err: any) {
      console.error(`[SCANNER-HISTORY] Neon DB upsert attempt ${attempt}/${maxAttempts} failed:`, err?.message);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  }

  return savedCount;
}

export async function getScannerHistoryDateBounds(): Promise<{
  earliestDate: string | null;
  latestDate: string | null;
  totalRecords: number;
}> {
  let dbEarliest: string | null = null;
  let dbLatest: string | null = null;
  let dbTotal = 0;

  try {
    await initScannerHistoryTable();
    const res = await sql`
      SELECT
        MIN(trading_date) AS earliest_date,
        MAX(trading_date) AS latest_date,
        COUNT(*)::int AS total_records
      FROM scanner_detection_history;
    `;
    if (res && res.length > 0 && res[0].earliest_date) {
      dbEarliest = res[0].earliest_date;
      dbLatest = res[0].latest_date;
      dbTotal = Number(res[0].total_records || 0);
    }
  } catch (err: any) {
    console.warn("[SCANNER-HISTORY] Bounds query warning:", err?.message);
  }

  const local = loadLocalHistory();
  const localDates = local.map((r) => r.trading_date).filter(Boolean).sort();
  const localEarliest = localDates[0] || null;
  const localLatest = localDates[localDates.length - 1] || null;

  const allEarliest = [dbEarliest, localEarliest].filter(Boolean) as string[];
  const allLatest = [dbLatest, localLatest].filter(Boolean) as string[];

  return {
    earliestDate: allEarliest.length > 0 ? allEarliest.sort()[0] : null,
    latestDate: allLatest.length > 0 ? allLatest.sort().at(-1) || null : null,
    totalRecords: Math.max(dbTotal, local.length),
  };
}

export async function queryScannerHistory(params: {
  fromDate: string;
  toDate: string;
}): Promise<{
  rows: ScannerHistoryRow[];
  byCategory: Record<ScannerCategory, ScannerHistoryRow[]>;
}> {
  let rawRows: ScannerHistoryRow[] = [];

  try {
    await initScannerHistoryTable();
    const dbRows = await sql`
      SELECT
        trading_date, company_name, normalized_symbol, trick_number,
        scanner_category, timeframe, rsi_value, first_detected_at, first_detected_ist,
        last_scanned_at, last_scanned_ist
      FROM scanner_detection_history
      WHERE trading_date >= ${params.fromDate} AND trading_date <= ${params.toDate}
      ORDER BY trading_date ASC, first_detected_at ASC, id ASC;
    `;
    rawRows = (dbRows as any[]).map((r) => ({
      ...r,
      rsi_value: r.rsi_value != null ? Number(r.rsi_value) : null,
      first_detected_at: r.first_detected_at ? new Date(r.first_detected_at).toISOString() : "",
      last_scanned_at: r.last_scanned_at ? new Date(r.last_scanned_at).toISOString() : "",
    }));
  } catch (err: any) {
    console.warn("[SCANNER-HISTORY] DB query fallback to local:", err?.message);
  }

  const localRows = loadLocalHistory().filter(
    (r) => r.trading_date >= params.fromDate && r.trading_date <= params.toDate
  );
  rawRows = [...rawRows, ...localRows];

  const deduped = dedupeAndSortHistoryRows(rawRows);
  const byCategory: Record<ScannerCategory, ScannerHistoryRow[]> = {
    GAP_UP: [],
    GAP_DOWN: [],
    "15M_BULLISH": [],
    "15M_BEARISH": [],
    "1H_BULLISH": [],
    "1H_BEARISH": [],
    "5M_RSI_60": [],
    "15M_RSI_60": [],
    "30M_RSI_60": [],
    "1H_RSI_60": [],
  };

  for (const row of deduped) {
    if (byCategory[row.scanner_category]) {
      byCategory[row.scanner_category].push(row);
    }
  }

  return { rows: deduped, byCategory };
}
