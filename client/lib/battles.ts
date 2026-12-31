import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { inSeason } from "./holiday";
import { listenLinksFor } from "./spotifyLink";
import { weekOf } from "./weekWindow";

/**
 * Battles: two blind songs from one genre, and the listener picks one.
 *
 * A swipe is a judgment against whatever bar that listener happens to hold,
 * so a save rate measures the listener as much as the song. A battle has no
 * bar to set. It is a second verdict on the music that owes nothing to the
 * first, which is why it keeps its own ranking and never touches the chart,
 * the weekly winner or anything an artist is judged by elsewhere.
 *
 * Every listener gets the same pairs. Random pairs per listener do add up to
 * a fair ranking, but no single battle ever has a result: nobody can say
 * they won, there is nothing to share, and an artist has nowhere to send
 * people. A shared battle has a score, an end and a winner.
 *
 * The rules:
 *  - A battle belongs to a chart week, Sunday to Saturday Central, and
 *    closes with it however late in the week it was paired.
 *  - Same genre, so the vote is about the songs and not the genre.
 *  - AI vocals face AI vocals, so a listener who hides them loses nothing
 *    else, and no human singer's battle is hidden along with them.
 *  - One battle per artist per week. A bigger catalogue cannot win more,
 *    an artist's supporters vote in one place, and each battle gets more
 *    of the votes there are.
 *  - Never two songs by the same artist, by definition of the above.
 *  - One vote per listener per battle, enforced by the database.
 *
 * Only songs an artist submitted take part. The seeded catalogue stays out,
 * so every win on the board belongs to a MOTR artist.
 */

/**
 * The week a battle belongs to.
 *
 * The chart week, Sunday to Saturday Central, with one exception. Battles
 * launched on the evening of Saturday 14 November 2026, hours before that
 * week closed, and a battle that opens and shuts the same night is not a
 * battle. So launch night counts as part of the first full week: the first
 * set runs a week and a day, closes on Saturday 21 November, and every week
 * after that is an ordinary one.
 */
const FIRST_WEEK = weekOf(new Date("2026-11-16T00:00:00Z"));

export function battleWeek(at: Date = new Date()) {
  return at.getTime() < FIRST_WEEK.start.getTime() ? FIRST_WEEK : weekOf(at);
}

/** Battles one artist can be in during a week. */
export const PER_ARTIST_PER_WEEK = 1;

/**
 * Votes a battle needs before its split is shown.
 *
 * One. It was five, and with most battles on two or three votes almost
 * nobody saw a score after voting, which is the payoff for voting at all.
 * The split is shown as it stands; an early one moving is part of watching
 * a battle while it is open.
 */
export const MIN_VOTES_TO_SHOW = 1;

/**
 * Who an artist is, for the purposes of a battle.
 *
 * The same key the charts group on: Apple's own profile id for the primary
 * artist, falling back to the credited name. Never the submitting account,
 * because a manager or label posts several artists from one login.
 */
const KEY = (alias: string) =>
  Prisma.raw(`COALESCE(${alias}."appleArtistId", 'name:' || ${alias}."artistName")`);

/* ------------------------------------------------------------------ */
/* Tickets                                                             */
/* ------------------------------------------------------------------ */

/**
 * A battle's id, sealed.
 *
 * The public id opens the share card, and the share card names both songs.
 * A listener who has not voted must not be holding it, or the blind test is
 * one request away from not being blind. So an open battle is handed over
 * as a ticket only this server can read, and the real id arrives with the
 * reveal.
 */
function ticketKey() {
  const secret = process.env.ADMIN_SESSION_SECRET ?? process.env.FAN_SESSION_SECRET ?? "";
  return crypto.createHash("sha256").update("battle-ticket:" + secret).digest();
}

