import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  buildScannerHistoryWorkbook,
  formatIndianDate,
  normalizeTrickFilter,
  queryScannerHistory,
  validateDateRange,
} from "@/lib/scanner-history";
import {
  buildPreviewExcelWorkbook,
  buildPreviewPdfDocument,
  buildPreviewWordDocument,
  type PreviewExportRow,
} from "@/lib/scanner-history-export";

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
    console.error("[API] GET /api/history/scanners/export error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to generate Excel export" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const format = String(body?.format || "xlsx").toLowerCase();
    if (!["xlsx", "docx", "pdf"].includes(format)) {
      return NextResponse.json({ success: false, error: "Unsupported export format." }, { status: 400 });
    }

    const check = validateDateRange(body?.fromDate, body?.toDate);
    if (!check.valid) {
      return NextResponse.json({ success: false, error: check.error }, { status: 400 });
    }

    const selectedTricks: number[] = Array.isArray(body?.selectedTricks)
      ? body.selectedTricks.map(Number).filter((n: number) => n === 1 || n === 2 || n === 3)
      : [1, 2, 3];

    const rows: PreviewExportRow[] = Array.isArray(body?.rows) ? body.rows : [];
    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, empty: true, error: "No rows selected for export." },
        { status: 400 }
      );
    }

    const trickSuffix =
      selectedTricks.length === 3 || selectedTricks.length === 0
        ? "All_Tricks"
        : `Trick_${selectedTricks.join("_")}`;
    const baseName = `Scanner_History_${trickSuffix}_${formatIndianDate(check.fromDate)}_to_${formatIndianDate(check.toDate)}`;

    if (format === "xlsx") {
      const buffer = buildPreviewExcelWorkbook(rows, selectedTricks);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${baseName}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "docx") {
      const buffer = await buildPreviewWordDocument(rows, selectedTricks, check.fromDate, check.toDate);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${baseName}.docx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const buffer = buildPreviewPdfDocument(rows, selectedTricks, check.fromDate, check.toDate);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${baseName}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error: any) {
    console.error("[API] POST /api/history/scanners/export error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to export scanner history" },
      { status: 500 }
    );
  }
}
