import { NextRequest, NextResponse } from "next/server";
import { getISTMarketTime } from "@/lib/nse-calendar";
import {
  recoverMissedDailyBackupIfNeeded,
  runDaily4PMBackup,
} from "@/lib/daily-backup";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handleDailyBackupCron(req);
}

export async function POST(req: NextRequest) {
  return handleDailyBackupCron(req);
}

async function handleDailyBackupCron(req: NextRequest) {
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
  const force = req.nextUrl.searchParams.get("force") === "true";

  // Skip weekends & NSE trading holidays unless recovery of an earlier missed day is requested
  if (!marketTime.isTradingDay) {
    const recovered = await recoverMissedDailyBackupIfNeeded(now);
    return NextResponse.json({
      success: true,
      status: "MARKET_CLOSED",
      date: marketTime.dateStr,
      timeIST: marketTime.timeStr,
      message: `Market closed (${marketTime.weekday}, Holiday: ${marketTime.isHoliday}).`,
      recovery: recovered,
    });
  }

  const backup = await runDaily4PMBackup({
    tradingDate: marketTime.dateStr,
    force,
    now,
  });

  return NextResponse.json(
    {
      success: backup.status === "FINALIZED",
      ...backup,
    },
    { status: backup.status === "FINALIZED" ? 200 : 500 }
  );
}
