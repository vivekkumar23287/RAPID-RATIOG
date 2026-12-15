
import { Candle } from "./market-structure";

export interface FairValueGap {
  id: string;
  type: "BULLISH" | "BEARISH";
  top: number;
  bottom: number;
  startTime: number;
  endTime?: number;
  startIndex: number;
  mitigated: boolean;
  mitigatedTime?: number;
}

export function detectFairValueGaps(candles: Candle[], minGapPercent: number = 0.05): FairValueGap[] {
  const fvgs: FairValueGap[] = [];

  for (let i = 2; i < candles.length; i++) {
    const c1 = candles[i - 2];
    const c2 = candles[i - 1];
    const c3 = candles[i];

    if (c3.low > c1.high) {
      const gapSize = c3.low - c1.high;
      const gapPercent = (gapSize / c1.high) * 100;

      if (gapPercent >= minGapPercent) {
        fvgs.push({
          id: `fvg-bull-${i}-${c2.time}`,
          type: "BULLISH",
          top: c3.low,
          bottom: c1.high,
          startTime: c2.time,
          startIndex: i - 1,
          mitigated: false
        });
      }
    }

    if (c3.high < c1.low) {
      const gapSize = c1.low - c3.high;
      const gapPercent = (gapSize / c3.high) * 100;

      if (gapPercent >= minGapPercent) {
        fvgs.push({
          id: `fvg-bear-${i}-${c2.time}`,
          type: "BEARISH",
          top: c1.low,
          bottom: c3.high,
          startTime: c2.time,
          startIndex: i - 1,
          mitigated: false
        });
      }
    }
  }

  for (const fvg of fvgs) {
    for (let j = fvg.startIndex + 2; j < candles.length; j++) {
      const candle = candles[j];

      if (fvg.type === "BULLISH") {
        if (candle.low <= fvg.bottom) {
          fvg.mitigated = true;
          fvg.mitigatedTime = candle.time;
          fvg.endTime = candle.time;
          break;
        }
      } else {
        if (candle.high >= fvg.top) {
          fvg.mitigated = true;
          fvg.mitigatedTime = candle.time;
          fvg.endTime = candle.time;
          break;
        }
      }
    }
  }

  return fvgs;
}
