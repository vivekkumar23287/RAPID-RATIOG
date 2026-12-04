import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTrick2Symbol,
  prioritizeCommonStocks,
  type Trick2StockItem,
} from "../src/lib/trick2-common";

test("1. Symbol normalization handles NSE:, .NS, whitespace and case", () => {
  assert.equal(normalizeTrick2Symbol(" nse:reliance "), "RELIANCE");
  assert.equal(normalizeTrick2Symbol("INFY.NS"), "INFY");
  assert.equal(normalizeTrick2Symbol("tcs"), "TCS");
});

test("2. Common bullish stocks move to top in both boxes preserving relative order", () => {
  const m15Bullish: Trick2StockItem[] = [
    { nse_symbol: "TCS", company_name: "TCS" },
    { nse_symbol: "RELIANCE", company_name: "Reliance" },
    { nse_symbol: "HDFCBANK", company_name: "HDFC Bank" },
    { nse_symbol: "INFY", company_name: "Infosys" },
  ];
  const h1Bullish: Trick2StockItem[] = [
    { nse_symbol: "INFY.NS", company_name: "Infosys" },
    { nse_symbol: "SBIN", company_name: "SBI" },
    { nse_symbol: "NSE:RELIANCE", company_name: "Reliance" },
    { nse_symbol: "ICICIBANK", company_name: "ICICI Bank" },
  ];

  const sorted15m = prioritizeCommonStocks(m15Bullish, h1Bullish, true);
  assert.deepEqual(
    sorted15m.map((s) => ({ sym: s.nse_symbol, isCommon: s.isCommon })),
    [
      { sym: "RELIANCE", isCommon: true },
      { sym: "INFY", isCommon: true },
      { sym: "TCS", isCommon: false },
      { sym: "HDFCBANK", isCommon: false },
    ]
  );

  const sorted1h = prioritizeCommonStocks(h1Bullish, m15Bullish, true);
  assert.deepEqual(
    sorted1h.map((s) => ({ sym: s.nse_symbol, isCommon: s.isCommon })),
    [
      { sym: "INFY.NS", isCommon: true },
      { sym: "NSE:RELIANCE", isCommon: true },
      { sym: "SBIN", isCommon: false },
      { sym: "ICICIBANK", isCommon: false },
    ]
  );
});

test("3. Common bearish stocks move to top independently from bullish", () => {
  const m15Bearish: Trick2StockItem[] = [
    { nse_symbol: "AXISBANK", company_name: "Axis Bank" },
    { nse_symbol: "HDFCBANK", company_name: "HDFC Bank" },
  ];
  const h1Bearish: Trick2StockItem[] = [
    { nse_symbol: "ICICIBANK", company_name: "ICICI Bank" },
    { nse_symbol: "HDFCBANK", company_name: "HDFC Bank" },
  ];

  const sorted15m = prioritizeCommonStocks(m15Bearish, h1Bearish, true);
  assert.deepEqual(
    sorted15m.map((s) => ({ sym: s.nse_symbol, isCommon: s.isCommon })),
    [
      { sym: "HDFCBANK", isCommon: true },
      { sym: "AXISBANK", isCommon: false },
    ]
  );
});

test("4. Stale/unavailable data (enabled=false) prevents false common marking", () => {
  const m15: Trick2StockItem[] = [
    { nse_symbol: "RELIANCE", company_name: "Reliance" },
    { nse_symbol: "TCS", company_name: "TCS" },
  ];
  const h1: Trick2StockItem[] = [{ nse_symbol: "RELIANCE", company_name: "Reliance" }];

  const sorted = prioritizeCommonStocks(m15, h1, false);
  assert.equal(sorted.every((s) => s.isCommon === false), true);
  assert.deepEqual(sorted.map((s) => s.nse_symbol), ["RELIANCE", "TCS"]);
});
