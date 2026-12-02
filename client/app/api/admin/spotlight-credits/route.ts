import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { prisma } from "@/lib/prisma";
import { isEmailAddress } from "@/lib/emailAddress";

/**
 * Look up anyone's Spotlight balance and change it by hand: a promo, or
 * putting right a mistake.
 *
 * Spotlights belong to listener accounts. An artist holds them through the
 * listener account on their artist email, and most artists have never made
 * one, so for them the row comes back with no account and saving creates it
 * on that address. When they later sign in with Google or an email link,
 * sign-in finds that account by address and the Spotlights are waiting.
 */
export const dynamic = "force-dynamic";

const MAX_CREDITS = 999;

type Row = {
  key: string;
  fanId: string | null;
  email: string;
  username: string | null;
  artists: string[];
  credits: number;
};

export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ rows: [] });

  const [artists, fans] = await Promise.all([
    prisma.artist.findMany({
      where: {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { name: true, email: true },
      take: 25,
    }),
    prisma.fan.findMany({
      where: {
        email: { not: null },
        OR: [
          { email: { contains: q, mode: "insensitive" } },
          { username: { contains: q, mode: "insensitive" } },
          { displayName: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, email: true, username: true, spotlightCredits: true },
      take: 25,
    }),
  ]);

  // Every address involved, so an artist and their listener account become
  // one row, and an artist with no listener account still gets one.
  const emails = [
    ...new Set([...artists.map((a) => a.email), ...fans.map((f) => f.email ?? "")].map((e) => e.trim().toLowerCase())),
  ].filter(Boolean);

  const [allFans, allArtists] = await Promise.all([
    prisma.fan.findMany({
      where: { OR: emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } })) },
      select: { id: true, email: true, username: true, spotlightCredits: true },
    }),
    prisma.artist.findMany({
      where: { OR: emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } })) },
      select: { name: true, email: true },
    }),
  ]);

  const rows: Row[] = emails.slice(0, 30).map((email) => {
    const fan = allFans.find((f) => (f.email ?? "").toLowerCase() === email) ?? null;
    return {
      key: email,
      fanId: fan?.id ?? null,
      email,
      username: fan?.username ?? null,
      artists: [...new Set(allArtists.filter((a) => a.email.toLowerCase() === email).map((a) => a.name))],
      credits: fan?.spotlightCredits ?? 0,
    };
  });

  return NextResponse.json({ rows });
}

/** Set a balance. With no account yet, only an artist's address may have one made for it. */
export async function POST(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { fanId?: unknown; email?: unknown; credits?: unknown };
  const credits = Number(body.credits);
  if (!Number.isInteger(credits) || credits < 0 || credits > MAX_CREDITS) {
    return NextResponse.json({ error: `Enter a whole number from 0 to ${MAX_CREDITS}.` }, { status: 400 });
  }

  if (typeof body.fanId === "string" && body.fanId) {
    const fan = await prisma.fan
      .update({ where: { id: body.fanId }, data: { spotlightCredits: credits }, select: { id: true, spotlightCredits: true } })
      .catch(() => null);
    if (!fan) return NextResponse.json({ error: "That account no longer exists." }, { status: 404 });
    return NextResponse.json({ fanId: fan.id, credits: fan.spotlightCredits });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isEmailAddress(email)) return NextResponse.json({ error: "No address to attach them to." }, { status: 400 });
  const artist = await prisma.artist.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { name: true },
  });
  if (!artist) return NextResponse.json({ error: "Only an artist's address can have an account made for it." }, { status: 400 });

  // Raced against a sign-in landing at the same moment: if the account
  // appeared meanwhile, set the balance on that one instead.
  const existing = await prisma.fan.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  const fan = existing
    ? await prisma.fan.update({ where: { id: existing.id }, data: { spotlightCredits: credits }, select: { id: true, spotlightCredits: true } })
    : await prisma.fan.create({
        data: {
          email,
          spotlightCredits: credits,
          username: `${artist.name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) || "listener"}${Math.random().toString(36).slice(2, 6)}`,
        },
        select: { id: true, spotlightCredits: true },
      });
  return NextResponse.json({ fanId: fan.id, credits: fan.spotlightCredits });
}
