import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  buildScannerHistoryWorkbook,
  formatIndianDate,
  normalizeTrickFilter,
  queryScannerHistory,
  validateDateRange,
} from "@/lib/scanner-history";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const check = validateDateRange(searchParams.get("from"), searchParams.get("to"));
    if (!check.valid) {
      return NextResponse.json({ success: false, error: check.error }, { status: 400 });
    }
    const trickFilter = normalizeTrickFilter(searchParams.get("trick"));

    const { rows, byCategory } = await queryScannerHistory({
      fromDate: check.fromDate,
      toDate: check.toDate,
    });

    const filteredRows =
      trickFilter === "ALL"
        ? rows
        : rows.filter((r) => String(r.trick_number) === trickFilter);

    if (filteredRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          empty: true,
          error: `No saved scanner records found between ${formatIndianDate(check.fromDate)} and ${formatIndianDate(check.toDate)}.`,
        },
        { status: 404 }
      );
    }

    const buffer = buildScannerHistoryWorkbook(byCategory, trickFilter);
    const trickSuffix = trickFilter === "ALL" ? "All_Tricks" : `Trick_${trickFilter}`;
    const fileName = `Scanner_History_${trickSuffix}_${formatIndianDate(check.fromDate)}_to_${formatIndianDate(check.toDate)}.xlsx`;

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error: any) {
    console.error("[API] /api/history/scanners/export error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to generate Excel export" },
      { status: 500 }
    );
  }
}
