import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { clearReports, openReports } from "@/lib/listenerReports";

export const dynamic = "force-dynamic";

/** Open listener reports, split into Discover and Battles. */
export async function GET() {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await openReports());
}

/** Clear the reports on one song or battle once it has been dealt with. */
export async function DELETE(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { source, id } = await req.json().catch(() => ({}));
  if ((source !== "discover" && source !== "battles") || typeof id !== "string") {
    return NextResponse.json({ error: "source and id are required" }, { status: 400 });
  }
  return NextResponse.json({ ok: true, cleared: await clearReports(source, id) });
}
