import { NextResponse } from "next/server";
import { requireScout } from "@/lib/scoutAuth";
import { scoutBattleStats } from "@/lib/scoutBattles";

export const dynamic = "force-dynamic";

/** Battle results for signed-in scouts. */
export async function GET() {
  const auth = await requireScout();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json(await scoutBattleStats());
}
