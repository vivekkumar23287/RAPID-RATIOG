import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluate15mBullish3CandleGap,
  detectBullishGap,
  isEligible15mScanTime,
  deduplicateBySymbol,
  ScanExecutionGuard,
  retryWithBackoff,
  type Candle15m,
} from "../src/lib/trick2-15m-bullish";
import {
  isSingleStockFuture,
  normalizeNseSymbol,
  toYahooSymbol,
} from "../src/lib/nse-futures-universe";

// Helper to create IST timestamp for 2026-12-02 (Wednesday, trading day)
function istTs(dateStr: string, hh: number, mm: number): number {
  const iso = `${dateStr}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`;
  return Math.floor(new Date(iso).getTime() / 1000);
}

test("1. Valid bullish gap: Candle 3 Low > Candle 1 High (strict >)", () => {
  const nowMs = istTs("2026-12-02", 10, 5) * 1000;
  const candles: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 990, high: 1000, low: 985, close: 995, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 30), open: 1005, high: 1150, low: 1002, close: 1140, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 45), open: 1210, high: 1250, low: 1200, close: 1205, isComplete: true }, // red candle allowed!
  ];

  const res = evaluate15mBullish3CandleGap(candles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.ok(res);
  assert.equal(res.bullish, true);
  assert.equal(res.candle1.high, 1000);
  assert.equal(res.candle3.low, 1200);
});

test("2. No bullish gap: Candle 3 Low < Candle 1 High", () => {
  const nowMs = istTs("2026-12-02", 10, 5) * 1000;
  const candles: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 990, high: 1050, low: 985, close: 1040, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 30), open: 1040, high: 1060, low: 1030, close: 1045, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 45), open: 1045, high: 1080, low: 1049.95, close: 1075, isComplete: true },
  ];

  const res = evaluate15mBullish3CandleGap(candles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.ok(res);
  assert.equal(res.bullish, false);
});

test("3. Equal boundaries: Candle 3 Low === Candle 1 High must FAIL (strict >)", () => {
  const nowMs = istTs("2026-12-02", 10, 5) * 1000;
  const candles: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 990, high: 1000, low: 985, close: 998, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 30), open: 1000, high: 1020, low: 999, close: 1015, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 45), open: 1015, high: 1040, low: 1000, close: 1035, isComplete: true },
  ];

  const res = evaluate15mBullish3CandleGap(candles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.ok(res);
  assert.equal(res.bullish, false);
});

test("4. Incomplete Candle 3 must not be used (excluded via isComplete or timestamp)", () => {
  // At 10:10 IST, 10:00-10:15 candle is still forming! Only 9:15, 9:30, 9:45 are complete.
  const nowMs = istTs("2026-12-02", 10, 10) * 1000;
  const candles: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 100, high: 110, low: 99, close: 108 },
    { timestamp: istTs("2026-12-02", 9, 30), open: 108, high: 112, low: 107, close: 111 },
    { timestamp: istTs("2026-12-02", 9, 45), open: 111, high: 113, low: 109, close: 110 }, // 109 <= 110 -> false
    { timestamp: istTs("2026-12-02", 10, 0), open: 120, high: 130, low: 119, close: 128 }, // Incomplete! Would be 119 > 112 if used
  ];

  const res = evaluate15mBullish3CandleGap(candles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.ok(res);
  assert.equal(res.completedCount, 3);
  assert.equal(res.candle3.timestamp, istTs("2026-12-02", 9, 45));
  assert.equal(res.bullish, false);

  // Explicit isComplete: false on 3rd candle with only 2 completed candles -> returns null
  const onlyTwoComplete: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 100, high: 110, low: 99, close: 108, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 30), open: 108, high: 112, low: 107, close: 111, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 45), open: 120, high: 130, low: 119, close: 128, isComplete: false },
  ];
  assert.equal(evaluate15mBullish3CandleGap(onlyTwoComplete, { nowMs: istTs("2026-12-02", 10, 5) * 1000 }), null);
});

test("5. Correct chronological indexing regardless of input order", () => {
  const nowMs = istTs("2026-12-02", 10, 5) * 1000;
  const unsorted: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 45), open: 210, high: 220, low: 205, close: 215, isComplete: true }, // Candle 3
    { timestamp: istTs("2026-12-02", 9, 15), open: 100, high: 150, low: 95, close: 145, isComplete: true },  // Candle 1
    { timestamp: istTs("2026-12-02", 9, 30), open: 145, high: 180, low: 140, close: 175, isComplete: true }, // Candle 2
  ];

  const res = evaluate15mBullish3CandleGap(unsorted, { nowMs, tradingDateIST: "2026-12-02" });
  assert.ok(res);
  assert.equal(res.candle1.timestamp, istTs("2026-12-02", 9, 15));
  assert.equal(res.candle3.timestamp, istTs("2026-12-02", 9, 45));
  assert.equal(res.bullish, true);
});

