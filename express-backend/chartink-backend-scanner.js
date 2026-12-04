/**
 * chartink-backend-scanner.js
 * 
 * Automated Chartink Gap Up/Down and 3-Candle Gap Scanner for FUTURES Segment (Watchlist ID: 33489).
 * - Trick 1: 9:31 AM IST (retry at 9:35, 9:40, 9:45 AM).
 * - Trick 2: 15m & 1h checks throughout trading hours.
 * Saves verified Futures gap results to Neon PostgreSQL.
 */

'use strict';

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env.local') });
const { pool } = require('./scanner');

// Verified Chartink Futures segment clauses
const CHARTINK_CLAUSE_GAP_UP = "( {33489} ( [=1] 15 minute low > 1 day ago high ) )";
const CHARTINK_CLAUSE_GAP_DOWN = "( {33489} ( [=1] 15 minute high < 1 day ago low ) )";

// Trick 2: 3-Candle Gap Clauses (Completed candles [-1] vs [-3])
const CHARTINK_CLAUSE_3C_15M_BULLISH = "( {33489} ( [-1] 15 minute low > [-3] 15 minute high ) )";
const CHARTINK_CLAUSE_3C_15M_BEARISH = "( {33489} ( [-1] 15 minute high < [-3] 15 minute low ) )";
const CHARTINK_CLAUSE_3C_1H_BULLISH = "( {33489} ( [-1] 1 hour low > [-3] 1 hour high ) )";
const CHARTINK_CLAUSE_3C_1H_BEARISH = "( {33489} ( [-1] 1 hour high < [-3] 1 hour low ) )";

// Official NSE Holidays (YYYY-MM-DD)
const NSE_HOLIDAYS = new Set([
  "2026-01-26", "2026-02-17", "2026-03-03", "2026-03-20",
  "2026-04-03", "2026-04-14", "2026-05-01", "2026-05-27",
  "2026-06-26", "2026-08-15", "2026-09-04", "2026-10-02",
  "2026-10-20", "2026-11-08", "2026-11-10", "2026-11-24", "2026-12-25"
]);

function getISTDateParts() {
  const d = new Date();
  const opts = { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, weekday: 'short' };
  const parts = new Intl.DateTimeFormat('en-US', opts).formatToParts(d);
  const map = {};
  for (const p of parts) map[p.type] = p.value;

  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const timeStr = `${map.hour}:${map.minute}:${map.second || '00'}`;
  const isWeekday = map.weekday !== 'Sat' && map.weekday !== 'Sun';
  const isHoliday = NSE_HOLIDAYS.has(dateStr);
  const isTradingDay = isWeekday && !isHoliday;

  return { dateStr, timeStr, weekday: map.weekday, isTradingDay, isHoliday };
}

let cachedSession = null;
let sessionExpiresAt = 0;

/**
 * Fetch CSRF token and cookies from Chartink
 */
async function getChartinkSession() {
  const now = Date.now();
  if (cachedSession && sessionExpiresAt > now) {
    return cachedSession;
  }

  try {
    const res = await fetch('https://chartink.com/screener', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });

    if (!res.ok) {
      console.warn(`[CHARTINK-BACKEND] Homepage returned HTTP ${res.status}`);
      return null;
    }
    const html = await res.text();
    const tokenMatch = html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    if (!tokenMatch) {
      console.warn('[CHARTINK-BACKEND] CSRF token not found in HTML');
      return null;
    }

    const rawCookies = [];
    const getSetCookie = res.headers.getSetCookie?.bind(res.headers);
    if (typeof getSetCookie === 'function') {
      rawCookies.push(...getSetCookie());
    } else {
      const s = res.headers.get('set-cookie');
      if (s) rawCookies.push(s);
    }

    const cookies = rawCookies.map(c => c.split(';')[0]).filter(Boolean).join('; ');
    cachedSession = { csrfToken: tokenMatch[1], cookies };
    sessionExpiresAt = now + 5 * 60 * 1000;
    return cachedSession;
  } catch (e) {
    console.warn('[CHARTINK-BACKEND] Session error:', e.message);
    return null;
  }
}

