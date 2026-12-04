import { NextRequest, NextResponse } from "next/server";
import { consumeArtistToken } from "@/lib/artistLoginLink";
import { createArtistSession } from "@/lib/artistAuth";
import { prisma } from "@/lib/prisma";
import { signInFan } from "@/lib/fanSignIn";
import { fanSessionCookie, getFanSession } from "@/lib/fanAuth";

/**
 * Spends a sign-in link and starts the session. POST, so mail scanners can't burn it.
 *
 * The link proves the artist owns their address, so it signs them in as a
 * listener too: their listener account on that address is found or made,
 * and they can start swiping without a second sign-in. Never done at
 * submission, where the address has not been proven: anyone can type
 * anyone's email into the submit form.
 */
export async function POST(req: NextRequest) {
  const { token } = await req.json().catch(() => ({}));

  const artistId = await consumeArtistToken(typeof token === "string" ? token : "");
  if (!artistId) {
    return NextResponse.json(
      { error: "That link has expired or was already used. Ask for a new one." },
      { status: 400 }
    );
  }

  await createArtistSession(artistId);
  const res = NextResponse.json({ ok: true });

  const artist = await prisma.artist.findUnique({ where: { id: artistId }, select: { email: true, name: true } });
  if (artist?.email) {
    const fan = await signInFan(artist.email.trim().toLowerCase(), artist.name, (await getFanSession()) ?? undefined).catch(
      () => null
    );
    if (fan) {
      const session = fanSessionCookie(fan.id);
      res.cookies.set(session.name, session.value, session.options);
    }
  }
  return res;
}
