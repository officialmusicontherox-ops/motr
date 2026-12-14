import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { searchBattles } from "@/lib/adminBattleSearch";

export const dynamic = "force-dynamic";

/** Find an artist and their battle this week. */
export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ error: "Type at least two letters." }, { status: 400 });
  return NextResponse.json(await searchBattles(q));
}
