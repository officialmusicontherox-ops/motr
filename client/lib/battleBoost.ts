import { prisma } from "./prisma";
import { boostsMatchNow, matchBoosts } from "./battles";

/**
 * Battle Boost: an artist pays for one extra battle for a song they choose.
 *
 * It is an ordinary blind battle and guarantees nothing. The opponent is an
 * artist who was still waiting for a battle that week, in any genre, AI
 * only against AI, so nobody is put in a second battle they did not ask
 * for. Matching happens Sunday to Wednesday Central (see matchBoosts in
 * lib/battles.ts); bought Thursday to Saturday, or not matched by
 * Wednesday, a boost rolls on to the next week. No refunds, and no limit
 * on how many an artist buys.
 */
export const BOOST_CENTS = 500;
export const BOOST_PRICE = "$5";

/** Whether a boost bought right now can be matched this week. */
export function boostLandsThisWeek(now = new Date()) {
  return boostsMatchNow(now);
}

/** A song an artist can boost: theirs, and in rotation. */
export async function boostableTrack(artistId: string, trackId: string) {
  return prisma.track.findFirst({
    where: { id: trackId, artistId, status: "DISCOVERY", genre: { not: null } },
    select: { id: true, title: true },
  });
}

/** Record a boost, then try to match it straight away. */
export async function addBoost(data: {
  trackId: string;
  artistId: string;
  source: "paid" | "admin";
  sessionId?: string;
  cents?: number;
}) {
  const boost = await prisma.battleBoost.create({
    data: {
      trackId: data.trackId,
      artistId: data.artistId,
      source: data.source,
      sessionId: data.sessionId ?? null,
      cents: data.cents ?? 0,
    },
  });
  // Best effort. If nobody is waiting yet, the next Battles visit tries again.
  await matchBoosts().catch(() => 0);
  return boost;
}

export type BoostRow = {
  id: string;
  trackId: string;
  title: string;
  artistName: string;
  source: string;
  createdAt: string;
  matchedAt: string | null;
  battleId: string | null;
};

/** Boosts still waiting, and the latest matched, for the admin. */
export async function listBoosts(): Promise<BoostRow[]> {
  const rows = await prisma.battleBoost.findMany({
    orderBy: [{ matchedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
    take: 40,
  });
  const tracks = await prisma.track.findMany({
    where: { id: { in: rows.map((r) => r.trackId) } },
    select: { id: true, title: true, artistName: true, appleArtistName: true },
  });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return rows.map((r) => {
    const t = byId.get(r.trackId);
    return {
      id: r.id,
      trackId: r.trackId,
      title: t?.title ?? "(removed)",
      artistName: t ? (t.appleArtistName ?? t.artistName) : "",
      source: r.source,
      createdAt: r.createdAt.toISOString(),
      matchedAt: r.matchedAt?.toISOString() ?? null,
      battleId: r.battleId,
    };
  });
}