/**
 * Run a single screener query with timeout and retry
 */
async function queryScreener(clause, session, maxAttempts = 3) {
  let activeSession = session;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch('https://chartink.com/screener/process', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'x-csrf-token': activeSession.csrfToken,
          'Cookie': activeSession.cookies,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
          'Origin': 'https://chartink.com',
          'Referer': 'https://chartink.com/screener'
        },
        body: new URLSearchParams({ scan_clause: clause }).toString(),
        signal: AbortSignal.timeout(8000)
      });

      if (!res.ok) {
        console.warn(`[CHARTINK-BACKEND] Screener query returned HTTP ${res.status} (attempt ${attempt}/${maxAttempts})`);
        if ((res.status === 419 || res.status === 403) && attempt < maxAttempts) {
          cachedSession = null;
          const refreshed = await getChartinkSession();
          if (refreshed) activeSession = refreshed;
        }
        if (attempt < maxAttempts) {
          await new Promise(r => setTimeout(r, 350 * attempt));
          continue;
        }
        return null;
      }

      const json = await res.json();
      return Array.isArray(json?.data) ? json.data : [];
    } catch (e) {
      console.warn(`[CHARTINK-BACKEND] Query error (attempt ${attempt}/${maxAttempts}):`, e.message);
      if (attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, 350 * attempt));
      }
    }
  }
  return null;
}

/**
 * Trick 1: Run Gap Up and Gap Down scans
 */
async function runChartinkBackendScan() {
  const ist = getISTDateParts();
  if (!ist.isTradingDay) {
    console.log(`[CHARTINK CRON] Skipping scan — today (${ist.dateStr}, ${ist.weekday}) is not an active trading day.`);
    return;
  }

  console.log(`[CHARTINK CRON] 🚀 Starting automated scan for ${ist.dateStr} at ${ist.timeStr} IST...`);

  const session = await getChartinkSession();
  if (!session) {
    console.error('[CHARTINK CRON] Failed to establish Chartink session.');
    return;
  }

  const [rawUp, rawDown] = await Promise.all([
    queryScreener(CHARTINK_CLAUSE_GAP_UP, session),
    queryScreener(CHARTINK_CLAUSE_GAP_DOWN, session)
  ]);

  if (rawUp === null || rawDown === null) {
    console.error('[CHARTINK CRON] One or both screener queries failed. Aborting DB write.');
    return;
  }

  const gapUps = rawUp.map(item => ({
    symbol: (item.nsecode || item.name || '').trim().toUpperCase(),
    name: item.name || item.nsecode,
    price: item.close ? Number(item.close) : null,
    changePercent: item.per_chg ? Number(item.per_chg) : null
  })).filter(x => x.symbol);

  const gapDowns = rawDown.map(item => ({
    symbol: (item.nsecode || item.name || '').trim().toUpperCase(),
    name: item.name || item.nsecode,
    price: item.close ? Number(item.close) : null,
    changePercent: item.per_chg ? Number(item.per_chg) : null
  })).filter(x => x.symbol);

  console.log(`[CHARTINK CRON] Scan completed: ${gapUps.length} Gap Ups, ${gapDowns.length} Gap Downs.`);

  try {
    for (const item of gapUps) {
      await pool.query(
        `INSERT INTO new_trick_gap_signals (
          company_name, nse_symbol, signal_type, trading_date, candle_time, status, data_source, price, change_percent
        ) VALUES ($1, $2, 'GAP_UP', $3, '09:15 - 09:30 AM', 'CONFIRMED', 'Chartink Futures', $4, $5)
        ON CONFLICT (nse_symbol, signal_type, trading_date)
        DO UPDATE SET company_name = EXCLUDED.company_name, price = EXCLUDED.price, change_percent = EXCLUDED.change_percent, scan_time = CURRENT_TIMESTAMP`,
        [item.name, item.symbol, ist.dateStr, item.price, item.changePercent]
      );
    }

    for (const item of gapDowns) {
      await pool.query(
        `INSERT INTO new_trick_gap_signals (
          company_name, nse_symbol, signal_type, trading_date, candle_time, status, data_source, price, change_percent
        ) VALUES ($1, $2, 'GAP_DOWN', $3, '09:15 - 09:30 AM', 'CONFIRMED', 'Chartink Futures', $4, $5)
        ON CONFLICT (nse_symbol, signal_type, trading_date)
        DO UPDATE SET company_name = EXCLUDED.company_name, price = EXCLUDED.price, change_percent = EXCLUDED.change_percent, scan_time = CURRENT_TIMESTAMP`,
        [item.name, item.symbol, ist.dateStr, item.price, item.changePercent]
      );
    }

    await pool.query(
      `INSERT INTO new_trick_scan_logs (
        scan_type, trading_date, status, gap_up_count, gap_down_count, data_source, details
      ) VALUES ('GAP_UP_DOWN_FUTURES', $1, 'SUCCESS', $2, $3, 'Chartink Futures', $4)`,
      [ist.dateStr, gapUps.length, gapDowns.length, JSON.stringify({
        segment: 'Futures (33489)',
        gapUps: gapUps.map(g => g.symbol),
        gapDowns: gapDowns.map(g => g.symbol)
      })]
    );

    console.log('[CHARTINK CRON] 💾 Successfully saved Futures signals and scan log to Neon DB.');
  } catch (err) {
    console.error('[CHARTINK CRON] Error saving signals to DB:', err.message);
  }
}

