import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { holidayHidden, isHolidaySong } from "./genres";
import { battleHousekeeping, battleWeek, matchBoosts, pairThisWeek, recordResults } from "./battles";

/**
 * Admin battle lookup: find an artist by name and see their battle this
 * week, with the score, or which genre they are waiting on. Plus the two
 * things that can be done to an open battle by hand: call it off, or
 * declare a forfeit for one side.
 *
 * Artists are grouped the same way pairing groups them, by Apple artist id
 * where there is one and by name otherwise, so a result here is the same
 * "artist" the battles see.
 */

const KEY = (alias: string) =>
  Prisma.raw(`COALESCE(${alias}."appleArtistId", 'name:' || ${alias}."artistName")`);

export type SearchSide = {
  side: "A" | "B";
  artistName: string;
  title: string;
  ai: boolean;
  votes: number;
  pct: number | null;
  /** The artist that was searched for. */
  searched: boolean;
};

export type SearchResult = {
  key: string;
  name: string;
  battle: {
    id: string;
    genre: string;
    status: "open" | "forfeit" | "settled";
    winner: "A" | "B" | null;
    a: SearchSide;
    b: SearchSide;
  } | null;
  /** When not in a battle: the genre they are waiting in, and whether it is the AI group. */
  waiting: { genre: string; ai: boolean } | null;
  /** True when they have no song in rotation, so they cannot be paired at all. */
  noSongs: boolean;
};

export async function searchBattles(q: string): Promise<{ weekLabel: string; results: SearchResult[] }> {
  await battleHousekeeping();
  const week = battleWeek();
  const like = `%${q.trim()}%`;

  const artists = await prisma.$queryRaw<{ key: string; name: string }[]>(Prisma.sql`
    SELECT ${KEY("t")} AS key, MAX(COALESCE(t."appleArtistName", t."artistName")) AS name
    FROM "Track" t
    WHERE t."artistId" IS NOT NULL
      AND (t."artistName" ILIKE ${like} OR t."appleArtistName" ILIKE ${like})
    GROUP BY 1
    ORDER BY 2
    LIMIT 10
  `);

  const results: SearchResult[] = [];
  for (const a of artists) {
    const tracks = await prisma.$queryRaw<
      { id: string; status: string; genre: string | null; title: string; albumName: string | null; ai: boolean; battles: number }[]
    >(Prisma.sql`
      SELECT t."id", t."status"::text AS status, t."genre", t."title", t."albumName", COALESCE(t."aiGenerated", false) AS ai, t."battles"
      FROM "Track" t
      WHERE t."artistId" IS NOT NULL AND ${KEY("t")} = ${a.key}
    `);
    const ids = tracks.map((t) => t.id);

    // Every battle they are in this week: their own, plus any boost battles.
    const found = await prisma.battle.findMany({
      where: {
        weekStart: week.start,
        cancelledAt: null,
        OR: [{ trackAId: { in: ids } }, { trackBId: { in: ids } }],
      },
      orderBy: { createdAt: "asc" },
    });
    // Only the boosted side of a boost battle leaves them still waiting.
    const hasOwn = found.some((b) => !(b.boostTrackId && ids.includes(b.boostTrackId)));

    for (const b of found) {
      const pair = await prisma.track.findMany({
        where: { id: { in: [b.trackAId, b.trackBId] } },
        select: { id: true, title: true, artistName: true, appleArtistName: true, aiGenerated: true },
      });
      const byId = new Map(pair.map((t) => [t.id, t]));
      const total = b.votesA + b.votesB;
      const side = (s: "A" | "B"): SearchSide => {
        const id = s === "A" ? b.trackAId : b.trackBId;
        const t = byId.get(id);
        const votes = s === "A" ? b.votesA : b.votesB;
        return {
          side: s,
          artistName: t ? (t.appleArtistName ?? t.artistName) : "(removed)",
          title: t?.title ?? "",
          ai: t?.aiGenerated === true,
          votes,
          pct: total > 0 ? Math.round((votes / total) * 100) : null,
          searched: ids.includes(id),
        };
      };
      results.push({
        key: a.key,
        name: a.name,
        battle: {
          id: b.id,
          genre: `${b.genreB ? `${b.genre} vs ${b.genreB}` : b.genre}${b.boostTrackId ? " · Boost battle" : ""}`,
          status: !b.settledAt ? "open" : b.forfeitAt ? "forfeit" : "settled",
          winner: b.winnerId === b.trackAId ? "A" : b.winnerId === b.trackBId ? "B" : null,
          a: side("A"),
          b: side("B"),
        },
        waiting: null,
        noSongs: false,
      });
    }
    if (hasOwn) continue;

    // Not in a battle: the song pairing would enter for them is the one in
    // rotation with the fewest battles, so its genre is the group they wait in.
    const live = tracks.filter((t) => t.status === "DISCOVERY" && t.genre && !(holidayHidden() && isHolidaySong(t)));
    live.sort((x, y) => x.battles - y.battles);
    const pick = live[0];
    results.push({
      key: a.key,
      name: a.name,
      battle: null,
      waiting: pick ? { genre: pick.genre!, ai: pick.ai } : null,
      noSongs: !pick,
    });
  }

  return { weekLabel: week.label, results };
}

/**
 * Call an open battle off. It counts for nobody, and both songs go back
 * into pairing straight away, so each can find a new opponent this week.
 * Their new battle-link emails go out on the next Battles visit, the same
 * way every pairing is announced.
 */
export async function cancelBattle(id: string): Promise<{ ok: boolean; error?: string; repaired?: number }> {
  const r = await prisma.battle.updateMany({
    where: { id, settledAt: null, cancelledAt: null },
    data: { cancelledAt: new Date(), settledAt: new Date() },
  });
  if (r.count === 0) return { ok: false, error: "That battle is already decided or called off." };
  // A boost battle called off by hand puts its boost back in the queue, so
  // the artist still gets the battle they paid for.
  await prisma.battleBoost.updateMany({ where: { battleId: id }, data: { battleId: null, matchedAt: null } });
  const repaired = await pairThisWeek();
  await matchBoosts();
  return { ok: true, repaired };
}

/**
 * Declare one side the loser by forfeit. The other side wins there and
 * then, it goes on both records the same way a pulled-song forfeit does,
 * and the result emails go out on the next Battles visit.
 */
export async function forfeitBattle(
  id: string,
  winner: "A" | "B"
): Promise<{ ok: boolean; error?: string }> {
  const b = await prisma.battle.findUnique({ where: { id } });
  if (!b || b.settledAt || b.cancelledAt) return { ok: false, error: "That battle is already decided or called off." };
  const winnerId = winner === "A" ? b.trackAId : b.trackBId;
  const r = await prisma.battle.updateMany({
    where: { id, settledAt: null, cancelledAt: null },
    data: { settledAt: new Date(), forfeitAt: new Date(), winnerId },
  });
  if (r.count === 0) return { ok: false, error: "That battle is already decided or called off." };
  // Counted as fought, as every forfeit is, so the win is on the record.
  await recordResults([{ trackAId: b.trackAId, trackBId: b.trackBId, winnerId, votes: 1 }]);
  return { ok: true };
}
