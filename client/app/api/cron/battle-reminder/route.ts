import { NextRequest, NextResponse } from "next/server";
import { cronSecretOk } from "@/lib/cronAuth";
import { sendBattleReminders } from "@/lib/battleReminder";
import { APP_URL } from "@/lib/appUrl";

/** Wednesdays: remind artists in an open battle, with their link again. */
export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  }
  if (!cronSecretOk(req.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await sendBattleReminders(APP_URL)) });
}
