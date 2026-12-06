import * as xlsx from "xlsx";
import { normalizeDailySymbol } from "./daily-add-only";

export type ScannerCategory =
  | "GAP_UP"
  | "GAP_DOWN"
  | "15M_BULLISH"
  | "15M_BEARISH"
  | "1H_BULLISH"
  | "1H_BEARISH";

export interface ScannerHistoryInput {
  tradingDate: string; // YYYY-MM-DD (IST)
  companyName: string;
  nseSymbol: string;
  trickNumber: 1 | 2;
  scannerCategory: ScannerCategory;
  timeframe: "15m" | "1h";
  firstDetectedIST?: string;
  lastScannedIST?: string;
}

export interface ScannerHistoryRow {
  trading_date: string;
  company_name: string;
  normalized_symbol: string;
  trick_number: number;
  scanner_category: ScannerCategory;
  timeframe: string;
  first_detected_at: string;
  first_detected_ist: string;
  last_scanned_at: string;
  last_scanned_ist: string;
}

export const SCANNER_WORKSHEETS: Array<{
  category: ScannerCategory;
  sheetName: string;
  trickNumber: 1 | 2;
  timeframe: "15m" | "1h";
}> = [
  { category: "GAP_UP", sheetName: "Trick 1 — Gap Up", trickNumber: 1, timeframe: "15m" },
  { category: "GAP_DOWN", sheetName: "Trick 1 — Gap Down", trickNumber: 1, timeframe: "15m" },
  { category: "15M_BULLISH", sheetName: "Trick 2 — 15m Bullish", trickNumber: 2, timeframe: "15m" },
  { category: "15M_BEARISH", sheetName: "Trick 2 — 15m Bearish", trickNumber: 2, timeframe: "15m" },
  { category: "1H_BULLISH", sheetName: "Trick 2 — 1h Bullish", trickNumber: 2, timeframe: "1h" },
  { category: "1H_BEARISH", sheetName: "Trick 2 — 1h Bearish", trickNumber: 2, timeframe: "1h" },
];

export function formatISTTime12h(date: Date = new Date()): string {
  return date.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).toUpperCase();
}

export function formatIndianDate(isoDate: string): string {
  const m = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function isValidISODate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateDateRange(
  fromDate: string | null | undefined,
  toDate: string | null | undefined
): { valid: boolean; fromDate: string; toDate: string; error?: string } {
  const from = String(fromDate || "").trim();
  const to = String(toDate || "").trim();
  if (!from || !to) {
    return { valid: false, fromDate: from, toDate: to, error: "Both From Date and To Date are required." };
  }
  if (!isValidISODate(from) || !isValidISODate(to)) {
    return { valid: false, fromDate: from, toDate: to, error: "Invalid date format. Expected YYYY-MM-DD." };
  }
  if (from > to) {
    return { valid: false, fromDate: from, toDate: to, error: "From Date cannot be later than To Date." };
  }
  return { valid: true, fromDate: from, toDate: to };
}

export function dedupeAndSortHistoryRows(rows: ScannerHistoryRow[]): ScannerHistoryRow[] {
  const seen = new Set<string>();
  const sorted = [...rows].sort((a, b) => {
    if (a.trading_date !== b.trading_date) return a.trading_date.localeCompare(b.trading_date);
    return String(a.first_detected_at || "").localeCompare(String(b.first_detected_at || ""));
  });

  const out: ScannerHistoryRow[] = [];
  for (const r of sorted) {
    const sym = normalizeDailySymbol(r.normalized_symbol);
    const key = `${r.trading_date}|${r.scanner_category}|${sym}`;
    if (sym && !seen.has(key)) {
      seen.add(key);
      out.push({ ...r, normalized_symbol: sym });
    }
  }
  return out;
}

export function buildScannerHistoryWorkbook(
  byCategory: Record<ScannerCategory, ScannerHistoryRow[]>
): Buffer {
  const wb = xlsx.utils.book_new();

  for (const wsDef of SCANNER_WORKSHEETS) {
    const items = dedupeAndSortHistoryRows(byCategory[wsDef.category] || []);
    const sheetRows = items.map((item) => ({
      "Trading Date": formatIndianDate(item.trading_date),
      Company: item.company_name,
      "NSE Symbol": item.normalized_symbol,
      "First Detected": item.first_detected_ist,
    }));

    const ws =
      sheetRows.length > 0
        ? xlsx.utils.json_to_sheet(sheetRows)
        : xlsx.utils.aoa_to_sheet([["Trading Date", "Company", "NSE Symbol", "First Detected"]]);

    ws["!cols"] = [{ wch: 14 }, { wch: 28 }, { wch: 16 }, { wch: 16 }];
    xlsx.utils.book_append_sheet(wb, ws, wsDef.sheetName.slice(0, 31));
  }

  return xlsx.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
