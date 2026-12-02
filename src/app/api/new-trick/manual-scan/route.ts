import { NextRequest, NextResponse } from "next/server";
import { runFullChartinkScan, run3CGapScan } from "@/lib/chartink-scanner";
import { getGapSignals, get3CGapSignals } from "@/lib/new-trick-db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    console.log("[API] Manual scan triggered for New Trick (Trick 1 & Trick 2)...");

    // Run both scans concurrently
    const [t1Outcome, t2Outcome] = await Promise.all([
      runFullChartinkScan({ forceScan: true }),
      run3CGapScan({ forceScan: true }),
    ]);

    // Fetch updated signals from DB/cache
    const [updatedT1, updatedT2] = await Promise.all([
      getGapSignals({ date: t1Outcome.tradingDate }),
      get3CGapSignals({ date: t1Outcome.tradingDate }),
    ]);

    const gapUps = updatedT1.gapUps.length > 0 ? updatedT1.gapUps : t1Outcome.gapUps;
    const gapDowns = updatedT1.gapDowns.length > 0 ? updatedT1.gapDowns : t1Outcome.gapDowns;

    // For Trick 2, always use the fresh scan outcome when each scanner succeeded (even if 0 matches!)
    const meta = t2Outcome.scannerMeta || updatedT2.scannerMeta;
    const m15Up = meta?.m15Up?.status === "SUCCESS" ? t2Outcome.m15Up : updatedT2.m15Up;
    const m15Down = meta?.m15Down?.status === "SUCCESS" ? t2Outcome.m15Down : updatedT2.m15Down;
    const h1Up = meta?.h1Up?.status === "SUCCESS" ? t2Outcome.h1Up : updatedT2.h1Up;
    const h1Down = meta?.h1Down?.status === "SUCCESS" ? t2Outcome.h1Down : updatedT2.h1Down;

    // Current IST time string
    const nowIST = new Date().toLocaleTimeString("en-US", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    return NextResponse.json({
      success: t1Outcome.success || t2Outcome.success,
      tradingDate: t1Outcome.tradingDate,
      m15UpLastScannedAt: t2Outcome.lastScannedAtIST || updatedT2.lastScannedAtIST || null,
      m15UpStatus: t2Outcome.m15UpStatus || updatedT2.m15UpStatus || "SUCCESS",
      m15UpError: t2Outcome.m15UpError || updatedT2.m15UpError || null,
      scannerMeta: meta || null,
      gapUps: gapUps.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      gapDowns: gapDowns.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      m15Up: m15Up.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      m15Down: m15Down.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      h1Up: h1Up.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      h1Down: h1Down.map((s) => ({
        company_name: s.company_name,
        nse_symbol: s.nse_symbol,
      })),
      lastRefreshedAt: nowIST,
    });
  } catch (error: any) {
    console.error("[API] /api/new-trick/manual-scan error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Failed to execute manual scan",
      },
      { status: 500 }
    );
  }
}