export function sealBattleId(id: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", ticketKey(), iv);
  const body = Buffer.concat([c.update(id, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

export function openBattleTicket(ticket: string): string | null {
  try {
    const raw = Buffer.from(ticket, "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", ticketKey(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Pairing                                                             */
/* ------------------------------------------------------------------ */

type Candidate = {
  id: string;
  genre: string;
  key: string;
  ai: boolean;
  battles: number;
  artistBattles: number;
};

function shuffle<T>(xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}

/**
 * Pair everybody who can be paired this week and is not yet.
 *
 * Runs whenever battles are asked for, so a song submitted on a Wednesday
 * finds an opponent that day if one is waiting, and otherwise goes in on
 * Sunday. An advisory lock makes two requests arriving together pair once.
 *
 * Each artist enters their song with the fewest battles so far, so a
 * catalogue is worked through in turn. Where a group has an odd number,
 * the artist who has battled most sits the week out.
 */
/**
 * Songs whose artist has no battle this week: the pool pairing draws from,
 * and the "still waiting" pool a Battle Boost is matched against.
 *
 * Being the boosted side of a boost battle does not count as having your
 * week's battle. Being the other side does: that is the waiting artist's
 * battle for the week.
 */
const unpairedSql = (weekStart: Date, now: Date) => Prisma.sql`
    SELECT t."id", t."genre", ${KEY("t")} AS key,
           COALESCE(t."aiGenerated", false) AS ai,
           t."battles",
           (SELECT COALESCE(SUM(x."battles"), 0)::int FROM "Track" x WHERE ${KEY("x")} = ${KEY("t")}) AS "artistBattles"
    FROM "Track" t
    WHERE t."status" = 'DISCOVERY'::"TrackStatus"
      AND t."artistId" IS NOT NULL
      AND t."genre" IS NOT NULL
      ${inSeason("t", now)}
      AND NOT EXISTS (
        SELECT 1 FROM "Battle" b
        JOIN "Track" bt ON bt."id" IN (b."trackAId", b."trackBId")
        WHERE b."weekStart" = ${weekStart}
          AND b."cancelledAt" IS NULL
          AND bt."id" IS DISTINCT FROM b."boostTrackId"
          AND ${KEY("bt")} = ${KEY("t")}
      )`;

/** One song per artist: the one of theirs that has battled least. */
function onePerArtist(rows: Candidate[]): Candidate[] {
  const byArtist = new Map<string, Candidate>();
  for (const r of shuffle([...rows])) {
    const cur = byArtist.get(r.key);
    if (!cur || r.battles < cur.battles) byArtist.set(r.key, r);
  }
  return [...byArtist.values()];
}

export async function pairThisWeek(now = new Date()): Promise<number> {
  const week = battleWeek(now);
  const unpaired = () => unpairedSql(week.start, now);

  const plan = (rows: Candidate[]) => {
    const groups = new Map<string, Candidate[]>();
    for (const c of onePerArtist(rows)) {
      const g = `${c.genre}|${c.ai ? "ai" : "human"}`;
      groups.set(g, [...(groups.get(g) ?? []), c]);
    }
    const pairs: { genre: string; a: string; b: string }[] = [];
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      shuffle(list);
      if (list.length % 2 === 1) {
        // The one who has battled most waits for next week.
        let most = 0;
        for (let i = 1; i < list.length; i++) {
          if (list[i].artistBattles > list[most].artistBattles) most = i;
        }
        list.splice(most, 1);
      }
      for (let i = 0; i + 1 < list.length; i += 2) {
        // Which goes on the left is a coin toss, and the shuffle was it.
        pairs.push({ genre: list[i].genre, a: list[i].id, b: list[i + 1].id });
      }
    }
    return pairs;
  };

  // A look before locking. Most requests find nothing to do and stop here.
  const peek = await prisma.$queryRaw<Candidate[]>(unpaired());
  if (plan(peek).length === 0) return 0;

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"motr-battles:" + week.start.toISOString()}))`;
    const rows = await tx.$queryRaw<Candidate[]>(unpaired());
    const pairs = plan(rows);
    if (pairs.length === 0) return 0;
    await tx.battle.createMany({
      data: pairs.map((p) => ({
        weekStart: week.start,
        genre: p.genre,
        trackAId: p.a,
        trackBId: p.b,
      })),
    });
    return pairs.length;
  });
}

/* ------------------------------------------------------------------ */
/* Battle Boost                                                        */
/* ------------------------------------------------------------------ */

/**
 * Days of the week a boost can be matched: Sunday to Wednesday Central.
 * Bought Thursday to Saturday it starts the next week, so every boost battle
 * has days of voting ahead of it. One bought in the window is matched there
 * and then, and never waits for an opponent to turn up.
 */
export const BOOST_MATCH_DAYS = 4;

export function boostsMatchNow(now = new Date()) {
  return now.getTime() - battleWeek(now).start.getTime() < BOOST_MATCH_DAYS * 86_400_000;
}

/**
 * Who a boost can face when nobody is waiting: the artists with the fewest
 * battles this week, by a song of theirs that is not in one where they have
 * it, and not somebody this artist is already up against.
 */
async function inBattleAlready(
  tx: Prisma.TransactionClient,
  weekStart: Date,
  boosted: { key: string },
  ai: boolean,
  now: Date
): Promise<Candidate[]> {
  const rows = await tx.$queryRaw<Array<Candidate & { week: number; song: number; facing: boolean }>>(Prisma.sql`
    WITH played AS (
      SELECT b."id" AS battle, x."id" AS track, ${KEY("x")} AS key
      FROM "Battle" b JOIN "Track" x ON x."id" IN (b."trackAId", b."trackBId")
      WHERE b."weekStart" = ${weekStart} AND b."cancelledAt" IS NULL
    ),
    per_artist AS (SELECT key, COUNT(*)::int AS n FROM played GROUP BY key),
    per_song AS (SELECT track, COUNT(*)::int AS n FROM played GROUP BY track),
    faced AS (
      SELECT DISTINCT o.key FROM played me JOIN played o ON o.battle = me.battle AND o.key <> me.key
      WHERE me.key = ${boosted.key}
    )
    SELECT t."id", t."genre", ${KEY("t")} AS key, COALESCE(t."aiGenerated", false) AS ai,
           t."battles", 0 AS "artistBattles",
           COALESCE(a.n, 0) AS week, COALESCE(s.n, 0) AS song, (f.key IS NOT NULL) AS facing
    FROM "Track" t
    LEFT JOIN per_artist a ON a.key = ${KEY("t")}
    LEFT JOIN per_song s ON s.track = t."id"
    LEFT JOIN faced f ON f.key = ${KEY("t")}
    WHERE t."status" = 'DISCOVERY'::"TrackStatus"
      AND t."artistId" IS NOT NULL
      AND t."genre" IS NOT NULL
      ${inSeason("t", now)}
      AND COALESCE(t."aiGenerated", false) = ${ai}
      AND ${KEY("t")} <> ${boosted.key}
  `);
  if (rows.length === 0) return [];
  const rank = (r: (typeof rows)[number]) => Number(r.facing) * 1000 + r.week;
  const best = Math.min(...rows.map(rank));
  const top = rows.filter((r) => rank(r) === best);
  const byArtist = new Map<string, (typeof rows)[number]>();
  for (const r of shuffle(top)) {
    const cur = byArtist.get(r.key);
    if (!cur || r.song < cur.song || (r.song === cur.song && r.battles < cur.battles)) byArtist.set(r.key, r);
  }
  return [...byArtist.values()];
}

/**
 * Turn waiting boosts into battles, oldest first.
 *
 * Each boosted song is paired with an artist still waiting for a battle
 * this week, in any genre, AI only against AI, never the same artist. That
 * battle is the waiting artist's battle for the week. Runs before ordinary
 * pairing, so a boost somebody paid for has first pick instead of whoever is
 * left. An artist in a group with an odd number is picked first, because one
 * of that group was going to sit the week out anyway. When nobody is waiting,
 * it faces an artist who already has a battle, as an extra one for them:
 * somebody who paid does not wait for other people to pair.
 * Under the same lock as pairing, so the two never take the same artist.
 */
export async function matchBoosts(now = new Date()): Promise<number> {
  const week = battleWeek(now);
  // Outside the window, only a boost that was bought inside it is still owed
  // its battle this week.
  const due: Prisma.BattleBoostWhereInput = boostsMatchNow(now)
    ? { matchedAt: null }
    : {
        matchedAt: null,
        createdAt: { gte: week.start, lt: new Date(week.start.getTime() + BOOST_MATCH_DAYS * 86_400_000) },
      };
  const waiting = await prisma.battleBoost.count({ where: due });
  if (waiting === 0) return 0;

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"motr-battles:" + week.start.toISOString()}))`;
    const boosts = await tx.battleBoost.findMany({
      where: due,
      orderBy: { createdAt: "asc" },
    });
    let pool = await tx.$queryRaw<Candidate[]>(unpairedSql(week.start, now));
    let made = 0;
    for (const boost of boosts) {
      const [t] = await tx.$queryRaw<Array<{ id: string; genre: string | null; key: string; ai: boolean; status: string }>>(Prisma.sql`
        SELECT t."id", t."genre", ${KEY("t")} AS key, COALESCE(t."aiGenerated", false) AS ai, t."status"::text AS status
        FROM "Track" t WHERE t."id" = ${boost.trackId}
      `);
      // A pulled song keeps its boost unmatched; it is not refunded.
      if (!t || t.status !== "DISCOVERY" || !t.genre) continue;
      // The right kind of song first, then one per artist: an artist with both
      // AI and human songs can answer either kind of boost.
      const options = onePerArtist(pool.filter((c) => c.ai === t.ai && c.key !== t.key));
      const group = (c: Candidate) => `${c.genre}|${c.ai}`;
      const size = new Map<string, number>();
      for (const c of onePerArtist(pool)) size.set(group(c), (size.get(group(c)) ?? 0) + 1);
      const spare = options.filter((c) => (size.get(group(c)) ?? 0) % 2 === 1);
      let from = spare.length ? spare : options;
      if (from.length === 0) from = await inBattleAlready(tx, week.start, t, t.ai, now);
      // Human against AI, only when no other artist has a song of its kind.
      if (from.length === 0) from = await inBattleAlready(tx, week.start, t, !t.ai, now);
      if (from.length === 0) continue;
      const opp = from[Math.floor(Math.random() * from.length)];
      pool = pool.filter((c) => c.key !== opp.key);
      // Which goes on the left is a coin toss, as in ordinary pairing.
      const boostLeft = Math.random() < 0.5;
      const [a, b] = boostLeft ? [t, opp] : [opp, t];
      const battle = await tx.battle.create({
        data: {
          weekStart: week.start,
          genre: a.genre!,
          genreB: a.genre !== b.genre ? b.genre : null,
          trackAId: a.id,
          trackBId: b.id,
          boostTrackId: t.id,
        },
      });
      await tx.battleBoost.update({
        where: { id: boost.id },
        data: { battleId: battle.id, matchedAt: new Date() },
      });
      made++;
    }
    return made;
  });
}

/**
 * A song pulled while its battle is open hands the win to the other song.
 *
 * Declared there and then, not at the end of the week: the other artist
 * did nothing wrong, and their week's battle is over. It goes on their
 * record as a win, they are not paired again that week, and both artists
 * are sent their result straight away (see lib/battleResults.ts). The
 * pulled artist is not written to, having left.
 */
export async function forfeitBrokenBattles(): Promise<number> {
  const done = await prisma.$queryRaw<
    Array<{ trackAId: string; trackBId: string; winnerId: string | null; votes: number }>
  >(Prisma.sql`
    UPDATE "Battle" b
    SET "settledAt" = NOW(),
        "forfeitAt" = NOW(),
        "winnerId" = CASE WHEN ta."status" = 'REJECTED'::"TrackStatus" THEN b."trackBId" ELSE b."trackAId" END
    FROM "Track" ta, "Track" tb
    WHERE ta."id" = b."trackAId"
      AND tb."id" = b."trackBId"
      AND b."settledAt" IS NULL
      AND b."cancelledAt" IS NULL
      AND (ta."status" = 'REJECTED'::"TrackStatus") <> (tb."status" = 'REJECTED'::"TrackStatus")
    RETURNING b."trackAId", b."trackBId", b."winnerId", 1 AS votes
  `);
  await recordResults(done);
  return done.length;
}

/**
 * Battles that cannot stand at all, called off for nobody: both songs
 * pulled, or both turning out to be the same artist. Pairing never makes
 * the second knowingly, but a song filed under a credit line can be matched
 * to its artist after the battle was drawn.
 */
export async function cancelBrokenBattles(): Promise<number> {
  const forfeits = await forfeitBrokenBattles();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "Battle" b
    SET "cancelledAt" = NOW(), "settledAt" = NOW()
    WHERE b."settledAt" IS NULL
      AND b."cancelledAt" IS NULL
      AND (
        NOT EXISTS (
          SELECT 1 FROM "Track" t
          WHERE t."id" IN (b."trackAId", b."trackBId")
            AND t."status" <> 'REJECTED'::"TrackStatus"
        )
        OR EXISTS (
          SELECT 1 FROM "Track" ta, "Track" tb
          WHERE ta."id" = b."trackAId" AND tb."id" = b."trackBId"
            AND ${KEY("ta")} = ${KEY("tb")}
        )
      )
    RETURNING b."id"
  `);
  return forfeits + rows.length;
}

/** Everything that has to be true before battles are read or served. */
export async function battleHousekeeping() {
  await settleFinishedWeeks();
  await cancelBrokenBattles();
  // Paid boosts pick first; ordinary pairing takes everybody else.
  await matchBoosts();
  await pairThisWeek();
}

/**
 * Count the weeks that have ended.
 *
 * Nothing runs on a timer for this. The first time battles are asked for
 * after a week closes, its results are written: one statement claims every
 * unsettled battle and names its winner, so two requests arriving together
 * cannot count a week twice, and the all-time counters follow from exactly
 * the rows that statement returned.
 */
export async function settleFinishedWeeks(now = new Date()): Promise<number> {
  const week = battleWeek(now);
  const done = await prisma.$queryRaw<
    Array<{ trackAId: string; trackBId: string; winnerId: string | null; votes: number }>
  >(Prisma.sql`
    UPDATE "Battle"
    SET "settledAt" = NOW(),
        "winnerId" = CASE
          WHEN "votesA" > "votesB" THEN "trackAId"
          WHEN "votesB" > "votesA" THEN "trackBId"
          ELSE NULL
        END
    WHERE "settledAt" IS NULL AND "weekStart" < ${week.start}
    RETURNING "trackAId", "trackBId", "winnerId", ("votesA" + "votesB")::int AS votes
  `);
  await recordResults(done);
  return done.length;
}

/**
 * Add finished battles to each song's all-time record.
 *
 * A battle nobody voted in was not fought, and is on nobody's record. A
 * forfeit is passed in as fought, because the winner's win is real.
 */
export async function recordResults(
  done: Array<{ trackAId: string; trackBId: string; winnerId: string | null; votes: number }>
) {
  const fought = new Map<string, number>();
  const won = new Map<string, number>();
  for (const d of done) {
    if (Number(d.votes) === 0) continue;
    for (const t of [d.trackAId, d.trackBId]) fought.set(t, (fought.get(t) ?? 0) + 1);
    if (d.winnerId) won.set(d.winnerId, (won.get(d.winnerId) ?? 0) + 1);
  }
  const apply = async (m: Map<string, number>, column: "battles" | "battleWins") => {
    if (m.size === 0) return;
    const values = Prisma.join([...m.entries()].map(([id, n]) => Prisma.sql`(${id}, ${n}::int)`));
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "Track" t
      SET ${Prisma.raw(`"${column}"`)} = t.${Prisma.raw(`"${column}"`)} + v.n
      FROM (VALUES ${values}) AS v(id, n)
      WHERE t."id" = v.id
    `);
  };
  await apply(fought, "battles");
  await apply(won, "battleWins");
}

