import { NextRequest, NextResponse } from "next/server";
import { cronSecretOk } from "@/lib/cronAuth";
import { sendDailySubmissions } from "@/lib/dailySubmissions";
import { pruneEmailDays } from "@/lib/emailDay";

/** Once a day: yesterday's submissions in one email to the operator. */
export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  }
  if (!cronSecretOk(req.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await pruneEmailDays().catch(() => {});
  return NextResponse.json({ ok: true, ...(await sendDailySubmissions()) });
}
