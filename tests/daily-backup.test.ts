import test from "node:test";
import assert from "node:assert/strict";
import { getTargetBackupTradingDate } from "../src/lib/daily-backup-helpers";

test("1. At 4:00 PM IST on an NSE trading day, target backup date is today", () => {
  const res = getTargetBackupTradingDate(new Date("2026-12-04T16:00:00+05:30"));
  assert.equal(res.isTradingDayNow, true);
  assert.equal(res.isAtOrAfter4PM, true);
  assert.equal(res.latestFinalizableTradingDate, "2026-12-04");
});

test("2. Before 4:00 PM IST on a trading day, recovery target is the previous trading day", () => {
  const res = getTargetBackupTradingDate(new Date("2026-12-04T15:45:00+05:30"));
  assert.equal(res.isTradingDayNow, true);
  assert.equal(res.isAtOrAfter4PM, false);
  assert.equal(res.latestFinalizableTradingDate, "2026-12-03");
});

test("3. Weekends and NSE holidays skip today and target the most recent completed trading day for recovery", () => {
  const sunday = getTargetBackupTradingDate(new Date("2026-12-06T16:00:00+05:30"));
  assert.equal(sunday.isTradingDayNow, false);
  assert.equal(sunday.isAtOrAfter4PM, false);
  assert.equal(sunday.latestFinalizableTradingDate, "2026-12-04");

  const christmas = getTargetBackupTradingDate(new Date("2026-12-25T16:00:00+05:30"));
  assert.equal(christmas.isTradingDayNow, false);
  assert.equal(christmas.isAtOrAfter4PM, false);
  assert.equal(christmas.latestFinalizableTradingDate, "2026-12-24");
});