/* ------------------------------------------------------------------ */
/* Serving and voting                                                  */
/* ------------------------------------------------------------------ */

/**
 * What the screen is given before a vote.
 *
 * The same things the Discover card shows: the clip, the song's title, its
 * cover and the genre. Never the artist's name, and never an id that could
 * be used to look it up. The two screens are blind in the same way, so a
 * listener is not told one thing here and another there.
 */
type OpenSide = { previewUrl: string; title: string; artworkUrl: string | null; ai: boolean };
export type OpenBattle = {
  ticket: string;
  genre: string;
  /** The other song's genre, on a boost battle between two genres. */
  genreB: string | null;
  a: OpenSide;
  b: OpenSide;
};

type Side = {
  title: string;
  artistName: string;
  artworkUrl: string | null;
  /** Declared AI vocals, for the AI mark on the cover. */
  ai: boolean;
  /** Out to the whole song, on the service the artist submitted it from. */
  spotifyUrl: string;
  appleUrl: string | null;
  /** Everything this artist has ever won, across all their songs. */
  wins: number;
};

export type Reveal = {
  /** The public id, for sharing. Only ever sent after a vote. */
  id: string;
  /** The listener's own pick, where they made one. */
  pick: "A" | "B" | null;
  a: Side;
  b: Side;
  /** Null until enough votes are in to mean something. */
  pct: { a: number; b: number } | null;
  /** True once the week is over and the result stands. */
  closed: boolean;
  winner: "A" | "B" | null;
  /** "November 15 - November 21" */
  week: string;
  /** The day voting ends, as "Saturday, November 21". */
  closes: string;
  genre: string;
  /** The other song's genre, on a boost battle between two genres. */
  genreB: string | null;
};

