import { NextRequest, NextResponse } from "next/server";
import { cronSecretOk } from "@/lib/cronAuth";
import { sendSharePageEmails } from "@/lib/artistSharePage";
import { sendCompanyRoundups, sendCompanyWelcomes } from "@/lib/companyEmails";
import { finishWinnerAnnounce } from "@/lib/winnerAnnounce";
import { recapDue, sendWeeklyRecaps } from "@/lib/weeklyRecap";
import { APP_URL } from "@/lib/appUrl";

/**
 * Tells an artist about their share page once their music is in the feed.
 *
 * This used to be a button somebody had to remember to press, which is why
 * the dashboard kept reporting a pile of artists who had never been told. It
 * is the same shape as every other artist email now: it happens on its own,
 * after a quiet period so one sitting produces one email.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  }
  if (!cronSecretOk(req.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Anything held back a day by the one-email rule goes before the rest: a
  // winner's announcement, then on Monday whatever is left of Sunday's recaps.
  const winners = await finishWinnerAnnounce(APP_URL).catch((e) => ({ error: String(e) }));
  if (recapDue().due && new Date().getUTCDay() === 1) {
    const recaps = await sendWeeklyRecaps(APP_URL).catch((e) => ({ error: String(e) }));
    const roundups = await sendCompanyRoundups({ appUrl: APP_URL }).catch((e) => ({ error: String(e) }));
    // One of these a request; the next hour does the rest.
    if ("sent" in recaps && "sent" in roundups && recaps.sent + roundups.sent > 0) {
      return NextResponse.json({ ok: true, winners, recaps, roundups });
    }
  }

  // Capped per run so a backlog goes out over a few hours rather than as one
  // burst, which is what a sending domain's reputation prefers.
  const result = await sendSharePageEmails({ limit: 15 });
  // PR companies, labels and managers get one welcome for all their artists
  // instead, once an hour has passed with nothing new arriving.
  const companies = await sendCompanyWelcomes({ limit: 5 }).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ ok: true, ...result, companies, winners });
}
