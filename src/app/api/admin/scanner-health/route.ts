import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getAllScannersHealth } from "@/lib/scanner-monitor";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const expectedSecret = process.env.CRON_SECRET || process.env.WORKER_SECRET || "rapidratio-chartink-secret";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const hasSecret = bearerToken === expectedSecret;

    if (!hasSecret) {
      const { userId } = await auth();
      if (!userId) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
      }
    }

    const health = await getAllScannersHealth();
    return NextResponse.json({
      success: true,
      generatedAt: new Date().toISOString(),
      ...health,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to load scanner health" },
      { status: 500 }
    );
  }
}