export class BattleGoneError extends Error {
  constructor(message = "That battle is not open") {
    super(message);
    this.name = "BattleGoneError";
  }
}

type BattleRow = {
  id: string;
  genre: string;
  genreB?: string | null;
  weekStart: Date;
  cancelledAt?: Date | null;
  trackAId: string;
  trackBId: string;
  votesA: number;
  votesB: number;
  settledAt: Date | null;
  winnerId: string | null;
};

async function winsFor(trackIds: string[]) {
  const rows = await prisma.$queryRaw<Array<{ id: string; wins: number }>>(Prisma.sql`
    SELECT t."id",
           (
             SELECT COALESCE(SUM(x."battleWins"), 0)::int
             FROM "Track" x
             WHERE ${KEY("x")} = ${KEY("t")}
           ) AS wins
    FROM "Track" t
    WHERE t."id" IN (${Prisma.join(trackIds)})
  `);
  return new Map(rows.map((r) => [r.id, Number(r.wins)]));
}

/** Both songs named, with the split where there are votes enough to show. */
export async function revealBattle(battle: BattleRow, pick: "A" | "B" | null): Promise<Reveal> {
  const tracks = await prisma.track.findMany({
    where: { id: { in: [battle.trackAId, battle.trackBId] } },
    select: {
      id: true,
      title: true,
      artistName: true,
      artworkUrl: true,
      externalId: true,
      source: true,
      appleTrackId: true,
      aiGenerated: true,
    },
  });
  const wins = await winsFor([battle.trackAId, battle.trackBId]);
  const side = (id: string): Side => {
    const t = tracks.find((x) => x.id === id)!;
    return {
      title: t.title,
      // The credited name, featured artists and all. Wins are grouped by
      // the primary artist, but the song is shown as it was released.
      artistName: t.artistName,
      artworkUrl: t.artworkUrl,
      ai: t.aiGenerated === true,
      ...listenLinksFor(t),
      wins: wins.get(id) ?? 0,
    };
  };

  const total = battle.votesA + battle.votesB;
  const a = total ? Math.round((battle.votesA / total) * 100) : 0;
  const closed = battle.weekStart.getTime() < battleWeek().start.getTime() || !!battle.settledAt;

  return {
    id: battle.id,
    pick,
    a: side(battle.trackAId),
    b: side(battle.trackBId),
    pct: total >= MIN_VOTES_TO_SHOW ? { a, b: 100 - a } : null,
    closed,
    winner: closed
      ? battle.winnerId === battle.trackAId
        ? "A"
        : battle.winnerId === battle.trackBId
          ? "B"
          : null
      : null,
    week: weekOf(battle.weekStart).label,
    closes: `Saturday, ${weekOf(battle.weekStart).label.split(" - ")[1]}`,
    genre: battle.genre,
    genreB: battle.genreB ?? null,
  };
}

