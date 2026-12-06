"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Navbar from "@/components/Navbar";
import { DownloadSimple, ArrowCounterClockwise, Plus, Trash, MagnifyingGlass } from "@phosphor-icons/react";
import { EXPORT_WORKSHEETS } from "@/lib/scanner-history-export";
import type { ScannerCategory } from "@/lib/scanner-history-helpers";

interface EditableHistoryRow {
  uid: string;
  trading_date: string;
  company_name: string;
  normalized_symbol: string;
  trick_number: 1 | 2 | 3;
  scanner_category: ScannerCategory;
  first_detected_ist: string;
  selected: boolean;
}

const TRICK_OPTIONS: Array<{ value: 1 | 2 | 3; label: string }> = [
  { value: 1, label: "Trick 1 — Gap Up / Gap Down" },
  { value: 2, label: "Trick 2 — 3-Candle Gap" },
  { value: 3, label: "Trick 3 — RSI Above 60" },
];

export default function ScannerHistoryPage() {
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [earliestDate, setEarliestDate] = useState<string | null>(null);
  const [latestDate, setLatestDate] = useState<string | null>(null);

  // All Tricks selected by default
  const [selectedTricks, setSelectedTricks] = useState<number[]>([1, 2, 3]);
  const [showTricksDropdown, setShowTricksDropdown] = useState<boolean>(false);

  const [originalRows, setOriginalRows] = useState<EditableHistoryRow[]>([]);
  const [previewRows, setPreviewRows] = useState<EditableHistoryRow[]>([]);
  const [undoStack, setUndoStack] = useState<EditableHistoryRow[][]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [loading, setLoading] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [downloadFormat, setDownloadFormat] = useState<"xlsx" | "docx" | "pdf">("xlsx");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [statusIsError, setStatusIsError] = useState<boolean>(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(false);

  const formatDDMMYYYY = (iso: string | null) => {
    if (!iso) return "";
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
  };

  useEffect(() => {
    fetch("/api/history/scanners", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (data?.success) {
          setEarliestDate(data.earliestDate || null);
          setLatestDate(data.latestDate || null);
          const today = new Date().toISOString().split("T")[0];
          setFromDate((prev) => prev || data.earliestDate || today);
          setToDate((prev) => prev || data.latestDate || today);
        }
      })
      .catch(() => {});
  }, []);

  const pushUndoSnapshot = useCallback((current: EditableHistoryRow[]) => {
    setUndoStack((prev) => [...prev.slice(-24), current.map((r) => ({ ...r }))]);
  }, []);

  const getTodayIST = () =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

  const handleLoadHistory = async (overrideFrom?: string, overrideTo?: string) => {
    const targetFrom = overrideFrom ?? fromDate;
    const targetTo = overrideTo ?? toDate;
    if (!targetFrom || !targetTo) {
      setStatusIsError(true);
      setStatusMessage("Please select both From Date and To Date.");
      return;
    }
    if (targetFrom > targetTo) {
      setStatusIsError(true);
      setStatusMessage("From Date cannot be later than To Date.");
      return;
    }
    if (selectedTricks.length === 0) {
      setStatusIsError(true);
      setStatusMessage("Please select at least one trick.");
      return;
    }

    setLoading(true);
    setStatusMessage("");
    setStatusIsError(false);

    try {
      const url = `/api/history/scanners?from=${encodeURIComponent(targetFrom)}&to=${encodeURIComponent(
        targetTo
      )}&tricks=${encodeURIComponent(selectedTricks.join(","))}`;
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      setHasLoadedOnce(true);

      if (!res.ok || !data.success) {
        setStatusIsError(true);
        setStatusMessage(data?.error || "Failed to load scanner history.");
        setOriginalRows([]);
        setPreviewRows([]);
        return;
      }

      const loaded: EditableHistoryRow[] = (data.data || []).map((r: any, idx: number) => ({
        uid: `${r.trading_date}-${r.scanner_category}-${r.normalized_symbol}-${idx}`,
        trading_date: r.trading_date,
        company_name: r.company_name,
        normalized_symbol: r.normalized_symbol,
        trick_number: Number(r.trick_number) as 1 | 2 | 3,
        scanner_category: r.scanner_category as ScannerCategory,
        first_detected_ist: r.first_detected_ist || "—",
        selected: true,
      }));

      setOriginalRows(loaded.map((r) => ({ ...r })));
      setPreviewRows(loaded);
      setUndoStack([]);

      if (loaded.length === 0) {
        setStatusIsError(true);
        setStatusMessage(
          `No saved scanner records found between ${formatDDMMYYYY(fromDate)} and ${formatDDMMYYYY(toDate)}.`
        );
      } else {
        setStatusIsError(false);
        setStatusMessage(`Loaded ${loaded.length} historical records into export preview.`);
      }
    } catch {
      setStatusIsError(true);
      setStatusMessage("Network error while loading scanner history.");
    } finally {
      setLoading(false);
    }
  };

  const toggleTrickSelection = (trickVal: 1 | 2 | 3) => {
    setSelectedTricks((prev) =>
      prev.includes(trickVal) ? prev.filter((t) => t !== trickVal) : [...prev, trickVal].sort()
    );
  };

  const selectAllTricks = () => setSelectedTricks([1, 2, 3]);

  const trickSummaryLabel =
    selectedTricks.length === 3
      ? "All Tricks (1, 2 & 3)"
      : selectedTricks.length === 0
      ? "No Tricks Selected"
      : selectedTricks.map((t) => `Trick ${t}`).join(", ");

  const updateRowField = (
    uid: string,
    field: "trading_date" | "company_name" | "normalized_symbol" | "first_detected_ist" | "selected",
    value: string | boolean
  ) => {
    pushUndoSnapshot(previewRows);
    setPreviewRows((prev) =>
      prev.map((row) => (row.uid === uid ? { ...row, [field]: value } : row))
    );
  };

  const removeRow = (uid: string) => {
    pushUndoSnapshot(previewRows);
    setPreviewRows((prev) => prev.filter((row) => row.uid !== uid));
  };

  const addCustomRow = (category: ScannerCategory) => {
    const wsDef = EXPORT_WORKSHEETS.find((w) => w.category === category);
    if (!wsDef) return;
    pushUndoSnapshot(previewRows);
    const newRow: EditableHistoryRow = {
      uid: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      trading_date: toDate || new Date().toISOString().split("T")[0],
      company_name: "New Company",
      normalized_symbol: "SYMBOL",
      trick_number: wsDef.trickNumber,
      scanner_category: wsDef.category,
      first_detected_ist: "09:30 AM",
      selected: true,
    };
    setPreviewRows((prev) => [newRow, ...prev]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setPreviewRows(previous);
  };

  const handleResetToOriginal = () => {
    if (originalRows.length === 0 && previewRows.length === 0) return;
    pushUndoSnapshot(previewRows);
    setPreviewRows(originalRows.map((r) => ({ ...r })));
    setStatusIsError(false);
    setStatusMessage("Reset preview back to original database records.");
  };

  const toggleAllSelected = (checked: boolean) => {
    pushUndoSnapshot(previewRows);
    setPreviewRows((prev) => prev.map((r) => ({ ...r, selected: checked })));
  };

  const filteredPreviewRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return previewRows;
    return previewRows.filter(
      (r) =>
        r.company_name.toLowerCase().includes(q) ||
        r.normalized_symbol.toLowerCase().includes(q)
    );
  }, [previewRows, searchQuery]);

  const selectedExportRows = useMemo(
    () => previewRows.filter((r) => r.selected),
    [previewRows]
  );

  const groupedSections = useMemo(() => {
    const allowed = new Set(selectedTricks);
    return EXPORT_WORKSHEETS.filter((w) => allowed.has(w.trickNumber)).map((wsDef) => ({
      ...wsDef,
      rows: filteredPreviewRows.filter((r) => r.scanner_category === wsDef.category),
    }));
  }, [filteredPreviewRows, selectedTricks]);

  const handleDownloadFile = async () => {
    if (selectedExportRows.length === 0) {
      setStatusIsError(true);
      setStatusMessage("Please load history and select at least one row to download.");
      return;
    }

    setExporting(true);
    setStatusMessage("");
    setStatusIsError(false);

    try {
      const res = await fetch("/api/history/scanners/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: downloadFormat,
          fromDate,
          toDate,
          selectedTricks,
          rows: selectedExportRows.map((r) => ({
            trading_date: r.trading_date,
            company_name: r.company_name,
            normalized_symbol: r.normalized_symbol,
            trick_number: r.trick_number,
            scanner_category: r.scanner_category,
            first_detected_ist: r.first_detected_ist,
          })),
        }),
      });

      if (!res.ok) {
        let errText = "Failed to export scanner history.";
        try {
          const errJson = await res.json();
          if (errJson?.error) errText = errJson.error;
        } catch {}
        setStatusIsError(true);
        setStatusMessage(errText);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const trickLabel =
        selectedTricks.length === 3 ? "All_Tricks" : `Trick_${selectedTricks.join("_")}`;
      a.href = url;
      a.download = `Scanner_History_${trickLabel}_${formatDDMMYYYY(fromDate)}_to_${formatDDMMYYYY(
        toDate
      )}.${downloadFormat}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setStatusIsError(false);
      setStatusMessage(
        `Exported ${selectedExportRows.length} records as ${downloadFormat.toUpperCase()}.`
      );
    } catch {
      setStatusIsError(true);
      setStatusMessage("Failed to generate download file.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "#F8FAFC", color: "#0F2044" }}>
      <Navbar />

      <div
        style={{
          maxWidth: "1280px",
          margin: "0 auto",
          padding: "92px 24px 56px",
          fontFamily: "Satoshi, sans-serif",
        }}
      >
        {/* Page Title & Available Range */}
        <div style={{ marginBottom: "22px" }}>
          <h1
            style={{
              fontWeight: 900,
              fontSize: "26px",
              color: "#0F2044",
              margin: 0,
              letterSpacing: "-0.4px",
            }}
          >
            Scanner History
          </h1>
          <p style={{ fontSize: "13px", color: "#64748B", margin: "6px 0 0", fontWeight: 500 }}>
            {earliestDate && latestDate
              ? `Available database history: ${formatDDMMYYYY(earliestDate)} to ${formatDDMMYYYY(
                  latestDate
                )} (Edits below apply only to your export preview; database records remain unchanged.)`
              : "Load, preview, edit, and export saved Trick 1, Trick 2 & Trick 3 detections as Excel, Word, or PDF."}
          </p>
        </div>

        {/* Filter & Load Card */}
        <div
          style={{
            background: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "16px",
            padding: "18px 20px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
            marginBottom: "20px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <button
            type="button"
            onClick={() => {
              const todayIST = getTodayIST();
              setFromDate(todayIST);
              setToDate(todayIST);
              handleLoadHistory(todayIST, todayIST);
            }}
            style={{
              padding: "8px 14px",
              borderRadius: "8px",
              border: "1px solid #0F2044",
              background: fromDate === getTodayIST() && toDate === getTodayIST() ? "#0F2044" : "#FFFFFF",
              color: fromDate === getTodayIST() && toDate === getTodayIST() ? "#FFFFFF" : "#0F2044",
              fontSize: "12px",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Today
          </button>

          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            <span>From Date</span>
            <input
              type="date"
              value={fromDate}
              min={earliestDate || undefined}
              max={toDate || latestDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#F8FAFC",
                color: "#0F2044",
                fontSize: "12px",
                fontWeight: 600,
              }}
            />
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            <span>To Date</span>
            <input
              type="date"
              value={toDate}
              min={fromDate || earliestDate || undefined}
              max={latestDate || undefined}
              onChange={(e) => setToDate(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#F8FAFC",
                color: "#0F2044",
                fontSize: "12px",
                fontWeight: 600,
              }}
            />
          </label>

          {/* Multi-Select Tricks Dropdown */}
          <div style={{ position: "relative" }}>
            <button
              type="button"
              onClick={() => setShowTricksDropdown((p) => !p)}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#F8FAFC",
                color: "#0F2044",
                fontSize: "12px",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <span>Select Tricks: {trickSummaryLabel}</span>
              <span style={{ fontSize: "10px" }}>▼</span>
            </button>

            {showTricksDropdown && (
              <>
                <div
                  onClick={() => setShowTricksDropdown(false)}
                  style={{ position: "fixed", inset: 0, zIndex: 40 }}
                />
                <div
                  style={{
                    position: "absolute",
                    top: "100%",
                    left: 0,
                    marginTop: "6px",
                    minWidth: "250px",
                    background: "#FFFFFF",
                    border: "1px solid #CBD5E1",
                    borderRadius: "10px",
                    padding: "8px",
                    boxShadow: "0 12px 28px rgba(15,32,68,0.12)",
                    zIndex: 50,
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px",
                  }}
                >
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      padding: "6px 8px",
                      borderRadius: "6px",
                      cursor: "pointer",
                      fontSize: "12.5px",
                      fontWeight: 800,
                      background: selectedTricks.length === 3 ? "#EFF6FF" : "transparent",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedTricks.length === 3}
                      onChange={selectAllTricks}
                    />
                    <span>All Tricks</span>
                  </label>
                  <div style={{ height: "1px", background: "#E2E8F0" }} />
                  {TRICK_OPTIONS.map((opt) => (
                    <label
                      key={opt.value}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "6px 8px",
                        borderRadius: "6px",
                        cursor: "pointer",
                        fontSize: "12px",
                        fontWeight: 600,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedTricks.includes(opt.value)}
                        onChange={() => toggleTrickSelection(opt.value)}
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => handleLoadHistory()}
            disabled={loading}
            style={{
              background: "#0F2044",
              color: "#FFFFFF",
              border: "none",
              borderRadius: "8px",
              padding: "9px 18px",
              fontSize: "13px",
              fontWeight: 700,
              cursor: loading ? "not-allowed" : "pointer",
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? "Loading..." : "Load History"}
          </button>
        </div>

        {statusMessage && (
          <div
            style={{
              marginBottom: "18px",
              padding: "10px 14px",
              borderRadius: "10px",
              fontSize: "12.5px",
              fontWeight: 600,
              background: statusIsError ? "rgba(239,68,68,0.08)" : "rgba(16,185,129,0.08)",
              color: statusIsError ? "#DC2626" : "#047857",
              border: `1px solid ${statusIsError ? "rgba(239,68,68,0.25)" : "rgba(16,185,129,0.25)"}`,
            }}
          >
            {statusMessage}
          </div>
        )}

        {/* Historical Data Preview Card */}
        <div
          style={{
            background: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "16px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
            overflow: "hidden",
          }}
        >
          {/* Preview Toolbar */}
          <div
            style={{
              padding: "14px 20px",
              borderBottom: "1px solid #E2E8F0",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              background: "#F8FAFC",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <h2 style={{ fontSize: "15px", fontWeight: 800, margin: 0, color: "#0F2044" }}>
                Historical Data Preview
              </h2>
              <span
                style={{
                  fontSize: "11.5px",
                  fontWeight: 700,
                  color: "#0F2044",
                  background: "#E2E8F0",
                  padding: "3px 10px",
                  borderRadius: "12px",
                }}
              >
                {selectedExportRows.length} / {previewRows.length} selected
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <MagnifyingGlass
                  size={14}
                  style={{ position: "absolute", left: "10px", color: "#64748B" }}
                />
                <input
                  type="text"
                  placeholder="Search company or code..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    padding: "6px 10px 6px 28px",
                    borderRadius: "8px",
                    border: "1px solid #CBD5E1",
                    fontSize: "12px",
                    width: "190px",
                    background: "#FFFFFF",
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => toggleAllSelected(true)}
                disabled={previewRows.length === 0}
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  cursor: previewRows.length === 0 ? "not-allowed" : "pointer",
                }}
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => toggleAllSelected(false)}
                disabled={previewRows.length === 0}
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  cursor: previewRows.length === 0 ? "not-allowed" : "pointer",
                }}
              >
                Deselect All
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  cursor: undoStack.length === 0 ? "not-allowed" : "pointer",
                  opacity: undoStack.length === 0 ? 0.5 : 1,
                }}
              >
                <ArrowCounterClockwise size={13} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={handleResetToOriginal}
                disabled={originalRows.length === 0}
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  cursor: originalRows.length === 0 ? "not-allowed" : "pointer",
                  opacity: originalRows.length === 0 ? 0.5 : 1,
                }}
              >
                Reset to Original
              </button>
            </div>
          </div>

          {/* Grouped Editable Tables */}
          {!hasLoadedOnce && previewRows.length === 0 ? (
            <div style={{ padding: "40px 20px", textAlign: "center", color: "#64748B", fontSize: "13px" }}>
              Select your date range and tricks above, then click <strong>Load History</strong> to preview and edit records.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              {groupedSections.map((sec) => (
                <div key={sec.category} style={{ borderBottom: "1px solid #E2E8F0" }}>
                  <div
                    style={{
                      padding: "10px 20px",
                      background: "#F1F5F9",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span style={{ fontSize: "12.5px", fontWeight: 800, color: "#0F2044" }}>
                      {sec.sheetName} ({sec.rows.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => addCustomRow(sec.category)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        padding: "4px 10px",
                        borderRadius: "6px",
                        border: "1px solid #CBD5E1",
                        background: "#FFFFFF",
                        color: "#0F2044",
                        fontSize: "11px",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      <Plus size={12} weight="bold" />
                      <span>Add Row</span>
                    </button>
                  </div>

                  {sec.rows.length > 0 && (
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                      <thead>
                        <tr style={{ background: "#FFFFFF", borderBottom: "1px solid #E2E8F0", color: "#64748B", textAlign: "left" }}>
                          <th style={{ padding: "8px 12px", width: "36px" }}></th>
                          <th style={{ padding: "8px 10px" }}>Date</th>
                          <th style={{ padding: "8px 10px" }}>Company Name</th>
                          <th style={{ padding: "8px 10px" }}>NSE Code</th>
                          <th style={{ padding: "8px 10px" }}>Trick</th>
                          <th style={{ padding: "8px 10px" }}>Scanner</th>
                          <th style={{ padding: "8px 10px" }}>First Detected</th>
                          <th style={{ padding: "8px 12px", width: "60px", textAlign: "center" }}>Remove</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sec.rows.map((row) => (
                          <tr
                            key={row.uid}
                            style={{
                              borderBottom: "1px solid #F1F5F9",
                              background: row.selected ? "#FFFFFF" : "#F8FAFC",
                              opacity: row.selected ? 1 : 0.55,
                            }}
                          >
                            <td style={{ padding: "6px 12px" }}>
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) => updateRowField(row.uid, "selected", e.target.checked)}
                              />
                            </td>
                            <td style={{ padding: "6px 10px" }}>
                              <input
                                type="date"
                                value={row.trading_date}
                                onChange={(e) => updateRowField(row.uid, "trading_date", e.target.value)}
                                style={{
                                  padding: "4px 6px",
                                  borderRadius: "6px",
                                  border: "1px solid #E2E8F0",
                                  fontSize: "11.5px",
                                }}
                              />
                            </td>
                            <td style={{ padding: "6px 10px" }}>
                              <input
                                type="text"
                                value={row.company_name}
                                onChange={(e) => updateRowField(row.uid, "company_name", e.target.value)}
                                style={{
                                  padding: "4px 8px",
                                  borderRadius: "6px",
                                  border: "1px solid #E2E8F0",
                                  fontSize: "12px",
                                  width: "100%",
                                  minWidth: "160px",
                                }}
                              />
                            </td>
                            <td style={{ padding: "6px 10px" }}>
                              <input
                                type="text"
                                value={row.normalized_symbol}
                                onChange={(e) =>
                                  updateRowField(row.uid, "normalized_symbol", e.target.value.toUpperCase())
                                }
                                style={{
                                  padding: "4px 8px",
                                  borderRadius: "6px",
                                  border: "1px solid #E2E8F0",
                                  fontSize: "12px",
                                  fontWeight: 700,
                                  width: "120px",
                                }}
                              />
                            </td>
                            <td style={{ padding: "6px 10px", fontWeight: 700 }}>{sec.trickLabel}</td>
                            <td style={{ padding: "6px 10px", color: "#475569" }}>{sec.scannerLabel}</td>
                            <td style={{ padding: "6px 10px" }}>
                              <input
                                type="text"
                                value={row.first_detected_ist}
                                onChange={(e) =>
                                  updateRowField(row.uid, "first_detected_ist", e.target.value)
                                }
                                style={{
                                  padding: "4px 8px",
                                  borderRadius: "6px",
                                  border: "1px solid #E2E8F0",
                                  fontSize: "11.5px",
                                  width: "105px",
                                }}
                              />
                            </td>
                            <td style={{ padding: "6px 12px", textAlign: "center" }}>
                              <button
                                type="button"
                                onClick={() => removeRow(row.uid)}
                                title="Remove row from export"
                                style={{
                                  background: "rgba(239,68,68,0.08)",
                                  color: "#DC2626",
                                  border: "none",
                                  borderRadius: "6px",
                                  padding: "5px 7px",
                                  cursor: "pointer",
                                }}
                              >
                                <Trash size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Bottom Export Bar */}
          <div
            style={{
              padding: "16px 20px",
              background: "#F8FAFC",
              borderTop: "1px solid #E2E8F0",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: "12px",
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12.5px", fontWeight: 700, color: "#475569" }}>
              <span>Download As:</span>
              <select
                value={downloadFormat}
                onChange={(e) => setDownloadFormat(e.target.value as "xlsx" | "docx" | "pdf")}
                style={{
                  padding: "8px 12px",
                  borderRadius: "8px",
                  border: "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  color: "#0F2044",
                  fontSize: "12.5px",
                  fontWeight: 700,
                }}
              >
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="docx">Word (.docx)</option>
                <option value="pdf">PDF (.pdf)</option>
              </select>
            </label>

            <button
              type="button"
              onClick={handleDownloadFile}
              disabled={exporting || selectedExportRows.length === 0}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                background: "#0F2044",
                color: "#FFFFFF",
                border: "none",
                borderRadius: "10px",
                padding: "10px 20px",
                fontSize: "13px",
                fontWeight: 700,
                cursor: exporting || selectedExportRows.length === 0 ? "not-allowed" : "pointer",
                opacity: exporting || selectedExportRows.length === 0 ? 0.6 : 1,
              }}
            >
              <DownloadSimple size={16} weight="bold" />
              <span>{exporting ? "Generating File..." : "Download File"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
