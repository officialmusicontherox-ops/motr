import { NextRequest, NextResponse } from "next/server";
import { cronSecretOk } from "@/lib/cronAuth";
import { sendWeeklyRecaps } from "@/lib/weeklyRecap";
import { sendCompanyRoundups } from "@/lib/companyEmails";

/**
 * The Sunday recap.
 *
 * Called hourly on Sundays rather than once at a fixed UTC time: the send is
 * meant to land at 10am Central, and a fixed UTC hour drifts by one when the
 * clocks change. The library decides whether this is the hour, and the record
 * of who has had which week means an extra call can never send twice.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (!cronSecretOk(req.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const appUrl = process.env.APP_URL ?? `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  const force = req.nextUrl.searchParams.get("force") === "1";
  const result = await sendWeeklyRecaps(appUrl, { force });
  // The company roundups go out in the same Sunday window, after the artist
  // recaps. A run that used its time on recaps leaves them to the next hour,
  // since the two together would not fit inside one request.
  const recapsLeft = result.eligible > result.sent + result.failed;
  const companies = recapsLeft
    ? { skipped: "artist recaps still going out" }
    : await sendCompanyRoundups({ force, appUrl }).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ ok: true, ...result, companies });
}
