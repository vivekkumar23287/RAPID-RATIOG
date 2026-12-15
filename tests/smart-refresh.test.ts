import test from "node:test";
import assert from "node:assert/strict";
import {
  getLatestRequiredTrick1Date,
  getLatestCompleted15mSlot,
  getLatestCompleted1hSlot,
  isTrick1DataFresh,
  isTrick2ScannerFresh,
} from "../src/lib/smart-refresh-helpers";

test("1. Trick 1 required date respects 9:31 AM IST and market holidays", () => {
  assert.equal(getLatestRequiredTrick1Date(new Date("2026-12-04T10:00:00+05:30")), "2026-12-04");
  assert.equal(getLatestRequiredTrick1Date(new Date("2026-12-04T09:20:00+05:30")), "2026-12-03");
  assert.equal(getLatestRequiredTrick1Date(new Date("2026-12-05T12:00:00+05:30")), "2026-12-04");
  assert.equal(getLatestRequiredTrick1Date(new Date("2026-12-25T11:00:00+05:30")), "2026-12-24");
});

test("2. Trick 1 freshness checks date, status, and completeness (not timestamp alone)", () => {
  assert.equal(
    isTrick1DataFresh({
      requiredDate: "2026-12-04",
      storedDate: "2026-12-04",
      lastScanStatus: "SUCCESS",
      gapUpsCount: 2,
      gapDownsCount: 1,
      isPending: false,
    }),
    true
  );

  assert.equal(
    isTrick1DataFresh({
      requiredDate: "2026-12-04",
      storedDate: "2026-12-03",
      lastScanStatus: "SUCCESS",
      gapUpsCount: 2,
      gapDownsCount: 1,
      isPending: false,
    }),
    false
  );

  assert.equal(
    isTrick1DataFresh({
      requiredDate: "2026-12-04",
      storedDate: "2026-12-04",
      lastScanStatus: "FAILED",
      gapUpsCount: 0,
      gapDownsCount: 0,
      isPending: false,
    }),
    false
  );
});

test("3. Trick 2 completed candle slots update independently for 15m and 1h", () => {
  const t1 = new Date("2026-12-04T12:18:00+05:30");
  const s15_1 = getLatestCompleted15mSlot(t1);
  const s1h_1 = getLatestCompleted1hSlot(t1);
  assert.equal(s15_1.slotKey, "2026-12-04_15m_12:15");
  assert.equal(s1h_1.slotKey, "2026-12-04_1h_12:00");

  assert.equal(
    isTrick2ScannerFresh({ status: "SUCCESS", candleSlotKey: "2026-12-04_15m_12:00" }, s15_1.slotKey),
    false
  );
  assert.equal(
    isTrick2ScannerFresh({ status: "SUCCESS", candleSlotKey: "2026-12-04_1h_12:00" }, s1h_1.slotKey),
    true
  );

  const s15_2 = getLatestCompleted15mSlot(new Date("2026-12-04T12:22:00+05:30"));
  assert.equal(
    isTrick2ScannerFresh({ status: "SUCCESS", candleSlotKey: "2026-12-04_15m_12:15" }, s15_2.slotKey),
    true
  );
});

test("4. Market closure / post-market uses 15:30 IST completed slot", () => {
  const weekend15m = getLatestCompleted15mSlot(new Date("2026-12-05T14:00:00+05:30"));
  const weekend1h = getLatestCompleted1hSlot(new Date("2026-12-05T14:00:00+05:30"));
  assert.equal(weekend15m.slotKey, "2026-12-04_15m_15:30");
  assert.equal(weekend1h.slotKey, "2026-12-04_1h_15:30");
});
