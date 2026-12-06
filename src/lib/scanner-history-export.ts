import * as xlsx from "xlsx";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { normalizeDailySymbol } from "./daily-add-only";
import { formatIndianDate, type ScannerCategory } from "./scanner-history-helpers";

export interface PreviewExportRow {
  trading_date: string;
  company_name: string;
  normalized_symbol: string;
  trick_number: 1 | 2 | 3;
  scanner_category: ScannerCategory;
  first_detected_ist: string;
}

export const EXPORT_WORKSHEETS: Array<{
  category: ScannerCategory;
  sheetName: string;
  trickNumber: 1 | 2 | 3;
  trickLabel: string;
  scannerLabel: string;
}> = [
  { category: "GAP_UP", sheetName: "Trick 1 — Gap Up", trickNumber: 1, trickLabel: "Trick 1", scannerLabel: "Gap Up" },
  { category: "GAP_DOWN", sheetName: "Trick 1 — Gap Down", trickNumber: 1, trickLabel: "Trick 1", scannerLabel: "Gap Down" },
  { category: "15M_BULLISH", sheetName: "Trick 2 — 15m Bullish", trickNumber: 2, trickLabel: "Trick 2", scannerLabel: "15m Bullish" },
  { category: "15M_BEARISH", sheetName: "Trick 2 — 15m Bearish", trickNumber: 2, trickLabel: "Trick 2", scannerLabel: "15m Bearish" },
  { category: "1H_BULLISH", sheetName: "Trick 2 — 1h Bullish", trickNumber: 2, trickLabel: "Trick 2", scannerLabel: "1h Bullish" },
  { category: "1H_BEARISH", sheetName: "Trick 2 — 1h Bearish", trickNumber: 2, trickLabel: "Trick 2", scannerLabel: "1h Bearish" },
  { category: "5M_RSI_60", sheetName: "Trick 3 — 5m RSI", trickNumber: 3, trickLabel: "Trick 3", scannerLabel: "5m RSI Above 60" },
  { category: "15M_RSI_60", sheetName: "Trick 3 — 15m RSI", trickNumber: 3, trickLabel: "Trick 3", scannerLabel: "15m RSI Above 60" },
  { category: "30M_RSI_60", sheetName: "Trick 3 — 30m RSI", trickNumber: 3, trickLabel: "Trick 3", scannerLabel: "30m RSI Above 60" },
  { category: "1H_RSI_60", sheetName: "Trick 3 — 1h RSI", trickNumber: 3, trickLabel: "Trick 3", scannerLabel: "1h RSI Above 60" },
];

