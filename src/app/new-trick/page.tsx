"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { ArrowClockwise } from "@phosphor-icons/react";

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
            }
          })
          .catch(() => {});
      }
    }, 15000);

    return () => clearInterval(interval);
  }, [loadInitialData]);

  // Single refresh handler for entire page
  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshStatus("Scanning...");

    try {
      const gapRes = await fetch("/api/new-trick/manual-scan", { method: "POST" });
      const data = await gapRes.json();
      if (gapRes.ok && data.success) {
        setGapUps(data.gapUps || []);
        setGapDowns(data.gapDowns || []);
        setIsPendingT1(false);

        setM15Up(dedupeItems(data.m15Up || []));
        setM15Down(dedupeItems(data.m15Down || []));
        setH1Up(dedupeItems(data.h1Up || []));
        setH1Down(dedupeItems(data.h1Down || []));
        setIsPendingT2(false);
        setM15UpLastScannedAt(data.m15UpLastScannedAt || null);
        setM15UpStatus(data.m15UpStatus || "SUCCESS");
        setM15UpError(data.m15UpError || null);
        if (data.scannerMeta) setScannerMeta(data.scannerMeta);

        setRefreshStatus(`Refreshed at ${data.lastRefreshedAt}`);
      } else {
        setRefreshStatus("Refresh failed");
        setM15UpStatus("FAILED");
        setM15UpError(data.error || "Manual scan failed");
      }
    } catch (err: any) {
      console.error("[New Trick] Refresh failed:", err);
      setRefreshStatus("Refresh failed");
      setM15UpStatus("FAILED");
      setM15UpError(err.message || "Network error");
    } finally {
      setRefreshing(false);
    }
  };

  // Prioritize companies common between 15m and 1h of the same direction at the top of each box.
  // Only mark/sort as common when both scanners have fresh, non-stale, non-failed data.
  const isBullishCommonEligible =
    m15UpStatus !== "STALE" &&
    m15UpStatus !== "FAILED" &&
    scannerMeta.h1Up?.status !== "STALE" &&
    scannerMeta.h1Up?.status !== "FAILED" &&
    m15Up.length > 0 &&
    h1Up.length > 0;

  const isBearishCommonEligible =
    scannerMeta.m15Down?.status !== "STALE" &&
    scannerMeta.m15Down?.status !== "FAILED" &&
    scannerMeta.h1Down?.status !== "STALE" &&
    scannerMeta.h1Down?.status !== "FAILED" &&
    m15Down.length > 0 &&
    h1Down.length > 0;

  const h1UpSet = new Set(h1Up.map((i) => i.nse_symbol.toUpperCase()));
  const m15UpSet = new Set(m15Up.map((i) => i.nse_symbol.toUpperCase()));
  const commonBullishSet = isBullishCommonEligible
    ? new Set([...m15UpSet].filter((s) => h1UpSet.has(s)))
    : new Set<string>();

  const h1DownSet = new Set(h1Down.map((i) => i.nse_symbol.toUpperCase()));
  const m15DownSet = new Set(m15Down.map((i) => i.nse_symbol.toUpperCase()));
  const commonBearishSet = isBearishCommonEligible
    ? new Set([...m15DownSet].filter((s) => h1DownSet.has(s)))
    : new Set<string>();

  const prioritizeCommon = (primary: CompanyItem[], commonSet: Set<string>): CompanyItem[] => {
    if (commonSet.size === 0) return primary;
    return [...primary].sort((a, b) => {
      const aCommon = commonSet.has(a.nse_symbol.toUpperCase());
      const bCommon = commonSet.has(b.nse_symbol.toUpperCase());
      return Number(bCommon) - Number(aCommon);
    });
  };

  const sortedM15Up = prioritizeCommon(m15Up, commonBullishSet);
  const sortedH1Up = prioritizeCommon(h1Up, commonBullishSet);
  const sortedM15Down = prioritizeCommon(m15Down, commonBearishSet);
  const sortedH1Down = prioritizeCommon(h1Down, commonBearishSet);

  // Reusable compact table component styled with the Tricks page white theme
  const renderTableSection = (
    title: string,
    items: CompanyItem[],
    accentColor: string,
    badgeBg: string,
    isPending: boolean = false,
    meta?: {
      lastScannedAtIST?: string | null;
      status?: "SUCCESS" | "STALE" | "FAILED" | "PENDING";
      error?: string | null;
      commonSymbols?: Set<string>;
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
            Today&apos;s scan pending (Runs 9:31 AM IST)
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: "28px 16px", textAlign: "center", color: "#94A3B8", fontSize: "12px" }}>
            No companies found
          </div>
        ) : (
          items.map((item, idx) => {
            const isCommon = meta?.commonSymbols?.has(item.nse_symbol) ?? false;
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
                  borderBottom: idx === items.length - 1 ? "none" : "1px solid #F1F5F9",
                  textDecoration: "none",
                  background: isCommon ? badgeBg : "#FFFFFF",
                  transition: "background 0.12s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = badgeBg)}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = isCommon ? badgeBg : "#FFFFFF")}
              >
                {/* Left: Company Name */}
                <span
                  style={{
                    fontSize: "12.5px",
                    fontWeight: isCommon ? 700 : 500,
                    color: isCommon ? "#0F2044" : "#334155",
                    maxWidth: "60%",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    textAlign: "left",
                  }}
                >
                  {item.company_name}
                </span>

                {/* Right: Optional Common Badge + NSE Symbol / Code */}
                <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  {isCommon && (
                    <span
                      style={{
                        fontSize: "9.5px",
                        fontWeight: 800,
                        color: accentColor,
                        background: "#FFFFFF",
                        border: `1px solid ${accentColor}40`,
                        padding: "1px 5px",
                        borderRadius: "6px",
                        letterSpacing: "0.02em",
                      }}
                    >
                      15m + 1h
                    </span>
                  )}
                  <span
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "#0F2044",
                      textAlign: "right",
                    }}
                  >
                    {item.nse_symbol}
                  </span>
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

      <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "28px 20px 60px" }}>
        {/* Top Header Row: Title & Single Refresh Action */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingBottom: "18px",
            borderBottom: "1px solid #E2E8F0",
            marginBottom: "28px",
          }}
        >
          <div>
            <h1 style={{ fontSize: "22px", fontWeight: 800, color: "#0F2044", margin: 0, letterSpacing: "-0.01em" }}>
              New Trick
            </h1>
          </div>

          {/* Single Refresh Button and IST Timestamp */}
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            {refreshStatus && (
              <span
                style={{
                  fontSize: "12px",
                  color: refreshStatus.includes("failed") ? "#EF4444" : "#64748B",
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
              title="Refresh Scanner"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: "34px",
                height: "34px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                backgroundColor: refreshing ? "#F1F5F9" : "#FFFFFF",
                color: "#334155",
                cursor: refreshing ? "not-allowed" : "pointer",
                boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
                transition: "all 0.15s ease",
              }}
            >
              <ArrowClockwise
                size={16}
                weight="bold"
                style={{
                  animation: refreshing ? "spin 0.8s linear infinite" : "none",
                }}
              />
            </button>
          </div>
        </div>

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
                commonSymbols: commonBullishSet,
              }
            )}
            {renderTableSection(
              "15-Minute Bearish",
              sortedM15Down,
              "#EF4444",
              "rgba(239,68,68,0.08)",
              isPendingT2,
              { ...scannerMeta.m15Down, commonSymbols: commonBearishSet }
            )}
            {renderTableSection(
              "1-Hour Bullish",
              sortedH1Up,
              "#10B981",
              "rgba(16,185,129,0.08)",
              isPendingT2,
              { ...scannerMeta.h1Up, commonSymbols: commonBullishSet }
            )}
            {renderTableSection(
              "1-Hour Bearish",
              sortedH1Down,
              "#EF4444",
              "rgba(239,68,68,0.08)",
              isPendingT2,
              { ...scannerMeta.h1Down, commonSymbols: commonBearishSet }
            )}
          </div>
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