/**
 * The listener's next battle.
 *
 * Returns an open battle, a reveal, or neither when there is nothing left.
 * A reveal comes back only for a battle asked for by its shared link that
 * this listener has already answered, or that has closed: somebody who
 * follows a link to a battle should always land on that battle.
 *
 * Otherwise a boosted battle they have not answered comes first, because that
 * is what the artist paid for, then a regular one, then the next boosted one,
 * so an artist who buys several is not heard five times running. Among the
 * regular ones it is the open battle with the fewest votes that they have not
 * answered, so the votes there are get spread evenly instead of piling
 * onto whichever battle was listed first.
 *
 * Favourite genres get a gentle head start, never a filter. A listener's
 * favourites are the genres they have saved most in Discover, up to three,
 * each with at least FAVOURITE_MIN_SAVES saves. A battle in one of them is
 * treated as if it had FAVOURITE_HEAD_START fewer votes, so it comes first
 * only while it is close to the least-voted battle. Once it is that far
 * ahead, other genres come up again, and no genre can go without voters.
 * Half of all picks ignore favourites altogether, because early in
 * the week every battle sits at nought votes and the head start alone would
 * show nothing but favourites until they ran out.
 */
/** Saves in a genre before it counts as a favourite. */
const FAVOURITE_MIN_SAVES = 3;
/** How many votes' worth of head start a favourite-genre battle gets. */
const FAVOURITE_HEAD_START = 2;
/** Share of picks made as if the listener had no favourites. */
const ANY_GENRE_SHARE = 1 / 2;

