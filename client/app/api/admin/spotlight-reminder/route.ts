import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { previewSpotlightReminder, sendSpotlightReminder } from "@/lib/spotlightReminder";

/**
 * Remind listeners holding Spotlights to use them.
 *
 * GET says how many would be written to. POST sends one batch, starting
 * after the id it is given, and reports where it stopped; the button calls
 * it until done.
 */
export const dynamic = "force-dynamic";

const APP = process.env.APP_URL ?? "https://app.musicontherox.com";

export async function GET() {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await previewSpotlightReminder());
}

export async function POST(req: Request) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { after?: unknown };
  const after = typeof body.after === "string" && body.after.length <= 64 ? body.after : null;
  return NextResponse.json(await sendSpotlightReminder(APP, after));
}
