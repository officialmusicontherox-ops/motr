import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireArtist } from "@/lib/artistAuth";
import { artistTotalsSql, leadersBetween, splitsAiChart, SONGS_PER_ARTIST } from "@/lib/scoutData";
import { weekOf } from "@/lib/weekWindow";
import { battleWeek } from "@/lib/battles";
import { boostInSeason, boostLandsThisWeek } from "@/lib/battleBoost";
import { holidayHidden, isHolidaySong } from "@/lib/genres";
import { stripe } from "@/lib/stripe";
import { isCompanyEmail } from "@/lib/companyAccounts";

/**
 * Everything an artist's own page shows.
 *
 * The artist id comes from the signed cookie, never from the request, so
 * there is no parameter anyone could change to read somebody else's numbers.
 *
 * Their songs and which of them count toward this week's charts; their place
 * on Top Artists and on AI Artists if they have one; this week's battle and
 * their Battle Wins.
 *
 * No save, listen or link-open counts: their standing goes out as
 * percentages only (top N% of their chart, save rate, share of the battle
 * vote). The one other figure is their battle opponent's score, which a
 * battle needs to mean anything.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireArtist();
  if (!session.ok) {
    return NextResponse.json({ error: session.error }, { status: session.status });
  }

  const tracks = await prisma.track.findMany({
    where: { artistId: session.artistId, status: { not: "REJECTED" } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      artistName: true,
      appleArtistName: true,
      status: true,
      aiGenerated: true,
      genre: true,
      albumName: true,
      battleWins: true,
      createdAt: true,
    },
  });
  const ids = tracks.map((t) => t.id);
  const week = weekOf();
  const bWeek = battleWeek();

  // Spotlights listeners have put them in. Whether one is up now, whether
  // another is waiting, and how many in all. Never who bought them, and
  // never how long is left.
  const now = new Date();
  const [spotlightLive, spotlightQueued, spotlightTotal] = await Promise.all([
    prisma.spotlight.count({ where: { artistId: session.artistId, startsAt: { lte: now }, endsAt: { gt: now } } }),
    prisma.spotlight.count({ where: { artistId: session.artistId, startsAt: null } }),
    prisma.spotlight.count({ where: { artistId: session.artistId } }),
  ]);

  const pendingChanges = ids.length
    ? await prisma.trackChangeRequest.findMany({ where: { trackId: { in: ids }, status: "PENDING" } })
    : [];
  const pendingBy = new Map(pendingChanges.map((p) => [p.trackId, p]));

  const [allSwipes, thisWeek, leaders, battles] = await Promise.all([
    // Every verdict on their songs this week, saves and passes, for the
    // save rate. A percentage only: no count leaves the server.
    ids.length
      ? prisma.fanSwipe.groupBy({
          by: ["direction"],
          where: { trackId: { in: ids }, createdAt: { gte: week.start, lt: week.end } },
          _count: true,
        })
      : [],
    // This week's weighted saves per song, to show which two are counting.
    ids.length
      ? prisma.fanSwipe.groupBy({
          by: ["trackId"],
          where: { trackId: { in: ids }, direction: "RIGHT", createdAt: { gte: week.start, lt: week.end } },
          _sum: { weight: true },
        })
      : [],
    leadersBetween(week.start, week.end),
    ids.length
      ? prisma.battle.findMany({
          where: {
            weekStart: bWeek.start,
            cancelledAt: null,
            OR: [{ trackAId: { in: ids } }, { trackBId: { in: ids } }],
          },
          select: {
            id: true,
            trackAId: true,
            trackBId: true,
            votesA: true,
            votesB: true,
            settledAt: true,
            winnerId: true,
            boostTrackId: true,
          },
        })
      : [],
  ]);

  const weekScore = new Map(thisWeek.map((r) => [r.trackId, r._sum.weight ?? 0]));

  // Their best two this week on each kind, by the same weighted count the
  // chart uses. They appear on one chart only: whichever kind adds up to
  // more this week, ties going to Top Artists, and only that chart's two
  // songs are counting. With no saves yet, the chart their songs mostly sit
  // on, so the page has something to say on a Sunday.
  const isAi = new Map(tracks.map((t) => [t.id, t.aiGenerated === true]));
  const bestTwo = (ai: boolean) =>
    [...weekScore.entries()]
      .filter(([id, s]) => s > 0 && isAi.get(id) === ai)
      .sort((a, b) => b[1] - a[1])
      .slice(0, SONGS_PER_ARTIST);
  const sum = (xs: [string, number][]) => xs.reduce((n, [, v]) => n + v, 0);
  const reg = bestTwo(false);
  const ai = bestTwo(true);
  const anySaves = reg.length + ai.length > 0;
  const aiSongs = tracks.filter((t) => t.aiGenerated === true).length;
  const chart: "regular" | "ai" = anySaves
    ? sum(ai) > sum(reg)
      ? "ai"
      : "regular"
    : aiSongs > tracks.length - aiSongs
      ? "ai"
      : "regular";
  const counting = new Set((chart === "ai" ? ai : reg).map(([id]) => id));

  // Where they stand on their chart as a percentage: everyone with a
  // verdict on that chart this week, in chart order. "Top 15%" means 15% of
  // those artists are at or above them.
  const everyone = await prisma.$queryRaw<{ artistId: string | null }[]>(
    artistTotalsSql({
      since: week.start,
      until: week.end,
      limit: 100000,
      kind: splitsAiChart(week.end) ? chart : undefined,
    })
  );
  const rank = everyone.findIndex((r) => r.artistId === session.artistId) + 1;
  const percentile = rank > 0 ? Math.max(1, Math.ceil((rank / everyone.length) * 100)) : null;
  const saves = allSwipes.find((r) => r.direction === "RIGHT")?._count ?? 0;
  const verdicts = allSwipes.reduce((n, r) => n + r._count, 0);
  const saveRate = verdicts > 0 ? Math.round((saves / verdicts) * 100) : null;

  const placeOn = (list: { artistId: string }[]) => {
    const i = list.findIndex((a) => a.artistId === session.artistId);
    return i >= 0 ? i + 1 : null;
  };
  const titleOf = new Map(tracks.map((t) => [t.id, t.title]));

  // Boosts they bought (or were given) that have not found an opponent yet.
  const pendingBoosts = await prisma.battleBoost.findMany({
    where: { artistId: session.artistId, matchedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, trackId: true },
  });

  // A label or PR company: its page is a roster, grouped by artist.
  const company = await isCompanyEmail(session.email);
  const artistOf = new Map(tracks.map((t) => [t.id, t.appleArtistName ?? t.artistName]));

  return NextResponse.json({
    name: session.name,
    company,
    email: session.email,
    week: week.label,
    // Their place on each chart this week, or null where they are not in
    // its top ten.
    // The one chart they are on this week, and their place on it, or null
    // if they are not in its top ten.
    chart,
    chartPlace: placeOn(chart === "ai" ? leaders.aiArtists : leaders.artists),
    // Top N% of their chart this week, and the share of verdicts on their
    // songs that were saves. Null until listeners have heard them this week.
    percentile,
    saveRate,
    battleWins: tracks.reduce((n, t) => n + t.battleWins, 0),
    spotlight: { live: spotlightLive > 0, queued: spotlightQueued > 0, total: spotlightTotal },
    battles: battles.map((b) => {
      const mine = ids.includes(b.trackAId) ? b.trackAId : b.trackBId;
      return {
        url: `https://app.musicontherox.com/battles?b=${b.id}&s=${mine === b.trackAId ? "A" : "B"}`,
        title: titleOf.get(mine) ?? "",
        artist: artistOf.get(mine) ?? "",
        closes: bWeek.label.split(" - ")[1],
        // The running score, their song first. Live: each vote adds to it
        // the moment it is cast. Skips count for nobody and are not shown.
        votesMine: mine === b.trackAId ? b.votesA : b.votesB,
        votesTheirs: mine === b.trackAId ? b.votesB : b.votesA,
        // Their extra battle from a Battle Boost, rather than their week's one.
        boost: b.boostTrackId === mine,
        // Only once decided early by a forfeit; otherwise voting is open.
        result: b.settledAt ? (b.winnerId === mine ? "won" : b.winnerId ? "lost" : "tie") : null,
      };
    }),
    boost: {
      // Off until Stripe is configured on this deploy.
      open: !!stripe,
      thisWeek: boostLandsThisWeek(),
      pending: pendingBoosts.map((p) => ({ id: p.id, title: titleOf.get(p.trackId) ?? "" })),
    },
    tracks: tracks.map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.appleArtistName ?? t.artistName,
      status: t.status,
      counting: counting.has(t.id),
      ai: t.aiGenerated === true,
      genre: t.genre,
      // Holiday music after the holidays: kept, just not being played.
      outOfSeason: holidayHidden() && isHolidaySong(t),
      boostable: boostInSeason(t),
      aiGenerated: t.aiGenerated,
      // A change they asked for that is waiting on the admin.
      pending: pendingBy.has(t.id)
        ? { genre: pendingBy.get(t.id)!.genre, aiGenerated: pendingBy.get(t.id)!.aiGenerated }
        : null,
      addedAt: t.createdAt.toISOString(),
    })),
  });
}
