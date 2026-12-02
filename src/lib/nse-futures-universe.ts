import fs from "fs";
import path from "path";

export interface FuturesStockItem {
  nse_symbol: string;
  company_name: string;
  yahoo_symbol: string;
}

export const INDEX_FUTURES_SYMBOLS = new Set([
  "NIFTY",
  "BANKNIFTY",
  "FINNIFTY",
  "MIDCPNIFTY",
  "NIFTYNXT50",
  "INDIAVIX",
  "SENSEX",
  "BANKEX",
  "NIFTY50",
  "^NSEI",
]);

const UNIVERSE_FILE = path.resolve(process.cwd(), "data", "nse_futures_universe.json");
const UNIVERSE_TTL_MS = 6 * 60 * 60 * 1000; // Refresh every 6 hours

let memoryUniverse: { updatedAt: number; symbols: FuturesStockItem[] } | null = null;

/**
 * Normalize NSE symbol between Chartink and market-data providers (e.g. Yahoo Finance)
 */
export function normalizeNseSymbol(raw: string): string {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/\.NS$/i, "")
    .replace(/\s+/g, "");
}

export function toYahooSymbol(nseSymbol: string): string {
  const norm = normalizeNseSymbol(nseSymbol);
  return `${norm}.NS`;
}

export function isSingleStockFuture(symbol: string): boolean {
  const norm = normalizeNseSymbol(symbol);
  if (!norm) return false;
  if (INDEX_FUTURES_SYMBOLS.has(norm)) return false;
  if (norm.startsWith("^")) return false;
  return true;
}

/**
 * Fetch current NSE single-stock Futures universe from Chartink's {33489} Futures segment,
 * excluding index futures, expired contracts, and duplicates.
 */
async function fetchFuturesUniverseFromChartink(): Promise<FuturesStockItem[]> {
  const home = await fetch("https://chartink.com/screener", {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!home.ok) throw new Error(`Chartink screener HTTP ${home.status}`);
  const html = await home.text();
  const token = html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i)?.[1];
  if (!token) throw new Error("Chartink CSRF token not found");

  const rawCookies = home.headers.getSetCookie?.() || [];
  const cookies = rawCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");

  const res = await fetch("https://chartink.com/screener/process", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "x-csrf-token": token,
      Cookie: cookies,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://chartink.com",
      Referer: "https://chartink.com/screener",
    },
    body: new URLSearchParams({ scan_clause: "( {33489} ( latest close > 0 ) )" }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Chartink process HTTP ${res.status}`);

  const json = await res.json();
  const rows = Array.isArray(json?.data) ? json.data : [];

  const seen = new Set<string>();
  const universe: FuturesStockItem[] = [];
  for (const row of rows) {
    const sym = normalizeNseSymbol(row.nsecode || row.name || "");
    if (!isSingleStockFuture(sym) || seen.has(sym)) continue;
    seen.add(sym);
    universe.push({
      nse_symbol: sym,
      company_name: (row.name || sym).trim(),
      yahoo_symbol: toYahooSymbol(sym),
    });
  }
  return universe;
}

/**
 * Retrieve and maintain the full NSE single-stock Futures symbol universe (~200+ stocks).
 * Refreshes periodically to reflect NSE F&O additions/removals.
 */
export async function getNSEFuturesUniverse(forceRefresh = false): Promise<FuturesStockItem[]> {
  const now = Date.now();
  if (!forceRefresh && memoryUniverse && now - memoryUniverse.updatedAt < UNIVERSE_TTL_MS) {
    return memoryUniverse.symbols;
  }

  // Try disk cache if not forcing refresh
  if (!forceRefresh && fs.existsSync(UNIVERSE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8"));
      if (parsed?.updatedAt && Array.isArray(parsed?.symbols) && parsed.symbols.length > 50) {
        if (now - parsed.updatedAt < UNIVERSE_TTL_MS) {
          memoryUniverse = { updatedAt: parsed.updatedAt, symbols: parsed.symbols };
          return parsed.symbols;
        }
      }
    } catch (_) {}
  }

  // Refresh from Chartink {33489} Futures segment
  try {
    const symbols = await fetchFuturesUniverseFromChartink();
    if (symbols.length > 50) {
      memoryUniverse = { updatedAt: now, symbols };
      try {
        const dir = path.dirname(UNIVERSE_FILE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(UNIVERSE_FILE, JSON.stringify({ updatedAt: now, symbols }, null, 2), "utf8");
      } catch (_) {}
      return symbols;
    }
  } catch (err: any) {
    console.warn("[NSE-FUTURES-UNIVERSE] Live refresh failed:", err.message);
  }

  // Fallback to stale disk cache if live refresh failed
  if (fs.existsSync(UNIVERSE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8"));
      if (Array.isArray(parsed?.symbols) && parsed.symbols.length > 0) {
        return parsed.symbols;
      }
    } catch (_) {}
  }

  return memoryUniverse?.symbols || [];
}
