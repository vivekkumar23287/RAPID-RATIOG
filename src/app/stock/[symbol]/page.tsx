"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { createChart, ColorType, CandlestickSeries, LineSeries, type UTCTimestamp } from "lightweight-charts";
import { ChartLineUp } from "@phosphor-icons/react";
import { fetchStockDataCached, getFromCache } from "@/lib/data-cache";
import SMCOverlay, { SMCSettings } from "@/components/SMCOverlay";

const DISPLAY_NAMES: Record<string, string> = {
  // --- Nifty 50 Official Constituents ---
  ADANIENT: "Adani Enterprises Ltd.",
  ADANIPORTS: "Adani Ports and Special Economic Zone Ltd.",
  APOLLOHOSP: "Apollo Hospitals Enterprise Ltd.",
  ASIANPAINT: "Asian Paints Ltd.",
  AXISBANK: "Axis Bank Ltd.",
  "BAJAJ-AUTO": "Bajaj Auto Ltd.",
  BAJFINANCE: "Bajaj Finance Ltd.",
  BAJAJFINSV: "Bajaj Finserv Ltd.",
  BEL: "Bharat Electronics Ltd.",
  BHARTIARTL: "Bharti Airtel Ltd.",
  BPCL: "Bharat Petroleum Corporation Ltd.",
  BRITANNIA: "Britannia Industries Ltd.",
  CIPLA: "Cipla Ltd.",
  COALINDIA: "Coal India Ltd.",
  DRREDDY: "Dr. Reddy's Laboratories Ltd.",
  EICHERMOT: "Eicher Motors Ltd.",
  GRASIM: "Grasim Industries Ltd.",
  HCLTECH: "HCL Technologies Ltd.",
  HDFCBANK: "HDFC Bank Ltd.",
  HDFCLIFE: "HDFC Life Insurance Company Ltd.",
  HEROMOTOCO: "Hero MotoCorp Ltd.",
  HINDALCO: "Hindalco Industries Ltd.",
  HINDUNILVR: "Hindustan Unilever Ltd.",
  ICICIBANK: "ICICI Bank Ltd.",
  INDUSINDBK: "IndusInd Bank Ltd.",
  INFY: "Infosys Ltd.",
  ITC: "ITC Ltd.",
  JSWSTEEL: "JSW Steel Ltd.",
  KOTAKBANK: "Kotak Mahindra Bank Ltd.",
  LT: "Larsen & Toubro Ltd.",
  "M&M": "Mahindra & Mahindra Ltd.",
  MARUTI: "Maruti Suzuki India Ltd.",
  NESTLEIND: "Nestle India Ltd.",
  NTPC: "NTPC Ltd.",
  ONGC: "Oil & Natural Gas Corporation Ltd.",
  POWERGRID: "Power Grid Corporation of India Ltd.",
  RELIANCE: "Reliance Industries Ltd.",
  SBILIFE: "SBI Life Insurance Company Ltd.",
  SBIN: "State Bank of India",
  SHRIRAMFIN: "Shriram Finance Ltd.",
  SUNPHARMA: "Sun Pharmaceutical Industries Ltd.",
  TATAMOTORS: "Tata Motors Ltd.",
  TCS: "Tata Consultancy Services Ltd.",
  TATACONSUM: "Tata Consumer Products Ltd.",
  TATASTEEL: "Tata Steel Ltd.",
  TECHM: "Tech Mahindra Ltd.",
  TITAN: "Titan Company Ltd.",
  TRENT: "Trent Ltd.",
  ULTRACEMCO: "UltraTech Cement Ltd.",
  WIPRO: "Wipro Ltd.",
  // --- Extras ---
  NIFTY50: "Nifty 50 Index",
  INDIAVIX: "India VIX",
  BTC: "Bitcoin",
};

type StockData = {
  symbol: string;
  name: string;
  currency: string;
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  candles: { time: UTCTimestamp; open: number; high: number; low: number; close: number }[];
  source?: "database" | "yahoo_finance";
};

