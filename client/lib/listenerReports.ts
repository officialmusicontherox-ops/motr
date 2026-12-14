import { prisma } from "./prisma";

export const REASON_LABEL: Record<string, string> = {
  ai: "Sounds AI but isn't marked",
  genre: "Wrong genre",
  playback: "Won't play or wrong song",
  other: "Something else",
};

type Group = {
  /** The song id (Discover) or battle id (Battles). */
  id: string;
  count: number;
  reasons: { reason: string; label: string; count: number }[];
  notes: string[];
  latest: string;
};

export type DiscoverReport = Group & { title: string; artistName: string; ai: boolean; genre: string | null };
export type BattleReport = Group & {
  genre: string;
  a: { title: string; artistName: string; ai: boolean };
  b: { title: string; artistName: string; ai: boolean };
  open: boolean;
};

function group<T extends { reason: string; note: string | null; createdAt: Date }>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m.entries()].map(([id, rs]) => {
    const byReason = new Map<string, number>();
    for (const r of rs) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
    return {
      id,
      count: rs.length,
      reasons: [...byReason.entries()]
        .sort((x, y) => y[1] - x[1])
        .map(([reason, count]) => ({ reason, label: REASON_LABEL[reason] ?? reason, count })),
      notes: rs.map((r) => r.note).filter((n): n is string => !!n),
      latest: rs.reduce((d, r) => (r.createdAt > d ? r.createdAt : d), rs[0].createdAt).toISOString(),
    };
  });
}

/** Open reports, split by where they came from, most reported first. */
export async function openReports(): Promise<{ discover: DiscoverReport[]; battles: BattleReport[] }> {
  const rows = await prisma.listenerReport.findMany({ where: { resolvedAt: null } });

  const d = group(rows.filter((r) => r.source === "discover" && r.trackId), (r) => r.trackId!);
  const tracks = await prisma.track.findMany({
    where: { id: { in: d.map((g) => g.id) } },
    select: { id: true, title: true, artistName: true, aiGenerated: true, genre: true },
  });
  const tById = new Map(tracks.map((t) => [t.id, t]));
  const discover = d
    .map((g) => {
      const t = tById.get(g.id);
      return { ...g, title: t?.title ?? "(removed)", artistName: t?.artistName ?? "", ai: t?.aiGenerated === true, genre: t?.genre ?? null };
    })
    .sort((x, y) => y.count - x.count || y.latest.localeCompare(x.latest));

  const bg = group(rows.filter((r) => r.source === "battles" && r.battleId), (r) => r.battleId!);
  const battles = await prisma.battle.findMany({ where: { id: { in: bg.map((g) => g.id) } } });
  const bById = new Map(battles.map((b) => [b.id, b]));
  const sideIds = battles.flatMap((b) => [b.trackAId, b.trackBId]);
  const sideTracks = await prisma.track.findMany({
    where: { id: { in: sideIds } },
    select: { id: true, title: true, artistName: true, aiGenerated: true },
  });
  const sById = new Map(sideTracks.map((t) => [t.id, t]));
  const side = (id: string | undefined) => {
    const t = id ? sById.get(id) : undefined;
    return { title: t?.title ?? "(removed)", artistName: t?.artistName ?? "", ai: t?.aiGenerated === true };
  };
  const battleReports = bg
    .map((g) => {
      const b = bById.get(g.id);
      return { ...g, genre: b?.genre ?? "", a: side(b?.trackAId), b: side(b?.trackBId), open: !!b && !b.settledAt && !b.cancelledAt };
    })
    .sort((x, y) => y.count - x.count || y.latest.localeCompare(x.latest));

  return { discover, battles: battleReports };
}

/** How many songs and battles have open reports, for the "needs you" bar. */
export async function openReportCount(): Promise<number> {
  const rows = await prisma.listenerReport.findMany({
    where: { resolvedAt: null },
    select: { trackId: true, battleId: true },
  });
  return new Set(rows.map((r) => r.trackId ?? `b:${r.battleId}`)).size;
}

/** Clear every open report on one song or one battle. */
export async function clearReports(source: "discover" | "battles", id: string) {
  const where = source === "discover" ? { trackId: id } : { battleId: id };
  const r = await prisma.listenerReport.updateMany({ where: { ...where, source, resolvedAt: null }, data: { resolvedAt: new Date() } });
  return r.count;
}
