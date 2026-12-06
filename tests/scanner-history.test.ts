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

test("4. Excel workbook contains all 10 scanner worksheets for All Tricks and filters by Trick 1/2/3", () => {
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
    "5M_RSI_60": [
      {
        trading_date: "2026-12-10",
        company_name: "SBIN",
        normalized_symbol: "SBIN",
        trick_number: 3,
        scanner_category: "5M_RSI_60",
        timeframe: "5m",
        rsi_value: 67.42,
        first_detected_at: "2026-12-10T04:35:00.000Z",
        first_detected_ist: "10:05 AM",
        last_scanned_at: "2026-12-10T04:35:00.000Z",
        last_scanned_ist: "10:05 AM",
      },
    ],
    "15M_RSI_60": [],
    "30M_RSI_60": [],
    "1H_RSI_60": [],
  };

  const bufAll = buildScannerHistoryWorkbook(byCategory, "ALL");
  const wbAll = xlsx.read(bufAll, { type: "buffer" });

  assert.equal(wbAll.SheetNames.length, 10);
  assert.deepEqual(
    wbAll.SheetNames,
    SCANNER_WORKSHEETS.map((s) => s.sheetName.slice(0, 31))
  );

  const gapUpSheet = xlsx.utils.sheet_to_json<Record<string, string>>(wbAll.Sheets["Gap Up"]);
  assert.equal(gapUpSheet.length, 2);
  assert.equal(gapUpSheet[0]["Trading Date"], "06-12-2026");
  assert.equal(gapUpSheet[0]["Company Name"], "RELIANCE");
  assert.equal(gapUpSheet[0]["NSE Code"], "RELIANCE");
  assert.equal(gapUpSheet[0]["First Detected Time"], "09:31 AM");
  assert.equal(gapUpSheet[1]["Trading Date"], "10-01-2027");

  const rsi5mSheet = xlsx.utils.sheet_to_json<Record<string, string | number>>(wbAll.Sheets["5m RSI Above 60"]);
  assert.equal(rsi5mSheet.length, 1);
  assert.equal(rsi5mSheet[0]["NSE Code"], "SBIN");
  assert.equal(rsi5mSheet[0]["First Detected Time"], "10:05 AM");

  const wbT1 = xlsx.read(buildScannerHistoryWorkbook(byCategory, "1"), { type: "buffer" });
  assert.deepEqual(wbT1.SheetNames, ["Gap Up", "Gap Down"]);

  const wbT2 = xlsx.read(buildScannerHistoryWorkbook(byCategory, "2"), { type: "buffer" });
  assert.deepEqual(wbT2.SheetNames, ["15m Bullish", "15m Bearish", "1h Bullish", "1h Bearish"]);

  const wbT3 = xlsx.read(buildScannerHistoryWorkbook(byCategory, "3"), { type: "buffer" });
  assert.deepEqual(wbT3.SheetNames, ["5m RSI Above 60", "15m RSI Above 60", "30m RSI Above 60", "1h RSI Above 60"]);
});
