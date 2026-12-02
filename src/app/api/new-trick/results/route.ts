import { NextRequest, NextResponse } from "next/server";
import { getGapSignals, get3CGapSignals } from "@/lib/new-trick-db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date") || undefined;

    // Fetch both Trick 1 (Gap Up & Down) and Trick 2 (3-Candle Gap) concurrently
    let [t1Results, t2Results] = await Promise.all([
      getGapSignals({ date }),
      get3CGapSignals({ date }),
    ]);

    // Trigger initial scan if Trick 1 is empty OR Trick 2 hasn't been scanned today yet (isPending)
    const t1Empty = t1Results.gapUps.length === 0 && t1Results.gapDowns.length === 0;
    const t2NeedsInitialScan = t2Results.isToday && t2Results.isPending;

    if (t1Empty || t2NeedsInitialScan) {
      try {
        const { runFullChartinkScan, run3CGapScan } = await import("@/lib/chartink-scanner");
        const tasks: Promise<any>[] = [];
        if (t1Empty) tasks.push(runFullChartinkScan());
        if (t2NeedsInitialScan) tasks.push(run3CGapScan({ forceScan: false }));
        await Promise.allSettled(tasks);

        // Re-read populated records
        [t1Results, t2Results] = await Promise.all([
          getGapSignals({ date }),
          get3CGapSignals({ date }),
        ]);
      } catch (scanErr: any) {
        console.warn("[API] Results auto-initial-scan warning:", scanErr.message);
      }
    }

    // Current IST formatted timestamp
    const nowIST = new Date().toLocaleTimeString("en-US", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    return NextResponse.json({
      success: true,
      date: t1Results.date,
      isToday: t1Results.isToday,
      isPendingT1: t1Results.isPending,
      isPendingT2: t2Results.isPending,
      m15UpLastScannedAt: t2Results.lastScannedAtIST || null,
      m15UpStatus: t2Results.m15UpStatus || (t2Results.isPending ? "PENDING" : "SUCCESS"),
      m15UpError: t2Results.m15UpError || null,
      scannerMeta: t2Results.scannerMeta || null,
      // Trick 1
      gapUps: t1Results.gapUps.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      gapDowns: t1Results.gapDowns.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      // Trick 2 (3-Candle Gap)
      m15Up: t2Results.m15Up.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      m15Down: t2Results.m15Down.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      h1Up: t2Results.h1Up.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      h1Down: t2Results.h1Down.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      lastRefreshedAt: nowIST,
    });
  } catch (error: any) {
    console.error("[API] /api/new-trick/results error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Failed to retrieve New Trick gap results",
        gapUps: [],
        gapDowns: [],
        m15Up: [],
        m15Down: [],
        h1Up: [],
        h1Down: [],
      },
      { status: 500 }
    );
  }
}
