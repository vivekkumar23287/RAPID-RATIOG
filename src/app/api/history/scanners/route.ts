import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  getScannerHistoryDateBounds,
  normalizeTrickFilter,
  queryScannerHistory,
  validateDateRange,
} from "@/lib/scanner-history";
import { recoverMissedDailyBackupIfNeeded } from "@/lib/daily-backup";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await recoverMissedDailyBackupIfNeeded().catch(() => {});
    const { searchParams } = new URL(req.url);
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");
    const bounds = await getScannerHistoryDateBounds();

    if (!fromParam && !toParam) {
      return NextResponse.json({
        success: true,
        earliestDate: bounds.earliestDate,
        latestDate: bounds.latestDate,
        totalRecords: bounds.totalRecords,
      });
    }

    const check = validateDateRange(fromParam, toParam);
    if (!check.valid) {
      return NextResponse.json(
        {
          success: false,
          error: check.error,
          earliestDate: bounds.earliestDate,
          latestDate: bounds.latestDate,
        },
        { status: 400 }
      );
    }

    const trickFilter = normalizeTrickFilter(searchParams.get("trick"));
    const tricksParam = searchParams.get("tricks");
    const allowedTricks = tricksParam
      ? new Set(
          tricksParam
            .split(",")
            .map((t) => Number(t.trim()))
            .filter((n) => n === 1 || n === 2 || n === 3)
        )
      : trickFilter === "ALL"
      ? new Set([1, 2, 3])
      : new Set([Number(trickFilter)]);

    const result = await queryScannerHistory({
      fromDate: check.fromDate,
      toDate: check.toDate,
    });
    const filteredRows = result.rows.filter((r) => allowedTricks.has(Number(r.trick_number)));

    return NextResponse.json({
      success: true,
      fromDate: check.fromDate,
      toDate: check.toDate,
      trick: trickFilter,
      selectedTricks: Array.from(allowedTricks).sort(),
      earliestDate: bounds.earliestDate,
      latestDate: bounds.latestDate,
      totalRecords: filteredRows.length,
      counts: {
        gapUp: result.byCategory.GAP_UP.length,
        gapDown: result.byCategory.GAP_DOWN.length,
        m15Bullish: result.byCategory["15M_BULLISH"].length,
        m15Bearish: result.byCategory["15M_BEARISH"].length,
        h1Bullish: result.byCategory["1H_BULLISH"].length,
        h1Bearish: result.byCategory["1H_BEARISH"].length,
        rsi5m: result.byCategory["5M_RSI_60"].length,
        rsi15m: result.byCategory["15M_RSI_60"].length,
        rsi30m: result.byCategory["30M_RSI_60"].length,
        rsi1h: result.byCategory["1H_RSI_60"].length,
      },
      data: filteredRows,
    });
  } catch (error: any) {
    console.error("[API] /api/history/scanners error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to query scanner history" },
      { status: 500 }
    );
  }
}