test("6. Same-day first eligible scan: 9:45 has only 2 candles (null); 10:00+ has 3 candles (eligible)", () => {
  const candlesWithPrevDay: Candle15m[] = [
    { timestamp: istTs("2026-12-01", 15, 15), open: 90, high: 95, low: 89, close: 94, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 15), open: 100, high: 105, low: 99, close: 104, isComplete: true },
    { timestamp: istTs("2026-12-02", 9, 30), open: 104, high: 112, low: 103, close: 110, isComplete: true },
  ];

  // At 09:46 IST on 2026-12-02, only 2 same-day candles exist -> must NOT mix previous day's 15:15 candle
  const at946 = evaluate15mBullish3CandleGap(candlesWithPrevDay, {
    nowMs: istTs("2026-12-02", 9, 46) * 1000,
    tradingDateIST: "2026-12-02",
  });
  assert.equal(at946, null);

  // Schedule check for same-day 3-candle eligibility
  const sched946 = isEligible15mScanTime(new Date(istTs("2026-12-02", 9, 46) * 1000), {
    requireSameDay3Candles: true,
  });
  assert.equal(sched946.eligible, false);

  const sched1001 = isEligible15mScanTime(new Date(istTs("2026-12-02", 10, 1) * 1000), {
    requireSameDay3Candles: true,
  });
  assert.equal(sched1001.eligible, true);
});

test("7 & 8. Dynamic atomic replacement: new company appears & old company disappears (deduplicated)", () => {
  const scan1 = deduplicateBySymbol([
    { nse_symbol: "trent", company_name: "Trent Limited" },
    { nse_symbol: "TRENT", company_name: "Trent Limited" },
    { nse_symbol: "BHEL", company_name: "Bharat Heavy Electricals" },
  ]);
  assert.equal(scan1.length, 2);

  // Next 15m scan: BHEL stops matching, RELIANCE newly matches
  let currentList = scan1;
  const scan2 = deduplicateBySymbol([
    { nse_symbol: "TRENT", company_name: "Trent Limited" },
    { nse_symbol: "RELIANCE", company_name: "Reliance Industries" },
  ]);
  currentList = scan2; // Atomic replacement (not accumulated)

  assert.deepEqual(
    currentList.map((c) => c.nse_symbol),
    ["TRENT", "RELIANCE"]
  );

  // Scan with 0 matches replaces previous list with empty list
  currentList = deduplicateBySymbol([]);
  assert.equal(currentList.length, 0);
});

test("9. Duplicate scan prevention via ScanExecutionGuard", async () => {
  const guard = new ScanExecutionGuard();
  let runs = 0;

  const first = await guard.runGuarded("2026-12-02_10:15", async () => {
    runs++;
    return "ok";
  });
  assert.equal(first.executed, true);
  assert.equal(runs, 1);

  const duplicate = await guard.runGuarded("2026-12-02_10:15", async () => {
    runs++;
    return "should-not-run";
  });
  assert.equal(duplicate.executed, false);
  assert.equal(runs, 1);
});

test("10. Market holiday & weekend handling (including special trading sessions)", () => {
  // Christmas 2026-12-25 (Friday, official NSE holiday)
  const holidayCheck = isEligible15mScanTime(new Date("2026-12-25T11:01:00+05:30"));
  assert.equal(holidayCheck.eligible, false);
  assert.equal(holidayCheck.reason, "NSE Holiday");

  // Saturday 2026-12-05 (weekend)
  const weekendCheck = isEligible15mScanTime(new Date("2026-12-05T11:01:00+05:30"));
  assert.equal(weekendCheck.eligible, false);
  assert.equal(weekendCheck.reason, "Weekend");

  // Special Muhurat / Saturday session override
  const specialCheck = isEligible15mScanTime(new Date("2026-12-05T11:01:00+05:30"), {
    specialTradingSessions: new Set(["2026-12-05"]),
  });
  assert.equal(specialCheck.eligible, true);
});

test("11. API failure and retry handling via retryWithBackoff", async () => {
  let attempts = 0;
  const result = await retryWithBackoff(
    async () => {
      attempts++;
      if (attempts < 3) {
        throw new Error("Transient 503");
      }
      return { ok: true, count: 2 };
    },
    { maxAttempts: 3, baseDelayMs: 10 }
  );
  assert.equal(attempts, 3);
  assert.equal(result.ok, true);

  await assert.rejects(
    retryWithBackoff(
      async () => {
        throw new Error("Persistent failure");
      },
      { maxAttempts: 2, baseDelayMs: 10 }
    ),
    /Persistent failure/
  );
});

test("12. detectBullishGap return shape & NSE single-stock Futures universe normalization", () => {
  const nowMs = istTs("2026-12-02", 10, 5) * 1000;
  const candles: Candle15m[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 990, high: 1000, low: 985, close: 995 },
    { timestamp: istTs("2026-12-02", 9, 30), open: 1005, high: 1150, low: 1002, close: 1140 },
    { timestamp: istTs("2026-12-02", 9, 45), open: 1210, high: 1250, low: 1200, close: 1205 },
  ];

  const sig = detectBullishGap(candles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.ok(sig);
  assert.equal(sig.signal, "BULLISH");
  assert.equal(sig.gap, 200);
  assert.equal(sig.candle1High, 1000);
  assert.equal(sig.candle3Low, 1200);

  // Exclude index futures, allow non-NIFTY50 single-stock Futures
  assert.equal(isSingleStockFuture("NIFTY"), false);
  assert.equal(isSingleStockFuture("BANKNIFTY"), false);
  assert.equal(isSingleStockFuture("FINNIFTY"), false);
  assert.equal(isSingleStockFuture("DIXON"), true);
  assert.equal(isSingleStockFuture("FORCEMOT"), true);
  assert.equal(normalizeNseSymbol(" m&m.ns "), "M&M");
  assert.equal(toYahooSymbol("M&M"), "M&M.NS");
});
