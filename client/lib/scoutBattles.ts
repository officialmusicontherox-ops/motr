import { prisma } from "./prisma";
import { battleHousekeeping, battleLeadersBetween, battleTotals, battleWeek } from "./battles";

/**
 * The battle record for the A&R portal: the same figures the admin Battles
 * tab shows, less what only the operator needs. No account emails, no
 * waiting list, no shared-link or skip counts, and each battle's result as a
 * percentage split rather than raw votes.
 */
export async function scoutBattleStats() {
  await battleHousekeeping();
  const week = battleWeek();

  const [battles, votes, voters, closed, leaders, totals] = await Promise.all([
    prisma.battle.findMany({ where: { weekStart: week.start, cancelledAt: null }, orderBy: { createdAt: "asc" } }),
    prisma.battleVote.count({ where: { pick: { not: "SKIP" } } }),
    prisma.battleVote.groupBy({ by: ["fanId"], where: { pick: { not: "SKIP" } } }).then((r) => r.length),
    prisma.battle.count({ where: { settledAt: { not: null }, cancelledAt: null } }),
    battleLeadersBetween(week.start, week.end, 25),
    battleTotals(300),
  ]);

  const ids = [...new Set(battles.flatMap((b) => [b.trackAId, b.trackBId]))];
  const tracks = await prisma.track.findMany({
    where: { id: { in: ids } },
    select: { id: true, title: true, artistName: true },
  });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const side = (id: string) => {
    const t = byId.get(id);
    return t ? { artist: t.artistName, title: t.title } : { artist: "(removed)", title: "" };
  };

  const rows = battles.map((b) => {
    const total = b.votesA + b.votesB;
    return {
      id: b.id,
      genre: b.genre,
      a: side(b.trackAId),
      b: side(b.trackBId),
      // Null until someone has voted.
      pctA: total ? Math.round((b.votesA / total) * 100) : null,
      total,
    };
  });
  // Most-contested first, without sending the counts themselves.
  rows.sort((x, y) => y.total - x.total);

  return {
    weekLabel: week.label,
    counts: { votes, voters, open: battles.length, closed },
    thisWeek: rows.map((r) => ({ id: r.id, genre: r.genre, a: r.a, b: r.b, pctA: r.pctA })),
    leaders: leaders.map((l) => ({ key: l.key, name: l.name })),
    totals: totals.map((t) => ({ key: t.key, name: t.name, wins: t.wins, battles: t.battles })),
  };
}

export type ScoutBattleStats = Awaited<ReturnType<typeof scoutBattleStats>>;
