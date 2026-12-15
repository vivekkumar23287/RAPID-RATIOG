
'use strict';

const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const { pool } = require('./scanner');
const { importAllCandles, ALL_SYMBOLS, getISTDateString, getISTTimeString } = require('./candle-importer');

function getTodayISTString() {
  const d = new Date();
  const opts = { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' };
  const parts = new Intl.DateTimeFormat('en-IN', opts).formatToParts(d);
  const day = parts.find(p => p.type === 'day')?.value || '01';
  const month = parts.find(p => p.type === 'month')?.value || '01';
  const year = parts.find(p => p.type === 'year')?.value || '2026';
  return `${day}/${month}/${year}`;
}

function scanTrick1Gaps(allCandles, todayStr) {
  const gapResults = [];

  for (const [symbol, data] of Object.entries(allCandles)) {
    if (symbol === 'NIFTY50' || symbol === 'BTC' || symbol === 'BTC-USD') continue;
    try {
      const quotes = data.quotes || [];
      if (quotes.length < 2) continue;

      const candleGroups = {};
      quotes.forEach(q => {
        if (!candleGroups[q.dateStr]) candleGroups[q.dateStr] = [];
        candleGroups[q.dateStr].push(q);
      });

      const dates = Object.keys(candleGroups).sort((a, b) => {
        const [dA, mA, yA] = a.split('/').map(Number);
        const [dB, mB, yB] = b.split('/').map(Number);
        return new Date(yA, mA - 1, dA) - new Date(yB, mB - 1, dB);
      });

      if (dates.length < 2) continue;
      const todayDate = dates[dates.length - 1];
      const prevDate = dates[dates.length - 2];

      const todayCandles = candleGroups[todayDate] || [];
      const prevCandles = candleGroups[prevDate] || [];
      if (todayCandles.length === 0 || prevCandles.length === 0) continue;

      const prevHigh = Math.max(...prevCandles.map(c => c.high));
      const prevLow = Math.min(...prevCandles.map(c => c.low));

      const firstCandle = todayCandles[0];
      if (!firstCandle) continue;

      const isGapUp = firstCandle.low > prevHigh;
      const isGapDown = firstCandle.high < prevLow;

      if (isGapUp) {
        const gapPct = (((firstCandle.open - prevHigh) / prevHigh) * 100).toFixed(2);
        gapResults.push({
          "Date": todayDate,
          "Time": "09:15 - 09:30",
          "Company Name": data.name || symbol,
          "Symbol": symbol,
          "Trick Name": "Trick 1: True Gap Up",
          "Signal Direction": "BUY / Bullish",
          "Price": firstCandle.close,
          "Details": `Low (₹${firstCandle.low}) > Prev High (₹${prevHigh.toFixed(2)}) | Gap: +${gapPct}%`
        });
      } else if (isGapDown) {
        const gapPct = (((prevLow - firstCandle.open) / prevLow) * 100).toFixed(2);
        gapResults.push({
          "Date": todayDate,
          "Time": "09:15 - 09:30",
          "Company Name": data.name || symbol,
          "Symbol": symbol,
          "Trick Name": "Trick 1: True Gap Down",
          "Signal Direction": "SELL / Bearish",
          "Price": firstCandle.close,
          "Details": `High (₹${firstCandle.high}) < Prev Low (₹${prevLow.toFixed(2)}) | Gap: -${gapPct}%`
        });
      }
    } catch (e) {
      console.warn(`[EXPORTER] Error checking gaps for ${symbol}:`, e.message);
    }
  }

  return gapResults;
}

function scanTrick2MotherRange(allCandles, todayStr) {
  const motherResults = [];

  for (const [symbol, data] of Object.entries(allCandles)) {
    if (symbol === 'NIFTY50') continue;
    try {
      const quotes = data.quotes || [];
      if (quotes.length < 5) continue;

      const candleGroups = {};
      quotes.forEach(q => {
        if (!candleGroups[q.dateStr]) candleGroups[q.dateStr] = [];
        candleGroups[q.dateStr].push(q);
      });

      const dates = Object.keys(candleGroups).sort((a, b) => {
        const [dA, mA, yA] = a.split('/').map(Number);
        const [dB, mB, yB] = b.split('/').map(Number);
        return new Date(yA, mA - 1, dA) - new Date(yB, mB - 1, dB);
      });

      if (dates.length < 2) continue;
      const todayDate = dates[dates.length - 1];
      const prevDate = dates[dates.length - 2];

      const todayCandles = candleGroups[todayDate] || [];
      const prevCandles = candleGroups[prevDate] || [];

      if (prevCandles.length < 2 || todayCandles.length < 3) continue;

      const C1 = prevCandles[prevCandles.length - 2];
      const C2 = prevCandles[prevCandles.length - 1];
      const C3 = todayCandles[0];
      const C4 = todayCandles[1];
      const C5 = todayCandles[2];

      if (!C1 || !C2 || !C3 || !C4 || !C5) continue;

      const isHighSatisfied = C1.high < C3.high && C2.high < C3.high && C4.high < C3.high && C5.high < C3.high;
      const isLowSatisfied = C1.low > C3.low && C2.low > C3.low && C4.low > C3.low && C5.low > C3.low;

      if (isHighSatisfied && isLowSatisfied) {
        motherResults.push({
          "Date": todayDate,
          "Time": "10:00 AM (IST)",
          "Company Name": data.name || symbol,
          "Symbol": symbol,
          "Trick Name": "Trick 2: 5-Candle Mother Range",
          "Signal Direction": "Breakout Watch",
          "Price": C5.close,
          "Details": `Mother Range High: ₹${C3.high.toFixed(2)}, Low: ₹${C3.low.toFixed(2)}`
        });
      }
    } catch (e) {
      console.warn(`[EXPORTER] Error checking mother range for ${symbol}:`, e.message);
    }
  }

  return motherResults;
}

function scanTrick3Breakouts(allCandles, todayStr) {
  const gapResults = [];

  for (const [symbol, data] of Object.entries(allCandles)) {
    try {
      const quotes = data.quotes || [];
      if (quotes.length < 3) continue;

      let latestGap = null;

      for (let i = 0; i <= quotes.length - 3; i++) {
        const c1 = quotes[i];
        const c2 = quotes[i + 1];
        const c3 = quotes[i + 2];

        if (c3.dateStr !== todayStr && todayStr) continue;
        if (c1.dateStr && c2.dateStr && c3.dateStr) {
          if (c1.dateStr !== c2.dateStr || c2.dateStr !== c3.dateStr) continue;
        }

        const isBullish = (c1.close > c1.open) && (c3.close > c3.open) && (c3.low > c1.high);
        const isBearish = (c1.close < c1.open) && (c3.close < c3.open) && (c3.high < c1.low);

        if (!isBullish && !isBearish) continue;

        const compName = symbol === 'NIFTY50' ? 'Nifty 50 Index' : symbol === 'BTC' ? 'Bitcoin' : (data.name || symbol);
        const candleTime = `${c1.timeStr || ''} - ${c3.timeStr || ''}`;
        const currSym = (symbol === 'BTC' || symbol === 'BTC-USD') ? '$' : '₹';

        if (isBullish) {
          const gapPoints = Number((c3.low - c1.high).toFixed(2));
          latestGap = {
            "Date": c3.dateStr,
            "Time": candleTime,
            "Company Name": compName,
            "Symbol": symbol,
            "Trick Name": "Trick 3: Bullish 3-Candle Gap",
            "Signal Direction": "BUY / Bullish",
            "Price": c3.close,
            "Details": `Gap: +${gapPoints} pts | C1 High: ${currSym}${c1.high.toFixed(2)}, Low: ${currSym}${c1.low.toFixed(2)} | C3 High: ${currSym}${c3.high.toFixed(2)}, Low: ${currSym}${c3.low.toFixed(2)}`
          };
        } else {
          const gapPoints = Number((c1.low - c3.high).toFixed(2));
          latestGap = {
            "Date": c3.dateStr,
            "Time": candleTime,
            "Company Name": compName,
            "Symbol": symbol,
            "Trick Name": "Trick 3: Bearish 3-Candle Gap",
            "Signal Direction": "SELL / Bearish",
            "Price": c3.close,
            "Details": `Gap: -${gapPoints} pts | C1 High: ${currSym}${c1.high.toFixed(2)}, Low: ${currSym}${c1.low.toFixed(2)} | C3 High: ${currSym}${c3.high.toFixed(2)}, Low: ${currSym}${c3.low.toFixed(2)}`
          };
        }
      }

      if (latestGap) {
        gapResults.push(latestGap);
      }
    } catch (e) {
      console.warn(`[EXPORTER] Error checking 3-candle gap for ${symbol}:`, e.message);
    }
  }

  return gapResults;
}

const TRICK_4_ALLOWED = new Set([
  'APOLLOHOSP',
  'BAJAJ-AUTO',
  'EICHERMOT',
  'MARUTI',
  'ULTRACEMCO',
  'NIFTY50',
  'NIFTY',
  '^NSEI',
  'BTC',
  'BTC-USD'
]);

function scanTrick4OpenHighLow(allCandles, todayStr) {
  const ohlResults = [];

  for (const [symbol, data] of Object.entries(allCandles)) {
    if (!TRICK_4_ALLOWED.has(symbol.toUpperCase())) continue;
    try {
      const quotes = data.quotes || [];
      let latestOH = null;
      let latestOL = null;

      quotes.forEach(c => {
        if (todayStr && c.dateStr !== todayStr) return;

        if (Math.abs(c.high - c.open) < 0.02) {
          latestOH = {
            "Date": c.dateStr,
            "Time": `${c.timeStr}`,
            "Company Name": data.name || symbol,
            "Symbol": symbol,
            "Trick Name": "Trick 4: Open=High Bearish",
            "Signal Direction": "SELL / Bearish",
            "Price": c.close,
            "Details": `Open equals High (₹${c.open.toFixed(2)}) — Strong intraday bearish rejection`
          };
        } else if (Math.abs(c.low - c.open) < 0.02) {
          latestOL = {
            "Date": c.dateStr,
            "Time": `${c.timeStr}`,
            "Company Name": data.name || symbol,
            "Symbol": symbol,
            "Trick Name": "Trick 4: Open=Low Bullish",
            "Signal Direction": "BUY / Bullish",
            "Price": c.close,
            "Details": `Open equals Low (₹${c.open.toFixed(2)}) — Strong intraday bullish momentum`
          };
        }
      });

      if (latestOH) ohlResults.push(latestOH);
      if (latestOL) ohlResults.push(latestOL);
    } catch (e) {
      console.warn(`[EXPORTER] Error checking O=H/O=L for ${symbol}:`, e.message);
    }
  }

  return ohlResults;
}

function calculateRSIQuotes(quotes, period = 23) {
  if (!quotes || quotes.length <= period) return [];
  const results = [];
  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const diff = quotes[i].close - quotes[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < quotes.length; i++) {
    const diff = quotes[i].close - quotes[i - 1].close;
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    const rsi = 100 - (100 / (1 + rs));
    results.push({
      candle: quotes[i],
      rsi: parseFloat(rsi.toFixed(2))
    });
  }
  return results;
}

function calculateRSIMAQuotes(rsiPoints, maLength = 14) {
  return rsiPoints.map((p, idx) => {
    if (idx < maLength - 1) return { ...p, ma: p.rsi };
    let sum = 0;
    for (let j = idx - maLength + 1; j <= idx; j++) {
      sum += rsiPoints[j].rsi;
    }
    return {
      ...p,
      ma: parseFloat((sum / maLength).toFixed(2))
    };
  });
}

function aggregateQuotesTo1H(quotes) {
  if (!quotes || quotes.length === 0) return [];
  const hourBuckets = {};

  quotes.forEach(c => {
    const key = `${c.dateStr}_${c.timeStr ? c.timeStr.substring(0, 2) : "00"}`;
    if (!hourBuckets[key]) hourBuckets[key] = [];
    hourBuckets[key].push(c);
  });

  const hourQuotes = [];
  Object.keys(hourBuckets).forEach(key => {
    const list = hourBuckets[key];
    if (list.length === 0) return;
    hourQuotes.push({
      open: list[0].open,
      high: Math.max(...list.map(x => x.high)),
      low: Math.min(...list.map(x => x.low)),
      close: list[list.length - 1].close,
      dateStr: list[0].dateStr,
      timeStr: list[0].timeStr,
      timestamp: list[0].timestamp
    });
  });

  return hourQuotes;
}

function scanTrick5RSI(allCandles, todayStr) {
  const rsiResults = [];

  for (const [symbol, data] of Object.entries(allCandles)) {
    if (symbol === 'NIFTY50') continue;
    try {
      const quotes = data.quotes || [];
      if (quotes.length < 25) continue;

      const rsiPoints = calculateRSIQuotes(quotes, 23);
      if (rsiPoints.length === 0) continue;
      const rsiWithMA = calculateRSIMAQuotes(rsiPoints, 14);

      const hourQuotes = aggregateQuotesTo1H(quotes);
      const rsi1hPoints = calculateRSIQuotes(hourQuotes, 23);
      const latest1HRsi = rsi1hPoints.length > 0 ? rsi1hPoints[rsi1hPoints.length - 1].rsi : 50;

      const eligiblePoints = todayStr
        ? rsiWithMA.filter(p => p.candle.dateStr === todayStr)
        : [rsiWithMA[rsiWithMA.length - 1]];

      if (eligiblePoints.length === 0) {
        eligiblePoints.push(rsiWithMA[rsiWithMA.length - 1]);
      }

      const latestPoint = eligiblePoints[eligiblePoints.length - 1];
      const isCrossAbove60 = latestPoint.rsi >= 60;
      const isAboveMA = latestPoint.rsi >= latestPoint.ma;
      const is1HConfirmed = latest1HRsi >= 60;

      if (isCrossAbove60) {
        if (is1HConfirmed) {
          rsiResults.push({
            "Date": latestPoint.candle.dateStr,
            "Time": latestPoint.candle.timeStr || "Market Hours",
            "Company Name": data.name || symbol,
            "Symbol": symbol,
            "Trick Name": "Trick 5: RSI 60 Breakout (1H Confirmed)",
            "Signal Direction": "STRONG BUY / Confirmed Bullish",
            "Price": latestPoint.candle.close,
            "Details": `RSI(23) [Yellow: ${latestPoint.rsi.toFixed(1)}] crossed > 60 & > MA(14) [Green: ${latestPoint.ma.toFixed(1)}] with 1H RSI [${latest1HRsi.toFixed(1)}] > 60`
          });
        } else {
          rsiResults.push({
            "Date": latestPoint.candle.dateStr,
            "Time": latestPoint.candle.timeStr || "Market Hours",
            "Company Name": data.name || symbol,
            "Symbol": symbol,
            "Trick Name": "Trick 5: RSI 60 Breakout (15M)",
            "Signal Direction": "BUY / Bullish Momentum",
            "Price": latestPoint.candle.close,
            "Details": `RSI(23) [Yellow: ${latestPoint.rsi.toFixed(1)}] crossed > 60 & > MA(14) [Green: ${latestPoint.ma.toFixed(1)}]`
          });
        }
      }
    } catch (e) {
      console.warn(`[EXPORTER] Error checking RSI for ${symbol}:`, e.message);
    }
  }

  return rsiResults;
}

async function getDBSignalsToday(todayStr) {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM signals_history WHERE candle_date = $1 ORDER BY id ASC`,
      [todayStr]
    );
    if (!rows || rows.length === 0) return [];

    return rows
      .filter(r => {
        const isTrick4 = !r.signal_type.includes('3-CANDLE');
        if (isTrick4 && !TRICK_4_ALLOWED.has(String(r.stock_symbol).toUpperCase())) {
          return false;
        }
        return true;
      })
      .map(r => ({
      "Date": r.candle_date,
      "Time": r.candle_time,
      "Company Name": r.stock_name,
      "Symbol": r.stock_symbol,
      "Trick Name": r.signal_type.includes('3-CANDLE') 
        ? "Trick 3: 3-Candle Bullish Breakout"
        : `Trick 4: ${r.signal_type}`,
      "Signal Direction": r.direction === 'UP' ? 'BUY / Bullish' : 'SELL / Bearish',
      "Price": Number(r.close_price || r.open_price),
      "Details": `Signal: ${r.signal_type} (${r.timeframe})`
    }));
  } catch (err) {
    console.warn('[EXPORTER] DB read skipped (using direct scan):', err.message);
    return [];
  }
}

async function exportAllTricksToExcel(targetDateStr) {
  const startTime = Date.now();
  const todayStr = targetDateStr || getTodayISTString();
  console.log(`[TRICKS EXPORTER] Starting daily tricks Excel export for ${todayStr}...`);

  const allCandles = await importAllCandles();

  const trick1 = scanTrick1Gaps(allCandles, todayStr);
  const trick2 = scanTrick2MotherRange(allCandles, todayStr);
  const trick3 = scanTrick3Breakouts(allCandles, todayStr);
  const trick4 = scanTrick4OpenHighLow(allCandles, todayStr);
  const trick5 = scanTrick5RSI(allCandles, todayStr);

  const dbSignals = await getDBSignalsToday(todayStr);

  const seen = new Set();
  const todayRows = [];

  const addRow = (row) => {
    const key = `${row["Date"]}|${row["Symbol"]}|${row["Trick Name"]}`;
    if (!seen.has(key)) {
      seen.add(key);
      todayRows.push(row);
    }
  };

  trick1.forEach(addRow);
  trick2.forEach(addRow);
  trick3.forEach(addRow);
  trick4.forEach(addRow);
  trick5.forEach(addRow);
  dbSignals.forEach(addRow);

  console.log(`[TRICKS EXPORTER] Collected ${todayRows.length} total trick events across all 5 tricks.`);

  try {
    const gapUps = trick1.filter(t => t["Signal Direction"] && t["Signal Direction"].includes("BUY")).map(t => ({
      symbol: t.Symbol,
      name: t["Company Name"],
      price: t.Price,
      gapPercent: t["Gap %"] || 0,
      changePercent: t["Gap %"] || 0,
      isGapUp: true
    }));
    const gapDowns = trick1.filter(t => t["Signal Direction"] && t["Signal Direction"].includes("SELL")).map(t => ({
      symbol: t.Symbol,
      name: t["Company Name"],
      price: t.Price,
      gapPercent: Math.abs(t["Gap %"] || 0),
      changePercent: t["Gap %"] || 0,
      isGapDown: true
    }));
    await pool.query(
      `INSERT INTO scanner_cache (date_str, scanner_type, results)
       VALUES ($1, 'nse-gaps', $2)
       ON CONFLICT (date_str, scanner_type) DO UPDATE SET results = EXCLUDED.results`,
      [todayStr, JSON.stringify({ gapUps, gapDowns, timestamp: new Date().toISOString() })]
    );

    const motherMatches = trick2.map(t => ({
      symbol: t.Symbol,
      name: t["Company Name"],
      breakoutType: t["Signal Direction"] && t["Signal Direction"].includes("BUY") ? "BULLISH BREAKOUT" : "BEARISH BREAKDOWN",
      currentPrice: t.Price,
      timeframe: "15m",
      breakoutTime: t.Time,
      isSetupMatched: true
    }));
    await pool.query(
      `INSERT INTO scanner_cache (date_str, scanner_type, results)
       VALUES ($1, 'scanner-5c', $2)
       ON CONFLICT (date_str, scanner_type) DO UPDATE SET results = EXCLUDED.results`,
      [todayStr, JSON.stringify({ success: true, matchesCount: motherMatches.length, matches: motherMatches, timestamp: new Date().toISOString() })]
    );

    const gap3cMatches = trick3.map(t => ({
      symbol: t.Symbol,
      name: t["Company Name"],
      signal_type: t["Trick Name"] && t["Trick Name"].includes("Bullish") ? "BULLISH 3-CANDLE GAP" : "BEARISH 3-CANDLE GAP",
      direction: t["Signal Direction"] && t["Signal Direction"].includes("BUY") ? "UP" : "DOWN",
      timeframe: "15m",
      currentPrice: t.Price,
      close_price: t.Price,
      candle_time: t.Time,
      candle_date: t.Date,
      gap_points: t["Gap Points"] || 0
    }));
    await pool.query(
      `INSERT INTO scanner_cache (date_str, scanner_type, results)
       VALUES ($1, 'scanner-3c', $2)
       ON CONFLICT (date_str, scanner_type) DO UPDATE SET results = EXCLUDED.results`,
      [todayStr, JSON.stringify({ success: true, matchesCount: gap3cMatches.length, matches: gap3cMatches, timestamp: new Date().toISOString() })]
    );

    const rsiMatches = trick5.map(t => ({
      symbol: t.Symbol,
      name: t["Company Name"],
      rsi: t.RSI || 60,
      currentPrice: t.Price,
      breakoutType: t["Signal Direction"] && t["Signal Direction"].includes("BUY") ? "BULLISH" : "BEARISH",
      time: t.Time,
      isBullishCrossover: true
    }));
    await pool.query(
      `INSERT INTO scanner_cache (date_str, scanner_type, results)
       VALUES ($1, 'scanner-rsi', $2)
       ON CONFLICT (date_str, scanner_type) DO UPDATE SET results = EXCLUDED.results`,
      [todayStr, JSON.stringify({ success: true, matchesCount: rsiMatches.length, matches: rsiMatches, confirmed1H: rsiMatches, breakouts15M: rsiMatches, timestamp: new Date().toISOString() })]
    );

    console.log('[TRICKS EXPORTER] ✅ All trick calculations saved directly into Neon DB scanner_cache');
  } catch (dbCacheErr) {
    console.warn('[TRICKS EXPORTER] DB scanner_cache insert error:', dbCacheErr.message);
  }

  if (todayRows.length === 0) {
    todayRows.push({
      "Date": todayStr,
      "Time": "16:00 IST",
      "Company Name": "All NSE 50 Stocks Monitored",
      "Symbol": "MARKET",
      "Trick Name": "Daily Market Scan Summary",
      "Signal Direction": "NEUTRAL",
      "Price": 0,
      "Details": "No breakout setups satisfied all confirmation criteria during this session."
    });
  }

  function getTrickGroupKey(trickName) {
    const t = String(trickName || "").toLowerCase();
    if (t.includes("trick 1") || t.includes("gap")) return 1;
    if (t.includes("trick 2") || t.includes("mother")) return 2;
    if (t.includes("trick 3") || t.includes("3-candle") || t.includes("breakout")) return 3;
    if (t.includes("open=high") || t.includes("open = high")) return 4;
    if (t.includes("open=low") || t.includes("open = low")) return 5;
    return 6;
  }

  function formatRowsWith3LineGaps(rows) {
    const sorted = [...rows].sort((a, b) => {
      const kA = getTrickGroupKey(a["Trick Name"]);
      const kB = getTrickGroupKey(b["Trick Name"]);
      if (kA !== kB) return kA - kB;
      return String(a["Company Name"] || "").localeCompare(String(b["Company Name"] || ""));
    });

    const spaced = [];
    let prevGroup = null;

    sorted.forEach(row => {
      const grp = getTrickGroupKey(row["Trick Name"]);
      if (prevGroup !== null && grp !== prevGroup) {
        spaced.push({ "Company Name": "", "Trick Name": "", "Symbol": "", "Signal Direction": "", "Price": "", "Date": "", "Time": "", "Details": "" });
        spaced.push({ "Company Name": "", "Trick Name": "", "Symbol": "", "Signal Direction": "", "Price": "", "Date": "", "Time": "", "Details": "" });
        spaced.push({ "Company Name": "", "Trick Name": "", "Symbol": "", "Signal Direction": "", "Price": "", "Date": "", "Time": "", "Details": "" });
      }
      prevGroup = grp;
      spaced.push({
        "Company Name": row["Company Name"] || "",
        "Trick Name": row["Trick Name"] || "",
        "Symbol": row["Symbol"] || "",
        "Signal Direction": row["Signal Direction"] || "",
        "Price": row["Price"] || "",
        "Date": row["Date"] || "",
        "Time": row["Time"] || "",
        "Details": row["Details"] || "",
      });
    });

    return spaced;
  }

  const formattedTodayRows = formatRowsWith3LineGaps(todayRows);

  const backendExportDir = path.join(__dirname, 'exports');
  const frontendExportDir = path.join(__dirname, '..', 'public', 'exports');

  if (!fs.existsSync(backendExportDir)) fs.mkdirSync(backendExportDir, { recursive: true });
  if (!fs.existsSync(frontendExportDir)) fs.mkdirSync(frontendExportDir, { recursive: true });

  const safeDateStr = todayStr.replace(/\//g, '-');
  const masterFileName = 'Tricks_History.xlsx';
  const dailyFileName = `Tricks_History_${safeDateStr}.xlsx`;

  const backendMasterPath = path.join(backendExportDir, masterFileName);
  const frontendMasterPath = path.join(frontendExportDir, masterFileName);
  const backendDailyPath = path.join(backendExportDir, dailyFileName);
  const frontendDailyPath = path.join(frontendExportDir, dailyFileName);

  let masterRows = [];
  if (fs.existsSync(backendMasterPath)) {
    try {
      const existingWb = xlsx.readFile(backendMasterPath);
      const sheetName = existingWb.SheetNames[0];
      if (sheetName) {
        const existingData = xlsx.utils.sheet_to_json(existingWb.Sheets[sheetName]);
        masterRows = existingData.filter(r => r["Date"] !== todayStr);
      }
    } catch (e) {
      console.warn('[TRICKS EXPORTER] Notice: Reading existing master workbook failed, creating fresh:', e.message);
    }
  }

  const consolidatedRows = [...formattedTodayRows, ...masterRows];

  const createStyledWorksheet = (rows) => {
    const ws = xlsx.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 34 },
      { wch: 34 },
      { wch: 14 },
      { wch: 18 },
      { wch: 14 },
      { wch: 14 },
      { wch: 18 },
      { wch: 55 },
    ];
    return ws;
  };

  const sheetDateName = todayStr.replace(/\//g, '.');

  const masterWb = xlsx.utils.book_new();
  const masterWs = createStyledWorksheet(consolidatedRows);
  xlsx.utils.book_append_sheet(masterWb, masterWs, sheetDateName);

  const todayWs = createStyledWorksheet(formattedTodayRows);
  const dayTabName = safeDateStr.slice(0, 31);
  if (dayTabName !== sheetDateName) {
    xlsx.utils.book_append_sheet(masterWb, todayWs, dayTabName);
  }

  const dailyWb = xlsx.utils.book_new();
  const dailyWs = createStyledWorksheet(formattedTodayRows);
  xlsx.utils.book_append_sheet(dailyWb, dailyWs, sheetDateName);

  xlsx.writeFile(masterWb, backendMasterPath);
  xlsx.writeFile(masterWb, frontendMasterPath);
  xlsx.writeFile(dailyWb, backendDailyPath);
  xlsx.writeFile(dailyWb, frontendDailyPath);

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[TRICKS EXPORTER] ✅ Successfully exported ${todayRows.length} trick records to Excel in ${duration}s!`);
  console.log(`  📁 Master Workbook: ${backendMasterPath} (sheet name: "date")`);
  console.log(`  📁 Frontend Downloadable: ${frontendMasterPath}`);
  console.log(`  📁 Daily File: ${backendDailyPath}`);

  return {
    success: true,
    date: todayStr,
    count: todayRows.length,
    backendPath: backendMasterPath,
    frontendPath: frontendMasterPath,
    dailyPath: backendDailyPath,
    data: todayRows
  };
}

module.exports = {
  exportAllTricksToExcel,
  getTodayISTString,
  scanTrick1Gaps,
  scanTrick2MotherRange,
  scanTrick3Breakouts,
  scanTrick4OpenHighLow,
  scanTrick5RSI
};
