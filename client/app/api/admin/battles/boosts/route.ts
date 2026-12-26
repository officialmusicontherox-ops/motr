import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/adminAuth";
import { addBoost, boostInSeason, listBoosts } from "@/lib/battleBoost";

export const dynamic = "force-dynamic";

/**
 * Admin Battle Boosts. GET lists boosts, or with ?q= finds songs to boost.
 * POST gives a song a boost for free. DELETE takes back one not yet matched.
 */
export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = req.nextUrl.searchParams.get("q")?.trim();
  if (q) {
    const songs = await prisma.track.findMany({
      where: {
        status: "DISCOVERY",
        artistId: { not: null },
        genre: { not: null },
        OR: [
          { artistName: { contains: q, mode: "insensitive" } },
          { appleArtistName: { contains: q, mode: "insensitive" } },
          { title: { contains: q, mode: "insensitive" } },
        ],
      },
      orderBy: { artistName: "asc" },
      take: 25,
      select: { id: true, title: true, artistName: true, appleArtistName: true, genre: true, albumName: true, aiGenerated: true },
    });
    return NextResponse.json({
      songs: songs.filter((s) => boostInSeason(s)).map((s) => ({
        id: s.id,
        title: s.title,
        artistName: s.appleArtistName ?? s.artistName,
        genre: s.genre,
        ai: s.aiGenerated === true,
      })),
    });
  }
  return NextResponse.json({ boosts: await listBoosts() });
}

export async function POST(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { trackId } = await req.json().catch(() => ({}));
  if (typeof trackId !== "string") return NextResponse.json({ error: "trackId is required" }, { status: 400 });
  const track = await prisma.track.findFirst({
    where: { id: trackId, status: "DISCOVERY", artistId: { not: null }, genre: { not: null } },
    select: { id: true, artistId: true, genre: true, title: true, albumName: true },
  });
  if (!track?.artistId || !boostInSeason(track)) return NextResponse.json({ error: "That song can't be boosted" }, { status: 400 });
  const boost = await addBoost({ trackId: track.id, artistId: track.artistId, source: "admin" });
  return NextResponse.json({ ok: true, matched: !!(await prisma.battleBoost.findUnique({ where: { id: boost.id } }))?.matchedAt });
}

export async function DELETE(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await req.json().catch(() => ({}));
  if (typeof id !== "string") return NextResponse.json({ error: "id is required" }, { status: 400 });
  const r = await prisma.battleBoost.deleteMany({ where: { id, matchedAt: null } });
  return NextResponse.json({ ok: r.count > 0 }, { status: r.count > 0 ? 200 : 409 });
}
