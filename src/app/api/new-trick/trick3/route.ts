import { NextResponse } from "next/server";
import { loadTrick3Snapshot, runTrick3RsiScan } from "@/lib/trick3-rsi";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snap = await loadTrick3Snapshot();
    const isEmptyOrStale =
      !snap.lastScannedAtIST ||
      (snap.updatedAt && Date.now() - new Date(snap.updatedAt).getTime() >= 5 * 60 * 1000);

    const finalSnap = isEmptyOrStale ? await runTrick3RsiScan({ forceScan: false }) : snap;
    return NextResponse.json(
      {
        success: true,
        ...finalSnap,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: any) {
    console.error("[API] GET /api/new-trick/trick3 error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to load Trick 3 RSI data" },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const snap = await runTrick3RsiScan({ forceScan: true });
    const anySuccess = Object.values(snap.scannerMeta).some((m) => m.status === "SUCCESS");
    return NextResponse.json(
      {
        success: anySuccess,
        ...snap,
      },
      { status: anySuccess ? 200 : 502, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: any) {
    console.error("[API] POST /api/new-trick/trick3 error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to refresh Trick 3 RSI data" },
      { status: 500 }
    );
  }
}
