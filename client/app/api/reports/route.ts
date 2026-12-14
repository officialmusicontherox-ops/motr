import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getFanSession } from "@/lib/fanAuth";
import { openBattleTicket } from "@/lib/battles";

const REASONS = new Set(["ai", "genre", "playback", "other"]);

/**
 * A listener reports a song on Discover or a battle on Battles.
 *
 * The reporter is whoever holds the session. Nothing happens to the song or
 * the battle: the report waits in the admin list for a person to decide.
 * A second report from the same listener on the same thing is accepted and
 * ignored, so the button can't be used to pile up numbers.
 */
export async function POST(req: NextRequest) {
  const fanId = await getFanSession();
  if (!fanId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const { source, trackId, ticket, battleId: givenBattle, reason } = body;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) || null : null;

  if (!REASONS.has(reason)) return NextResponse.json({ error: "Pick a reason" }, { status: 400 });

  let data: Prisma.ListenerReportUncheckedCreateInput;
  if (source === "discover") {
    if (typeof trackId !== "string") return NextResponse.json({ error: "trackId is required" }, { status: 400 });
    const t = await prisma.track.findUnique({ where: { id: trackId }, select: { id: true } });
    if (!t) return NextResponse.json({ error: "Song not found" }, { status: 404 });
    data = { fanId, source, trackId, reason, note };
  } else if (source === "battles") {
    // Before the vote the screen only holds a sealed ticket; after it, the id.
    const id =
      typeof givenBattle === "string" ? givenBattle : typeof ticket === "string" ? openBattleTicket(ticket) : null;
    const b = id ? await prisma.battle.findUnique({ where: { id }, select: { id: true } }) : null;
    if (!b) return NextResponse.json({ error: "Battle not found" }, { status: 404 });
    data = { fanId, source, battleId: b.id, reason, note };
  } else {
    return NextResponse.json({ error: "Unknown source" }, { status: 400 });
  }

  try {
    await prisma.listenerReport.create({ data });
  } catch (e) {
    // Already reported by this listener: fine, nothing to add.
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
  return NextResponse.json({ ok: true });
}
