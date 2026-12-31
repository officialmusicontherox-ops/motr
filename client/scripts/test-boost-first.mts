/**
 * Paid boosts go first: before ordinary pairing, with an opponent even when
 * nobody is waiting, and at the front for listeners. LOCAL database only.
 *
 *   npx tsx scripts/test-boost-first.mts
 */
process.loadEnvFile(".env");
delete process.env.RESEND_API_KEY;
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("local database only");
const { prisma } = await import("../lib/prisma");
const B = await import("../lib/battles");
const { listBoosts } = await import("../lib/battleBoost");
const rid = () => Math.random().toString(36).slice(2, 10);
const check = (ok: boolean, m: string) => { console.log(ok ? "  PASS " : "  FAIL ", m); if (!ok) process.exitCode = 1; };
const parked = (await prisma.track.findMany({ where: { status: "DISCOVERY" }, select: { id: true } })).map((t) => t.id);
const oldBoosts = (await prisma.battleBoost.findMany({ where: { matchedAt: null }, select: { id: true } })).map((b) => b.id);
const arts: string[] = [], songs: string[] = [], fans: string[] = [];
const DAY = 86_400_000;
const week = B.battleWeek().start;
const real = Date;
/** Run with the clock at a point in this week. */
async function at<T>(ms: number, f: (now: Date) => Promise<T>) { return f(new real(week.getTime() + ms)); }
async function song(ai: boolean, genre: string) {
  const a = await prisma.artist.create({ data: { name: "T " + rid(), email: rid() + "@example.invalid" } }); arts.push(a.id);
  const t = await prisma.track.create({ data: { source: "SPOTIFY", externalId: rid() + rid(), title: "S " + rid(), artistName: a.name, previewUrl: "https://example.invalid/x.m4a", artistId: a.id, genre, aiGenerated: ai } }); songs.push(t.id);
  return t;
}
const boost = (t: { id: string; artistId: string | null }, ms: number) => prisma.battleBoost.create({ data: { trackId: t.id, artistId: t.artistId!, source: "paid", cents: 500, createdAt: new Date(week.getTime() + ms) } });
const clear = async () => { await prisma.battleBoost.deleteMany({ where: { trackId: { in: songs } } }); await prisma.battle.deleteMany({ where: { OR: [{ trackAId: { in: songs } }, { trackBId: { in: songs } }] } }); };
try {
  await prisma.track.updateMany({ where: { id: { in: parked } }, data: { status: "VETTING" } });
  await prisma.battleBoost.updateMany({ where: { id: { in: oldBoosts } }, data: { matchedAt: new Date(0) } });
  const me = await song(true, "Pop");
  const ais = []; for (let i = 0; i < 6; i++) ais.push(await song(true, i % 2 ? "Rock" : "Pop"));
  const hum = []; for (let i = 0; i < 4; i++) hum.push(await song(false, "Pop"));

  // Everybody already paired, then two boosts: matched at once all the same.
  await at(3 * DAY, (n) => B.pairThisWeek(n));
  await boost(me, 3 * DAY); await boost(me, 3 * DAY);
  check((await at(3 * DAY + 1000, (n) => B.matchBoosts(n))) === 2, "two boosts matched when nobody is waiting");
  const mine = await prisma.battle.findMany({ where: { boostTrackId: me.id } });
  const opp = mine.map((b) => (b.trackAId === me.id ? b.trackBId : b.trackAId));
  check(opp.every((o) => ais.some((a) => a.id === o)), "AI only against AI");
  check(new Set(opp).size === 2, "two different opponents");
  check((await at(3 * DAY + 2000, (n) => B.pairThisWeek(n))) === 0, "nobody re-paired by it");

  // Listeners get boosted battles first, every one of them, every time.
  let first = true;
  for (let i = 0; i < 12; i++) {
    const f = await prisma.fan.create({ data: { username: "t-" + rid() } }); fans.push(f.id);
    let order = "";
    for (let k = 0; k < 10; k++) {
      const { battle } = await B.nextBattle(f.id, false);
      if (!battle) break;
      const id = B.openBattleTicket(battle.ticket);
      order += mine.some((b) => b.id === id) ? "B" : "r";
      // Every third listener skips, which has to keep the turns going too.
      await B.decideBattle(f.id, battle.ticket, i % 3 === 0 ? "SKIP" : i % 2 ? "A" : "B");
    }
    // Two boosted, five regular: turns, then what is left, each one once.
    if (order !== "BrBrrrr") { first = false; console.log("   order was", order); }
  }
  check(first, "12 listeners: boosted, regular, boosted, then the rest, nothing missed");
  const f = await prisma.fan.create({ data: { username: "t-" + rid() } }); fans.push(f.id);
  const h = await B.nextBattle(f.id, true);
  check(!!h.battle && !h.battle.a.ai && !h.battle.b.ai, "a listener hiding AI vocals still gets a human battle");
  const row = (await listBoosts()).find((b) => b.trackId === me.id)!;
  check(row.battle?.result === "open" && row.battle.votesFor + row.battle.votesAgainst === 8 && mine.some((m) => row.battle!.url.endsWith(m.id)), "admin row: live, link and 8 votes");

  // Thursday: one bought Wednesday 11:59 PM still goes in, one bought Thursday waits for Sunday.
  await clear();
  await at(3 * DAY, (n) => B.pairThisWeek(n));
  const late = await boost(me, 4 * DAY - 60_000), thu = await boost(ais[0], 4 * DAY + 3_600_000);
  await at(4 * DAY + 7_200_000, (n) => B.matchBoosts(n));
  const got = async (id: string) => !!(await prisma.battleBoost.findUnique({ where: { id } }))?.matchedAt;
  check((await got(late.id)) && !(await got(thu.id)), "Wednesday's boost matched on Thursday, Thursday's held");
  await prisma.battle.updateMany({ where: { boostTrackId: me.id }, data: { cancelledAt: new Date() } });
  await at(7 * DAY + 60_000, (n) => B.matchBoosts(n));
  check(await got(thu.id), "Thursday's boost matched the moment Sunday opens");
  await at(7 * DAY + 61_000, (n) => B.pairThisWeek(n));
  const next = await prisma.battle.findMany({ where: { weekStart: { gt: week }, trackAId: { in: songs } } });
  check(next.filter((b) => !b.boostTrackId).length >= 4, "ordinary pairing still pairs the rest");

  // No other AI artist at all: human against AI rather than a wait.
  await clear();
  await prisma.track.updateMany({ where: { id: { in: ais.map((a) => a.id) } }, data: { status: "VETTING" } });
  const alone = await boost(me, DAY);
  await at(DAY + 1000, (n) => B.matchBoosts(n));
  const ab = await prisma.battle.findFirst({ where: { boostTrackId: me.id } });
  check((await got(alone.id)) && !!ab && hum.some((h) => h.id === ab.trackAId || h.id === ab.trackBId), "no AI artist left: faces a human song instead of waiting");
} finally {
  await clear();
  await prisma.battleVote.deleteMany({ where: { fanId: { in: fans } } });
  await prisma.fan.deleteMany({ where: { id: { in: fans } } });
  await prisma.track.deleteMany({ where: { id: { in: songs } } });
  await prisma.artist.deleteMany({ where: { id: { in: arts } } });
  await prisma.track.updateMany({ where: { id: { in: parked } }, data: { status: "DISCOVERY" } });
  await prisma.battleBoost.updateMany({ where: { id: { in: oldBoosts } }, data: { matchedAt: null } });
}
await prisma.$disconnect();
