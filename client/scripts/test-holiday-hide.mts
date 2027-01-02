/**
 * Holiday music goes away at midnight and tonight's battles still count.
 *   DATABASE_URL=<local> npx tsx scripts/test-holiday-hide.mts
 */
if (!/@localhost[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Local test database only");
const { prisma } = await import("../lib/prisma");
const { battleWeek, pairThisWeek, settleFinishedWeeks } = await import("../lib/battles");
const { inSeason } = await import("../lib/holiday");
const { genresNow, isHolidaySong } = await import("../lib/genres");
const { boostInSeason } = await import("../lib/battleBoost");
const { Prisma } = await import("@prisma/client");
const before = new Date("2026-12-27T05:59:00Z"), after = new Date("2026-12-27T06:01:00Z");
let bad = 0;
const check = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(ok ? "ok  " : "FAIL", what, ok ? "" : `got ${JSON.stringify(got)}`);
};
const clean = async () => {
  await prisma.battle.deleteMany({ where: { OR: [{ trackAId: { startsWith: "hh_" } }, { trackBId: { startsWith: "hh_" } }] } });
  await prisma.track.deleteMany({ where: { id: { startsWith: "hh_" } } });
  await prisma.artist.deleteMany({ where: { id: { startsWith: "hh_" } } });
};
await clean();
const others = (await prisma.battle.findMany({ select: { id: true } })).map((b) => b.id);
try {
  const songs: [string, string, string, string | null][] = [
    ["1", "Holiday", "Snowfall", null], ["2", "Holiday", "Bells", null],
    ["3", "Pop", "Last Christmas", null], ["4", "Pop", "Sleigh Ride", "Christmas Without You - EP"],
    ["5", "Pop", "Merry Go Round", null], ["6", "Pop", "Holiday", null],
    ["7", "Country / Americana", "Auld Lang Syne", "December - EP"], ["8", "Electronic / Dance", "Happy New Year", null],
    ["9", "Pop", "December Fire", "Hidden Feelings of December"],
  ];
  for (const [n, genre, title, albumName] of songs) {
    await prisma.artist.create({ data: { id: `hh_a${n}`, name: `HH ${n}`, email: `hh_${n}@example.invalid` } });
    await prisma.track.create({ data: { id: `hh_${n}`, artistId: `hh_a${n}`, source: "SPOTIFY", externalId: `hh_${n}`, title, albumName, artistName: `HH ${n}`, previewUrl: "https://example.com/a.mp3", genre } });
  }
  const open = await prisma.battle.create({ data: { weekStart: battleWeek(before).start, genre: "Holiday", trackAId: "hh_1", trackBId: "hh_2", votesA: 3, votesB: 1 } });
  const seen = async (at: Date) => (await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT t."id" FROM "Track" t WHERE t."id" LIKE 'hh_%' ${inSeason("t", at)} ORDER BY 1`)).map((r) => r.id);
  check("11:59 PM: every song still in the feed", (await seen(before)).length, 9);
  check("11:59 PM: Holiday still in the menu", genresNow(before).includes("Holiday"), true);
  await settleFinishedWeeks(before);
  check("11:59 PM: the holiday battle is still open", (await prisma.battle.findUnique({ where: { id: open.id } }))?.settledAt, null);
  await settleFinishedWeeks(after);
  const done = await prisma.battle.findUnique({ where: { id: open.id } });
  check("12:01 AM: it closed with its real winner", [done?.winnerId, done?.forfeitAt, done?.cancelledAt], ["hh_1", null, null]);
  check("12:01 AM: the win is on the song's record", (await prisma.track.findUnique({ where: { id: "hh_1" } }))?.battleWins, 1);
  check("12:01 AM: only the ordinary songs are left", await seen(after), ["hh_5", "hh_6"]);
  check("12:01 AM: Holiday gone from the menu", genresNow(after).includes("Holiday"), false);
  check("the app and the database agree", songs.filter(([, genre, title, albumName]) => !isHolidaySong({ genre, title, albumName })).map((s) => `hh_${s[0]}`), ["hh_5", "hh_6"]);
  await pairThisWeek(after);
  const next = await prisma.battle.findMany({ where: { weekStart: battleWeek(after).start } });
  const inNext = next.flatMap((b) => [b.trackAId, b.trackBId]);
  check("next week: no holiday song is paired", ["hh_1", "hh_2", "hh_3", "hh_4", "hh_7", "hh_8", "hh_9"].filter((i) => inNext.includes(i)), []);
  check("next week: no Holiday battles at all", next.filter((b) => b.genre === "Holiday").length, 0);
  check("next week: ordinary songs are paired", inNext.includes("hh_5") || inNext.includes("hh_6"), true);
  check("songs and artists all still there", [await prisma.track.count({ where: { id: { startsWith: "hh_" }, status: "DISCOVERY" } }), await prisma.artist.count({ where: { id: { startsWith: "hh_" } } })], [9, 9]);
  const xmas = { genre: "Pop", title: "Last Christmas", albumName: null };
  check("a boost bought tonight can't be for a Christmas song", boostInSeason(xmas, before), false);
  check("other songs can still be boosted", boostInSeason({ ...xmas, title: "Song" }, after), true);
} finally {
  await prisma.battle.deleteMany({ where: { id: { notIn: others } } });
  await clean();
}
console.log(bad ? `${bad} FAILED` : "all passed");
await prisma.$disconnect();
process.exit(bad ? 1 : 0);
