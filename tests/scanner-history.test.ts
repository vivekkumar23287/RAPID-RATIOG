import test from "node:test";
import assert from "node:assert/strict";
import * as xlsx from "xlsx";
import {
  buildScannerHistoryWorkbook,
  dedupeAndSortHistoryRows,
  formatIndianDate,
  SCANNER_WORKSHEETS,
  validateDateRange,
  type ScannerCategory,
  type ScannerHistoryRow,
} from "../src/lib/scanner-history-helpers";

test("1. Date range validation supports cross-month/year ranges and rejects invalid inputs", () => {
  const valid = validateDateRange("2026-12-10", "2027-01-10");
  assert.equal(valid.valid, true);
  assert.equal(valid.fromDate, "2026-12-10");
  assert.equal(valid.toDate, "2027-01-10");

  assert.equal(validateDateRange("2027-01-10", "2026-12-10").valid, false);
  assert.equal(validateDateRange("2026-02-30", "2026-03-05").valid, false);
  assert.equal(validateDateRange("", "2026-12-10").valid, false);
});

test("2. Indian date formatting converts YYYY-MM-DD to DD-MM-YYYY", () => {
  assert.equal(formatIndianDate("2026-12-10"), "10-12-2026");
  assert.equal(formatIndianDate("2027-01-10"), "10-01-2027");
});

test("3. History deduplication preserves earliest detection and prevents same-day duplicates per category", () => {
  const rows: ScannerHistoryRow[] = [
    {
      trading_date: "2026-12-10",
      company_name: "Reliance Industries",
      normalized_symbol: "reliance.ns",
      trick_number: 2,
      scanner_category: "15M_BULLISH",
      timeframe: "15m",
      first_detected_at: "2026-12-10T04:01:00.000Z",
      first_detected_ist: "09:31 AM",
      last_scanned_at: "2026-12-10T04:01:00.000Z",
      last_scanned_ist: "09:31 AM",
    },
    {
      trading_date: "2026-12-10",
      company_name: "Reliance Industries",
      normalized_symbol: "NSE:RELIANCE",
      trick_number: 2,
      scanner_category: "15M_BULLISH",
      timeframe: "15m",
      first_detected_at: "2026-12-10T04:31:00.000Z",
      first_detected_ist: "10:01 AM",
      last_scanned_at: "2026-12-10T04:31:00.000Z",
      last_scanned_ist: "10:01 AM",
    },
    {
      trading_date: "2026-12-10",
      company_name: "Reliance Industries",
      normalized_symbol: "RELIANCE",
      trick_number: 2,
      scanner_category: "1H_BULLISH",
      timeframe: "1h",
      first_detected_at: "2026-12-10T04:30:00.000Z",
      first_detected_ist: "10:00 AM",
      last_scanned_at: "2026-12-10T04:30:00.000Z",
      last_scanned_ist: "10:00 AM",
    },
  ];

  const deduped = dedupeAndSortHistoryRows(rows);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].scanner_category, "15M_BULLISH");
  assert.equal(deduped[0].first_detected_ist, "09:31 AM");
  assert.equal(deduped[1].scanner_category, "1H_BULLISH");
});

test("4. Excel workbook contains all 6 scanner worksheets with formatted columns and 31+ day span", () => {
  const byCategory: Record<ScannerCategory, ScannerHistoryRow[]> = {
    GAP_UP: [
      {
        trading_date: "2026-12-06",
        company_name: "RELIANCE",
        normalized_symbol: "RELIANCE",
        trick_number: 1,
        scanner_category: "GAP_UP",
        timeframe: "15m",
        first_detected_at: "2026-12-06T04:01:00.000Z",
        first_detected_ist: "09:31 AM",
        last_scanned_at: "2026-12-06T04:01:00.000Z",
        last_scanned_ist: "09:31 AM",
      },
      {
        trading_date: "2027-01-10",
        company_name: "TCS",
        normalized_symbol: "TCS",
        trick_number: 1,
        scanner_category: "GAP_UP",
        timeframe: "15m",
        first_detected_at: "2027-01-10T04:01:00.000Z",
        first_detected_ist: "09:31 AM",
        last_scanned_at: "2027-01-10T04:01:00.000Z",
        last_scanned_ist: "09:31 AM",
      },
    ],
    GAP_DOWN: [],
    "15M_BULLISH": [
      {
        trading_date: "2026-12-10",
        company_name: "INFY",
        normalized_symbol: "INFY",
        trick_number: 2,
        scanner_category: "15M_BULLISH",
        timeframe: "15m",
        first_detected_at: "2026-12-10T04:30:00.000Z",
        first_detected_ist: "10:00 AM",
        last_scanned_at: "2026-12-10T04:30:00.000Z",
        last_scanned_ist: "10:00 AM",
      },
    ],
    "15M_BEARISH": [],
    "1H_BULLISH": [],
    "1H_BEARISH": [],
  };

  const buf = buildScannerHistoryWorkbook(byCategory);
  const wb = xlsx.read(buf, { type: "buffer" });

  assert.deepEqual(
    wb.SheetNames,
    SCANNER_WORKSHEETS.map((s) => s.sheetName.slice(0, 31))
  );

  const gapUpSheet = xlsx.utils.sheet_to_json<Record<string, string>>(wb.Sheets["Trick 1 — Gap Up"]);
  assert.equal(gapUpSheet.length, 2);
  assert.equal(gapUpSheet[0]["Trading Date"], "06-12-2026");
  assert.equal(gapUpSheet[0]["Company"], "RELIANCE");
  assert.equal(gapUpSheet[0]["NSE Symbol"], "RELIANCE");
  assert.equal(gapUpSheet[0]["First Detected"], "09:31 AM");
  assert.equal(gapUpSheet[1]["Trading Date"], "10-01-2027");
});
