import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeAddOnlyCompanies,
  shouldResetForNewTradingDay,
  type DailyCompanyRecord,
} from "../src/lib/daily-add-only";

test("1. Daily Add-Only keeps previously detected companies and adds only new ones without duplicates", () => {
  // 10:00 AM scan: RELIANCE, TCS
  const at1000 = mergeAddOnlyCompanies<DailyCompanyRecord>(
    [],
    [
      { company_name: "Reliance Industries", nse_symbol: "RELIANCE" },
      { company_name: "TCS", nse_symbol: "TCS" },
    ],
    "2026-12-04"
  );
  assert.deepEqual(
    at1000.map((c) => c.nse_symbol),
    ["RELIANCE", "TCS"]
  );

  // 10:15 AM scan: Chartink returns TCS, INFY (RELIANCE dropped from Chartink, must stay!)
  const at1015 = mergeAddOnlyCompanies(
    at1000,
    [
      { company_name: "TCS", nse_symbol: "tcs.ns" },
      { company_name: "Infosys", nse_symbol: "NSE:INFY" },
    ],
    "2026-12-04"
  );
  assert.deepEqual(
    at1015.map((c) => c.nse_symbol),
    ["RELIANCE", "TCS", "INFY"]
  );

  // 10:30 AM scan: Chartink returns INFY, SBIN
  const at1030 = mergeAddOnlyCompanies(
    at1015,
    [
      { company_name: "Infosys", nse_symbol: "INFY" },
      { company_name: "SBI", nse_symbol: "SBIN" },
    ],
    "2026-12-04"
  );
  assert.deepEqual(
    at1030.map((c) => c.nse_symbol),
    ["RELIANCE", "TCS", "INFY", "SBIN"]
  );

  // Manual refresh with empty list does NOT remove any company
  const afterEmptyRefresh = mergeAddOnlyCompanies(at1030, [], "2026-12-04");
  assert.deepEqual(
    afterEmptyRefresh.map((c) => c.nse_symbol),
    ["RELIANCE", "TCS", "INFY", "SBIN"]
  );
});

test("2. Previous-day companies are never carried over into a new trading day", () => {
  const prevDay: DailyCompanyRecord[] = [
    { company_name: "Reliance", nse_symbol: "RELIANCE", trading_date: "2026-12-03" },
  ];
  const today = mergeAddOnlyCompanies(prevDay, [], "2026-12-04");
  assert.equal(today.length, 0);
});

test("3. Daily 9:15 AM IST reset logic respects trading days, catch-up, weekends, and holidays", () => {
  // Before 9:15 AM on 2026-12-04 -> no reset yet
  assert.equal(
    shouldResetForNewTradingDay("2026-12-03", new Date("2026-12-04T09:10:00+05:30")).shouldReset,
    false
  );

  // At 9:15 AM on 2026-12-04 -> reset!
  assert.equal(
    shouldResetForNewTradingDay("2026-12-03", new Date("2026-12-04T09:15:00+05:30")).shouldReset,
    true
  );

  // Backend was offline at 9:15 AM, first request at 11:30 AM -> catch-up reset!
  assert.equal(
    shouldResetForNewTradingDay("2026-12-03", new Date("2026-12-04T11:30:00+05:30")).shouldReset,
    true
  );

  // Already reset for 2026-12-04 -> no duplicate reset
  assert.equal(
    shouldResetForNewTradingDay("2026-12-04", new Date("2026-12-04T11:30:00+05:30")).shouldReset,
    false
  );

  // Weekend 2026-12-05 (Saturday) -> no reset
  assert.equal(
    shouldResetForNewTradingDay("2026-12-04", new Date("2026-12-05T10:00:00+05:30")).shouldReset,
    false
  );

  // NSE Holiday 2026-12-25 (Christmas Friday) -> no reset
  assert.equal(
    shouldResetForNewTradingDay("2026-12-24", new Date("2026-12-25T10:00:00+05:30")).shouldReset,
    false
  );
});

test("4. Exact multi-scan append sequence preserves first-detected order and ignores duplicates", () => {
  const toRecs = (syms: string[]) => syms.map((s) => ({ company_name: s, nse_symbol: s }));

  const scan1 = mergeAddOnlyCompanies<DailyCompanyRecord>(
    [],
    toRecs(["1", "8", "2", "4", "9", "3", "7", "6"]),
    "2026-12-04"
  );
  assert.deepEqual(
    scan1.map((c) => c.nse_symbol),
    ["1", "8", "2", "4", "9", "3", "7", "6"]
  );

  const scan2 = mergeAddOnlyCompanies(scan1, toRecs(["5", "4", "9"]), "2026-12-04");
  assert.deepEqual(
    scan2.map((c) => c.nse_symbol),
    ["1", "8", "2", "4", "9", "3", "7", "6", "5"]
  );

  const scan3 = mergeAddOnlyCompanies(scan2, toRecs(["10", "2", "5", "11"]), "2026-12-04");
  assert.deepEqual(
    scan3.map((c) => c.nse_symbol),
    ["1", "8", "2", "4", "9", "3", "7", "6", "5", "10", "11"]
  );
});
