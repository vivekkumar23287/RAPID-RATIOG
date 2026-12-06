import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTrick3TimeframeCounts,
  isWithinNSETradingHours,
  prioritizeTrick3CommonStocks,
  TRICK3_SCANNERS,
} from "../src/lib/trick3-rsi-helpers";

test("1. Trick 3 defines all four RSI(23) > 60 Chartink clauses for Futures segment", () => {
  assert.equal(TRICK3_SCANNERS.length, 4);
  assert.equal(TRICK3_SCANNERS[0].clause, "( {33489} ( [0] 5 minute rsi(23) > 60 ) )");
  assert.equal(TRICK3_SCANNERS[1].clause, "( {33489} ( [0] 15 minute rsi(23) > 60 ) )");
  assert.equal(TRICK3_SCANNERS[2].clause, "( {33489} ( [0] 30 minute rsi(23) > 60 ) )");
  assert.equal(TRICK3_SCANNERS[3].clause, "( {33489} ( [0] 1 hour rsi(23) > 60 ) )");
});

test("2. Common companies across 2, 3, or 4 timeframes are highlighted GREEN and sorted 4 -> 3 -> 2 -> 1 alphabetically", () => {
  const counts = buildTrick3TimeframeCounts({
    rsi5m: [
      { company_name: "Infosys", nse_symbol: "INFY" },
      { company_name: "Reliance", nse_symbol: "RELIANCE" },
      { company_name: "TCS", nse_symbol: "TCS" },
      { company_name: "Axis Bank", nse_symbol: "AXISBANK" },
      { company_name: "Reliance Dup", nse_symbol: "reliance.ns" },
    ],
    rsi15m: [
      { company_name: "Reliance", nse_symbol: "NSE:RELIANCE" },
      { company_name: "SBI", nse_symbol: "SBIN" },
      { company_name: "Axis Bank", nse_symbol: "AXISBANK" },
    ],
    rsi30m: [
      { company_name: "TCS", nse_symbol: "TCS" },
      { company_name: "Reliance", nse_symbol: "RELIANCE" },
      { company_name: "Axis Bank", nse_symbol: "AXISBANK" },
    ],
    rsi1h: [
      { company_name: "HDFC Bank", nse_symbol: "HDFCBANK" },
      { company_name: "Axis Bank", nse_symbol: "AXISBANK" },
    ],
  });

  assert.equal(counts.get("AXISBANK"), 4);
  assert.equal(counts.get("RELIANCE"), 3);
  assert.equal(counts.get("TCS"), 2);
  assert.equal(counts.get("INFY"), 1);
  assert.equal(counts.get("SBIN"), 1);
  assert.equal(counts.get("HDFCBANK"), 1);

  const sorted5m = prioritizeTrick3CommonStocks(
    [
      { company_name: "Infosys", nse_symbol: "INFY" },
      { company_name: "TCS", nse_symbol: "TCS" },
      { company_name: "Reliance", nse_symbol: "RELIANCE" },
      { company_name: "Axis Bank", nse_symbol: "AXISBANK" },
      { company_name: "Reliance Dup", nse_symbol: "reliance.ns" },
    ],
    counts
  );

  assert.deepEqual(
    sorted5m.map((s) => `${s.nse_symbol}:${s.timeframeCount}:${s.isCommon}`),
    [
      "AXISBANK:4:true",
      "RELIANCE:3:true",
      "TCS:2:true",
      "INFY:1:false",
    ]
  );
});

test("3. isWithinNSETradingHours respects market hours, weekends, and holidays", () => {
  assert.equal(isWithinNSETradingHours(new Date("2026-12-04T09:20:00+05:30")), true);
  assert.equal(isWithinNSETradingHours(new Date("2026-12-04T15:30:00+05:30")), true);
  assert.equal(isWithinNSETradingHours(new Date("2026-12-04T09:10:00+05:30")), false);
  assert.equal(isWithinNSETradingHours(new Date("2026-12-04T15:40:00+05:30")), false);
  assert.equal(isWithinNSETradingHours(new Date("2026-12-06T11:00:00+05:30")), false);
  assert.equal(isWithinNSETradingHours(new Date("2026-12-25T11:00:00+05:30")), false);
});
