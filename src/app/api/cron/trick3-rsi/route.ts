import { NextRequest, NextResponse } from "next/server";
import { getISTMarketTime } from "@/lib/nse-calendar";
import { isWithinNSETradingHours, runTrick3RsiScan } from "@/lib/trick3-rsi";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handleTrick3Cron(req);
}

export async function POST(req: NextRequest) {
  return handleTrick3Cron(req);
}

async function handleTrick3Cron(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const secretParam = req.nextUrl.searchParams.get("secret") || "";
  const expectedSecret = process.env.CRON_SECRET || process.env.WORKER_SECRET || "rapidratio-chartink-secret";

  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const isAuthorized = bearerToken === expectedSecret || secretParam === expectedSecret;

  if (process.env.NODE_ENV === "production" && !isAuthorized) {
    return NextResponse.json({ error: "Unauthorized cron execution" }, { status: 401 });
  }

  const now = new Date();
  const marketTime = getISTMarketTime(now);

  if (!isWithinNSETradingHours(now)) {
    return NextResponse.json({
      success: true,
      status: "MARKET_CLOSED",
      date: marketTime.dateStr,
      timeIST: marketTime.timeStr,
      message: "Skipped Trick 3 RSI scan outside NSE trading hours.",
    });
  }

  const snap = await runTrick3RsiScan({ forceScan: true, now });

  return NextResponse.json({
    success: Object.values(snap.scannerMeta).some((m) => m.status === "SUCCESS"),
    tradingDate: snap.tradingDate,
    lastScannedAtIST: snap.lastScannedAtIST,
    counts: {
      rsi5m: snap.rsi5m.length,
      rsi15m: snap.rsi15m.length,
      rsi30m: snap.rsi30m.length,
      rsi1h: snap.rsi1h.length,
    },
    scannerMeta: snap.scannerMeta,
  });
}