export async function nextBattle(
  fanId: string,
  excludeAi: boolean,
  asked?: string | null
): Promise<{ battle: OpenBattle | null; reveal: Reveal | null; viaShare: boolean }> {
  await battleHousekeeping();
  const week = battleWeek();

  const open = async (b: BattleRow): Promise<OpenBattle | null> => {
    const tracks = await prisma.track.findMany({
      where: { id: { in: [b.trackAId, b.trackBId] }, status: { not: "REJECTED" } },
      select: { id: true, previewUrl: true, title: true, artworkUrl: true, aiGenerated: true },
    });
    const ta = tracks.find((t) => t.id === b.trackAId);
    const tb = tracks.find((t) => t.id === b.trackBId);
    if (!ta || !tb) return null;
    const side = (t: typeof ta): OpenSide => ({
      previewUrl: t.previewUrl,
      title: t.title,
      artworkUrl: t.artworkUrl,
      ai: t.aiGenerated === true,
    });
    return { ticket: sealBattleId(b.id), genre: b.genre, genreB: b.genreB ?? null, a: side(ta), b: side(tb) };
  };

  if (asked) {
    const b = await prisma.battle.findUnique({ where: { id: asked } });
    // A link to a battle that was called off carries on to the next one.
    if (b && !b.cancelledAt) {
      const vote = await prisma.battleVote.findUnique({
        where: { battleId_fanId: { battleId: b.id, fanId } },
      });
      const closed = b.weekStart.getTime() < week.start.getTime() || !!b.settledAt;
      if (closed || (vote && vote.pick !== "SKIP")) {
        const pick = vote?.pick === "A" || vote?.pick === "B" ? vote.pick : null;
        return { battle: null, reveal: await revealBattle(b, pick), viaShare: true };
      }
      if (!vote) {
        const ready = await open(b);
        if (ready) return { battle: ready, reveal: null, viaShare: true };
      }
    }
  }

  const headStart = Math.random() < ANY_GENRE_SHARE ? 0 : FAVOURITE_HEAD_START;
  const rows = await prisma.$queryRaw<Array<BattleRow>>(Prisma.sql`
    WITH fav AS (
      SELECT t."genre"
      FROM "FanSwipe" s
      JOIN "Track" t ON t."id" = s."trackId"
      WHERE s."fanId" = ${fanId}
        AND s."direction" = 'RIGHT'::"SwipeDirection"
        AND t."genre" IS NOT NULL
      GROUP BY t."genre"
      HAVING COUNT(*) >= ${FAVOURITE_MIN_SAVES}
      ORDER BY COUNT(*) DESC
      LIMIT 3
    ),
    -- Whether the last battle they answered this week was a boosted one.
    last AS (
      SELECT (lb."boostTrackId" IS NOT NULL) AS boosted
      FROM "BattleVote" lv
      JOIN "Battle" lb ON lb."id" = lv."battleId"
      WHERE lv."fanId" = ${fanId} AND lb."weekStart" = ${week.start}
      ORDER BY lv."createdAt" DESC
      LIMIT 1
    )
    SELECT b.*
    FROM "Battle" b
    JOIN "Track" ta ON ta."id" = b."trackAId"
    JOIN "Track" tb ON tb."id" = b."trackBId"
    WHERE b."weekStart" = ${week.start}
      AND b."cancelledAt" IS NULL
      AND b."settledAt" IS NULL
      AND ta."status" <> 'REJECTED'::"TrackStatus"
      AND tb."status" <> 'REJECTED'::"TrackStatus"
      ${
        excludeAi
          ? Prisma.sql`AND NOT (COALESCE(ta."aiGenerated", false) OR COALESCE(tb."aiGenerated", false))`
          : Prisma.empty
      }
      AND NOT EXISTS (
        SELECT 1 FROM "BattleVote" v WHERE v."battleId" = b."id" AND v."fanId" = ${fanId}
      )
    -- Boosted and regular take turns, a boosted one first. When one kind runs
    -- out the other carries on. Within each, level battles, so the next listener breaks the tie: a battle
    -- that closes level gives nobody a win, and last week 11 of 97 did.
    -- That includes one nobody has voted in yet. Then the fewest votes, so
    -- votes still spread across every battle, and chance within that.
    -- A favourite-genre battle counts as a couple of votes lighter, a nudge
    -- that runs out as soon as it pulls ahead of the rest.
    ORDER BY ((b."boostTrackId" IS NOT NULL) <> COALESCE((SELECT boosted FROM last), false)) DESC,
      (b."votesA" = b."votesB") DESC,
      (b."votesA" + b."votesB")
        - CASE WHEN b."genre" IN (SELECT "genre" FROM fav)
                 OR b."genreB" IN (SELECT "genre" FROM fav)
               THEN ${headStart} ELSE 0 END ASC,
      RANDOM()
    LIMIT 1
  `);
  if (rows.length === 0) return { battle: null, reveal: null, viaShare: false };
  return { battle: await open(rows[0]), reveal: null, viaShare: false };
}

