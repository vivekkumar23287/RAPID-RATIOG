import { sql } from "./db";
import type { ScannerCategory } from "./scanner-history-helpers";

export interface ScannerExecutionLogInput {
  trickNumber: 1 | 2 | 3;
  scannerCategory: ScannerCategory;
  scheduledTimeIST: string;
  actualTimeIST: string;
  status: "SUCCESS" | "STALE" | "FAILED";
  rawCount: number;
  newRecordsSaved: number;
  clause?: string;
  errorDetails?: string | null;
}

export interface ScannerHealthSummary {
  trickNumber: 1 | 2 | 3;
  scannerCategory: ScannerCategory;
  lastStatus: string;
  lastExecutionIST: string | null;
  scheduledTimeIST: string | null;
  rawCount: number;
  newRecordsSaved: number;
  stale: boolean;
  errorDetails: string | null;
}

const ALL_10_CATEGORIES: Array<{ trick: 1 | 2 | 3; category: ScannerCategory }> = [
  { trick: 1, category: "GAP_UP" },
  { trick: 1, category: "GAP_DOWN" },
  { trick: 2, category: "15M_BULLISH" },
  { trick: 2, category: "15M_BEARISH" },
  { trick: 2, category: "1H_BULLISH" },
  { trick: 2, category: "1H_BEARISH" },
  { trick: 3, category: "5M_RSI_60" },
  { trick: 3, category: "15M_RSI_60" },
  { trick: 3, category: "30M_RSI_60" },
  { trick: 3, category: "1H_RSI_60" },
];

let monitorTableInitialized = false;

export async function initScannerMonitorTable(): Promise<void> {
  if (monitorTableInitialized) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS scanner_execution_logs (
        id SERIAL PRIMARY KEY,
        trick_number INTEGER NOT NULL,
        scanner_category VARCHAR(30) NOT NULL,
        scheduled_time_ist VARCHAR(40) NOT NULL,
        actual_time_ist VARCHAR(40) NOT NULL,
        status VARCHAR(20) NOT NULL,
        raw_count INTEGER NOT NULL DEFAULT 0,
        new_records_saved INTEGER NOT NULL DEFAULT 0,
        clause TEXT,
        error_details TEXT,
        executed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_scanner_exec_cat_time
      ON scanner_execution_logs(scanner_category, executed_at DESC);
    `;
    monitorTableInitialized = true;
  } catch (err: any) {
    console.warn("[SCANNER-MONITOR] Init warning:", err?.message);
  }
}

export async function recordScannerExecution(input: ScannerExecutionLogInput): Promise<void> {
  try {
    await initScannerMonitorTable();
    await sql`
      INSERT INTO scanner_execution_logs (
        trick_number, scanner_category, scheduled_time_ist, actual_time_ist,
        status, raw_count, new_records_saved, clause, error_details
      ) VALUES (
        ${input.trickNumber}, ${input.scannerCategory}, ${input.scheduledTimeIST}, ${input.actualTimeIST},
        ${input.status}, ${input.rawCount}, ${input.newRecordsSaved}, ${input.clause || null}, ${input.errorDetails || null}
      );
    `;
  } catch (err: any) {
    console.warn("[SCANNER-MONITOR] Record log warning:", err?.message);
  }
}

export async function getAllScannersHealth(): Promise<{
  scanners: ScannerHealthSummary[];
  recentLogs: any[];
}> {
  try {
    await initScannerMonitorTable();
    const recentRows = await sql`
      SELECT id, trick_number, scanner_category, scheduled_time_ist, actual_time_ist,
             status, raw_count, new_records_saved, clause, error_details, executed_at
      FROM scanner_execution_logs
      ORDER BY executed_at DESC, id DESC
      LIMIT 50;
    `;

    const latestByCat = new Map<string, any>();
    for (const r of recentRows as any[]) {
      if (!latestByCat.has(r.scanner_category)) {
        latestByCat.set(r.scanner_category, r);
      }
    }

    const nowMs = Date.now();
    const scanners: ScannerHealthSummary[] = ALL_10_CATEGORIES.map((item) => {
      const latest = latestByCat.get(item.category);
      if (!latest) {
        return {
          trickNumber: item.trick,
          scannerCategory: item.category,
          lastStatus: "PENDING",
          lastExecutionIST: null,
          scheduledTimeIST: null,
          rawCount: 0,
          newRecordsSaved: 0,
          stale: true,
          errorDetails: "No executions recorded yet",
        };
      }
      const executedMs = latest.executed_at ? new Date(latest.executed_at).getTime() : 0;
      const maxAgeMs = item.trick === 3 ? 10 * 60 * 1000 : item.trick === 2 ? 75 * 60 * 1000 : 24 * 60 * 60 * 1000;
      const isStale = latest.status !== "SUCCESS" || (executedMs > 0 && nowMs - executedMs > maxAgeMs);

      return {
        trickNumber: item.trick,
        scannerCategory: item.category,
        lastStatus: latest.status,
        lastExecutionIST: latest.actual_time_ist || null,
        scheduledTimeIST: latest.scheduled_time_ist || null,
        rawCount: Number(latest.raw_count || 0),
        newRecordsSaved: Number(latest.new_records_saved || 0),
        stale: isStale,
        errorDetails: latest.error_details || null,
      };
    });

    return { scanners, recentLogs: recentRows as any[] };
  } catch (err: any) {
    console.warn("[SCANNER-MONITOR] Health query warning:", err?.message);
    return {
      scanners: ALL_10_CATEGORIES.map((item) => ({
        trickNumber: item.trick,
        scannerCategory: item.category,
        lastStatus: "UNKNOWN",
        lastExecutionIST: null,
        scheduledTimeIST: null,
        rawCount: 0,
        newRecordsSaved: 0,
        stale: true,
        errorDetails: err?.message || "Database unavailable",
      })),
      recentLogs: [],
    };
  }
}
