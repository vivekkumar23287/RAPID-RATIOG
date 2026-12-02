import test from "node:test";
import assert from "node:assert/strict";
import {
  detect15mBearish,
  detect1hBullish,
  detect1hBearish,
  evaluate15mBearish,
  evaluate1hBullish,
  evaluate1hBearish,
  isEligible1hScanTime,
  type CandleOHLC,
} from "../src/lib/trick2-remaining-scanners";
import { deduplicateBySymbol } from "../src/lib/trick2-15m-bullish";

function istTs(dateStr: string, hh: number, mm: number): number {
  const iso = `${dateStr}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`;
  return Math.floor(new Date(iso).getTime() / 1000);
}

test("1. Scanner 2 (15m Bearish): strict c3.high < c1.low", () => {
  const c1: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 15), open: 505, high: 510, low: 500, close: 502, isComplete: true, timeframe: "15m" };
  const c2: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 30), open: 502, high: 504, low: 495, close: 496, isComplete: true, timeframe: "15m" };
  const c3Valid: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 45), open: 496, high: 499.9, low: 490, close: 492, isComplete: true, timeframe: "15m" };
  const c3Equal: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 45), open: 496, high: 500, low: 490, close: 492, isComplete: true, timeframe: "15m" };
  const c3NoGap: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 45), open: 496, high: 505, low: 490, close: 492, isComplete: true, timeframe: "15m" };

  assert.equal(detect15mBearish([c1, c2, c3Valid]), true);
  assert.equal(detect15mBearish([c1, c2, c3Equal]), false); // equal boundary must fail
  assert.equal(detect15mBearish([c1, c2, c3NoGap]), false);
});

test("2. Scanner 3 (1h Bullish): strict c3.low > c1.high", () => {
  const c1: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 15), open: 990, high: 1000, low: 985, close: 995, isComplete: true, timeframe: "1h" };
  const c2: CandleOHLC = { timestamp: istTs("2026-12-02", 10, 15), open: 995, high: 1020, low: 990, close: 1015, isComplete: true, timeframe: "1h" };
  const c3Valid: CandleOHLC = { timestamp: istTs("2026-12-02", 11, 15), open: 1015, high: 1030, low: 1000.05, close: 1025, isComplete: true, timeframe: "1h" };
  const c3Equal: CandleOHLC = { timestamp: istTs("2026-12-02", 11, 15), open: 1015, high: 1030, low: 1000, close: 1025, isComplete: true, timeframe: "1h" };

  assert.equal(detect1hBullish([c1, c2, c3Valid]), true);
  assert.equal(detect1hBullish([c1, c2, c3Equal]), false);
});

test("3. Scanner 4 (1h Bearish): strict c3.high < c1.low", () => {
  const c1: CandleOHLC = { timestamp: istTs("2026-12-02", 9, 15), open: 1010, high: 1020, low: 1000, close: 1005, isComplete: true, timeframe: "1h" };
  const c2: CandleOHLC = { timestamp: istTs("2026-12-02", 10, 15), open: 1005, high: 1010, low: 990, close: 995, isComplete: true, timeframe: "1h" };
  const c3Valid: CandleOHLC = { timestamp: istTs("2026-12-02", 11, 15), open: 995, high: 999.95, low: 980, close: 985, isComplete: true, timeframe: "1h" };
  const c3Equal: CandleOHLC = { timestamp: istTs("2026-12-02", 11, 15), open: 995, high: 1000, low: 980, close: 985, isComplete: true, timeframe: "1h" };

  assert.equal(detect1hBearish([c1, c2, c3Valid]), true);
  assert.equal(detect1hBearish([c1, c2, c3Equal]), false);
});

test("4. Incomplete candles & timeframe separation", () => {
  // At 12:30 IST, the 12:15-13:15 1h candle is still forming!
  const nowMs = istTs("2026-12-02", 12, 30) * 1000;
  const mixedCandles: CandleOHLC[] = [
    { timestamp: istTs("2026-12-02", 9, 15), open: 100, high: 110, low: 95, close: 105, timeframe: "1h" },
    { timestamp: istTs("2026-12-02", 10, 15), open: 105, high: 115, low: 100, close: 112, timeframe: "1h" },
    { timestamp: istTs("2026-12-02", 11, 15), open: 112, high: 114, low: 108, close: 110, timeframe: "1h" }, // 108 <= 110 -> false
    { timestamp: istTs("2026-12-02", 12, 15), open: 120, high: 130, low: 119, close: 125, timeframe: "1h" }, // Incomplete!
    // 15m candle must be ignored by 1h evaluator
    { timestamp: istTs("2026-12-02", 11, 45), open: 150, high: 160, low: 149, close: 155, timeframe: "15m" },
  ];

  const ev1hBull = evaluate1hBullish(mixedCandles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.equal(ev1hBull.matched, false);
  assert.equal(ev1hBull.candle3Time, istTs("2026-12-02", 11, 15));

  const ev15mBear = evaluate15mBearish(mixedCandles, { nowMs, tradingDateIST: "2026-12-02" });
  assert.equal(ev15mBear.matched, false);
});

test("5. 1h schedule eligibility (trading day, holiday, outside hours)", () => {
  assert.equal(isEligible1hScanTime(new Date("2026-12-02T11:16:00+05:30")).eligible, true);
  assert.equal(isEligible1hScanTime(new Date("2026-12-02T09:45:00+05:30")).eligible, false);
  assert.equal(isEligible1hScanTime(new Date("2026-12-25T11:16:00+05:30")).eligible, false); // Christmas
});

test("6. Historical removal & same-company reappearance when new valid gap forms", () => {
  // Scan 1: PERSISTENT matches
  let active = deduplicateBySymbol([
    { nse_symbol: "PERSISTENT", company_name: "Persistent Systems" },
    { nse_symbol: "TVSMOTOR", company_name: "TVS Motor" },
  ]);
  assert.equal(active.length, 2);

  // Scan 2: PERSISTENT no longer matches -> removed atomically
  active = deduplicateBySymbol([
    { nse_symbol: "TVSMOTOR", company_name: "TVS Motor" },
  ]);
  assert.deepEqual(active.map((x) => x.nse_symbol), ["TVSMOTOR"]);

  // Scan 3: PERSISTENT forms a new valid gap -> reappears cleanly
  active = deduplicateBySymbol([
    { nse_symbol: "TVSMOTOR", company_name: "TVS Motor" },
    { nse_symbol: "PERSISTENT", company_name: "Persistent Systems" },
  ]);
  assert.deepEqual(active.map((x) => x.nse_symbol), ["TVSMOTOR", "PERSISTENT"]);
});
