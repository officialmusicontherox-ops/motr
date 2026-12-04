import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { prisma } from "@/lib/prisma";
import { isEmailAddress } from "@/lib/emailAddress";
import { sendSubmissionConfirmation } from "@/lib/submissionConfirm";

/**
 * Find an artist and correct their email address, for a typo on the submit
 * form or an artist who moved inboxes. Saving clears the old address's
 * bounce records, and can resend the "your song is live" email (with their
 * share card and sign-in link) to the corrected address.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ rows: [] });

  const artists = await prisma.artist.findMany({
    where: {
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
      ],
    },
    orderBy: { name: "asc" },
    take: 25,
    select: { id: true, name: true, email: true, emailOptOut: true, _count: { select: { tracks: true } } },
  });

  const problems = await prisma.emailProblem.findMany({
    where: { email: { in: artists.map((a) => a.email.toLowerCase()) } },
    select: { email: true },
  });
  const bounced = new Set(problems.map((p) => p.email));

  return NextResponse.json({
    rows: artists.map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      optedOut: a.emailOptOut,
      songs: a._count.tracks,
      bounced: bounced.has(a.email.toLowerCase()),
    })),
  });
}

export async function POST(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { artistId?: unknown; email?: unknown; resend?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (typeof body.artistId !== "string") return NextResponse.json({ error: "No artist given." }, { status: 400 });
  if (!isEmailAddress(email)) return NextResponse.json({ error: "That isn't a valid email address." }, { status: 400 });

  const artist = await prisma.artist.findUnique({ where: { id: body.artistId }, select: { id: true, email: true } });
  if (!artist) return NextResponse.json({ error: "That artist no longer exists." }, { status: 404 });
  if (artist.email.toLowerCase() === email) return NextResponse.json({ error: "That's already their address." }, { status: 400 });

  const taken = await prisma.artist.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, NOT: { id: artist.id } },
    select: { name: true },
  });
  if (taken) return NextResponse.json({ error: `${taken.name} already uses that address.` }, { status: 409 });

  const old = artist.email.toLowerCase();
  await prisma.artist.update({ where: { id: artist.id }, data: { email } });
  // The old address's bounces no longer describe this artist.
  await prisma.emailProblem.deleteMany({ where: { email: old } });

  let resent = false;
  if (body.resend === true) {
    const tracks = await prisma.track.findMany({
      where: { artistId: artist.id, status: { not: "REJECTED" } },
      select: { id: true, title: true, artistName: true, artworkUrl: true },
    });
    const r = await sendSubmissionConfirmation(email, tracks).catch(() => ({ ok: false as const }));
    resent = r.ok;
  }

  return NextResponse.json({ email, resent });
}