/**
 * Record the listener's answer.
 *
 * The vote row goes in first, under a unique index on battle and listener,
 * so a second tap or a second tab is refused by the database before any
 * count moves. A skip is kept so the battle is not served again; it counts
 * for nobody and returns no reveal, because the reveal is what a vote earns.
 */
export async function decideBattle(
  fanId: string,
  ticket: string,
  pick: "A" | "B" | "SKIP",
  viaShare = false,
  country: { countryCode: string | null; countryName: string | null } = { countryCode: null, countryName: null }
): Promise<Reveal | null> {
  const id = openBattleTicket(ticket);
  if (!id) throw new BattleGoneError();

  const battle = await prisma.battle.findUnique({ where: { id } });
  if (!battle || battle.cancelledAt) throw new BattleGoneError();
  if (battle.settledAt || battle.weekStart.getTime() !== battleWeek().start.getTime()) {
    throw new BattleGoneError("That battle has closed");
  }

  try {
    await prisma.battleVote.create({ data: { battleId: id, fanId, pick, viaShare, countryCode: country.countryCode, countryName: country.countryName } });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") throw new BattleGoneError("Already answered");
    throw e;
  }

  if (pick === "SKIP") return null;

  const updated = await prisma.battle.update({
    where: { id },
    data: pick === "A" ? { votesA: { increment: 1 } } : { votesB: { increment: 1 } },
  });
  return revealBattle(updated, pick);
}

/** Everything the share card needs. Public, by the id a reveal hands out. */
export async function battleForCard(id: string): Promise<Reveal | null> {
  const b = await prisma.battle.findUnique({ where: { id } });
  if (!b) return null;
  return revealBattle(b, null);
}

/* ------------------------------------------------------------------ */
/* Boards                                                              */
/* ------------------------------------------------------------------ */

export type BattleLeader = { key: string; name: string; wins: number };

/**
 * Battle Wins for the weeks starting inside a window, by artist.
 *
 * Counted from the Battle rows by who is ahead, so one query answers a
 * closed week, where that is the result, and the week in progress, where
 * it is the standing so far, the same way the other two boards are live
 * until Saturday. With one battle per artist per week most artists have
 * one win, so ties are ordered by how clearly it was won.
 */