export default function StockChartPage() {
  const params = useParams();
  const rawSymbolInput = (params.symbol as string) || "RELIANCE";
  const rawSymbol = rawSymbolInput.replace(/[^a-zA-Z0-9&\-]/g, "");
  const displayName = DISPLAY_NAMES[rawSymbol.toUpperCase()] || rawSymbol.toUpperCase();

  const [stockData, setStockData] = useState<StockData | null>(() => {
    return getFromCache<StockData>(`stock_data_${rawSymbol.toUpperCase()}_1y_1d_`, 60000);
  });
  const [loading, setLoading] = useState(() => {
    const cached = getFromCache<StockData>(`stock_data_${rawSymbol.toUpperCase()}_1y_1d_`, 60000);
    return !cached;
  });
  const [error, setError] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState(() => {
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const tfParam = urlParams.get("tf");
      if (tfParam === "15m") return { interval: "15m", range: "5d", label: "15m" };
      if (tfParam === "1h" || tfParam === "60m") return { interval: "60m", range: "1mo", label: "1H" };
      if (tfParam === "5m") return { interval: "5m", range: "1d", label: "5m" };
      if (tfParam === "30m") return { interval: "30m", range: "5d", label: "30m" };
    }
    return { interval: "15m", range: "30d", label: "15m" };
  });

  const isCrypto = rawSymbol.toUpperCase() === "BTC" || rawSymbol.toUpperCase() === "BTC-USD" || stockData?.currency === "USD";

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const rsiContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<any>(null);
  const candleSeriesRef = useRef<any>(null);
  const liveCandleRef = useRef<any>(null);
  const [selectedDate] = useState<string>("");
  const [retryCount, setRetryCount] = useState(0);

  const handleRetry = () => {
    setError(null);
    setLoading(true);
    setRetryCount((prev) => prev + 1);
  };


  type ChartText = { id: string; time: number; price: number; text: string; offsetX?: number; offsetY?: number };
  type ChartLine = { id: string; price: number; color?: string; width?: number };
  type ChartLayout = { id: string; name: string; lines: ChartLine[]; texts?: ChartText[] };

  const [layouts, setLayouts] = useState<ChartLayout[]>([{ id: "default", name: "Default Layout", lines: [], texts: [] }]);
  const [activeLayoutId, setActiveLayoutId] = useState<string>("default");
  const [drawingMode, setDrawingMode] = useState<'line' | 'text' | null>(null);
  const [pendingTextPoint, setPendingTextPoint] = useState<{ time: number; price: number } | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [noteInputText, setNoteInputText] = useState("");
  const [showClearConfirmModal, setShowClearConfirmModal] = useState(false);
  const [showNewLayoutModal, setShowNewLayoutModal] = useState(false);
  const [newLayoutNameInput, setNewLayoutNameInput] = useState("");
  const [showDeleteLayoutConfirmModal, setShowDeleteLayoutConfirmModal] = useState(false);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [rsiChartReady, setRsiChartReady] = useState(false);
  const isSyncingRef = useRef(false);
  const [isSyncingDb, setIsSyncingDb] = useState(false);
  const [chartReady, setChartReady] = useState(false);
  const [hoveredCandle, setHoveredCandle] = useState<any>(null);
  const linesRef = useRef<Record<string, any>>({});
  const textDivsRef = useRef<Record<string, HTMLDivElement>>({});
  const svgRef = useRef<SVGSVGElement>(null);


  const ema1SeriesRef = useRef<any>(null);
  const ema2SeriesRef = useRef<any>(null);
  const bbUpperSeriesRef = useRef<any>(null);
  const bbLowerSeriesRef = useRef<any>(null);
  const bbMiddleSeriesRef = useRef<any>(null);
  const rsiChartRef = useRef<any>(null);
  const rsiSeriesRef = useRef<any>(null);
  const rsiResizeObserverRef = useRef<ResizeObserver | null>(null);

  // Dedicated resizable RSI panel state
  const [rsiPanelHeight, setRsiPanelHeight] = useState(200);
  const [isDraggingRsiDivider, setIsDraggingRsiDivider] = useState(false);
  const rsiDragStartYRef = useRef(0);
  const rsiDragStartHeightRef = useRef(200);

  // TradingView-style top-left values
  const [hoveredRsiPoint, setHoveredRsiPoint] = useState<{ rsi: number; ma: number } | null>(null);
  const [latestRsiPoint, setLatestRsiPoint] = useState<{ rsi: number; ma: number } | null>(null);
  const rsiDataMapRef = useRef<Map<number, { rsi: number; ma: number }>>(new Map());

  const [smcSettings, setSmcSettings] = useState<SMCSettings>(() => {
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const isSmcQuery = urlParams.get("smc") === "true";
      return {
        enabled: isSmcQuery,
        bos: true,
        choch: true,
        fvg: true,
        orderBlocks: true,
        liquidity: true,
        premiumDiscount: true,
      };
    }
    return {
      enabled: false,
      bos: true,
      choch: true,
      fvg: true,
      orderBlocks: true,
      liquidity: true,
      premiumDiscount: true,
    };
  });

  const [chartDimensions, setChartDimensions] = useState({ width: 800, height: 600 });

  const [indicatorSettings, setIndicatorSettings] = useState({
    rsi: {
      enabled: false,
      period: 23,
      smoothingLength: 14,
      color: "#7E57C2",
      maColor: "#FF9800",
      upperLimit: 70,
      bullLimit: 60,
      middleLimit: 50,
      lowerLimit: 30,
      limitColor: "rgba(100, 116, 139, 0.4)",
      backgroundColor: "rgba(126, 87, 194, 0.05)"
    },
    ema1: { enabled: false, period: 9, color: "#2196f3" },
    ema2: { enabled: false, period: 21, color: "#ff9800" },
    bb: { enabled: false, period: 20, stdDev: 2, color: "rgba(33, 150, 243, 0.2)" },
  });
  const [showIndicatorMenu, setShowIndicatorMenu] = useState(false);
  const [indicatorMenuPos, setIndicatorMenuPos] = useState<{ top: number; left: number } | null>(null);
  const indicatorBtnRef = useRef<HTMLButtonElement | null>(null);
  const [showTimeframeMenu, setShowTimeframeMenu] = useState(false);
  const [timeframeMenuPos, setTimeframeMenuPos] = useState<{ top: number; left: number } | null>(null);
  const timeframeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [rsiTab, setRsiTab] = useState<'inputs' | 'style'>('inputs');

  const draggingRef = useRef<{ id: string, startX: number, startY: number, initialOffsetX: number, initialOffsetY: number, offsetX: number, offsetY: number } | null>(null);

  // Drag listeners for RSI divider resize
  useEffect(() => {
    if (!isDraggingRsiDivider) return;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaY = rsiDragStartYRef.current - e.clientY;
      const newHeight = Math.max(120, Math.min(500, rsiDragStartHeightRef.current + deltaY));
      setRsiPanelHeight(newHeight);
    };

    const handleMouseUp = () => {
      setIsDraggingRsiDivider(false);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDraggingRsiDivider]);

  const handleRsiDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingRsiDivider(true);
    rsiDragStartYRef.current = e.clientY;
    rsiDragStartHeightRef.current = rsiPanelHeight;
  };

  useEffect(() => {

    const savedTf = localStorage.getItem("preferredTimeframe");
    if (savedTf) {
      try { setTimeframe(JSON.parse(savedTf)); } catch (e) { }
    }
    const savedIndicators = localStorage.getItem("indicator_settings");
    if (savedIndicators) {
      try {
        const parsed = JSON.parse(savedIndicators);
        if (parsed?.rsi) {
          if (parsed.rsi.color === "#FACC15") parsed.rsi.color = "#7E57C2";
          if (parsed.rsi.maColor === "#22C55E") parsed.rsi.maColor = "#FF9800";
          if (!parsed.rsi.middleLimit) parsed.rsi.middleLimit = 50;
          if (!parsed.rsi.bullLimit) parsed.rsi.bullLimit = 60;
        }
        setIndicatorSettings(parsed);
      } catch (e) { }
    }
    const savedSmc = localStorage.getItem("smc_settings");
    if (savedSmc) {
      try {
        const parsed = JSON.parse(savedSmc);
        setSmcSettings((prev) => ({
          ...prev,
          ...parsed,
          enabled: prev.enabled || !!parsed.enabled,
        }));
      } catch (e) { }
    }
  }, [rawSymbol]);

  useEffect(() => {
    try {
      localStorage.setItem("indicator_settings", JSON.stringify(indicatorSettings));
    } catch (e) { }
  }, [indicatorSettings]);

  useEffect(() => {
    try {
      localStorage.setItem("smc_settings", JSON.stringify(smcSettings));
    } catch (e) { }
  }, [smcSettings]);


  const saveLayoutToDb = async (layout: ChartLayout) => {
    try {
      setIsSyncingDb(true);
      await fetch('/api/layouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: layout.id,
          symbol: rawSymbol.toUpperCase(),
          name: layout.name,
          data: layout
        })
      });
      setIsSyncingDb(false);
    } catch (error) {
      console.error('Failed to sync layout to DB:', error);
      setIsSyncingDb(false);
    }
  };

  useEffect(() => {
    const loadLayouts = async () => {
      const localData = localStorage.getItem(`layouts_${rawSymbol.toUpperCase()}`);
      if (localData) {
        try {
          const parsed = JSON.parse(localData);
          setLayouts(parsed.layouts || []);
          setActiveLayoutId(parsed.activeId || "default");
        } catch (e) { console.error("Local storage parse error", e); }
      }

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2000);

        const response = await fetch(`/api/layouts?symbol=${encodeURIComponent(rawSymbol.toUpperCase())}`, {
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        let mergedLayouts = localData ? JSON.parse(localData).layouts : layouts;

        if (response.ok) {
          const { layouts: dbLayouts } = await response.json();
          if (dbLayouts && dbLayouts.length > 0) {
            mergedLayouts = dbLayouts.map((l: any) => l.data);
          }
        }

        const migrated = mergedLayouts.map((l: any) => ({
          ...l,
          lines: (l.lines || []).map((line: any) =>
            typeof line === 'number' ? { id: `migrated-${line}-${Math.random()}`, price: line, color: '#0F2044', width: 2 } : line
          ),
          texts: l.texts || []
        }));

        if (migrated.length > 0) {
          setLayouts(migrated);

          if (!migrated.find((l: any) => l.id === activeLayoutId)) {
            setActiveLayoutId(migrated[0].id);
          }
        }
      } catch (error) {
        console.warn('DB Fetch failed or timed out, using local data:', error);
      }
    };

    loadLayouts();
  }, [rawSymbol]);


  useEffect(() => {
    if (layouts.length > 0) {
      localStorage.setItem(`layouts_${rawSymbol.toUpperCase()}`, JSON.stringify({
        layouts,
        activeId: activeLayoutId
      }));
    }
  }, [layouts, activeLayoutId, rawSymbol]);


  useEffect(() => {
    if (!chartReady || !candleSeriesRef.current) return;


    Object.values(linesRef.current).forEach(item => {
      try { candleSeriesRef.current.removePriceLine(item); } catch (e) { }
    });
    linesRef.current = {};


    const activeLayout = layouts.find(l => l.id === activeLayoutId);
    if (activeLayout) {
      activeLayout.lines.forEach(line => {
        const price = line.price;
        const isSelected = line.id === selectedLineId;
        const color = isSelected ? '#E01F2E' : (line.color || '#0F2044');
        const width = isSelected ? (line.width || 2) + 1 : (line.width || 2);
        const id = line.id;

        const lineObj = candleSeriesRef.current.createPriceLine({
          price: price,
          color: color,
          lineWidth: width,
          lineStyle: 0, // 0 is Solid
          axisLabelVisible: true,
          title: isSelected ? 'Selected' : 'H-Line',
        });
        linesRef.current[id] = lineObj;
      });
    }
  }, [activeLayoutId, chartReady, layouts, selectedLineId]);


  const updatePositions = () => {
    try {
      if (chartReady && chartRef.current && candleSeriesRef.current) {
        const activeLayout = layouts.find(l => l.id === activeLayoutId);
        if (activeLayout?.texts) {
          activeLayout.texts.forEach(t => {
            const div = textDivsRef.current[t.id];
            const line = document.getElementById(`svg-line-${t.id}`);
            const circle = document.getElementById(`svg-circle-${t.id}`);

            let currentOffsetX = t.offsetX ?? 0;
            let currentOffsetY = t.offsetY ?? -60;

            if (draggingRef.current?.id === t.id) {
              currentOffsetX = draggingRef.current.offsetX;
              currentOffsetY = draggingRef.current.offsetY;
            }

            if (div) {
              const timeScale = chartRef.current?.timeScale();
              const ax = timeScale ? timeScale.timeToCoordinate(t.time as any) : null;
              const ay = candleSeriesRef.current?.priceToCoordinate(t.price);

              if (ax !== null && ay !== null && ax !== undefined && ay !== undefined) {
                const bx = ax + currentOffsetX;
                const by = ay + currentOffsetY;

                div.style.left = `${bx}px`;
                div.style.top = `${by}px`;
                div.style.display = 'block';

                if (line && circle) {
                  line.setAttribute("x1", ax.toString());
                  line.setAttribute("y1", ay.toString());
                  line.setAttribute("x2", bx.toString());
                  line.setAttribute("y2", by.toString());
                  line.setAttribute("style", "display: block;");

                  circle.setAttribute("cx", ax.toString());
                  circle.setAttribute("cy", ay.toString());
                  circle.setAttribute("style", "display: block;");
                }
              } else {
                div.style.display = 'none';
                if (line) line.setAttribute("style", "display: none;");
                if (circle) circle.setAttribute("style", "display: none;");
              }
            }
          });
        }
      }
    } catch (err) { }
  };

  useEffect(() => {
    updatePositions();
    const timeScale = chartRef.current?.timeScale();
    if (timeScale) {
      timeScale.subscribeVisibleLogicalRangeChange(updatePositions);
      window.addEventListener("resize", updatePositions);
    }
    return () => {
      if (timeScale) {
        try { timeScale.unsubscribeVisibleLogicalRangeChange(updatePositions); } catch (_) { }
      }
      window.removeEventListener("resize", updatePositions);
    };
  }, [layouts, activeLayoutId, chartReady]);


  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (draggingRef.current) {
        const dx = e.clientX - draggingRef.current.startX;
        const dy = e.clientY - draggingRef.current.startY;
        draggingRef.current.offsetX = draggingRef.current.initialOffsetX + dx;
        draggingRef.current.offsetY = draggingRef.current.initialOffsetY + dy;
        updatePositions();
      }
    };

    const handleMouseUp = () => {
      if (draggingRef.current) {
        const { id, offsetX, offsetY } = draggingRef.current;
        setLayouts(prev => prev.map(l => {
          if (l.id === activeLayoutId && l.texts) {
            return {
              ...l,
              texts: l.texts.map(textItem => textItem.id === id ? { ...textItem, offsetX, offsetY } : textItem)
            };
          }
          return l;
        }));
        draggingRef.current = null;
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [activeLayoutId]);


  const calculateEMA = (data: any[], period: number) => {
    if (data.length < period) return [];
    const k = 2 / (period + 1);
    let ema = data[0].close;
    const result = [];
    for (let i = 0; i < data.length; i++) {
      ema = data[i].close * k + ema * (1 - k);
      result.push({ time: data[i].time, value: ema });
    }
    return result;
  };

  const calculateBB = (data: any[], period: number, stdDev: number) => {
    if (data.length < period) return [];
    const result = [];
    for (let i = period - 1; i < data.length; i++) {
      const slice = data.slice(i - period + 1, i + 1);
      const sma = slice.reduce((a, b) => a + b.close, 0) / period;
      const variance = slice.reduce((a, b) => a + Math.pow(b.close - sma, 2), 0) / period;
      const sd = Math.sqrt(variance);
      result.push({
        time: data[i].time,
        middle: sma,
        upper: sma + stdDev * sd,
        lower: sma - stdDev * sd
      });
    }
    return result;
  };

  type RsiSeriesPoint = { time: any; value?: number };

  const calculateRSI = (data: any[], period: number): RsiSeriesPoint[] => {
    if (!data || data.length === 0) return [];
    if (data.length <= period) {
      return data.map(d => ({ time: d.time }));
    }

    const result: RsiSeriesPoint[] = [];

    // Warm-up candles: whitespace data (preserves identical array length and index alignment)
    for (let i = 0; i < period; i++) {
      result.push({ time: data[i].time });
    }

    let gains = 0;
    let losses = 0;

    for (let i = 1; i <= period; i++) {
      const diff = data[i].close - data[i - 1].close;
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }

    let avgGain = gains / period;
    let avgLoss = losses / period;

    // First RSI value at index = period (corresponds to candle period)
    const rs0 = avgLoss === 0 ? 100 : avgGain / avgLoss;
    const rsi0 = avgLoss === 0 ? 100 : 100 - (100 / (1 + rs0));
    result.push({ time: data[period].time, value: Number(rsi0.toFixed(2)) });

    // Subsequent values using Wilder's smoothed moving average
    for (let i = period + 1; i < data.length; i++) {
      const diff = data[i].close - data[i - 1].close;
      avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
      avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      const rsi = avgLoss === 0 ? 100 : 100 - (100 / (1 + rs));
      result.push({ time: data[i].time, value: Number(rsi.toFixed(2)) });
    }
    return result;
  };

  const calculateRSISMA = (rsiData: RsiSeriesPoint[], period: number, smoothLen: number): RsiSeriesPoint[] => {
    if (!rsiData || rsiData.length === 0) return [];
    const result: RsiSeriesPoint[] = [];
    const firstSmaIdx = period + smoothLen - 1;

    for (let i = 0; i < rsiData.length; i++) {
      if (i < firstSmaIdx || rsiData[i].value === undefined) {
        result.push({ time: rsiData[i].time });
      } else {
        let sum = 0;
        for (let j = i - smoothLen + 1; j <= i; j++) {
          sum += (rsiData[j].value ?? 0);
        }
        result.push({
          time: rsiData[i].time,
          value: Number((sum / smoothLen).toFixed(2))
        });
      }
    }
    return result;
  };

  const handleTimeframeChange = (tf: typeof timeframe) => {
    setTimeframe(tf);
    localStorage.setItem("preferredTimeframe", JSON.stringify(tf));
  };


  useEffect(() => {
    if (!chartContainerRef.current) return;

    const container = chartContainerRef.current;
    container.innerHTML = "";

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: "#FFFFFF" },
        textColor: "#475569",
        fontFamily: "Satoshi, sans-serif",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "#F1F5F9" },
        horzLines: { color: "#F1F5F9" },
      },
      width: container.clientWidth,
      height: container.clientHeight,
      localization: {
        timeFormatter: (t: number) => {
          const d = new Date(t * 1000);
          if (["1m", "5m", "15m", "30m", "60m"].includes(timeframe.interval)) {
            const dateStr = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
            const timeStr = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
            return `${dateStr}, ${timeStr}`;
          }
          return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
        },
      },
      crosshair: {
        mode: 0,
        vertLine: { labelBackgroundColor: '#000000' },
        horzLine: { labelBackgroundColor: '#000000' },
      },
      rightPriceScale: {
        borderColor: "#E2E8F0",
        autoScale: true,
        alignLabels: true,
        minimumWidth: 70,
      },
      timeScale: {
        borderColor: "#E2E8F0",
        timeVisible: ["1m", "5m", "15m", "30m", "60m"].includes(timeframe.interval),
        secondsVisible: false,
        rightOffset: 3,
        barSpacing: 10,
        minBarSpacing: 1,
        shiftVisibleRangeOnNewBar: true,
        tickMarkFormatter: (time: number, tickMarkType: number) => {
          const d = new Date(time * 1000);
          if (["1m", "5m", "15m", "30m", "60m"].includes(timeframe.interval)) {
            if (tickMarkType <= 2) {
              return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
            }
            return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
          }
          return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
        },
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#26a69a",
      downColor: "#ef5350",
      borderDownColor: "#ef5350",
      borderUpColor: "#26a69a",
      wickDownColor: "#ef5350",
      wickUpColor: "#26a69a",
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    setChartReady(true);


    const handleResize = () => {
      if (container && container.clientWidth > 0 && container.clientHeight > 0) {
        chart.applyOptions({
          width: container.clientWidth,
          height: container.clientHeight,
        });
        setChartDimensions({
          width: container.clientWidth,
          height: container.clientHeight,
        });
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    window.addEventListener("resize", handleResize);
    requestAnimationFrame(handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      ema1SeriesRef.current = null;
      ema2SeriesRef.current = null;
      bbUpperSeriesRef.current = null;
      bbLowerSeriesRef.current = null;
      bbMiddleSeriesRef.current = null;
      if (rsiResizeObserverRef.current) {
        rsiResizeObserverRef.current.disconnect();
        rsiResizeObserverRef.current = null;
      }
      if (rsiChartRef.current) rsiChartRef.current.remove();
      rsiChartRef.current = null;
    };
  }, [timeframe.interval, indicatorSettings.rsi.enabled]);


  useEffect(() => {
    if (!chartReady || !chartRef.current || !stockData || !stockData.candles) return;

    const data = stockData.candles;


    if (indicatorSettings.ema1.enabled) {
      if (!ema1SeriesRef.current) {
        ema1SeriesRef.current = chartRef.current.addSeries(LineSeries, {
          color: indicatorSettings.ema1.color,
          lineWidth: 2,
          title: `EMA ${indicatorSettings.ema1.period}`,
        });
      } else {
        ema1SeriesRef.current.applyOptions({ color: indicatorSettings.ema1.color, title: `EMA ${indicatorSettings.ema1.period}` });
      }
      ema1SeriesRef.current.setData(calculateEMA(data, indicatorSettings.ema1.period));
    } else if (ema1SeriesRef.current) {
      chartRef.current.removeSeries(ema1SeriesRef.current);
      ema1SeriesRef.current = null;
    }


    if (indicatorSettings.ema2.enabled) {
      if (!ema2SeriesRef.current) {
        ema2SeriesRef.current = chartRef.current.addSeries(LineSeries, {
          color: indicatorSettings.ema2.color,
          lineWidth: 2,
          title: `EMA ${indicatorSettings.ema2.period}`,
        });
      } else {
        ema2SeriesRef.current.applyOptions({ color: indicatorSettings.ema2.color, title: `EMA ${indicatorSettings.ema2.period}` });
      }
      ema2SeriesRef.current.setData(calculateEMA(data, indicatorSettings.ema2.period));
    } else if (ema2SeriesRef.current) {
      chartRef.current.removeSeries(ema2SeriesRef.current);
      ema2SeriesRef.current = null;
    }


    if (indicatorSettings.bb.enabled) {
      const bbData = calculateBB(data, indicatorSettings.bb.period, indicatorSettings.bb.stdDev);

      if (!bbMiddleSeriesRef.current) {
        bbMiddleSeriesRef.current = chartRef.current.addSeries(LineSeries, { color: "rgba(33, 150, 243, 0.4)", lineWidth: 1, lineStyle: 2 });
        bbUpperSeriesRef.current = chartRef.current.addSeries(LineSeries, { color: "rgba(33, 150, 243, 0.4)", lineWidth: 1 });
        bbLowerSeriesRef.current = chartRef.current.addSeries(LineSeries, { color: "rgba(33, 150, 243, 0.4)", lineWidth: 1 });
      }

      bbMiddleSeriesRef.current.setData(bbData.map(d => ({ time: d.time, value: d.middle })));
      bbUpperSeriesRef.current.setData(bbData.map(d => ({ time: d.time, value: d.upper })));
      bbLowerSeriesRef.current.setData(bbData.map(d => ({ time: d.time, value: d.lower })));
    } else if (bbMiddleSeriesRef.current) {
      chartRef.current.removeSeries(bbMiddleSeriesRef.current);
      chartRef.current.removeSeries(bbUpperSeriesRef.current);
      chartRef.current.removeSeries(bbLowerSeriesRef.current);
      bbMiddleSeriesRef.current = null;
      bbUpperSeriesRef.current = null;
      bbLowerSeriesRef.current = null;
    }


    if (indicatorSettings.rsi.enabled) {
      const rsiData = calculateRSI(data, indicatorSettings.rsi.period);
      const smoothedMAData = calculateRSISMA(rsiData, indicatorSettings.rsi.period, indicatorSettings.rsi.smoothingLength);

      // Populate lookup map and latest point for top-left header
      const dataMap = new Map<number, { rsi: number; ma: number }>();
      for (let i = indicatorSettings.rsi.period; i < rsiData.length; i++) {
        if (rsiData[i].value !== undefined) {
          const t = Number(rsiData[i].time);
          const rVal = rsiData[i].value!;
          const mVal = smoothedMAData[i]?.value ?? rVal;
          dataMap.set(t, { rsi: rVal, ma: mVal });
        }
      }
      rsiDataMapRef.current = dataMap;

      if (rsiData.length > indicatorSettings.rsi.period) {
        const lastR = rsiData[rsiData.length - 1];
        const lastM = smoothedMAData[smoothedMAData.length - 1];
        if (lastR?.value !== undefined) {
          setLatestRsiPoint({ rsi: lastR.value, ma: lastM?.value ?? lastR.value });
        }
      }

      const initRsi = () => {
        if (!rsiContainerRef.current) return;
        const width = rsiContainerRef.current.clientWidth || 800;
        const height = rsiContainerRef.current.clientHeight || 200;

        const autoscaleInfoProvider = () => ({
          priceRange: {
            minValue: 0,
            maxValue: 100,
          },
          margins: {
            above: 0,
            below: 0,
          },
        });

        if (!rsiChartRef.current) {
          const rsiChart = createChart(rsiContainerRef.current, {
            width,
            height,
            layout: {
              background: { type: ColorType.Solid, color: "#FFFFFF" },
              textColor: "#64748B",
              fontFamily: "Satoshi, sans-serif",
              attributionLogo: false,
            },
            grid: {
              vertLines: { visible: false },
              horzLines: { color: "rgba(226, 232, 240, 0.7)" },
            },
            timeScale: {
              visible: false,
              rightOffset: 3,
              barSpacing: 10,
              minBarSpacing: 1,
              shiftVisibleRangeOnNewBar: true,
            },
            crosshair: {
              mode: 0,
              vertLine: { labelBackgroundColor: '#0F2044', color: "rgba(15, 32, 68, 0.3)", width: 1, style: 2 },
              horzLine: { labelBackgroundColor: '#7E57C2', color: "rgba(126, 87, 194, 0.4)", width: 1, style: 2 },
            },
            rightPriceScale: {
              borderColor: "#E2E8F0",
              autoScale: false,
              minimumWidth: 70,
              entireTextOnly: true,
              ticksVisible: true,
              scaleMargins: {
                top: 0.05,
                bottom: 0.05,
              },
            },
          });

          const rsiSeries = rsiChart.addSeries(LineSeries, {
            color: indicatorSettings.rsi.color || "#7E57C2",
            lineWidth: 2,
            priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
            autoscaleInfoProvider,
          });

          const rsiMASeries = rsiChart.addSeries(LineSeries, {
            color: indicatorSettings.rsi.maColor || "#FF9800",
            lineWidth: 1,
            priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
            autoscaleInfoProvider,
          });

          // Reference levels: 70, 60, 50, 30
          const upperLine = rsiSeries.createPriceLine({
            price: indicatorSettings.rsi.upperLimit || 70,
            color: "#7E57C2",
            lineWidth: 1,
            lineStyle: 2, // Dashed
            axisLabelVisible: true,
            title: `OB 70`,
          });

          const bullLine = rsiSeries.createPriceLine({
            price: indicatorSettings.rsi.bullLimit || 60,
            color: "#EAB308",
            lineWidth: 1,
            lineStyle: 2, // Dashed
            axisLabelVisible: true,
            title: `BULL 60`,
          });

          const midLine = rsiSeries.createPriceLine({
            price: indicatorSettings.rsi.middleLimit || 50,
            color: "#94A3B8",
            lineWidth: 1,
            lineStyle: 1, // Dotted
            axisLabelVisible: true,
            title: `50`,
          });

          const lowerLine = rsiSeries.createPriceLine({
            price: indicatorSettings.rsi.lowerLimit || 30,
            color: "#7E57C2",
            lineWidth: 1,
            lineStyle: 2, // Dashed
            axisLabelVisible: true,
            title: `OS 30`,
          });

          rsiChartRef.current = rsiChart;
          rsiSeriesRef.current = rsiSeries;
          (rsiChartRef.current as any).maSeries = rsiMASeries;
          (rsiChartRef.current as any).bullLine = bullLine;
          (rsiChartRef.current as any).upperLine = upperLine;
          (rsiChartRef.current as any).midLine = midLine;
          (rsiChartRef.current as any).lowerLine = lowerLine;

          if (rsiResizeObserverRef.current) {
            rsiResizeObserverRef.current.disconnect();
          }
          const obs = new ResizeObserver(() => {
            if (rsiContainerRef.current && rsiChartRef.current) {
              const cw = rsiContainerRef.current.clientWidth;
              const ch = rsiContainerRef.current.clientHeight;
              if (cw > 0 && ch > 0) {
                rsiChartRef.current.applyOptions({ width: cw, height: ch });
              }
            }
          });
          obs.observe(rsiContainerRef.current);
          rsiResizeObserverRef.current = obs;

          setRsiChartReady(true);
        }

        if (rsiSeriesRef.current) {
          rsiSeriesRef.current.setData(rsiData);
          rsiSeriesRef.current.applyOptions({ color: indicatorSettings.rsi.color || "#7E57C2" });

          const maSeries = (rsiChartRef.current as any).maSeries;
          if (maSeries) {
            maSeries.setData(smoothedMAData);
            maSeries.applyOptions({ color: indicatorSettings.rsi.maColor || "#FF9800" });
          }

          // Update limit line prices and titles dynamically
          const bullLine = (rsiChartRef.current as any).bullLine;
          const upperLine = (rsiChartRef.current as any).upperLine;
          const midLine = (rsiChartRef.current as any).midLine;
          const lowerLine = (rsiChartRef.current as any).lowerLine;
          if (bullLine) {
            bullLine.applyOptions({
              price: indicatorSettings.rsi.bullLimit || 60,
              title: `BULL ${indicatorSettings.rsi.bullLimit || 60}`,
            });
          }
          if (upperLine) {
            upperLine.applyOptions({
              price: indicatorSettings.rsi.upperLimit || 70,
              title: `OB ${indicatorSettings.rsi.upperLimit || 70}`,
            });
          }
          if (midLine) {
            midLine.applyOptions({
              price: indicatorSettings.rsi.middleLimit || 50,
              title: `${indicatorSettings.rsi.middleLimit || 50}`,
            });
          }
          if (lowerLine) {
            lowerLine.applyOptions({
              price: indicatorSettings.rsi.lowerLimit || 30,
              title: `OS ${indicatorSettings.rsi.lowerLimit || 30}`,
            });
          }
        }
      };

      initRsi();
    } else if (rsiChartRef.current) {
      if (rsiResizeObserverRef.current) {
        rsiResizeObserverRef.current.disconnect();
        rsiResizeObserverRef.current = null;
      }
      rsiChartRef.current.remove();
      rsiChartRef.current = null;
      rsiSeriesRef.current = null;
      setRsiChartReady(false);
      setHoveredRsiPoint(null);
    }
  }, [chartReady, stockData, indicatorSettings]);


  // ── Bidirectional sync: scroll/zoom + crosshair ──
  useEffect(() => {
    if (!chartRef.current || !rsiChartRef.current || !candleSeriesRef.current || !rsiSeriesRef.current) return;

    // Capture references that are valid RIGHT NOW.
    const mainChart = chartRef.current;
    const rsiChart = rsiChartRef.current;
    const mainSeries = candleSeriesRef.current;
    const rsiSeries = rsiSeriesRef.current;

    // ── 1. Scroll / Zoom sync ──────────────────────────
    const syncRsiRange = () => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;
      try {
        const range = mainChart.timeScale().getVisibleLogicalRange();
        if (range) rsiChart.timeScale().setVisibleLogicalRange(range);
      } catch (_) { }
      isSyncingRef.current = false;
    };

    const syncMainRange = () => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;
      try {
        const range = rsiChart.timeScale().getVisibleLogicalRange();
        if (range) mainChart.timeScale().setVisibleLogicalRange(range);
      } catch (_) { }
      isSyncingRef.current = false;
    };

    mainChart.timeScale().subscribeVisibleLogicalRangeChange(syncRsiRange);
    rsiChart.timeScale().subscribeVisibleLogicalRangeChange(syncMainRange);

    // ── 2. Crosshair sync ──────────────────────────────
    const syncCrosshairToRsi = (param: any) => {
      try {
        if (!param || !param.point || !param.time) {
          rsiChart.clearCrosshairPosition();
          setHoveredRsiPoint(null);
          return;
        }
        // Price value of 50 keeps the horizontal crosshair at midpoint (RSI range 0-100)
        rsiChart.setCrosshairPosition(50, param.time, rsiSeries);

        const timeKey = typeof param.time === 'number' ? param.time : (param.time as any)?.timestamp || 0;
        const pt = rsiDataMapRef.current.get(timeKey);
        if (pt) {
          setHoveredRsiPoint(pt);
        } else {
          setHoveredRsiPoint(null);
        }
      } catch (_) { }
    };

    const syncCrosshairToMain = (param: any) => {
      try {
        if (!param || !param.point || !param.time) {
          mainChart.clearCrosshairPosition();
          setHoveredRsiPoint(null);
          return;
        }
        // Use coordinateToPrice at chart center to get a valid price on the main series
        const chartHeight = mainChart.chartElement()?.clientHeight || 400;
        const price = mainSeries.coordinateToPrice(chartHeight / 2);
        mainChart.setCrosshairPosition(price ?? 0, param.time, mainSeries);

        const timeKey = typeof param.time === 'number' ? param.time : (param.time as any)?.timestamp || 0;
        const pt = rsiDataMapRef.current.get(timeKey);
        if (pt) {
          setHoveredRsiPoint(pt);
        } else {
          setHoveredRsiPoint(null);
        }
      } catch (_) { }
    };

    mainChart.subscribeCrosshairMove(syncCrosshairToRsi);
    rsiChart.subscribeCrosshairMove(syncCrosshairToMain);

    // ── 3. Initial range sync: match RSI to main chart ──
    try {
      const currentRange = mainChart.timeScale().getVisibleLogicalRange();
      if (currentRange) rsiChart.timeScale().setVisibleLogicalRange(currentRange);
    } catch (_) { }

    // ── Cleanup ─────────────────────────────────────────
    return () => {
      try { mainChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncRsiRange); } catch (_) { }
      try { rsiChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncMainRange); } catch (_) { }
      try { mainChart.unsubscribeCrosshairMove(syncCrosshairToRsi); } catch (_) { }
      try { rsiChart.unsubscribeCrosshairMove(syncCrosshairToMain); } catch (_) { }
    };
  }, [chartReady, rsiChartReady, stockData]);


  useEffect(() => {
    let isMounted = true;
    let isFirstLoad = true;

    const cacheKey = `stock_data_${rawSymbol.toUpperCase()}_${timeframe.range}_${timeframe.interval}_${selectedDate || ""}`;
    const cached = getFromCache<any>(cacheKey, 60000);

    // Immediate display if cached data exists
    if (cached) {
      setStockData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);

    const fetchData = async () => {
      if (!isFirstLoad && document.hidden) return;

      try {
        const data = await fetchStockDataCached(rawSymbol, timeframe.range, timeframe.interval, selectedDate, !isFirstLoad);
        if (!isMounted) return;
        if (!data) throw new Error("Failed to load stock data");
        if (data.error) throw new Error(data.error);

        setStockData(data);

        if (candleSeriesRef.current && data.candles && data.candles.length > 0) {
          const candles = data.candles as { time: UTCTimestamp; open: number; high: number; low: number; close: number }[];
          const lastCandle = candles[candles.length - 1];

          if (liveCandleRef.current && liveCandleRef.current.time === lastCandle.time) {
            lastCandle.high = Math.max(liveCandleRef.current.high, lastCandle.high);
            lastCandle.low = Math.min(liveCandleRef.current.low, lastCandle.low);
          }

          liveCandleRef.current = { ...lastCandle };
          candleSeriesRef.current.setData(candles);

          // Synchronously update RSI and RSI-SMA with the exact same candle dataset
          if (indicatorSettings.rsi.enabled && rsiSeriesRef.current) {
            const rsiData = calculateRSI(candles, indicatorSettings.rsi.period);
            const smoothedMAData = calculateRSISMA(rsiData, indicatorSettings.rsi.period, indicatorSettings.rsi.smoothingLength);
            rsiSeriesRef.current.setData(rsiData);
            const maSeries = (rsiChartRef.current as any)?.maSeries;
            if (maSeries) {
              maSeries.setData(smoothedMAData);
            }
            const dataMap = new Map<number, { rsi: number; ma: number }>();
            for (let i = indicatorSettings.rsi.period; i < rsiData.length; i++) {
              if (rsiData[i].value !== undefined) {
                const t = Number(rsiData[i].time);
                const rVal = rsiData[i].value!;
                const mVal = smoothedMAData[i]?.value ?? rVal;
                dataMap.set(t, { rsi: rVal, ma: mVal });
              }
            }
            rsiDataMapRef.current = dataMap;

            if (rsiData.length > indicatorSettings.rsi.period) {
              const lastR = rsiData[rsiData.length - 1];
              const lastM = smoothedMAData[smoothedMAData.length - 1];
              if (lastR?.value !== undefined) {
                setLatestRsiPoint({ rsi: lastR.value, ma: lastM?.value ?? lastR.value });
              }
            }
          }

          if (isFirstLoad) {
            const totalCandles = candles.length;
            chartRef.current?.timeScale().setVisibleLogicalRange({
              from: Math.max(0, totalCandles - 55),
              to: totalCandles - 1,
            });
            isFirstLoad = false;
          }
        }
        setLoading(false);
      } catch (err: any) {
        if (!isMounted) return;
        // Don't flash error if we have cached data
        if (!cached) {
          setError(err.message);
        }
        setLoading(false);
      }
    };

    fetchData();

    let intervalId: NodeJS.Timeout;
    if (!selectedDate) {
      intervalId = setInterval(fetchData, 8000);
    }

    return () => {
      isMounted = false;
      if (intervalId) clearInterval(intervalId);
    };
  }, [rawSymbol, timeframe.interval, timeframe.range, selectedDate, retryCount]);

  const [lineToolbarPos, setLineToolbarPos] = useState<{ x: number, y: number, price: number } | null>(null);


  useEffect(() => {
    if (!chartRef.current || !candleSeriesRef.current || !chartContainerRef.current) return;

    const clickHandler = (param: any) => {
      if (!param.point) return;

      const price = candleSeriesRef.current.coordinateToPrice(param.point.y);
      let time = param.time;
      if (!time) {

        time = chartRef.current.timeScale().coordinateToTime(param.point.x);
      }
      if (price === null) return;


      const activeLayout = layouts.find(l => l.id === activeLayoutId);
      if (activeLayout) {
        const clickedLine = activeLayout.lines.find(line => {
          const lineY = candleSeriesRef.current.priceToCoordinate(line.price);
          return lineY !== null && Math.abs(param.point.y - lineY) < 10;
        });

        if (clickedLine) {
          setSelectedLineId(clickedLine.id);
          setLineToolbarPos({ x: param.point.x, y: param.point.y, price: clickedLine.price });
          setDrawingMode(null);
          return;
        } else {
          setSelectedLineId(null);
          setLineToolbarPos(null);
          setSelectedTextId(null);
        }
      }

      if (drawingMode === 'line') {
        const newLine: ChartLine = {
          id: Date.now().toString(),
          price: price,
          color: '#0F2044',
          width: 2
        };

        setLayouts(prev => {
          const updated = prev.map(l =>
            l.id === activeLayoutId ? { ...l, lines: [...l.lines, newLine] } : l
          );
          const current = updated.find(l => l.id === activeLayoutId);
          if (current) saveLayoutToDb(current);
          return updated;
        });
        setDrawingMode(null);
      } else if (drawingMode === 'text') {
        setPendingTextPoint({ time: time as number, price: price });
        setEditingTextId(null);
        setNoteInputText("");
        setDrawingMode(null);
      }
    };

    const crosshairMoveHandler = (param: any) => {
      if (!chartContainerRef.current) return;

      if (!param.point) {
        setHoveredCandle(null);
        chartContainerRef.current.style.cursor = 'default';
        return;
      }

      let candle = null;
      if (param.time && candleSeriesRef.current) {
        try {
          candle = param.seriesData.get(candleSeriesRef.current);
        } catch (e) { }
      }
      if (!candle && param.time && stockData?.candles) {
        candle = stockData.candles.find((c: any) => c.time === param.time);
      }
      setHoveredCandle(candle || null);

      if (drawingMode) {
        chartContainerRef.current.style.cursor = 'crosshair';
        return;
      }


      const activeLayout = layouts.find(l => l.id === activeLayoutId);
      if (activeLayout && candleSeriesRef.current) {
        try {
          const isNearLine = activeLayout.lines.some(line => {
            const lPrice = typeof line === 'number' ? line : line.price;
            const lineY = candleSeriesRef.current?.priceToCoordinate(lPrice);
            return lineY !== null && lineY !== undefined && Math.abs(param.point.y - lineY) < 10;
          });

          if (chartContainerRef.current) {
            chartContainerRef.current.style.cursor = isNearLine ? 'pointer' : 'default';
          }
        } catch (e) { }
      }
    };

    chartRef.current.subscribeCrosshairMove(crosshairMoveHandler);
    chartRef.current.subscribeClick(clickHandler);

    return () => {
      if (chartRef.current) {
        chartRef.current.unsubscribeClick(clickHandler);
        chartRef.current.unsubscribeCrosshairMove(crosshairMoveHandler);
      }
    };
  }, [drawingMode, activeLayoutId, layouts, chartReady, stockData]);

  const timeframes = [
    { label: "1m", interval: "1m", range: "1d" },
    { label: "5m", interval: "5m", range: "5d" },
    { label: "15m", interval: "15m", range: "30d" },
    { label: "30m", interval: "30m", range: "15d" },
    { label: "1H", interval: "60m", range: "30d" },
    { label: "1D", interval: "1d", range: "1y" },
    { label: "1M", interval: "1mo", range: "max" },
  ];

  const updateSelectedLine = (updates: Partial<ChartLine>) => {
    if (!selectedLineId) return;
    setLayouts(prev => {
      const updated = prev.map(l =>
        l.id === activeLayoutId ? {
          ...l,
          lines: l.lines.map(line => line.id === selectedLineId ? { ...line, ...updates } : line)
        } : l
      );
      const current = updated.find(l => l.id === activeLayoutId);
      if (current) saveLayoutToDb(current);
      return updated;
    });
  };

  const deleteSelectedLine = () => {
    if (!selectedLineId) return;
    setLayouts(prev => {
      const updated = prev.map(l =>
        l.id === activeLayoutId ? {
          ...l,
          lines: l.lines.filter(line => line.id !== selectedLineId)
        } : l
      );
      const current = updated.find(l => l.id === activeLayoutId);
      if (current) saveLayoutToDb(current);
      return updated;
    });
    setSelectedLineId(null);
    setLineToolbarPos(null);
  };

  const openEditNoteModal = (t: ChartText) => {
    setEditingTextId(t.id);
    setNoteInputText(t.text);
    setSelectedTextId(t.id);
  };

  const deleteTextNote = (textId: string) => {
    setLayouts(prev => {
      const updated = prev.map(l =>
        l.id === activeLayoutId ? {
          ...l,
          texts: (l.texts || []).filter(t => t.id !== textId)
        } : l
      );
      const current = updated.find(l => l.id === activeLayoutId);
      if (current) saveLayoutToDb(current);
      return updated;
    });
    if (selectedTextId === textId) setSelectedTextId(null);
    if (editingTextId === textId) {
      setEditingTextId(null);
      setPendingTextPoint(null);
      setNoteInputText("");
    }
  };

  const closeNoteModal = () => {
    setPendingTextPoint(null);
    setEditingTextId(null);
    setNoteInputText("");
  };

  return (
    <main style={{ height: "100vh", maxHeight: "100vh", overflow: "hidden", display: "flex", flexDirection: "column", background: "#FFFFFF", position: "relative" }}>

      <div
        style={{
          maxWidth: "100%",
          margin: "0 auto",
          width: "100%",
          padding: "8px 14px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "nowrap",
          gap: "12px",
          position: "relative",
          zIndex: 3000,
          borderBottom: "1px solid #E2E8F0",
          background: "#FFFFFF"
        }}
      >
        {/* Company Name & Symbol */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 }}>
          <h1
            style={{
              fontFamily: "Satoshi, sans-serif",
              fontWeight: 900,
              fontSize: "20px",
              color: "#0F2044",
              margin: 0,
              letterSpacing: "-0.5px",
              whiteSpace: "nowrap",
              display: "flex",
              alignItems: "baseline",
              gap: "6px"
            }}
          >
            {displayName}{" "}
            <span style={{ color: "#94A3B8", fontWeight: 700, fontSize: "13px" }}>
              {rawSymbol.toUpperCase()}
            </span>
          </h1>
          {isSyncingDb && (
            <span style={{ fontSize: "10px", color: "#94A3B8", fontWeight: 500, animation: "pulse 2s infinite", whiteSpace: "nowrap" }}>Syncing...</span>
          )}
        </div>


        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            flexWrap: "nowrap",
            flex: 1,
            justifyContent: "flex-start",
            overflowX: "auto",
            minWidth: 0,
            scrollbarWidth: "none"
          }}
        >
          {/* 1. Timeframe Dropdown */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <button
              ref={timeframeBtnRef}
              onClick={() => {
                if (!showTimeframeMenu && timeframeBtnRef.current) {
                  const rect = timeframeBtnRef.current.getBoundingClientRect();
                  setTimeframeMenuPos({ top: rect.bottom + 6, left: rect.left });
                }
                setShowTimeframeMenu(prev => !prev);
                setShowIndicatorMenu(false);
              }}
              style={{
                height: "32px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "none",
                background: "#0F2044",
                color: "#FFFFFF",
                fontFamily: "Satoshi, sans-serif",
                fontSize: "12px",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                whiteSpace: "nowrap",
                boxShadow: "0 2px 8px rgba(15, 32, 68, 0.14)",
                transition: "all 0.2s cubic-bezier(0.16, 1, 0.3, 1)"
              }}
            >
              <span>{timeframe.label}</span>
              <span style={{ fontSize: "9px", opacity: 0.85, transform: showTimeframeMenu ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}>▼</span>
            </button>

            {showTimeframeMenu && (
              <>
                <div
                  onClick={() => setShowTimeframeMenu(false)}
                  style={{ position: "fixed", inset: 0, zIndex: 3099 }}
                />
                <div
                  style={{
                    position: "fixed",
                    top: timeframeMenuPos ? `${timeframeMenuPos.top}px` : "52px",
                    left: timeframeMenuPos ? `${timeframeMenuPos.left}px` : "20px",
                    minWidth: "110px",
                    background: "#FFFFFF",
                    border: "1.5px solid #E2E8F0",
                    borderRadius: "10px",
                    padding: "6px",
                    boxShadow: "0 12px 28px rgba(15, 32, 68, 0.14)",
                    zIndex: 3100,
                    display: "flex",
                    flexDirection: "column",
                    gap: "2px"
                  }}
                >
                  {timeframes.map((tf) => {
                    const isActive = timeframe.interval === tf.interval;
                    return (
                      <button
                        key={tf.interval}
                        onClick={() => {
                          handleTimeframeChange(tf);
                          setShowTimeframeMenu(false);
                        }}
                        style={{
                          width: "100%",
                          padding: "7px 10px",
                          borderRadius: "6px",
                          border: "none",
                          background: isActive ? "#0F2044" : "transparent",
                          color: isActive ? "#FFFFFF" : "#0F2044",
                          fontFamily: "Satoshi, sans-serif",
                          fontSize: "12px",
                          fontWeight: isActive ? 700 : 600,
                          textAlign: "left",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          transition: "background 0.15s"
                        }}
                        onMouseEnter={(e) => {
                          if (!isActive) e.currentTarget.style.background = "#F1F5F9";
                        }}
                        onMouseLeave={(e) => {
                          if (!isActive) e.currentTarget.style.background = "transparent";
                        }}
                      >
                        <span>{tf.label}</span>
                        {isActive && <span style={{ fontSize: "11px" }}>✓</span>}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div style={{ width: "1px", height: "20px", background: "#E2E8F0", flexShrink: 0 }} />

          {/* 2. Indicators */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <button
              ref={indicatorBtnRef}
              onClick={() => {
                if (!showIndicatorMenu && indicatorBtnRef.current) {
                  const rect = indicatorBtnRef.current.getBoundingClientRect();
                  setIndicatorMenuPos({ top: rect.bottom + 6, left: rect.left });
                }
                setShowIndicatorMenu(!showIndicatorMenu);
                setShowTimeframeMenu(false);
              }}
              style={{
                height: "32px",
                fontFamily: "Satoshi, sans-serif",
                fontSize: "12px",
                fontWeight: 700,
                padding: "0 12px",
                borderRadius: "8px",
                border: "none",
                cursor: "pointer",
                transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                background: showIndicatorMenu ? "#E01F2E" : "#0F2044",
                color: "#FFFFFF",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                whiteSpace: "nowrap",
                boxShadow: showIndicatorMenu ? "0 4px 12px rgba(224, 31, 46, 0.2)" : "0 4px 12px rgba(15, 32, 68, 0.1)"
              }}
            >
              <ChartLineUp size={14} weight="bold" />
              Indicators
              {(indicatorSettings.ema1.enabled || indicatorSettings.ema2.enabled || indicatorSettings.bb.enabled || indicatorSettings.rsi.enabled || smcSettings.enabled) && (
                <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#10B981", marginLeft: "2px" }} />
              )}
              <span style={{ fontSize: "9px", opacity: 0.85, transform: showIndicatorMenu ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}>▼</span>
            </button>

            {showIndicatorMenu && (
              <>
                <div
                  onClick={() => setShowIndicatorMenu(false)}
                  style={{ position: "fixed", inset: 0, zIndex: 3099 }}
                />
                <div style={{
                  position: "fixed",
                  top: indicatorMenuPos ? `${indicatorMenuPos.top}px` : "52px",
                  left: indicatorMenuPos ? `${indicatorMenuPos.left}px` : "120px",
                  width: "280px",
                  background: "rgba(255, 255, 255, 0.98)",
                  backdropFilter: "blur(24px)",
                  borderRadius: "14px",
                  boxShadow: "0 24px 80px rgba(15, 32, 68, 0.16)",
                  border: "1px solid #E2E8F0",
                  zIndex: 3100,
                padding: "0",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden"
              }}>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px 16px",
                  borderBottom: "1px solid #E2E8F0",
                  background: "#F8FAFC"
                }}>
                  <span style={{ fontWeight: 800, fontSize: "12px", color: "#0F2044", textTransform: "uppercase", letterSpacing: "0.5px", fontFamily: "Satoshi, sans-serif" }}>Indicator Options</span>
                  <button
                    onClick={() => setShowIndicatorMenu(false)}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "rgba(15, 32, 68, 0.4)",
                      fontSize: "14px",
                      transition: "color 0.2s"
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.color = "#0F2044"}
                    onMouseLeave={(e) => e.currentTarget.style.color = "rgba(15, 32, 68, 0.4)"}
                  >✕</button>
                </div>

                <div style={{ maxHeight: "380px", overflowY: "auto", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>

                  <div style={{ border: "1px solid #E2E8F0", borderRadius: "10px", background: "#F8FAFC", overflow: "hidden" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 12px",
                        background: (indicatorSettings.ema1.enabled || indicatorSettings.ema2.enabled) ? "#F1F5F9" : "transparent",
                        borderBottom: (indicatorSettings.ema1.enabled || indicatorSettings.ema2.enabled) ? "1px solid #E2E8F0" : "none"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          id="ema-toggle"
                          type="checkbox"
                          checked={indicatorSettings.ema1.enabled || indicatorSettings.ema2.enabled}
                          onChange={(e) => {
                            const val = e.target.checked;
                            setIndicatorSettings({ ...indicatorSettings, ema1: { ...indicatorSettings.ema1, enabled: val }, ema2: { ...indicatorSettings.ema2, enabled: val } });
                          }}
                          style={{ cursor: "pointer", accentColor: "#E01F2E" }}
                        />
                        <label htmlFor="ema-toggle" style={{ fontWeight: 700, fontSize: "12px", color: "#0F2044", cursor: "pointer", fontFamily: "Satoshi, sans-serif" }}>EMA Ribbon (Cross)</label>
                      </div>
                    </div>

                    {(indicatorSettings.ema1.enabled || indicatorSettings.ema2.enabled) && (
                      <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: "10px" }}>
                        <div>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "4px" }}>
                            <span style={{ fontSize: "10px", fontWeight: 700, color: "#64748B", fontFamily: "Satoshi, sans-serif" }}>SHORT EMA</span>
                            <input type="color" value={indicatorSettings.ema1.color} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, ema1: { ...indicatorSettings.ema1, color: e.target.value } })} style={{ width: "20px", height: "20px", border: "none", padding: 0, background: "none", cursor: "pointer" }} />
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontSize: "10px", color: "#475569", width: "35px", fontFamily: "Satoshi, sans-serif" }}>Period</span>
                            <input type="number" value={indicatorSettings.ema1.period} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, ema1: { ...indicatorSettings.ema1, period: parseInt(e.target.value) || 1 } })} style={{ flex: 1, padding: "4px 8px", borderRadius: "6px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "11px", outline: "none" }} />
                          </div>
                        </div>
                        <div style={{ paddingTop: "10px", borderTop: "1px solid #E2E8F0" }}>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "4px" }}>
                            <span style={{ fontSize: "10px", fontWeight: 700, color: "#64748B", fontFamily: "Satoshi, sans-serif" }}>LONG EMA</span>
                            <input type="color" value={indicatorSettings.ema2.color} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, ema2: { ...indicatorSettings.ema2, color: e.target.value } })} style={{ width: "20px", height: "20px", border: "none", padding: 0, background: "none", cursor: "pointer" }} />
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontSize: "10px", color: "#475569", width: "35px", fontFamily: "Satoshi, sans-serif" }}>Period</span>
                            <input type="number" value={indicatorSettings.ema2.period} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, ema2: { ...indicatorSettings.ema2, period: parseInt(e.target.value) || 1 } })} style={{ flex: 1, padding: "4px 8px", borderRadius: "6px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "11px", outline: "none" }} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>


                  <div style={{ border: "1px solid #E2E8F0", borderRadius: "10px", background: "#F8FAFC", overflow: "hidden" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 12px",
                        background: indicatorSettings.bb.enabled ? "#F1F5F9" : "transparent",
                        borderBottom: indicatorSettings.bb.enabled ? "1px solid #E2E8F0" : "none"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          id="bb-toggle"
                          type="checkbox"
                          checked={indicatorSettings.bb.enabled}
                          onChange={(e) => setIndicatorSettings({ ...indicatorSettings, bb: { ...indicatorSettings.bb, enabled: e.target.checked } })}
                          style={{ cursor: "pointer", accentColor: "#E01F2E" }}
                        />
                        <label htmlFor="bb-toggle" style={{ fontWeight: 700, fontSize: "12px", color: "#0F2044", cursor: "pointer", fontFamily: "Satoshi, sans-serif" }}>Bollinger Bands</label>
                      </div>
                    </div>
                    {indicatorSettings.bb.enabled && (
                      <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span style={{ fontSize: "10px", color: "#475569", width: "45px", fontFamily: "Satoshi, sans-serif" }}>Length</span>
                          <input type="number" value={indicatorSettings.bb.period} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, bb: { ...indicatorSettings.bb, period: parseInt(e.target.value) || 1 } })} style={{ flex: 1, padding: "4px 8px", borderRadius: "6px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "11px", outline: "none" }} />
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span style={{ fontSize: "10px", color: "#475569", width: "45px", fontFamily: "Satoshi, sans-serif" }}>StdDev</span>
                          <input type="number" step="0.1" value={indicatorSettings.bb.stdDev} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, bb: { ...indicatorSettings.bb, stdDev: parseFloat(e.target.value) || 0.1 } })} style={{ flex: 1, padding: "4px 8px", borderRadius: "6px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "11px", outline: "none" }} />
                        </div>
                      </div>
                    )}
                  </div>


                  <div style={{ border: "1px solid #E2E8F0", borderRadius: "10px", background: "#F8FAFC", overflow: "hidden" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 12px",
                        background: indicatorSettings.rsi.enabled ? "#F1F5F9" : "transparent",
                        borderBottom: indicatorSettings.rsi.enabled ? "1px solid #E2E8F0" : "none"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          id="rsi-toggle"
                          type="checkbox"
                          checked={indicatorSettings.rsi.enabled}
                          onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, enabled: e.target.checked } })}
                          style={{ cursor: "pointer", accentColor: "#E01F2E" }}
                        />
                        <label htmlFor="rsi-toggle" style={{ fontWeight: 700, fontSize: "12px", color: "#0F2044", cursor: "pointer", fontFamily: "Satoshi, sans-serif" }}>RSI Oscillator</label>
                      </div>
                    </div>

                    {indicatorSettings.rsi.enabled && (
                      <div style={{ padding: "0 12px 12px 12px" }}>
                        <div style={{ display: "flex", gap: "10px", borderBottom: "1px solid #E2E8F0", marginBottom: "10px" }}>
                          <button onClick={() => setRsiTab('inputs')} style={{ padding: "6px 0", fontSize: "11px", fontWeight: 700, border: "none", background: "none", borderBottom: rsiTab === 'inputs' ? "2px solid #E01F2E" : "2px solid transparent", color: rsiTab === 'inputs' ? "#0F2044" : "rgba(15, 32, 68, 0.4)", cursor: "pointer", transition: "all 0.2s" }}>Inputs</button>
                          <button onClick={() => setRsiTab('style')} style={{ padding: "6px 0", fontSize: "11px", fontWeight: 700, border: "none", background: "none", borderBottom: rsiTab === 'style' ? "2px solid #E01F2E" : "2px solid transparent", color: rsiTab === 'style' ? "#0F2044" : "rgba(15, 32, 68, 0.4)", cursor: "pointer", transition: "all 0.2s" }}>Style</button>
                        </div>

                        {rsiTab === 'inputs' ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "10px", color: "#64748B", fontFamily: "Satoshi, sans-serif" }}>RSI Length</span>
                              <input type="number" value={indicatorSettings.rsi.period} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, period: parseInt(e.target.value) || 1 } })} style={{ width: "55px", padding: "4px 8px", borderRadius: "6px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "11px", outline: "none" }} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "10px", color: "#64748B", fontFamily: "Satoshi, sans-serif" }}>MA Smooth</span>
                              <input type="number" value={indicatorSettings.rsi.smoothingLength} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, smoothingLength: parseInt(e.target.value) || 1 } })} style={{ width: "55px", padding: "4px 8px", borderRadius: "6px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "11px", outline: "none" }} />
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "10px", color: "#64748B", fontFamily: "Satoshi, sans-serif" }}>RSI Line</span>
                              <input type="color" value={indicatorSettings.rsi.color} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, color: e.target.value } })} style={{ width: "20px", height: "20px", border: "none", background: "none", cursor: "pointer" }} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "10px", color: "#64748B", fontFamily: "Satoshi, sans-serif" }}>Signal MA</span>
                              <input type="color" value={indicatorSettings.rsi.maColor} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, maColor: e.target.value } })} style={{ width: "20px", height: "20px", border: "none", background: "none", cursor: "pointer" }} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "6px", borderTop: "1px dashed #E2E8F0" }}>
                              <span style={{ fontSize: "9px", color: "#7E57C2", fontWeight: 700, fontFamily: "Satoshi, sans-serif" }}>OVERBOUGHT (70)</span>
                              <input type="number" value={indicatorSettings.rsi.upperLimit} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, upperLimit: parseInt(e.target.value) || 0 } })} style={{ width: "45px", padding: "3px 6px", borderRadius: "4px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "10px", outline: "none" }} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "9px", color: "#EAB308", fontWeight: 800, fontFamily: "Satoshi, sans-serif" }}>BULL MOMENTUM (60)</span>
                              <input type="number" value={indicatorSettings.rsi.bullLimit || 60} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, bullLimit: parseInt(e.target.value) || 0 } })} style={{ width: "45px", padding: "3px 6px", borderRadius: "4px", border: "1px solid #EAB308", background: "#FEF9C3", color: "#854D0E", fontSize: "10px", fontWeight: 700, outline: "none" }} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "9px", color: "#64748B", fontWeight: 700, fontFamily: "Satoshi, sans-serif" }}>NEUTRAL LEVEL (50)</span>
                              <input type="number" value={indicatorSettings.rsi.middleLimit || 50} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, middleLimit: parseInt(e.target.value) || 0 } })} style={{ width: "45px", padding: "3px 6px", borderRadius: "4px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "10px", outline: "none" }} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span style={{ fontSize: "9px", color: "#7E57C2", fontWeight: 700, fontFamily: "Satoshi, sans-serif" }}>OVERSOLD (30)</span>
                              <input type="number" value={indicatorSettings.rsi.lowerLimit} onChange={(e) => setIndicatorSettings({ ...indicatorSettings, rsi: { ...indicatorSettings.rsi, lowerLimit: parseInt(e.target.value) || 0 } })} style={{ width: "45px", padding: "3px 6px", borderRadius: "4px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F2044", fontSize: "10px", outline: "none" }} />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Smart Money Concepts (SMC) */}
                  <div style={{ border: "1px solid #E2E8F0", borderRadius: "10px", background: "#F8FAFC", overflow: "hidden" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 12px",
                        background: smcSettings.enabled ? "#F1F5F9" : "transparent",
                        borderBottom: smcSettings.enabled ? "1px solid #E2E8F0" : "none"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          id="smc-toggle"
                          type="checkbox"
                          checked={smcSettings.enabled}
                          onChange={(e) => setSmcSettings({ ...smcSettings, enabled: e.target.checked })}
                          style={{ cursor: "pointer", accentColor: "#E01F2E" }}
                        />
                        <label htmlFor="smc-toggle" style={{ fontWeight: 700, fontSize: "12px", color: "#0F2044", cursor: "pointer", fontFamily: "Satoshi, sans-serif" }}>Smart Money Concepts (SMC)</label>
                      </div>
                      {smcSettings.enabled && (
                        <span style={{ fontSize: "9px", fontWeight: 800, color: "#059669", background: "rgba(16, 185, 129, 0.12)", border: "1px solid rgba(16, 185, 129, 0.25)", padding: "1px 6px", borderRadius: "4px" }}>ON</span>
                      )}
                    </div>

                    {smcSettings.enabled && (
                      <div style={{ padding: "8px 12px 10px 12px", display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "9px", fontWeight: 800, color: "#64748B", fontFamily: "Satoshi, sans-serif", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "2px" }}>
                          SMC Layers
                        </span>

                        {[
                          { key: "bos", label: "Break of Structure (BOS)" },
                          { key: "choch", label: "Change of Character (CHoCH)" },
                          { key: "fvg", label: "Fair Value Gaps (FVG)" },
                          { key: "orderBlocks", label: "Order Blocks (OB)" },
                          { key: "liquidity", label: "Equal Highs/Lows (EQH/EQL)" },
                          { key: "premiumDiscount", label: "Premium / Discount Zones" },
                        ].map(({ key, label }) => (
                          <label
                            key={key}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "8px",
                              padding: "2px 0",
                              cursor: "pointer",
                              fontSize: "11px",
                              color: "#334155",
                              fontFamily: "Satoshi, sans-serif"
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={(smcSettings as any)[key]}
                              onChange={(e) => setSmcSettings({ ...smcSettings, [key]: e.target.checked })}
                              style={{ cursor: "pointer", accentColor: "#0F2044" }}
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              </>
            )}
          </div>

          <div style={{ width: "1px", height: "20px", background: "#E2E8F0", flexShrink: 0 }} />


          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
            <select
              value={activeLayoutId}
              onChange={(e) => setActiveLayoutId(e.target.value)}
              style={{
                height: "32px",
                padding: "0 10px",
                borderRadius: "8px",
                border: "1.5px solid #E2E8F0",
                background: "#F8FAFC",
                fontFamily: "Satoshi, sans-serif",
                fontSize: "12px",
                fontWeight: 700,
                color: "#0F2044",
                cursor: "pointer",
                outline: "none",
                flexShrink: 0
              }}
            >
              {layouts.map(l => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
            <button
              onClick={() => {
                setNewLayoutNameInput("");
                setShowNewLayoutModal(true);
              }}
              style={{
                height: "32px",
                background: "#0F2044",
                border: "none",
                borderRadius: "8px",
                padding: "0 12px",
                fontFamily: "Satoshi, sans-serif",
                fontSize: "12px",
                fontWeight: 700,
                color: "white",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                whiteSpace: "nowrap",
                flexShrink: 0,
                transition: "all 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
                boxShadow: "0 2px 8px rgba(15, 32, 68, 0.15)"
              }}
              onMouseEnter={(e) => e.currentTarget.style.transform = "translateY(-1px)"}
              onMouseLeave={(e) => e.currentTarget.style.transform = "none"}
            >
              + New Layout
            </button>
            {layouts.length > 1 && (
              <button
                onClick={() => setShowDeleteLayoutConfirmModal(true)}
                title="Delete Layout"
                style={{
                  height: "32px",
                  background: "rgba(239,68,68,0.1)",
                  border: "none",
                  borderRadius: "8px",
                  padding: "0 12px",
                  fontFamily: "Satoshi, sans-serif",
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "#EF4444",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  transition: "all 0.2s"
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = "rgba(239,68,68,0.2)"}
                onMouseLeave={(e) => e.currentTarget.style.background = "rgba(239,68,68,0.1)"}
              >
                ✕ Delete
              </button>
            )}

            <div style={{ width: "1px", height: "20px", background: "#E2E8F0", flexShrink: 0 }} />

            {/* Drawing Tools */}
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
              <button
                onClick={() => setDrawingMode(drawingMode === 'line' ? null : 'line')}
                title="Horizontal Line"
                style={{
                  height: "32px",
                  fontFamily: "Satoshi, sans-serif",
                  fontSize: "12px",
                  fontWeight: 700,
                  padding: "0 12px",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                  background: drawingMode === 'line' ? "#E01F2E" : "#F1F5F9",
                  color: drawingMode === 'line' ? "#FFFFFF" : "#475569",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  whiteSpace: "nowrap",
                  flexShrink: 0
                }}
              >
                <span style={{ fontSize: "14px", fontWeight: "bold" }}>—</span> Line
              </button>

              <button
                onClick={() => setDrawingMode(drawingMode === 'text' ? null : 'text')}
                title="Note Text"
                style={{
                  height: "32px",
                  fontFamily: "Satoshi, sans-serif",
                  fontSize: "12px",
                  fontWeight: 700,
                  padding: "0 12px",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                  background: drawingMode === 'text' ? "#E01F2E" : "#F1F5F9",
                  color: drawingMode === 'text' ? "#FFFFFF" : "#475569",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  whiteSpace: "nowrap",
                  flexShrink: 0
                }}
              >
                <span style={{ fontSize: "13px", fontWeight: 800 }}>T</span> Text
              </button>

              <button
                onClick={() => setShowClearConfirmModal(true)}
                title="Clear Drawings"
                style={{
                  height: "32px",
                  fontFamily: "Satoshi, sans-serif",
                  fontSize: "12px",
                  fontWeight: 700,
                  padding: "0 12px",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                  background: "rgba(239, 68, 68, 0.1)",
                  color: "#EF4444",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  whiteSpace: "nowrap",
                  flexShrink: 0
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = "rgba(239, 68, 68, 0.2)"}
                onMouseLeave={(e) => e.currentTarget.style.background = "rgba(239, 68, 68, 0.1)"}
              >
                <span>🗑</span> Clear
              </button>
            </div>
          </div>
        </div>
      </div>


      <div
        style={{
          maxWidth: "100%",
          margin: "0 auto",
          width: "100%",
          padding: "4px 6px 4px",
          flex: 1,
          display: "flex",
          gap: "8px",
          minHeight: 0,
          position: "relative",
          zIndex: 1
        }}
      >


        <div
          style={{
            flex: 1,
            minHeight: 0,
            background: "#FFFFFF",
            borderRadius: "10px",
            overflow: "hidden",
            boxShadow: "0 2px 16px rgba(15,32,68,0.04)",
            border: "1px solid #E2E8F0",
            position: "relative",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {loading && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(255, 255, 255, 0.8)",
                backdropFilter: "blur(12px)",
                zIndex: 1000,
              }}
            >
              <div style={{ textAlign: "center" }}>
                <div
                  style={{
                    width: "40px",
                    height: "40px",
                    border: "3px solid rgba(15,32,68,0.05)",
                    borderTop: "3px solid #E01F2E",
                    borderRadius: "50%",
                    animation: "spin 0.8s linear infinite",
                    margin: "0 auto 12px",
                  }}
                />
                <p style={{ fontFamily: "Satoshi, sans-serif", color: "#64748B", fontSize: "14px", fontWeight: 500 }}>
                  Loading {displayName} chart...
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(255, 255, 255, 0.8)",
                backdropFilter: "blur(12px)",
                zIndex: 1000,
              }}
            >
              <div style={{ textAlign: "center", padding: "40px" }}>
                <p style={{ fontFamily: "Satoshi, sans-serif", color: "#FF5B6A", fontSize: "16px", fontWeight: 700 }}>
                  Failed to load chart
                </p>
                <p style={{ fontFamily: "Satoshi, sans-serif", color: "#64748B", fontSize: "13px", marginTop: "8px" }}>
                  {error}
                </p>
                <button
                  onClick={handleRetry}
                  style={{
                    marginTop: "16px",
                    fontFamily: "Satoshi, sans-serif",
                    fontSize: "13px",
                    fontWeight: 700,
                    padding: "8px 20px",
                    borderRadius: "8px",
                    border: "none",
                    background: "#E01F2E",
                    color: "white",
                    cursor: "pointer",
                    transition: "all 0.2s"
                  }}
                >
                  Retry
                </button>
              </div>
            </div>
          )}


          {(() => {
            const activeCandle = hoveredCandle || (stockData?.candles && stockData.candles.length > 0 ? stockData.candles[stockData.candles.length - 1] : null);
            if (!activeCandle) return null;

            const openVal = activeCandle.open;
            const highVal = activeCandle.high;
            const lowVal = activeCandle.low;
            const closeVal = activeCandle.close;
            const changeVal = closeVal - openVal;
            const changePercentVal = openVal ? (changeVal / openVal) * 100 : 0;

            const isUp = closeVal >= openVal;
            const valColor = isUp ? "#26a69a" : "#ef5350";

            const formatNum = (num: number) => {
              return num.toLocaleString(isCrypto ? "en-US" : "en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            };

            return (
              <div style={{
                position: "absolute",
                top: "10px",
                left: "10px",
                zIndex: 100,
                pointerEvents: "none",
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
                background: "rgba(255, 255, 255, 0.85)",
                backdropFilter: "blur(12px)",
                padding: "6px 14px",
                borderRadius: "10px",
                border: "1px solid #E2E8F0",
                fontFamily: "Satoshi, sans-serif",
                fontSize: "12px",
                fontWeight: 600,
                boxShadow: "0 4px 20px rgba(15,32,68,0.05)",
                color: "#1E293B"
              }}>
                <span style={{ display: "flex", alignItems: "center" }}>
                  <span style={{ color: "#64748B", fontWeight: 700, marginRight: "4px" }}>O</span>
                  <span style={{ color: valColor, marginRight: "8px" }}>{formatNum(openVal)}</span>
                </span>
                <span style={{ display: "flex", alignItems: "center" }}>
                  <span style={{ color: "#64748B", fontWeight: 700, marginRight: "4px" }}>H</span>
                  <span style={{ color: valColor, marginRight: "8px" }}>{formatNum(highVal)}</span>
                </span>
                <span style={{ display: "flex", alignItems: "center" }}>
                  <span style={{ color: "#64748B", fontWeight: 700, marginRight: "4px" }}>L</span>
                  <span style={{ color: valColor, marginRight: "8px" }}>{formatNum(lowVal)}</span>
                </span>
                <span style={{ display: "flex", alignItems: "center" }}>
                  <span style={{ color: "#64748B", fontWeight: 700, marginRight: "4px" }}>C</span>
                  <span style={{ color: valColor, marginRight: "8px" }}>{formatNum(closeVal)}</span>
                </span>
                <span style={{ color: valColor, fontWeight: 800, marginLeft: "4px" }}>
                  {changeVal >= 0 ? "+" : ""}{formatNum(changeVal)} ({changeVal >= 0 ? "+" : ""}{changePercentVal.toFixed(2)}%)
                </span>
              </div>
            );
          })()}


          {lineToolbarPos && selectedLineId && (
            <div style={{
              position: "absolute",
              left: `min(${lineToolbarPos.x}px, calc(100% - 340px))`,
              top: `${Math.max(lineToolbarPos.y - 70, 16)}px`,
              zIndex: 2000,
              background: "#FFFFFF",
              border: "1px solid #E2E8F0",
              borderRadius: "12px",
              padding: "8px 14px",
              display: "flex",
              alignItems: "center",
              gap: "12px",
              boxShadow: "0 20px 48px rgba(15, 32, 68, 0.12)",
              color: "#0F2044",
              pointerEvents: "auto",
              animation: "fadeIn 0.2s ease-out"
            }}>

              <button
                onClick={(e) => { e.stopPropagation(); deleteSelectedLine(); }}
                title="Delete Line"
                style={{
                  background: "rgba(239,68,68,0.15)",
                  border: "none",
                  borderRadius: "6px",
                  width: "28px",
                  height: "28px",
                  cursor: "pointer",
                  color: "#EF4444",
                  fontSize: "14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "all 0.2s"
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = "rgba(239,68,68,0.3)"}
                onMouseLeave={(e) => e.currentTarget.style.background = "rgba(239,68,68,0.15)"}
              >🗑</button>

              <div style={{ width: "1px", height: "20px", background: "#E2E8F0" }} />


              <div style={{ display: "flex", alignItems: "center", gap: "6px", position: "relative" }}>
                <input
                  type="color"
                  value={layouts.find(l => l.id === activeLayoutId)?.lines.find(line => line.id === selectedLineId)?.color || "#0F2044"}
                  onChange={(e) => updateSelectedLine({ color: e.target.value })}
                  style={{ width: "24px", height: "24px", border: "1px solid #CBD5E1", borderRadius: "4px", padding: 0, background: "none", cursor: "pointer" }}
                />
              </div>


              <select
                value={layouts.find(l => l.id === activeLayoutId)?.lines.find(line => line.id === selectedLineId)?.width || 2}
                onChange={(e) => updateSelectedLine({ width: parseInt(e.target.value) })}
                style={{
                  background: "#F8FAFC",
                  border: "1px solid #E2E8F0",
                  borderRadius: "6px",
                  color: "#0F2044",
                  fontSize: "12px",
                  padding: "4px 8px",
                  cursor: "pointer",
                  outline: "none"
                }}
              >
                <option value="2" style={{ background: "#FFFFFF", color: "#0F2044" }}>2px</option>
                <option value="3" style={{ background: "#FFFFFF", color: "#0F2044" }}>3px</option>
                <option value="4" style={{ background: "#FFFFFF", color: "#0F2044" }}>4px</option>
                <option value="5" style={{ background: "#FFFFFF", color: "#0F2044" }}>5px</option>
              </select>

              <div style={{ width: "1px", height: "20px", background: "#E2E8F0" }} />


              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ fontSize: "11px", color: "#64748B" }}>Price</span>
                <input
                  type="number"
                  step="0.05"
                  value={lineToolbarPos.price}
                  onChange={(e) => {
                    const newPrice = parseFloat(e.target.value);
                    setLineToolbarPos({ ...lineToolbarPos, price: newPrice });
                    updateSelectedLine({ price: newPrice });
                  }}
                  style={{
                    width: "84px",
                    background: "#F8FAFC",
                    border: "1px solid #E2E8F0",
                    borderRadius: "6px",
                    color: "#0F2044",
                    fontSize: "12px",
                    padding: "4px 8px",
                    outline: "none"
                  }}
                />
              </div>

              <div style={{ width: "1px", height: "20px", background: "#E2E8F0" }} />


              <button
                onClick={() => { setSelectedLineId(null); setLineToolbarPos(null); }}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "rgba(15, 32, 68, 0.4)",
                  fontSize: "16px",
                  padding: "4px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "color 0.2s"
                }}
                onMouseEnter={(e) => e.currentTarget.style.color = "#0F2044"}
                onMouseLeave={(e) => e.currentTarget.style.color = "rgba(15, 32, 68, 0.4)"}
              >✕</button>
            </div>
          )}

          <div
            ref={chartContainerRef}
            style={{ width: "100%", flex: 1, minHeight: 0, position: "relative" }}
          />

          {indicatorSettings.rsi.enabled && (
            <>
              {/* Draggable Divider Handle */}
              <div
                onMouseDown={handleRsiDividerMouseDown}
                style={{
                  width: "100%",
                  height: "8px",
                  backgroundColor: isDraggingRsiDivider ? "#E01F2E" : "#F8FAFC",
                  borderTop: "1px solid #E2E8F0",
                  borderBottom: "1px solid #E2E8F0",
                  cursor: "row-resize",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: isDraggingRsiDivider ? "none" : "background-color 0.15s ease",
                  zIndex: 20,
                  userSelect: "none",
                }}
                onMouseEnter={(e) => {
                  if (!isDraggingRsiDivider) e.currentTarget.style.backgroundColor = "#E2E8F0";
                }}
                onMouseLeave={(e) => {
                  if (!isDraggingRsiDivider) e.currentTarget.style.backgroundColor = "#F8FAFC";
                }}
                title="Drag vertically to resize RSI panel"
              >
                <div
                  style={{
                    width: "36px",
                    height: "3px",
                    borderRadius: "2px",
                    backgroundColor: isDraggingRsiDivider ? "#FFFFFF" : "#94A3B8",
                    pointerEvents: "none",
                  }}
                />
              </div>

              {/* Dedicated RSI Panel */}
              <div
                style={{
                  width: "100%",
                  height: `${rsiPanelHeight}px`,
                  minHeight: "120px",
                  maxHeight: "500px",
                  flexShrink: 0,
                  position: "relative",
                  background: "#FFFFFF",
                }}
              >
                {/* TradingView-style top-left indicator header */}
                <div
                  style={{
                    position: "absolute",
                    top: "8px",
                    left: "14px",
                    zIndex: 10,
                    pointerEvents: "none",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    fontSize: "12px",
                    fontFamily: "Satoshi, -apple-system, BlinkMacSystemFont, sans-serif",
                    userSelect: "none",
                    background: "rgba(255, 255, 255, 0.9)",
                    backdropFilter: "blur(4px)",
                    padding: "2px 8px",
                    borderRadius: "4px",
                    border: "1px solid rgba(226, 232, 240, 0.7)",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
                  }}
                >
                  <span style={{ fontWeight: 700, color: "#334155" }}>
                    RSI ({indicatorSettings.rsi.period}, SMA {indicatorSettings.rsi.smoothingLength})
                  </span>
                  <span style={{ fontWeight: 700, color: indicatorSettings.rsi.color || "#7E57C2" }}>
                    {(hoveredRsiPoint?.rsi ?? latestRsiPoint?.rsi) !== undefined
                      ? (hoveredRsiPoint?.rsi ?? latestRsiPoint?.rsi)?.toFixed(2)
                      : "—"}
                  </span>
                  <span style={{ fontWeight: 700, color: indicatorSettings.rsi.maColor || "#FF9800" }}>
                    {(hoveredRsiPoint?.ma ?? latestRsiPoint?.ma) !== undefined
                      ? (hoveredRsiPoint?.ma ?? latestRsiPoint?.ma)?.toFixed(2)
                      : "—"}
                  </span>
                </div>

                <div
                  ref={rsiContainerRef}
                  style={{ width: "100%", height: "100%" }}
                />
              </div>
            </>
          )}

          {chartReady && candleSeriesRef.current && chartRef.current && (
            <SMCOverlay
              symbol={rawSymbol.toUpperCase()}
              timeframe={timeframe.interval}
              candles={stockData?.candles || []}
              priceToCoordinate={(p) => candleSeriesRef.current?.priceToCoordinate(p)}
              timeToCoordinate={(t) => chartRef.current?.timeScale().timeToCoordinate(t)}
              chartWidth={chartDimensions.width}
              chartHeight={chartDimensions.height}
              settings={smcSettings}
              onToggleSettings={setSmcSettings}
            />
          )}


          <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 5 }}>

            <svg ref={svgRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}>
              {layouts.find(l => l.id === activeLayoutId)?.texts?.map(t => (
                <g key={t.id}>
                  <line id={`svg-line-${t.id}`} stroke="rgba(15, 32, 68, 0.35)" strokeWidth="1.5" strokeDasharray="4 2" />
                  <circle id={`svg-circle-${t.id}`} r="4" fill="#E01F2E" />
                </g>
              ))}
            </svg>


            {layouts.find(l => l.id === activeLayoutId)?.texts?.map(t => (
              <div
                key={t.id}
                id={`text-box-${t.id}`}
                ref={el => { if (el) textDivsRef.current[t.id] = el; }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  draggingRef.current = {
                    id: t.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    initialOffsetX: t.offsetX ?? 0,
                    initialOffsetY: t.offsetY ?? -60,
                    offsetX: t.offsetX ?? 0,
                    offsetY: t.offsetY ?? -60,
                  };
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  openEditNoteModal(t);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedTextId(t.id);
                }}
                style={{
                  position: "absolute",
                  background: "rgba(255, 255, 255, 0.95)",
                  border: selectedTextId === t.id ? "2px solid #E01F2E" : "1.5px solid #0F2044",
                  color: "#0F2044",
                  padding: "6px 10px 6px 12px",
                  borderRadius: "8px",
                  fontSize: "12px",
                  fontWeight: 600,
                  transform: "translate(-50%, -50%)",
                  boxShadow: selectedTextId === t.id ? "0 12px 32px rgba(224, 31, 46, 0.2)" : "0 10px 24px rgba(15, 32, 68, 0.12)",
                  display: "none",
                  whiteSpace: "pre-wrap",
                  fontFamily: "Satoshi, sans-serif",
                  pointerEvents: "auto",
                  userSelect: "none",
                  cursor: "grab",
                  transition: "border-color 0.2s, box-shadow 0.2s",
                }}
                onMouseEnter={(e) => {
                  if (selectedTextId !== t.id) e.currentTarget.style.boxShadow = "0 12px 32px rgba(15, 32, 68, 0.18)";
                }}
                onMouseLeave={(e) => {
                  if (selectedTextId !== t.id) e.currentTarget.style.boxShadow = "0 10px 24px rgba(15, 32, 68, 0.12)";
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span>{t.text}</span>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      marginLeft: "4px",
                      borderLeft: "1px solid #E2E8F0",
                      paddingLeft: "6px",
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title="Edit Note"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditNoteModal(t);
                      }}
                      style={{
                        background: "#F1F5F9",
                        border: "none",
                        borderRadius: "4px",
                        width: "22px",
                        height: "22px",
                        cursor: "pointer",
                        fontSize: "11px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "#475569",
                        transition: "all 0.15s",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "#0F2044";
                        e.currentTarget.style.color = "#FFFFFF";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "#F1F5F9";
                        e.currentTarget.style.color = "#475569";
                      }}
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      title="Delete Note"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteTextNote(t.id);
                      }}
                      style={{
                        background: "rgba(239,68,68,0.1)",
                        border: "none",
                        borderRadius: "4px",
                        width: "22px",
                        height: "22px",
                        cursor: "pointer",
                        fontSize: "11px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "#EF4444",
                        transition: "all 0.15s",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "#EF4444";
                        e.currentTarget.style.color = "#FFFFFF";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "rgba(239,68,68,0.1)";
                        e.currentTarget.style.color = "#EF4444";
                      }}
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Custom Add / Edit Note Modal */}
      {(pendingTextPoint || editingTextId) && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 32, 68, 0.4)",
            backdropFilter: "blur(8px)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px"
          }}
          onClick={closeNoteModal}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "420px",
              boxShadow: "0 24px 80px rgba(15, 32, 68, 0.2)",
              border: "1px solid #E2E8F0",
              overflow: "hidden",
              animation: "fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid #F1F5F9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 800, color: "#0F2044", fontFamily: "Satoshi, sans-serif" }}>
                {editingTextId ? "✏️ Edit Chart Note" : "📝 Add Chart Note"}
              </h3>
              <button
                type="button"
                onClick={closeNoteModal}
                style={{ background: "none", border: "none", fontSize: "18px", color: "#94A3B8", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (noteInputText.trim()) {
                  if (editingTextId) {
                    setLayouts(prev => {
                      const updated = prev.map(l =>
                        l.id === activeLayoutId ? {
                          ...l,
                          texts: (l.texts || []).map(t => t.id === editingTextId ? { ...t, text: noteInputText.trim() } : t)
                        } : l
                      );
                      const current = updated.find(l => l.id === activeLayoutId);
                      if (current) saveLayoutToDb(current);
                      return updated;
                    });
                  } else if (pendingTextPoint) {
                    const newText: ChartText = {
                      id: Date.now().toString(),
                      time: pendingTextPoint.time,
                      price: pendingTextPoint.price,
                      text: noteInputText.trim(),
                      offsetX: 0,
                      offsetY: -60
                    };
                    setLayouts(prev => {
                      const updated = prev.map(l =>
                        l.id === activeLayoutId ? { ...l, texts: [...(l.texts || []), newText] } : l
                      );
                      const current = updated.find(l => l.id === activeLayoutId);
                      if (current) saveLayoutToDb(current);
                      return updated;
                    });
                  }
                }
                closeNoteModal();
              }}
              style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: "16px" }}
            >
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#64748B", marginBottom: "8px", fontFamily: "Satoshi, sans-serif" }}>
                  Note Text
                </label>
                <textarea
                  autoFocus
                  rows={3}
                  placeholder="Type your note or analysis here..."
                  value={noteInputText}
                  onChange={(e) => setNoteInputText(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "12px 14px",
                    borderRadius: "10px",
                    border: "1.5px solid #E2E8F0",
                    fontSize: "14px",
                    fontFamily: "Satoshi, sans-serif",
                    outline: "none",
                    color: "#0F2044",
                    background: "#F8FAFC",
                    resize: "vertical",
                    minHeight: "80px",
                  }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "4px" }}>
                {editingTextId ? (
                  <button
                    type="button"
                    onClick={() => deleteTextNote(editingTextId)}
                    style={{
                      padding: "9px 16px",
                      borderRadius: "8px",
                      border: "1px solid rgba(239, 68, 68, 0.2)",
                      background: "rgba(239, 68, 68, 0.08)",
                      color: "#EF4444",
                      fontWeight: 700,
                      fontSize: "13px",
                      cursor: "pointer",
                      transition: "all 0.2s"
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.background = "rgba(239, 68, 68, 0.18)"}
                    onMouseLeave={(e) => e.currentTarget.style.background = "rgba(239, 68, 68, 0.08)"}
                  >
                    🗑️ Delete Note
                  </button>
                ) : (
                  <div />
                )}
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    type="button"
                    onClick={closeNoteModal}
                    style={{
                      padding: "9px 18px",
                      borderRadius: "8px",
                      border: "1px solid #E2E8F0",
                      background: "#FFFFFF",
                      color: "#64748B",
                      fontWeight: 700,
                      fontSize: "13px",
                      cursor: "pointer"
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    style={{
                      padding: "9px 20px",
                      borderRadius: "8px",
                      border: "none",
                      background: "#0F2044",
                      color: "#FFFFFF",
                      fontWeight: 700,
                      fontSize: "13px",
                      cursor: "pointer",
                      boxShadow: "0 4px 12px rgba(15, 32, 68, 0.15)"
                    }}
                  >
                    {editingTextId ? "Save Changes" : "Add Note"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Clear Drawings Confirmation Modal */}
      {showClearConfirmModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 32, 68, 0.4)",
            backdropFilter: "blur(8px)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px"
          }}
          onClick={() => setShowClearConfirmModal(false)}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "400px",
              boxShadow: "0 24px 80px rgba(15, 32, 68, 0.2)",
              border: "1px solid #E2E8F0",
              overflow: "hidden",
              animation: "fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid #F1F5F9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 800, color: "#EF4444", fontFamily: "Satoshi, sans-serif" }}>
                🗑 Clear All Drawings
              </h3>
              <button
                type="button"
                onClick={() => setShowClearConfirmModal(false)}
                style={{ background: "none", border: "none", fontSize: "18px", color: "#94A3B8", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
            <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: "16px" }}>
              <p style={{ margin: 0, fontSize: "14px", color: "#475569", lineHeight: "1.5", fontFamily: "Satoshi, sans-serif" }}>
                Are you sure you want to clear all horizontal lines and text annotations from this chart layout? This action cannot be undone.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "8px" }}>
                <button
                  type="button"
                  onClick={() => setShowClearConfirmModal(false)}
                  style={{
                    padding: "9px 18px",
                    borderRadius: "8px",
                    border: "1px solid #E2E8F0",
                    background: "#FFFFFF",
                    color: "#64748B",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer"
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (candleSeriesRef.current) {
                      Object.values(linesRef.current).forEach(item => {
                        try { candleSeriesRef.current.removePriceLine(item); } catch (e) { }
                      });
                      linesRef.current = {};
                    }
                    setLayouts(prev => {
                      const updated = prev.map(l =>
                        l.id === activeLayoutId ? { ...l, lines: [], texts: [] } : l
                      );
                      const current = updated.find(l => l.id === activeLayoutId);
                      if (current) saveLayoutToDb(current);
                      return updated;
                    });
                    setShowClearConfirmModal(false);
                  }}
                  style={{
                    padding: "9px 20px",
                    borderRadius: "8px",
                    border: "none",
                    background: "#EF4444",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer",
                    boxShadow: "0 4px 12px rgba(239, 68, 68, 0.25)"
                  }}
                >
                  Clear All
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Custom New Layout Modal */}
      {showNewLayoutModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 32, 68, 0.4)",
            backdropFilter: "blur(8px)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px"
          }}
          onClick={() => setShowNewLayoutModal(false)}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "400px",
              boxShadow: "0 24px 80px rgba(15, 32, 68, 0.2)",
              border: "1px solid #E2E8F0",
              overflow: "hidden",
              animation: "fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid #F1F5F9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 800, color: "#0F2044", fontFamily: "Satoshi, sans-serif" }}>
                📊 Create New Layout
              </h3>
              <button
                type="button"
                onClick={() => setShowNewLayoutModal(false)}
                style={{ background: "none", border: "none", fontSize: "18px", color: "#94A3B8", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newLayoutNameInput.trim()) {
                  const newId = Date.now().toString();
                  setLayouts(prev => [...prev, { id: newId, name: newLayoutNameInput.trim(), lines: [], texts: [] }]);
                  setActiveLayoutId(newId);
                }
                setShowNewLayoutModal(false);
              }}
              style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: "16px" }}
            >
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#64748B", marginBottom: "8px", fontFamily: "Satoshi, sans-serif" }}>
                  Layout Name
                </label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. Scalping Setup, Swing Analysis..."
                  value={newLayoutNameInput}
                  onChange={(e) => setNewLayoutNameInput(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "12px 14px",
                    borderRadius: "10px",
                    border: "1.5px solid #E2E8F0",
                    fontSize: "14px",
                    fontFamily: "Satoshi, sans-serif",
                    outline: "none",
                    color: "#0F2044",
                    background: "#F8FAFC"
                  }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "4px" }}>
                <button
                  type="button"
                  onClick={() => setShowNewLayoutModal(false)}
                  style={{
                    padding: "9px 18px",
                    borderRadius: "8px",
                    border: "1px solid #E2E8F0",
                    background: "#FFFFFF",
                    color: "#64748B",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer"
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: "9px 20px",
                    borderRadius: "8px",
                    border: "none",
                    background: "#0F2044",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer",
                    boxShadow: "0 4px 12px rgba(15, 32, 68, 0.15)"
                  }}
                >
                  Save Layout
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Delete Layout Confirmation Modal */}
      {showDeleteLayoutConfirmModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 32, 68, 0.4)",
            backdropFilter: "blur(8px)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px"
          }}
          onClick={() => setShowDeleteLayoutConfirmModal(false)}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "400px",
              boxShadow: "0 24px 80px rgba(15, 32, 68, 0.2)",
              border: "1px solid #E2E8F0",
              overflow: "hidden",
              animation: "fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid #F1F5F9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 800, color: "#EF4444", fontFamily: "Satoshi, sans-serif" }}>
                ✕ Delete Chart Layout
              </h3>
              <button
                type="button"
                onClick={() => setShowDeleteLayoutConfirmModal(false)}
                style={{ background: "none", border: "none", fontSize: "18px", color: "#94A3B8", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
            <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: "16px" }}>
              <p style={{ margin: 0, fontSize: "14px", color: "#475569", lineHeight: "1.5", fontFamily: "Satoshi, sans-serif" }}>
                Are you sure you want to delete this layout? This will remove all saved lines and annotations for this layout.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "8px" }}>
                <button
                  type="button"
                  onClick={() => setShowDeleteLayoutConfirmModal(false)}
                  style={{
                    padding: "9px 18px",
                    borderRadius: "8px",
                    border: "1px solid #E2E8F0",
                    background: "#FFFFFF",
                    color: "#64748B",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer"
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const newLayouts = layouts.filter(l => l.id !== activeLayoutId);
                    setLayouts(newLayouts);
                    setActiveLayoutId(newLayouts[0].id);
                    setShowDeleteLayoutConfirmModal(false);
                  }}
                  style={{
                    padding: "9px 20px",
                    borderRadius: "8px",
                    border: "none",
                    background: "#EF4444",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer",
                    boxShadow: "0 4px 12px rgba(239, 68, 68, 0.25)"
                  }}
                >
                  Delete Layout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{
        __html: `
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        div[id^="text-box-"]:active {
          cursor: grabbing !important;
          transform: translate(-50%, -50%) scale(1.05) !important;
        }
      ` }} />
    </main>
  );
}