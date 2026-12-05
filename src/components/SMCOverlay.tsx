"use client";

import React, { useState, useEffect } from "react";

export interface SMCSettings {
  enabled: boolean;
  bos: boolean;
  choch: boolean;
  fvg: boolean;
  orderBlocks: boolean;
  liquidity: boolean;
  premiumDiscount: boolean;
}

interface SMCOverlayProps {
  symbol: string;
  timeframe: string;
  candles: { time: number; open: number; high: number; low: number; close: number }[];
  priceToCoordinate: (price: number) => number | null;
  timeToCoordinate: (time: number) => number | null;
  chartWidth: number;
  chartHeight: number;
  settings: SMCSettings;
  onToggleSettings?: (newSettings: SMCSettings) => void;
}

export default function SMCOverlay({
  symbol,
  timeframe,
  candles,
  priceToCoordinate,
  timeToCoordinate,
  chartWidth,
  chartHeight,
  settings,
}: SMCOverlayProps) {
  const [smcData, setSmcData] = useState<any>(null);

  useEffect(() => {
    if (!settings.enabled || !symbol) return;

    let cancelled = false;
    const intervalParam = ["1m", "5m", "15m", "30m", "60m"].includes(timeframe) ? timeframe : "15m";

    fetch(`/api/smc/analysis?symbol=${encodeURIComponent(symbol)}&interval=${intervalParam}&range=5d`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data.success && data.smc) {
          setSmcData(data.smc);
        }
      })
      .catch((err) => console.warn("[SMC-OVERLAY] Fetch error:", err));

    return () => {
      cancelled = true;
    };
  }, [symbol, timeframe, settings.enabled]);

  if (!settings.enabled || !smcData) {
    return null;
  }

  return (
    <svg
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: chartWidth,
        height: chartHeight,
        pointerEvents: "none",
        zIndex: 20,
      }}
    >
        {/* 1. Order Blocks (OB) — soft pastel blue/orange zones (25-35% opacity), no text labels */}
        {settings.orderBlocks &&
          smcData.orderBlocks?.map((ob: any) => {
            const yTop = priceToCoordinate(ob.top);
            const yBottom = priceToCoordinate(ob.bottom);
            const xStart = timeToCoordinate(ob.startTime);
            const xEnd = ob.mitigated && ob.mitigatedTime ? timeToCoordinate(ob.mitigatedTime) : chartWidth - 70;

            if (yTop == null || yBottom == null || xStart == null) return null;
            const width = Math.max(24, (xEnd || chartWidth - 70) - xStart);
            const height = Math.abs(yBottom - yTop);
            const isBull = ob.type === "BULLISH";

            return (
              <rect
                key={ob.id}
                x={xStart}
                y={Math.min(yTop, yBottom)}
                width={width}
                height={Math.max(2, height)}
                fill={isBull ? "rgba(147, 197, 253, 0.30)" : "rgba(253, 186, 116, 0.30)"}
                stroke={isBull ? "rgba(147, 197, 253, 0.75)" : "rgba(253, 186, 116, 0.75)"}
                strokeWidth="1"
              />
            );
          })}

        {/* 2. Fair Value Gaps (FVG) — strong emerald green/crimson red zones (45-55% opacity), no text labels */}
        {settings.fvg &&
          smcData.fvgs?.map((fvg: any) => {
            const yTop = priceToCoordinate(fvg.top);
            const yBottom = priceToCoordinate(fvg.bottom);
            const xStart = timeToCoordinate(fvg.startTime);
            const xEnd = fvg.mitigated && fvg.mitigatedTime ? timeToCoordinate(fvg.mitigatedTime) : chartWidth - 70;

            if (yTop == null || yBottom == null || xStart == null) return null;
            const width = Math.max(24, (xEnd || chartWidth - 70) - xStart);
            const height = Math.abs(yBottom - yTop);
            const isBull = fvg.type === "BULLISH";

            return (
              <rect
                key={fvg.id}
                x={xStart}
                y={Math.min(yTop, yBottom)}
                width={width}
                height={Math.max(2, height)}
                fill={isBull ? "rgba(22, 163, 74, 0.48)" : "rgba(220, 38, 38, 0.48)"}
                stroke={isBull ? "rgba(22, 163, 74, 0.85)" : "rgba(220, 38, 38, 0.85)"}
                strokeWidth="1"
                strokeDasharray={fvg.mitigated ? "3,3" : "none"}
              />
            );
          })}

        {/* 3. Market Structure Breakouts (BOS / CHoCH) — structure lines + tiny subtle labels without background boxes */}
        {smcData.structureSignals?.map((sig: any, idx: number) => {
          if (sig.type === "BOS" && !settings.bos) return null;
          if (sig.type === "CHoCH" && !settings.choch) return null;

          const y = priceToCoordinate(sig.brokenLevel);
          const x = timeToCoordinate(sig.time);
          if (y == null || x == null) return null;

          const isBull = sig.direction === "BULLISH";
          const color = isBull ? "#10B981" : "#EF4444";

          return (
            <g key={`struct-${idx}`}>
              <line
                x1={Math.max(0, x - 75)}
                y1={y}
                x2={x + 16}
                y2={y}
                stroke={color}
                strokeOpacity="0.8"
                strokeWidth="1"
                strokeDasharray="3,3"
              />
              <text
                x={x - 6}
                y={isBull ? y - 4 : y + 10}
                textAnchor="middle"
                fontSize="8.5"
                fontWeight="600"
                letterSpacing="0.3"
                fill={color}
                fillOpacity="0.9"
              >
                {sig.type}
              </text>
            </g>
          );
        })}

        {/* 4. Liquidity Pools (EQH / EQL) — clean horizontal lines only, no text labels */}
        {settings.liquidity &&
          smcData.liquidity?.map((liq: any) => {
            const y = priceToCoordinate(liq.level);
            const x1 = timeToCoordinate(liq.time1);
            const x2 = timeToCoordinate(liq.time2);

            if (y == null || x1 == null || x2 == null) return null;
            const xRight = liq.swept && liq.sweptTime ? timeToCoordinate(liq.sweptTime) : chartWidth - 75;

            return (
              <line
                key={liq.id}
                x1={x1}
                y1={y}
                x2={xRight || chartWidth - 75}
                y2={y}
                stroke="#8B5CF6"
                strokeOpacity="0.7"
                strokeWidth="1"
                strokeDasharray="3,3"
              />
            );
          })}

        {/* 5. Premium / Discount Equilibrium Zone */}
        {settings.premiumDiscount && smcData.premiumDiscount && (() => {
          const yEq = priceToCoordinate(smcData.premiumDiscount.equilibrium);
          if (yEq == null) return null;

          return (
            <g key="prem-disc-zone">
              <line
                x1={0}
                y1={yEq}
                x2={chartWidth - 60}
                y2={yEq}
                stroke="#64748B"
                strokeWidth="1"
                strokeDasharray="5,5"
              />
              <text
                x={chartWidth - 140}
                y={yEq - 4}
                fontSize="10"
                fontWeight="bold"
                fill="#64748B"
              >
                EQ (0.5)
              </text>
            </g>
          );
        })()}
      </svg>
  );
}