export function groupPreviewRowsByCategory(
  rows: PreviewExportRow[],
  selectedTricks: number[]
): Map<ScannerCategory, PreviewExportRow[]> {
  const allowedTricks = new Set(selectedTricks.length > 0 ? selectedTricks : [1, 2, 3]);
  const grouped = new Map<ScannerCategory, PreviewExportRow[]>();
  const seen = new Set<string>();

  for (const wsDef of EXPORT_WORKSHEETS) {
    if (allowedTricks.has(wsDef.trickNumber)) {
      grouped.set(wsDef.category, []);
    }
  }

  for (const r of rows || []) {
    if (!allowedTricks.has(Number(r.trick_number))) continue;
    const list = grouped.get(r.scanner_category);
    if (!list) continue;
    const sym = normalizeDailySymbol(r.normalized_symbol);
    const dedupeKey = `${r.trading_date}|${r.scanner_category}|${sym}`;
    if (!sym || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    list.push({
      ...r,
      normalized_symbol: sym,
    });
  }

  return grouped;
}

export function buildPreviewExcelWorkbook(
  rows: PreviewExportRow[],
  selectedTricks: number[]
): Buffer {
  const wb = xlsx.utils.book_new();
  const grouped = groupPreviewRowsByCategory(rows, selectedTricks);

  for (const wsDef of EXPORT_WORKSHEETS) {
    const items = grouped.get(wsDef.category);
    if (!items) continue;

    const sheetRows = items.map((item) => ({
      "Trading Date": formatIndianDate(item.trading_date),
      "Company Name": item.company_name,
      "NSE Code": item.normalized_symbol,
      "First Detected": item.first_detected_ist,
    }));

    const headers = ["Trading Date", "Company Name", "NSE Code", "First Detected"];
    const ws =
      sheetRows.length > 0
        ? xlsx.utils.json_to_sheet(sheetRows)
        : xlsx.utils.aoa_to_sheet([headers]);

    ws["!cols"] = [{ wch: 15 }, { wch: 30 }, { wch: 16 }, { wch: 18 }];
    ws["!autofilter"] = { ref: `A1:D${Math.max(1, sheetRows.length + 1)}` };
    xlsx.utils.book_append_sheet(wb, ws, wsDef.sheetName.slice(0, 31));
  }

  return xlsx.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export async function buildPreviewWordDocument(
  rows: PreviewExportRow[],
  selectedTricks: number[],
  fromDate: string,
  toDate: string
): Promise<Buffer> {
  const grouped = groupPreviewRowsByCategory(rows, selectedTricks);
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: "Scanner History Report",
      heading: HeadingLevel.TITLE,
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Date Range: ${formatIndianDate(fromDate)} to ${formatIndianDate(toDate)}`,
          bold: true,
          size: 22,
          color: "475569",
        }),
      ],
      spacing: { after: 280 },
    }),
  ];

  const activeTricks = [1, 2, 3].filter((t) =>
    EXPORT_WORKSHEETS.some((w) => w.trickNumber === t && grouped.has(w.category))
  );

  activeTricks.forEach((trickNum, trickIdx) => {
    if (trickIdx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
    const trickTitle =
      trickNum === 1
        ? "Trick 1 — Gap Up / Gap Down"
        : trickNum === 2
        ? "Trick 2 — 3-Candle Gap"
        : "Trick 3 — RSI(23) Above 60";

    children.push(
      new Paragraph({
        text: trickTitle,
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 120, after: 180 },
      })
    );

    const trickSheets = EXPORT_WORKSHEETS.filter(
      (w) => w.trickNumber === trickNum && grouped.has(w.category)
    );

    for (const wsDef of trickSheets) {
      const items = grouped.get(wsDef.category) || [];
      children.push(
        new Paragraph({
          text: `${wsDef.scannerLabel} (${items.length})`,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 160, after: 100 },
        })
      );

      if (items.length === 0) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: "No companies recorded in this scanner.", italics: true, color: "64748B" })],
            spacing: { after: 160 },
          })
        );
        continue;
      }

      const headerRow = new TableRow({
        tableHeader: true,
        children: ["Date", "Company Name", "NSE Code", "First Detected"].map(
          (col) =>
            new TableCell({
              shading: { fill: "0F2044" },
              children: [
                new Paragraph({
                  alignment: AlignmentType.LEFT,
                  children: [new TextRun({ text: col, bold: true, color: "FFFFFF", size: 20 })],
                }),
              ],
            })
        ),
      });

      const bodyRows = items.map(
        (item) =>
          new TableRow({
            children: [
              formatIndianDate(item.trading_date),
              item.company_name,
              item.normalized_symbol,
              item.first_detected_ist,
            ].map(
              (val) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: String(val || ""), size: 20 })],
                    }),
                  ],
                })
            ),
          })
      );

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [headerRow, ...bodyRows],
        })
      );
      children.push(new Paragraph({ text: "", spacing: { after: 180 } }));
    }
  });

  const doc = new Document({
    sections: [{ children }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

export function buildPreviewPdfDocument(
  rows: PreviewExportRow[],
  selectedTricks: number[],
  fromDate: string,
  toDate: string
): Buffer {
  const grouped = groupPreviewRowsByCategory(rows, selectedTricks);
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });

  doc.setFontSize(18);
  doc.setTextColor(15, 32, 68);
  doc.text("Scanner History Report", 40, 44);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(`Date Range: ${formatIndianDate(fromDate)} to ${formatIndianDate(toDate)}`, 40, 62);

  let currentY = 82;

  for (const wsDef of EXPORT_WORKSHEETS) {
    const items = grouped.get(wsDef.category);
    if (!items) continue;

    if (currentY > 730) {
      doc.addPage();
      currentY = 44;
    }

    doc.setFontSize(12);
    doc.setTextColor(15, 32, 68);
    doc.text(`${wsDef.sheetName} (${items.length})`, 40, currentY);

    autoTable(doc, {
      startY: currentY + 8,
      margin: { left: 40, right: 40 },
      head: [["Date", "Company Name", "NSE Code", "First Detected"]],
      body:
        items.length > 0
          ? items.map((item) => [
              formatIndianDate(item.trading_date),
              item.company_name,
              item.normalized_symbol,
              item.first_detected_ist,
            ])
          : [["—", "No companies recorded", "—", "—"]],
      styles: { fontSize: 9, cellPadding: 5, overflow: "linebreak" },
      headStyles: { fillColor: [15, 32, 68], textColor: [255, 255, 255], fontStyle: "bold" },
      columnStyles: {
        0: { cellWidth: 75 },
        1: { cellWidth: "auto" },
        2: { cellWidth: 95 },
        3: { cellWidth: 90 },
      },
    });

    currentY = ((doc as any).lastAutoTable?.finalY || currentY + 40) + 22;
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${p} of ${pageCount}`, 40, doc.internal.pageSize.getHeight() - 22);
  }

  return Buffer.from(doc.output("arraybuffer"));
}
