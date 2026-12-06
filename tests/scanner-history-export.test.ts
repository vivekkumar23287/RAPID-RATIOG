import test from "node:test";
import assert from "node:assert/strict";
import * as xlsx from "xlsx";
import {
  buildPreviewExcelWorkbook,
  buildPreviewPdfDocument,
  buildPreviewWordDocument,
  EXPORT_WORKSHEETS,
  type PreviewExportRow,
} from "../src/lib/scanner-history-export";

const SAMPLE_EDITED_ROWS: PreviewExportRow[] = [
  {
    trading_date: "2026-12-10",
    company_name: "Edited Reliance Name",
    normalized_symbol: "RELIANCE",
    trick_number: 1,
    scanner_category: "GAP_UP",
    first_detected_ist: "09:31 AM",
  },
  {
    trading_date: "2026-12-10",
    company_name: "TCS Custom",
    normalized_symbol: "TCS",
    trick_number: 2,
    scanner_category: "15M_BULLISH",
    first_detected_ist: "10:00 AM",
  },
  {
    trading_date: "2026-12-10",
    company_name: "Infosys RSI",
    normalized_symbol: "INFY",
    trick_number: 3,
    scanner_category: "5M_RSI_60",
    first_detected_ist: "10:05 AM",
  },
];

test("1. Preview Excel export creates all 10 worksheets for All Tricks and reflects preview edits", () => {
  const buf = buildPreviewExcelWorkbook(SAMPLE_EDITED_ROWS, [1, 2, 3]);
  const wb = xlsx.read(buf, { type: "buffer" });

  assert.equal(wb.SheetNames.length, 10);
  assert.deepEqual(
    wb.SheetNames,
    EXPORT_WORKSHEETS.map((w) => w.sheetName)
  );

  const gapUpRows = xlsx.utils.sheet_to_json<Record<string, string>>(wb.Sheets["Trick 1 — Gap Up"]);
  assert.equal(gapUpRows.length, 1);
  assert.equal(gapUpRows[0]["Company Name"], "Edited Reliance Name");
  assert.equal(gapUpRows[0]["Trading Date"], "10-12-2026");

  // Multi-trick selection (Trick 1 + Trick 3 => 6 sheets)
  const wb13 = xlsx.read(buildPreviewExcelWorkbook(SAMPLE_EDITED_ROWS, [1, 3]), { type: "buffer" });
  assert.equal(wb13.SheetNames.length, 6);
});

test("2. Preview Word (.docx) export generates a valid DOCX archive", async () => {
  const buf = await buildPreviewWordDocument(SAMPLE_EDITED_ROWS, [1, 2, 3], "2026-12-10", "2026-12-10");
  assert.ok(buf.length > 500);
  assert.equal(buf.subarray(0, 2).toString("utf8"), "PK");
});

test("3. Preview PDF (.pdf) export generates a valid PDF document", () => {
  const buf = buildPreviewPdfDocument(SAMPLE_EDITED_ROWS, [1, 2, 3], "2026-12-10", "2026-12-10");
  assert.ok(buf.length > 500);
  assert.equal(buf.subarray(0, 5).toString("utf8"), "%PDF-");
});
