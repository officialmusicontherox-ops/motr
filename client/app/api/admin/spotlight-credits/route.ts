import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { prisma } from "@/lib/prisma";

/**
 * Search listener accounts and issue them Spotlights: a promo, or putting
 * right a mistake. Issuing adds to what they hold; removing takes away, never
 * below zero.
 */
export const dynamic = "force-dynamic";

const MAX_STEP = 100;

export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ rows: [] });

  const fans = await prisma.fan.findMany({
    where: {
      email: { not: null },
      OR: [
        { email: { contains: q, mode: "insensitive" } },
        { username: { contains: q, mode: "insensitive" } },
        { displayName: { contains: q, mode: "insensitive" } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: { id: true, email: true, username: true, displayName: true, spotlightCredits: true },
  });

  return NextResponse.json({
    rows: fans.map((f) => ({
      id: f.id,
      email: f.email,
      name: f.displayName ?? f.username,
      credits: f.spotlightCredits,
    })),
  });
}

export async function POST(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { fanId?: unknown; change?: unknown };
  const change = Number(body.change);
  if (typeof body.fanId !== "string" || !Number.isInteger(change) || change === 0 || Math.abs(change) > MAX_STEP) {
    return NextResponse.json({ error: `Enter a whole number from 1 to ${MAX_STEP}.` }, { status: 400 });
  }

  const fan = await prisma.fan.findUnique({ where: { id: body.fanId }, select: { spotlightCredits: true } });
  if (!fan) return NextResponse.json({ error: "That account no longer exists." }, { status: 404 });

  const next = Math.max(0, fan.spotlightCredits + change);
  const saved = await prisma.fan.update({
    where: { id: body.fanId },
    data: { spotlightCredits: next },
    select: { spotlightCredits: true },
  });
  return NextResponse.json({ credits: saved.spotlightCredits });
}