let is3CScanRunning = false;
const completed3CSlots = new Set();

function mergeAddOnlyBackend(existingList, newList, tradingDate) {
  const seen = new Set();
  const merged = [];
  for (const item of existingList || []) {
    if (item.trading_date && item.trading_date !== tradingDate) continue;
    const sym = (item.nse_symbol || '').trim().toUpperCase();
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      merged.push({ ...item, nse_symbol: sym });
    }
  }
  for (const item of newList || []) {
    const sym = (item.nse_symbol || '').trim().toUpperCase();
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      merged.push({ ...item, nse_symbol: sym, trading_date: tradingDate });
    }
  }
  return merged;
}

/**
 * 9:15 AM IST Daily Reset for Trick 2:
 * Clears current-day active lists on active NSE trading days (>= 9:15 AM IST)
 * while preserving all historical detections in new_trick_3c_signals.
 */
function runDailyResetAt915() {
  const ist = getISTDateParts();
  if (!ist.isTradingDay) {
    console.log(`[TRICK2-RESET] Skipping reset — ${ist.dateStr} (${ist.weekday}) is not a trading day.`);
    return { resetPerformed: false, tradingDate: ist.dateStr };
  }

  const [hh, mm] = ist.timeStr.split(':').map(Number);
  if (hh * 60 + mm < 9 * 60 + 15) {
    return { resetPerformed: false, tradingDate: ist.dateStr };
  }

  const dataDir = path.resolve(__dirname, '../data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  const snapPath = path.join(dataDir, 'new_trick_3c_current.json');

  let prev = null;
  if (fs.existsSync(snapPath)) {
    try {
      prev = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    } catch (_) {}
  }

  if (!prev || prev.tradingDate !== ist.dateStr) {
    const emptySnapshot = {
      tradingDate: ist.dateStr,
      updatedAt: new Date().toISOString(),
      m15Up: [],
      m15Down: [],
      h1Up: [],
      h1Down: [],
      status: { m15Up: 'SUCCESS', m15Down: 'SUCCESS', h1Up: 'SUCCESS', h1Down: 'SUCCESS' },
      scannerMeta: {
        m15Up: { status: 'PENDING' },
        m15Down: { status: 'PENDING' },
        h1Up: { status: 'PENDING' },
        h1Down: { status: 'PENDING' },
      },
    };
    fs.writeFileSync(snapPath, JSON.stringify(emptySnapshot, null, 2), 'utf8');
    console.log(`[TRICK2-RESET] 🌅 Daily 9:15 AM IST reset completed for ${ist.dateStr}`);
    return { resetPerformed: true, tradingDate: ist.dateStr };
  }
  return { resetPerformed: false, tradingDate: ist.dateStr };
}

/**
 * Trick 2: Run 3-Candle Gap scans (15m, 1h, or ALL) with DAILY ADD-ONLY persistence
 */
async function runChartink3CBackendScan(options = {}) {
  const timeframe = options.timeframe || 'ALL';
  const ist = getISTDateParts();
  if (!ist.isTradingDay) return;

  runDailyResetAt915();

  const slotKey = `${ist.dateStr}_${timeframe}_${ist.timeStr.slice(0, 5)}`;
  if (is3CScanRunning) {
    console.log('[CHARTINK-3C CRON] Skipping overlapping 3C scan (already running).');
    return;
  }
  if (completed3CSlots.has(slotKey)) {
    console.log(`[CHARTINK-3C CRON] Skipping duplicate 3C scan for slot ${slotKey}.`);
    return;
  }

  is3CScanRunning = true;
  try {
    console.log(`[CHARTINK-3C CRON] 🚀 Starting 3-Candle Gap scan (${timeframe}) at ${ist.timeStr} IST...`);

    const session = await getChartinkSession();
    if (!session) return;

    const run15m = timeframe === '15m' || timeframe === 'ALL';
    const run1h = timeframe === '1h' || timeframe === 'ALL';

    const [r15Up, r15Down, r1hUp, r1hDown] = await Promise.all([
      run15m ? queryScreener(CHARTINK_CLAUSE_3C_15M_BULLISH, session) : Promise.resolve(undefined),
      run15m ? queryScreener(CHARTINK_CLAUSE_3C_15M_BEARISH, session) : Promise.resolve(undefined),
      run1h ? queryScreener(CHARTINK_CLAUSE_3C_1H_BULLISH, session) : Promise.resolve(undefined),
      run1h ? queryScreener(CHARTINK_CLAUSE_3C_1H_BEARISH, session) : Promise.resolve(undefined),
    ]);

    const lastScannedAtIST = `${ist.timeStr} IST`;
    const candleTime = ist.timeStr.slice(0, 5) + ' IST';
    const nowIST = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date());

    const INDEX_FUTURES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'INDIAVIX', 'SENSEX', 'BANKEX', 'NIFTY50']);

    const normalizeAndDedupe = (items, dir, tf, excludeIndexFutures = false) => {
      if (!Array.isArray(items)) return [];
      const seen = new Set();
      const out = [];
      for (const item of items) {
        const sym = (item.nsecode || item.name || '').trim().toUpperCase().replace(/\.NS$/i, '');
        if (!sym) continue;
        if (excludeIndexFutures && INDEX_FUTURES.has(sym)) continue;
        if (!seen.has(sym)) {
          seen.add(sym);
          out.push({
            company_name: (item.name || sym).trim(),
            nse_symbol: sym,
            direction: dir,
            timeframe: tf,
            candle3_close_time: nowIST,
            added_at: nowIST,
            trading_date: ist.dateStr,
            status: 'CONFIRMED',
            data_source: 'Chartink Futures',
            price: item.close ? Number(item.close) : null,
            change_percent: item.per_chg ? Number(item.per_chg) : null,
            is_new: true,
          });
        }
      }
      return out;
    };

    const m15Up = r15Up !== undefined ? (r15Up !== null ? normalizeAndDedupe(r15Up, 'BULLISH', '15m', true) : null) : undefined;
    const m15Down = r15Down !== undefined ? (r15Down !== null ? normalizeAndDedupe(r15Down, 'BEARISH', '15m', true) : null) : undefined;
    const h1Up = r1hUp !== undefined ? (r1hUp !== null ? normalizeAndDedupe(r1hUp, 'BULLISH', '1h', true) : null) : undefined;
    const h1Down = r1hDown !== undefined ? (r1hDown !== null ? normalizeAndDedupe(r1hDown, 'BEARISH', '1h', true) : null) : undefined;

    // 1. Daily Add-Only Upsert into Neon DB new_trick_3c_current (never delete same-day records)
    const upsertCurrentAddOnly = async (scannerId, records) => {
      if (records === undefined || records === null) return; // Skip if not scanned or failed
      try {
        for (const r of records) {
          await pool.query(
            `INSERT INTO new_trick_3c_current (
              scanner_id, company_name, nse_symbol, direction, timeframe,
              trading_date, candle3_close_time, status, data_source, price, change_percent
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'CURRENT', 'Chartink Futures', $8, $9)
            ON CONFLICT (scanner_id, nse_symbol, trading_date)
            DO UPDATE SET company_name = EXCLUDED.company_name, price = COALESCE(EXCLUDED.price, new_trick_3c_current.price), change_percent = COALESCE(EXCLUDED.change_percent, new_trick_3c_current.change_percent), updated_at = CURRENT_TIMESTAMP`,
            [scannerId, r.company_name, r.nse_symbol, r.direction, r.timeframe, ist.dateStr, nowIST, r.price, r.change_percent]
          );
        }
      } catch (e) {
        console.warn(`[CHARTINK-3C CRON] Add-only upsert error for ${scannerId}:`, e.message);
      }
    };

    await Promise.all([
      upsertCurrentAddOnly('bullish15m', m15Up),
      upsertCurrentAddOnly('bearish15m', m15Down),
      upsertCurrentAddOnly('bullish1h', h1Up),
      upsertCurrentAddOnly('bearish1h', h1Down),
    ]);

    // 2. Sync local current snapshot file (../data/new_trick_3c_current.json)
    try {
      const dataDir = path.resolve(__dirname, '../data');
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      const snapPath = path.join(dataDir, 'new_trick_3c_current.json');
      let prev = null;
      if (fs.existsSync(snapPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
          if (parsed && parsed.tradingDate === ist.dateStr) prev = parsed;
        } catch (_) {}
      }
      const [hh, mm] = ist.timeStr.split(':').map(Number);
      const totalMin = hh * 60 + mm;
      const capped15 = Math.min(totalMin, 15 * 60 + 30);
      const s15 = Math.floor(capped15 / 15) * 15;
      const slot15Label = `${String(Math.floor(s15 / 60)).padStart(2, '0')}:${String(s15 % 60).padStart(2, '0')}`;
      const slot15Key = `${ist.dateStr}_15m_${slot15Label}`;
      const slot1hLabel = totalMin >= 15 * 60 + 30 ? '15:30' : `${String(hh).padStart(2, '0')}:00`;
      const slot1hKey = `${ist.dateStr}_1h_${slot1hLabel}`;

      const prevMeta = prev?.scannerMeta || {};
      const buildMeta = (val, prevItem, slotKeyVal, slotLabelVal) => {
        if (val === undefined) return prevItem || { status: 'PENDING' };
        if (val === null) return { ...(prevItem || {}), status: prevItem ? 'STALE' : 'FAILED' };
        return {
          status: 'SUCCESS',
          lastScannedAtIST,
          latestCandleTime: `${slotLabelVal} IST`,
          candleSlotKey: slotKeyVal,
        };
      };

      const snapshot = {
        tradingDate: ist.dateStr,
        updatedAt: new Date().toISOString(),
        lastScannedAtIST: (m15Up !== undefined && m15Up !== null) ? lastScannedAtIST : prev?.lastScannedAtIST,
        m15Up: m15Up !== undefined && m15Up !== null ? mergeAddOnlyBackend(prev?.m15Up || [], m15Up, ist.dateStr) : (prev?.m15Up || []),
        m15Down: m15Down !== undefined && m15Down !== null ? mergeAddOnlyBackend(prev?.m15Down || [], m15Down, ist.dateStr) : (prev?.m15Down || []),
        h1Up: h1Up !== undefined && h1Up !== null ? mergeAddOnlyBackend(prev?.h1Up || [], h1Up, ist.dateStr) : (prev?.h1Up || []),
        h1Down: h1Down !== undefined && h1Down !== null ? mergeAddOnlyBackend(prev?.h1Down || [], h1Down, ist.dateStr) : (prev?.h1Down || []),
        status: {
          m15Up: m15Up === undefined ? (prev?.status?.m15Up || 'SUCCESS') : (m15Up !== null ? 'SUCCESS' : (prev ? 'STALE' : 'FAILED')),
          m15Down: m15Down === undefined ? (prev?.status?.m15Down || 'SUCCESS') : (m15Down !== null ? 'SUCCESS' : (prev ? 'STALE' : 'FAILED')),
          h1Up: h1Up === undefined ? (prev?.status?.h1Up || 'SUCCESS') : (h1Up !== null ? 'SUCCESS' : (prev ? 'STALE' : 'FAILED')),
          h1Down: h1Down === undefined ? (prev?.status?.h1Down || 'SUCCESS') : (h1Down !== null ? 'SUCCESS' : (prev ? 'STALE' : 'FAILED')),
        },
        scannerMeta: {
          m15Up: buildMeta(m15Up, prevMeta.m15Up, slot15Key, slot15Label),
          m15Down: buildMeta(m15Down, prevMeta.m15Down, slot15Key, slot15Label),
          h1Up: buildMeta(h1Up, prevMeta.h1Up, slot1hKey, slot1hLabel),
          h1Down: buildMeta(h1Down, prevMeta.h1Down, slot1hKey, slot1hLabel),
        },
      };
      fs.writeFileSync(snapPath, JSON.stringify(snapshot, null, 2), 'utf8');
    } catch (fsErr) {
      console.warn('[CHARTINK-3C CRON] Local snapshot write warning:', fsErr.message);
    }

    // 3. Preserve cumulative history in new_trick_3c_signals
    const insertItems = async (records) => {
      if (!records || !records.length) return;
      for (const r of records) {
        try {
          await pool.query(
            `INSERT INTO new_trick_3c_signals (
              company_name, nse_symbol, direction, timeframe, candle3_close_time, trading_date, added_at, status, data_source, price, change_percent
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED', 'Chartink Futures', $8, $9)
            ON CONFLICT (nse_symbol, direction, timeframe, candle3_close_time, trading_date)
            DO UPDATE SET company_name = EXCLUDED.company_name, price = EXCLUDED.price, change_percent = EXCLUDED.change_percent, scan_time = CURRENT_TIMESTAMP`,
            [r.company_name, r.nse_symbol, r.direction, r.timeframe, candleTime, ist.dateStr, nowIST, r.price, r.change_percent]
          );
        } catch (e) {
          console.warn(`[CHARTINK-3C CRON] History insert error for ${r.nse_symbol}:`, e.message);
        }
      }
    };

    await Promise.all([
      insertItems(m15Up),
      insertItems(m15Down),
      insertItems(h1Up),
      insertItems(h1Down)
    ]);

    completed3CSlots.add(slotKey);
    console.log(`[CHARTINK-3C CRON] ✅ 3C Scan complete at ${lastScannedAtIST}: 15m Up=${m15Up?.length ?? 'ERR'}, 15m Down=${m15Down?.length ?? 'ERR'}, 1h Up=${h1Up?.length ?? 'ERR'}, 1h Down=${h1Down?.length ?? 'ERR'}`);
  } finally {
    is3CScanRunning = false;
  }
}

module.exports = {
  runChartinkBackendScan,
  runChartink3CBackendScan,
  runDailyResetAt915,
  getChartinkSession,
  queryScreener,
};
