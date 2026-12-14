import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { cancelBattle, forfeitBattle } from "@/lib/adminBattleSearch";

/** Cancel an open battle, or declare a forfeit with a named winner. */
export async function POST(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { battleId, action, winner } = await req.json().catch(() => ({}));
  if (typeof battleId !== "string" || !battleId) {
    return NextResponse.json({ error: "battleId is required" }, { status: 400 });
  }
  if (action === "cancel") {
    const r = await cancelBattle(battleId);
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  if (action === "forfeit" && (winner === "A" || winner === "B")) {
    const r = await forfeitBattle(battleId, winner);
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
