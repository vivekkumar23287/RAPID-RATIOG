import { NextResponse } from "next/server";
import { executeSmartRefresh } from "@/lib/smart-refresh";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const result = await executeSmartRefresh();
    return NextResponse.json(result, {
      status: result.success ? 200 : 502,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error: any) {
    console.error("[API] /api/new-trick/refresh error:", error);
    return NextResponse.json(
      {
        success: false,
        partialFailure: true,
        error: "Failed to refresh scanner data",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
