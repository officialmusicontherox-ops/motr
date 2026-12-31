import { prisma } from "./prisma";
import { battleWeek, boostsMatchNow, matchBoosts } from "./battles";
import { holidayHidden, isHolidaySong } from "./genres";

/**
 * Battle Boost: an artist pays for one extra battle for a song they choose.
 *
 * It is an ordinary blind battle and guarantees nothing. The opponent is an
 * artist still waiting for a battle that week, or when there is none, one
 * who already has a battle, in any genre, AI only against AI. Bought Sunday
 * to Wednesday Central it is matched straight away (see matchBoosts in
 * lib/battles.ts); bought Thursday to Saturday it starts the next week. No refunds, and no limit
 * on how many an artist buys.
 */
export const BOOST_CENTS = 500;
export const BOOST_PRICE = "$5";

/** Whether a boost bought right now can be matched this week. */
export function boostLandsThisWeek(now = new Date()) {
  return boostsMatchNow(now);
}

/**
 * Whether this song can still get a boost battle. A holiday song cannot once
 * the week its battle would run in is past the season, so nobody pays for a
 * Christmas battle that lands in January.
 */
export function boostInSeason(t: { genre: string | null; title: string; albumName: string | null }, now = new Date()) {
  return !(isHolidaySong(t) && holidayHidden(boostsMatchNow(now) ? now : battleWeek(now).end));
}

/** A song an artist can boost: theirs, in rotation and in season. */
export async function boostableTrack(artistId: string, trackId: string) {
  const t = await prisma.track.findFirst({
    where: { id: trackId, artistId, status: "DISCOVERY", genre: { not: null } },
    select: { id: true, title: true, genre: true, albumName: true },
  });
  return t && boostInSeason(t) ? t : null;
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
  // Best effort. If this fails, the next Battles visit tries again.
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
  /** The battle it became, with the score. Null while it waits. */
  battle: {
    url: string;
    opponent: string;
    opponentTitle: string;
    votesFor: number;
    votesAgainst: number;
    result: "open" | "won" | "lost" | "tied" | "off";
  } | null;
};

/** Boosts still waiting, and the latest matched, for the admin. */
export async function listBoosts(): Promise<BoostRow[]> {
  const rows = await prisma.battleBoost.findMany({
    orderBy: [{ matchedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
    take: 40,
  });
  const battles = await prisma.battle.findMany({
    where: { id: { in: rows.flatMap((r) => (r.battleId ? [r.battleId] : [])) } },
  });
  const battleOf = new Map(battles.map((b) => [b.id, b]));
  const tracks = await prisma.track.findMany({
    where: { id: { in: [...rows.map((r) => r.trackId), ...battles.flatMap((b) => [b.trackAId, b.trackBId])] } },
    select: { id: true, title: true, artistName: true, appleArtistName: true },
  });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return rows.map((r) => {
    const t = byId.get(r.trackId);
    const b = r.battleId ? battleOf.get(r.battleId) : undefined;
    const left = b?.trackAId === r.trackId;
    const opp = b ? byId.get(left ? b.trackBId : b.trackAId) : undefined;
    return {
      id: r.id,
      trackId: r.trackId,
      title: t?.title ?? "(removed)",
      artistName: t ? (t.appleArtistName ?? t.artistName) : "",
      source: r.source,
      createdAt: r.createdAt.toISOString(),
      matchedAt: r.matchedAt?.toISOString() ?? null,
      battle: b
        ? {
            url: `https://app.musicontherox.com/battles?b=${b.id}`,
            opponent: opp ? (opp.appleArtistName ?? opp.artistName) : "(removed)",
            opponentTitle: opp?.title ?? "",
            votesFor: left ? b.votesA : b.votesB,
            votesAgainst: left ? b.votesB : b.votesA,
            result: b.cancelledAt
              ? "off"
              : !b.settledAt
                ? "open"
                : !b.winnerId
                  ? "tied"
                  : b.winnerId === r.trackId
                    ? "won"
                    : "lost",
          }
        : null,
    };
  });
}