export async function battleLeadersBetween(
  start: Date,
  end: Date,
  limit = 10
): Promise<BattleLeader[]> {
  const rows = await prisma.$queryRaw<Array<{ key: string; name: string; wins: number }>>(Prisma.sql`
    WITH led AS (
      -- A settled battle counts for its recorded winner, which is how a
      -- forfeit counts for the song left standing whatever the votes said.
      -- An open one counts for whoever is ahead.
      SELECT CASE
               WHEN b."settledAt" IS NOT NULL THEN b."winnerId"
               WHEN b."votesA" > b."votesB" THEN b."trackAId"
               WHEN b."votesB" > b."votesA" THEN b."trackBId"
             END AS track,
             CASE WHEN b."votesA" + b."votesB" > 0
               THEN GREATEST(b."votesA", b."votesB")::float / (b."votesA" + b."votesB")
             END AS share
      FROM "Battle" b
      WHERE b."weekStart" >= ${start}
        AND b."weekStart" < ${end}
        AND b."cancelledAt" IS NULL
    )
    SELECT ${KEY("t")} AS key,
           MAX(COALESCE(t."appleArtistName", t."artistName")) AS name,
           COUNT(*)::int AS wins
    FROM led
    JOIN "Track" t ON t."id" = led.track
    -- (a tie leaves track empty, and the join drops it)
    WHERE t."status" <> 'REJECTED'::"TrackStatus"
    GROUP BY 1
    ORDER BY wins DESC, AVG(led.share) DESC NULLS LAST, name ASC
    LIMIT ${limit}
  `);
  return rows.map((r) => ({ key: r.key, name: r.name, wins: Number(r.wins) }));
}

/** The complete record, for the admin panel: every artist, all time. */
export async function battleTotals(limit = 200) {
  const rows = await prisma.$queryRaw<
    Array<{ key: string; name: string; wins: number; battles: number }>
  >(Prisma.sql`
    SELECT ${KEY("t")} AS key,
           MAX(COALESCE(t."appleArtistName", t."artistName")) AS name,
           SUM(t."battleWins")::int AS wins,
           SUM(t."battles")::int AS battles
    FROM "Track" t
    WHERE t."artistId" IS NOT NULL
    GROUP BY 1
    HAVING SUM(t."battles") > 0
    ORDER BY wins DESC, battles ASC, name ASC
    LIMIT ${limit}
  `);
  return rows.map((r) => ({
    key: r.key,
    name: r.name,
    wins: Number(r.wins),
    battles: Number(r.battles),
  }));
}

/* ------------------------------------------------------------------ */
/* Saved                                                               */
/* ------------------------------------------------------------------ */

/**
 * The songs a listener has picked in battles, for their Saved list.
 *
 * Read from the votes rather than written as swipes. A right swipe is what
 * the charts count, so recording a battle pick as one would let battles
 * move chart positions and the weekly winner, which is the one thing they
 * are promised not to do. Kept apart, a pick can sit in somebody's library
 * without being anybody's chart save.
 */
export async function battlePicksFor(fanId: string): Promise<{ trackId: string; at: Date }[]> {
  const votes = await prisma.battleVote.findMany({
    where: { fanId, pick: { in: ["A", "B"] }, hiddenAt: null },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { battleId: true, pick: true, createdAt: true },
  });
  if (votes.length === 0) return [];
  const battles = await prisma.battle.findMany({
    where: { id: { in: votes.map((v) => v.battleId) } },
    select: { id: true, trackAId: true, trackBId: true },
  });
  const byId = new Map(battles.map((b) => [b.id, b]));
  const out: { trackId: string; at: Date }[] = [];
  for (const v of votes) {
    const b = byId.get(v.battleId);
    if (b) out.push({ trackId: v.pick === "A" ? b.trackAId : b.trackBId, at: v.createdAt });
  }
  return out;
}

/**
 * Take a battle pick, or all of them, off the listener's Saved list.
 *
 * The vote stands. This only stops the song being listed.
 */
export async function hideBattlePicks(fanId: string, trackId?: string): Promise<number> {
  const votes = await prisma.battleVote.findMany({
    where: { fanId, pick: { in: ["A", "B"] }, hiddenAt: null },
    select: { id: true, battleId: true, pick: true },
  });
  if (votes.length === 0) return 0;
  let ids = votes.map((v) => v.id);
  if (trackId) {
    const battles = await prisma.battle.findMany({
      where: { id: { in: votes.map((v) => v.battleId) } },
      select: { id: true, trackAId: true, trackBId: true },
    });
    const byId = new Map(battles.map((b) => [b.id, b]));
    ids = votes
      .filter((v) => {
        const b = byId.get(v.battleId);
        return b && (v.pick === "A" ? b.trackAId : b.trackBId) === trackId;
      })
      .map((v) => v.id);
  }
  if (ids.length === 0) return 0;
  const { count } = await prisma.battleVote.updateMany({
    where: { id: { in: ids } },
    data: { hiddenAt: new Date() },
  });
  return count;
}
