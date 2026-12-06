"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { ArrowClockwise, DownloadSimple } from "@phosphor-icons/react";
import { prioritizeCommonStocks } from "@/lib/trick2-common";
import {
  buildTrick3TimeframeCounts,
  prioritizeTrick3CommonStocks,
  type Trick3ScannerMeta,
  type Trick3TimeframeId,
} from "@/lib/trick3-rsi-helpers";

interface CompanyItem {
  company_name: string;
  nse_symbol: string;
}

export default function NewTrickPage() {
  // Trick 1: Gap Up & Gap Down
  const [gapUps, setGapUps] = useState<CompanyItem[]>([]);
  const [gapDowns, setGapDowns] = useState<CompanyItem[]>([]);
  const [isPendingT1, setIsPendingT1] = useState(false);

  // Trick 2: 3-Candle Gap (15m & 1h)
  const [m15Up, setM15Up] = useState<CompanyItem[]>([]);
  const [m15Down, setM15Down] = useState<CompanyItem[]>([]);
  const [h1Up, setH1Up] = useState<CompanyItem[]>([]);
  const [h1Down, setH1Down] = useState<CompanyItem[]>([]);
  const [isPendingT2, setIsPendingT2] = useState(false);
  const [m15UpLastScannedAt, setM15UpLastScannedAt] = useState<string | null>(null);
  const [m15UpStatus, setM15UpStatus] = useState<"SUCCESS" | "STALE" | "FAILED" | "PENDING">("PENDING");
  const [m15UpError, setM15UpError] = useState<string | null>(null);
  const [scannerMeta, setScannerMeta] = useState<Record<string, { status?: "SUCCESS" | "STALE" | "FAILED" | "PENDING"; lastScannedAtIST?: string; latestCandleTime?: string; error?: string }>>({});

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState<string>("");
  const [refreshSeverity, setRefreshSeverity] = useState<"info" | "success" | "warning" | "error">("info");
  const [trick1LastScannedAt, setTrick1LastScannedAt] = useState<string | null>(null);
  const [trick1Status, setTrick1Status] = useState<string>("PENDING");
  const [nextExpectedScanIST, setNextExpectedScanIST] = useState<string>("");
  const [missedScanWarning, setMissedScanWarning] = useState<string | null>(null);

  // Trick 3: Multi-Timeframe RSI(23) > 60
  const [t3Rsi5m, setT3Rsi5m] = useState<CompanyItem[]>([]);
  const [t3Rsi15m, setT3Rsi15m] = useState<CompanyItem[]>([]);
  const [t3Rsi30m, setT3Rsi30m] = useState<CompanyItem[]>([]);
  const [t3Rsi1h, setT3Rsi1h] = useState<CompanyItem[]>([]);
  const [t3LastScannedAt, setT3LastScannedAt] = useState<string | null>(null);
  const [t3Meta, setT3Meta] = useState<Record<Trick3TimeframeId, Trick3ScannerMeta>>({
    rsi5m: { status: "PENDING" },
    rsi15m: { status: "PENDING" },
    rsi30m: { status: "PENDING" },
    rsi1h: { status: "PENDING" },
  });
  const [t3Pending, setT3Pending] = useState<boolean>(true);

  // Historical Export state
  const [historyFromDate, setHistoryFromDate] = useState<string>("");
  const [historyToDate, setHistoryToDate] = useState<string>("");
  const [historyTrickFilter, setHistoryTrickFilter] = useState<"ALL" | "1" | "2" | "3">("ALL");
  const [historyEarliestDate, setHistoryEarliestDate] = useState<string | null>(null);
  const [historyLatestDate, setHistoryLatestDate] = useState<string | null>(null);
  const [downloadingExcel, setDownloadingExcel] = useState<boolean>(false);
  const [historyExportMsg, setHistoryExportMsg] = useState<string>("");
  const [historyExportIsError, setHistoryExportIsError] = useState<boolean>(false);

  const formatDDMMYYYY = (iso: string | null) => {
    if (!iso) return "";
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
  };

  const fetchHistoryBounds = useCallback(async () => {
    try {
      const res = await fetch("/api/history/scanners", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setHistoryEarliestDate(data.earliestDate || null);
        setHistoryLatestDate(data.latestDate || null);
        if (data.earliestDate && !historyFromDate) setHistoryFromDate(data.earliestDate);
        if (data.latestDate && !historyToDate) setHistoryToDate(data.latestDate);
      }
    } catch {}
  }, [historyFromDate, historyToDate]);

  useEffect(() => {
    fetchHistoryBounds();
  }, [fetchHistoryBounds]);

  const handleDownloadHistoryExcel = async () => {
    if (!historyFromDate || !historyToDate) {
      setHistoryExportIsError(true);
      setHistoryExportMsg("Please select both From Date and To Date.");
      return;
    }
    if (historyFromDate > historyToDate) {
      setHistoryExportIsError(true);
      setHistoryExportMsg("From Date cannot be later than To Date.");
      return;
    }
    setDownloadingExcel(true);
    setHistoryExportMsg("");
    setHistoryExportIsError(false);
    try {
      const url = `/api/history/scanners/export?from=${encodeURIComponent(historyFromDate)}&to=${encodeURIComponent(historyToDate)}&trick=${encodeURIComponent(historyTrickFilter)}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        let errText = "No saved scanner records found for the selected date range.";
        try {
          const errJson = await res.json();
          if (errJson?.error) errText = errJson.error;
        } catch {}
        setHistoryExportIsError(true);
        setHistoryExportMsg(errText);
        return;
      }
      const blob = await res.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      const trickLabel = historyTrickFilter === "ALL" ? "All_Tricks" : `Trick_${historyTrickFilter}`;
      a.download = `Scanner_History_${trickLabel}_${formatDDMMYYYY(historyFromDate)}_to_${formatDDMMYYYY(historyToDate)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(downloadUrl);
      setHistoryExportIsError(false);
      setHistoryExportMsg(`Downloaded Excel for ${formatDDMMYYYY(historyFromDate)} to ${formatDDMMYYYY(historyToDate)}.`);
    } catch {
      setHistoryExportIsError(true);
      setHistoryExportMsg("Failed to download scanner history Excel file.");
    } finally {
      setDownloadingExcel(false);
    }
  };

  const dedupeItems = (items: CompanyItem[]): CompanyItem[] => {
    const seen = new Set<string>();
    const out: CompanyItem[] = [];
    for (const item of items || []) {
      const sym = (item.nse_symbol || "").trim().toUpperCase();
      if (sym && !seen.has(sym)) {
        seen.add(sym);
        out.push({ company_name: item.company_name, nse_symbol: sym });
      }
    }
    return out;
  };

  // Load initial cached results
  const loadInitialData = useCallback(async () => {
    try {
      const res = await fetch("/api/new-trick/results", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setGapUps(data.gapUps || []);
          setGapDowns(data.gapDowns || []);
          setIsPendingT1(!!data.isPendingT1);

          setM15Up(dedupeItems(data.m15Up || []));
          setM15Down(dedupeItems(data.m15Down || []));
          setH1Up(dedupeItems(data.h1Up || []));
          setH1Down(dedupeItems(data.h1Down || []));
          setIsPendingT2(!!data.isPendingT2);
          setM15UpLastScannedAt(data.m15UpLastScannedAt || null);
          setM15UpStatus(data.m15UpStatus || (data.isPendingT2 ? "PENDING" : "SUCCESS"));
          setM15UpError(data.m15UpError || null);
          if (data.scannerMeta) setScannerMeta(data.scannerMeta);
          if (data.trick1LastScannedAt !== undefined) setTrick1LastScannedAt(data.trick1LastScannedAt);
          if (data.trick1Status) setTrick1Status(data.trick1Status);
          if (data.nextExpectedScanIST) setNextExpectedScanIST(data.nextExpectedScanIST);
          setMissedScanWarning(data.missedScanWarning || null);

          if (data.lastRefreshedAt) {
            setRefreshStatus(`Refreshed at ${data.lastRefreshedAt}`);
          }
        }
      }
    } catch (err: any) {
      console.warn("[New Trick] Failed to load data:", err.message);
      setM15UpStatus("FAILED");
      setM15UpError("Failed to fetch scanner results");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();

    // Background interval check every 15 seconds for automatic refresh after backend scan completion
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) {
        fetch("/api/new-trick/results", { cache: "no-store" })
          .then((r) => r.json())
          .then((data) => {
            if (data.success) {
              setGapUps(data.gapUps || []);
              setGapDowns(data.gapDowns || []);
              setIsPendingT1(!!data.isPendingT1);
              setM15Up(dedupeItems(data.m15Up || []));
              setM15Down(dedupeItems(data.m15Down || []));
              setH1Up(dedupeItems(data.h1Up || []));
              setH1Down(dedupeItems(data.h1Down || []));
              setIsPendingT2(!!data.isPendingT2);
              setM15UpLastScannedAt(data.m15UpLastScannedAt || null);
              setM15UpStatus(data.m15UpStatus || (data.isPendingT2 ? "PENDING" : "SUCCESS"));
              setM15UpError(data.m15UpError || null);
              if (data.scannerMeta) setScannerMeta(data.scannerMeta);
              if (data.trick1LastScannedAt !== undefined) setTrick1LastScannedAt(data.trick1LastScannedAt);
              if (data.trick1Status) setTrick1Status(data.trick1Status);
              if (data.nextExpectedScanIST) setNextExpectedScanIST(data.nextExpectedScanIST);
              setMissedScanWarning(data.missedScanWarning || null);
          if (data.trick1LastScannedAt !== undefined) setTrick1LastScannedAt(data.trick1LastScannedAt);
          if (data.trick1Status) setTrick1Status(data.trick1Status);
          if (data.nextExpectedScanIST) setNextExpectedScanIST(data.nextExpectedScanIST);
          setMissedScanWarning(data.missedScanWarning || null);
            }
          })
          .catch(() => {});
      }
    }, 15000);

    return () => clearInterval(interval);
  }, [loadInitialData]);

  const applyTrick3Response = useCallback((data: any) => {
    if (!data) return;
    if (Array.isArray(data.rsi5m)) setT3Rsi5m(dedupeItems(data.rsi5m));
    if (Array.isArray(data.rsi15m)) setT3Rsi15m(dedupeItems(data.rsi15m));
    if (Array.isArray(data.rsi30m)) setT3Rsi30m(dedupeItems(data.rsi30m));
    if (Array.isArray(data.rsi1h)) setT3Rsi1h(dedupeItems(data.rsi1h));
    if (data.lastScannedAtIST) setT3LastScannedAt(data.lastScannedAtIST);
    if (data.scannerMeta) setT3Meta(data.scannerMeta);
    setT3Pending(false);
  }, []);

  const loadTrick3Data = useCallback(async (forcePost: boolean = false) => {
    try {
      const res = await fetch("/api/new-trick/trick3", {
        method: forcePost ? "POST" : "GET",
        cache: "no-store",
      });
      const data = await res.json();
      applyTrick3Response(data);
    } catch {
      setT3Pending(false);
    }
  }, [applyTrick3Response]);

  // Initial Trick 3 load + automatic 5-minute refresh without reloading the page
  useEffect(() => {
    loadTrick3Data(false);
    const t3Interval = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) {
        loadTrick3Data(true);
      }
    }, 5 * 60 * 1000);
    return () => clearInterval(t3Interval);
  }, [loadTrick3Data]);

  // Smart refresh handler: checks Trick 1 first, then refreshes outdated Trick 2 scanners
  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshSeverity("info");
    setRefreshStatus("Checking Trick 1...");

    const stepTimer = setTimeout(() => {
      setRefreshStatus("Checking Trick 2...");
    }, 450);

    try {
      const [res] = await Promise.all([
        fetch("/api/new-trick/refresh", {
          method: "POST",
          cache: "no-store",
        }),
        loadTrick3Data(true),
      ]);
      clearTimeout(stepTimer);
      const data = await res.json();

      if (data.trick1) {
        if (data.trick1.gapUps?.length > 0 || data.trick1.status === "updated" || data.trick1.status === "cached") {
          setGapUps(data.trick1.gapUps || []);
          setGapDowns(data.trick1.gapDowns || []);
          setIsPendingT1(false);
        }
        if (data.trick1.lastScannedAtIST) setTrick1LastScannedAt(data.trick1.lastScannedAtIST);
        setTrick1Status(data.trick1.status === "failed" ? "FAILED" : data.trick1.status === "stale" ? "STALE" : "SUCCESS");
      }

      if (data.trick2) {
        setM15Up(dedupeItems(data.trick2.m15Up || []));
        setM15Down(dedupeItems(data.trick2.m15Down || []));
        setH1Up(dedupeItems(data.trick2.h1Up || []));
        setH1Down(dedupeItems(data.trick2.h1Down || []));
        setIsPendingT2(false);
        setM15UpLastScannedAt(data.trick2.lastScannedAtIST || data.lastRefreshedAtIST || null);
        if (data.trick2.scannerMeta) {
          setScannerMeta(data.trick2.scannerMeta);
          setM15UpStatus(data.trick2.scannerMeta.m15Up?.status || "SUCCESS");
          setM15UpError(data.trick2.scannerMeta.m15Up?.error || null);
        }
      }

      if (!res.ok || !data.success) {
        setRefreshSeverity("error");
        setRefreshStatus("Refresh failed — previous data preserved");
      } else if (data.partialFailure) {
        setRefreshSeverity("warning");
        setRefreshStatus(`Partial refresh at ${data.lastRefreshedAtIST} (some scanners stale)`);
      } else {
        setRefreshSeverity("success");
        setRefreshStatus(`Refresh Complete (${data.lastRefreshedAtIST})`);
        setMissedScanWarning(null);
      }
    } catch (err: any) {
      clearTimeout(stepTimer);
      console.error("[New Trick] Refresh failed:", err);
      setRefreshSeverity("error");
      setRefreshStatus("Refresh failed — previous data preserved");
    } finally {
      setRefreshing(false);
    }
  };

  // Prioritize companies common between 15m and 1h of the same direction at the top of each box.
  // Only mark/sort as common when both scanners have fresh, non-stale, non-failed data.
  const bullish15mFresh =
    m15UpStatus !== "STALE" && m15UpStatus !== "FAILED" && m15Up.length > 0;
  const bullish1hFresh =
    scannerMeta.h1Up?.status !== "STALE" &&
    scannerMeta.h1Up?.status !== "FAILED" &&
    h1Up.length > 0;
  const bearish15mFresh =
    scannerMeta.m15Down?.status !== "STALE" &&
    scannerMeta.m15Down?.status !== "FAILED" &&
    m15Down.length > 0;
  const bearish1hFresh =
    scannerMeta.h1Down?.status !== "STALE" &&
    scannerMeta.h1Down?.status !== "FAILED" &&
    h1Down.length > 0;

  const sortedM15Up = prioritizeCommonStocks(m15Up, h1Up, bullish15mFresh && bullish1hFresh);
  const sortedH1Up = prioritizeCommonStocks(h1Up, m15Up, bullish15mFresh && bullish1hFresh);
  const sortedM15Down = prioritizeCommonStocks(m15Down, h1Down, bearish15mFresh && bearish1hFresh);
  const sortedH1Down = prioritizeCommonStocks(h1Down, m15Down, bearish15mFresh && bearish1hFresh);

  // Trick 3: compute common timeframe counts (2/4, 3/4, 4/4) and sort
  const t3Counts = buildTrick3TimeframeCounts({
    rsi5m: t3Rsi5m,
    rsi15m: t3Rsi15m,
    rsi30m: t3Rsi30m,
    rsi1h: t3Rsi1h,
  });
  const sortedT3Rsi5m = prioritizeTrick3CommonStocks(t3Rsi5m, t3Counts);
  const sortedT3Rsi15m = prioritizeTrick3CommonStocks(t3Rsi15m, t3Counts);
  const sortedT3Rsi30m = prioritizeTrick3CommonStocks(t3Rsi30m, t3Counts);
  const sortedT3Rsi1h = prioritizeTrick3CommonStocks(t3Rsi1h, t3Counts);

  // Reusable compact table component styled with the Tricks page white theme
  const renderTableSection = (
    title: string,
    items: Array<CompanyItem & { isCommon?: boolean; timeframeCount?: number }>,
    accentColor: string,
    badgeBg: string,
    isPending: boolean = false,
    meta?: {
      lastScannedAtIST?: string | null;
      status?: "SUCCESS" | "STALE" | "FAILED" | "PENDING";
      error?: string | null;
      scannerType?: "bullish" | "bearish";
    }
  ) => (
    <div
      style={{
        background: "#FFFFFF",
        border: "1px solid #E2E8F0",
        borderRadius: "16px",
        overflow: "hidden",
        boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Table Header: Category Title and Count */}
      <div
        style={{
          padding: "10px 16px",
          background: "#FFFFFF",
          borderBottom: "1px solid #E2E8F0",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span
            style={{
              fontSize: "12px",
              fontWeight: 800,
              color: accentColor,
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            {title}
          </span>
          {meta?.lastScannedAtIST && (
            <span style={{ fontSize: "10.5px", color: "#64748B", fontWeight: 500 }}>
              Last scanned at: {meta.lastScannedAtIST}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {meta?.status === "STALE" && (
            <span
              style={{
                fontSize: "10px",
                fontWeight: 700,
                color: "#D97706",
                background: "rgba(217,119,6,0.1)",
                padding: "2px 6px",
                borderRadius: "10px",
              }}
            >
              STALE
            </span>
          )}
          {meta?.status === "FAILED" && (
            <span
              title={meta.error || "Scan failed"}
              style={{
                fontSize: "10px",
                fontWeight: 700,
                color: "#DC2626",
                background: "rgba(220,38,38,0.1)",
                padding: "2px 6px",
                borderRadius: "10px",
              }}
            >
              FAILED
            </span>
          )}
          <span
            style={{
              fontSize: "11px",
              fontWeight: 700,
              color: accentColor,
              background: badgeBg,
              padding: "2px 8px",
              borderRadius: "12px",
              border: `1px solid ${accentColor}25`,
            }}
          >
            {isPending ? "Pending" : items.length}
          </span>
        </div>
      </div>

      {/* Column Sub-header: Company Name (left) | Code (right) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "6px 16px",
          background: "#F8FAFC",
          borderBottom: "1px solid #E2E8F0",
          fontSize: "11px",
          fontWeight: 700,
          color: "#64748B",
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        <span>Company Name</span>
        <span>Code</span>
      </div>

      {/* Rows List */}
      <div style={{ maxHeight: "380px", overflowY: "auto" }}>
        {loading ? (
          <div style={{ padding: "28px 16px", textAlign: "center", color: "#94A3B8", fontSize: "12px" }}>
            Loading...
          </div>
        ) : isPending ? (
          <div style={{ padding: "28px 16px", textAlign: "center", color: "#D97706", fontSize: "12px", fontWeight: 600 }}>
            Waiting for eligible completed candles
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: "28px 16px", textAlign: "center", color: "#94A3B8", fontSize: "12px" }}>
            No companies found
          </div>
        ) : (
          items.map((item, idx) => {
            const isCommon = !!item.isCommon;
            const isBullish = meta?.scannerType === "bullish";
            const rowBg = isCommon ? (isBullish ? "#DCFCE7" : "#FEE2E2") : "#FFFFFF";
            const rowHoverBg = isCommon ? (isBullish ? "#BBF7D0" : "#FECACA") : badgeBg;
            const rowTextColor = isCommon ? (isBullish ? "#14532D" : "#7F1D1D") : "#334155";
            const rowSymbolColor = isCommon ? (isBullish ? "#14532D" : "#7F1D1D") : "#0F2044";
            const rowBorderColor = isCommon ? (isBullish ? "#86EFAC" : "#FCA5A5") : "#F1F5F9";

            return (
              <Link
                key={`${item.nse_symbol}-${idx}`}
                href={`/stock/${encodeURIComponent(item.nse_symbol)}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  height: "36px",
                  padding: "0 16px",
                  borderBottom: idx === items.length - 1 ? "none" : `1px solid ${rowBorderColor}`,
                  textDecoration: "none",
                  background: rowBg,
                  transition: "background 0.12s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = rowHoverBg)}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = rowBg)}
              >
                {/* Left: Company Name */}
                <span
                  style={{
                    fontSize: "12.5px",
                    fontWeight: isCommon ? 700 : 500,
                    color: rowTextColor,
                    maxWidth: "68%",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    textAlign: "left",
                  }}
                >
                  {item.company_name}
                </span>

                {/* Right: NSE Symbol / Code + optional Trick 3 timeframe count pill */}
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "12px",
                    fontWeight: 700,
                    color: rowSymbolColor,
                    textAlign: "right",
                  }}
                >
                  {item.timeframeCount && item.timeframeCount >= 2 && (
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 800,
                        padding: "1px 6px",
                        borderRadius: "8px",
                        background: "#16A34A",
                        color: "#FFFFFF",
                      }}
                    >
                      {item.timeframeCount}/4
                    </span>
                  )}
                  <span>{item.nse_symbol}</span>
                </span>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#F8FAFC", color: "#0F2044" }}>
      <Navbar />

      <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "90px 20px 60px" }}>
        {/* Top Header Row: Title & Single Refresh Action (positioned cleanly below fixed 64px Navbar) */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            paddingBottom: "16px",
            borderBottom: "1px solid #E2E8F0",
            marginBottom: "16px",
          }}
        >
          <div>
            <h1 style={{ fontSize: "22px", fontWeight: 800, color: "#0F2044", margin: 0, letterSpacing: "-0.01em" }}>
              New Trick
            </h1>
          </div>

          {/* Smart Refresh Data Button and IST Timestamp */}
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", justifyContent: "flex-end" }}>
            {refreshStatus && (
              <span
                style={{
                  fontSize: "12px",
                  color:
                    refreshSeverity === "error"
                      ? "#DC2626"
                      : refreshSeverity === "warning"
                        ? "#D97706"
                        : refreshSeverity === "success"
                          ? "#059669"
                          : "#64748B",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                }}
              >
                {refreshStatus}
              </span>
            )}
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              title="Check Trick 1 and refresh Trick 2 scanners"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "6px",
                height: "34px",
                padding: "0 14px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                backgroundColor: refreshing ? "#F8FAFC" : "#FFFFFF",
                color: "#0F2044",
                fontSize: "12.5px",
                fontWeight: 700,
                cursor: refreshing ? "not-allowed" : "pointer",
                opacity: refreshing ? 0.75 : 1,
                boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
                transition: "all 0.15s ease",
              }}
            >
              <ArrowClockwise
                size={15}
                weight="bold"
                style={{
                  animation: refreshing ? "spin 0.8s linear infinite" : "none",
                }}
              />
              <span>Refresh Data</span>
            </button>
          </div>
        </div>

        {/* Backend Scan Timestamps & Schedule Status Strip */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            background: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "12px",
            padding: "10px 14px",
            marginBottom: "24px",
            fontSize: "11.5px",
            color: "#475569",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center" }}>
            <span>
              <strong style={{ color: "#0F2044" }}>Trick 1:</strong>{" "}
              {trick1LastScannedAt || "Pending"} ({trick1Status})
            </span>
            <span>
              <strong style={{ color: "#0F2044" }}>Trick 2 (15m):</strong>{" "}
              {scannerMeta.m15Up?.lastScannedAtIST || m15UpLastScannedAt || "Pending"} (
              {m15UpStatus === "SUCCESS" ? "Current" : m15UpStatus})
            </span>
            <span>
              <strong style={{ color: "#0F2044" }}>Trick 2 (1h):</strong>{" "}
              {scannerMeta.h1Up?.lastScannedAtIST || m15UpLastScannedAt || "Pending"} (
              {(scannerMeta.h1Up?.status || "PENDING") === "SUCCESS" ? "Current" : (scannerMeta.h1Up?.status || "PENDING")})
            </span>
          </div>
          {nextExpectedScanIST && (
            <span style={{ color: "#64748B", fontWeight: 600 }}>
              Next scan: {nextExpectedScanIST}
            </span>
          )}
        </div>

        {missedScanWarning && (
          <div
            style={{
              background: "#FFFBEB",
              border: "1px solid #FDE68A",
              color: "#92400E",
              borderRadius: "10px",
              padding: "8px 14px",
              marginBottom: "20px",
              fontSize: "12px",
              fontWeight: 600,
            }}
          >
            {missedScanWarning}
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* STRATEGY 1: TRICK 1 — GAP UP & DOWN */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        <div style={{ marginBottom: "36px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <h2 style={{ fontSize: "16px", fontWeight: 800, color: "#0F2044", margin: 0 }}>
              Trick 1 — Gap Up &amp; Down
            </h2>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: "20px",
            }}
          >
            {renderTableSection(
              "Gap Up",
              gapUps,
              "#10B981",
              "rgba(16,185,129,0.08)",
              isPendingT1
            )}
            {renderTableSection(
              "Gap Down",
              gapDowns,
              "#EF4444",
              "rgba(239,68,68,0.08)",
              isPendingT1
            )}
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* STRATEGY 2: TRICK 2 — 3-CANDLE GAP */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        <div style={{ marginBottom: "28px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <h2 style={{ fontSize: "16px", fontWeight: 800, color: "#0F2044", margin: 0 }}>
              Trick 2 — 3-Candle Gap
            </h2>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))",
              gap: "20px",
            }}
          >
            {renderTableSection(
              "15-Minute Bullish",
              sortedM15Up,
              "#10B981",
              "rgba(16,185,129,0.08)",
              isPendingT2,
              {
                lastScannedAtIST: m15UpLastScannedAt,
                status: m15UpStatus,
                error: m15UpError,
                scannerType: "bullish",
              }
            )}
            {renderTableSection(
              "15-Minute Bearish",
              sortedM15Down,
              "#EF4444",
              "rgba(239,68,68,0.08)",
              isPendingT2,
              { ...scannerMeta.m15Down, scannerType: "bearish" }
            )}
            {renderTableSection(
              "1-Hour Bullish",
              sortedH1Up,
              "#10B981",
              "rgba(16,185,129,0.08)",
              isPendingT2,
              { ...scannerMeta.h1Up, scannerType: "bullish" }
            )}
            {renderTableSection(
              "1-Hour Bearish",
              sortedH1Down,
              "#EF4444",
              "rgba(239,68,68,0.08)",
              isPendingT2,
              { ...scannerMeta.h1Down, scannerType: "bearish" }
            )}
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* STRATEGY 3: TRICK 3 — RSI(23) > 60 MULTI-TIMEFRAME */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        <div style={{ marginBottom: "28px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginBottom: "14px" }}>
            <h2 style={{ fontSize: "16px", fontWeight: 800, color: "#0F2044", margin: 0 }}>
              Trick 3 — RSI(23) Above 60
            </h2>
            <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#64748B" }}>
              Auto-refreshes every 5 min{t3LastScannedAt ? ` • Last refreshed: ${t3LastScannedAt}` : ""}
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))",
              gap: "20px",
            }}
          >
            {renderTableSection(
              "5-Minute RSI Above 60",
              sortedT3Rsi5m,
              "#10B981",
              "rgba(16,185,129,0.08)",
              t3Pending && sortedT3Rsi5m.length === 0,
              { ...t3Meta.rsi5m, scannerType: "bullish" }
            )}
            {renderTableSection(
              "15-Minute RSI Above 60",
              sortedT3Rsi15m,
              "#10B981",
              "rgba(16,185,129,0.08)",
              t3Pending && sortedT3Rsi15m.length === 0,
              { ...t3Meta.rsi15m, scannerType: "bullish" }
            )}
            {renderTableSection(
              "30-Minute RSI Above 60",
              sortedT3Rsi30m,
              "#10B981",
              "rgba(16,185,129,0.08)",
              t3Pending && sortedT3Rsi30m.length === 0,
              { ...t3Meta.rsi30m, scannerType: "bullish" }
            )}
            {renderTableSection(
              "1-Hour RSI Above 60",
              sortedT3Rsi1h,
              "#10B981",
              "rgba(16,185,129,0.08)",
              t3Pending && sortedT3Rsi1h.length === 0,
              { ...t3Meta.rsi1h, scannerType: "bullish" }
            )}
          </div>
        </div>

        {/* Download Scanner History Section */}
        <div
          style={{
            marginTop: "28px",
            background: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "16px",
            padding: "20px 24px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "16px",
            }}
          >
            <div>
              <h2
                style={{
                  fontFamily: "Satoshi, sans-serif",
                  fontWeight: 900,
                  fontSize: "18px",
                  color: "#0F2044",
                  margin: 0,
                  letterSpacing: "-0.3px",
                }}
              >
                Download Scanner History
              </h2>
              <p
                style={{
                  fontFamily: "Satoshi, sans-serif",
                  fontSize: "12px",
                  fontWeight: 500,
                  color: "#64748B",
                  margin: "4px 0 0",
                }}
              >
                {historyEarliestDate && historyLatestDate
                  ? `Available saved history: ${formatDDMMYYYY(historyEarliestDate)} to ${formatDDMMYYYY(historyLatestDate)} (Trick 1, Trick 2 & Trick 3)`
                  : "Saved Trick 1, Trick 2 & Trick 3 detections are stored automatically for 31+ calendar days."}
              </p>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 700, color: "#475569", fontFamily: "Satoshi, sans-serif" }}>
                <span>From Date</span>
                <input
                  type="date"
                  value={historyFromDate}
                  min={historyEarliestDate || undefined}
                  max={historyToDate || historyLatestDate || undefined}
                  onChange={(e) => {
                    setHistoryFromDate(e.target.value);
                    setHistoryExportMsg("");
                  }}
                  style={{
                    padding: "7px 10px",
                    borderRadius: "8px",
                    border: "1px solid #CBD5E1",
                    background: "#F8FAFC",
                    color: "#0F2044",
                    fontSize: "12px",
                    fontWeight: 600,
                    fontFamily: "Satoshi, sans-serif",
                  }}
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 700, color: "#475569", fontFamily: "Satoshi, sans-serif" }}>
                <span>To Date</span>
                <input
                  type="date"
                  value={historyToDate}
                  min={historyFromDate || historyEarliestDate || undefined}
                  max={historyLatestDate || undefined}
                  onChange={(e) => {
                    setHistoryToDate(e.target.value);
                    setHistoryExportMsg("");
                  }}
                  style={{
                    padding: "7px 10px",
                    borderRadius: "8px",
                    border: "1px solid #CBD5E1",
                    background: "#F8FAFC",
                    color: "#0F2044",
                    fontSize: "12px",
                    fontWeight: 600,
                    fontFamily: "Satoshi, sans-serif",
                  }}
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 700, color: "#475569", fontFamily: "Satoshi, sans-serif" }}>
                <span>Trick</span>
                <select
                  value={historyTrickFilter}
                  onChange={(e) => {
                    setHistoryTrickFilter(e.target.value as "ALL" | "1" | "2" | "3");
                    setHistoryExportMsg("");
                  }}
                  style={{
                    padding: "7px 10px",
                    borderRadius: "8px",
                    border: "1px solid #CBD5E1",
                    background: "#F8FAFC",
                    color: "#0F2044",
                    fontSize: "12px",
                    fontWeight: 600,
                    fontFamily: "Satoshi, sans-serif",
                  }}
                >
                  <option value="ALL">All Tricks</option>
                  <option value="1">Trick 1</option>
                  <option value="2">Trick 2</option>
                  <option value="3">Trick 3</option>
                </select>
              </label>

              <button
                type="button"
                onClick={handleDownloadHistoryExcel}
                disabled={downloadingExcel}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  background: "#0F2044",
                  color: "#FFFFFF",
                  border: "none",
                  borderRadius: "10px",
                  padding: "9px 16px",
                  fontSize: "13px",
                  fontWeight: 700,
                  fontFamily: "Satoshi, sans-serif",
                  cursor: downloadingExcel ? "not-allowed" : "pointer",
                  opacity: downloadingExcel ? 0.7 : 1,
                }}
              >
                <DownloadSimple size={16} weight="bold" />
                <span>{downloadingExcel ? "Preparing Excel..." : "Download Excel"}</span>
              </button>
            </div>
          </div>

          {historyExportMsg && (
            <div
              style={{
                marginTop: "12px",
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "12px",
                fontWeight: 600,
                fontFamily: "Satoshi, sans-serif",
                background: historyExportIsError ? "rgba(239,68,68,0.08)" : "rgba(16,185,129,0.08)",
                color: historyExportIsError ? "#DC2626" : "#047857",
                border: `1px solid ${historyExportIsError ? "rgba(239,68,68,0.25)" : "rgba(16,185,129,0.25)"}`,
              }}
            >
              {historyExportMsg}
            </div>
          )}
        </div>
      </div>

      <style jsx global>{`
        @keyframes spin {
          from {
            transform: rotate(0deg);
          }
          to {
            transform: rotate(360deg);
          }
        }
      `}</style>
    </div>
  );
}
