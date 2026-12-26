import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getFanSession } from "@/lib/fanAuth";
import { genresNow } from "@/lib/genres";
import { inSeason } from "@/lib/holiday";
import { recordArrival } from "@/lib/arrival";

/**
 * Next track for a fan to swipe on.
 *
 * Two guarantees:
 *  - Never repeats. Anything the fan has already swiped is excluded, and a
 *    unique constraint on (fanId, trackId) backs that up server-side.
 *  - Random order every time, so two fans don't walk the same sequence and a
 *    returning fan doesn't replay the feed in the order tracks were added.
 *
 * Done in SQL because Prisma has no random ordering, and pulling the whole
 * unswiped set into memory to shuffle would stop scaling quickly.
 */
export async function GET(req: NextRequest) {
  // From the session, so the feed cannot be asked about somebody else.
  const fanId = await getFanSession();
  if (!fanId) {
    return NextResponse.json({ error: "fanId query param is required" }, { status: 400 });
  }

  // A shared link puts that track first. An artist sending fans to MOTR
  // otherwise has roughly a 6% chance of any one of them reaching the song —
  // nine swipes into a feed of 153 — which makes sharing pointless.
  // Served once: after they swipe it, the feed carries on as normal.
  const startWith = req.nextUrl.searchParams.get("track");
  if (startWith) {
    const asked = await prisma.track.findFirst({
      where: {
        id: startWith,
        status: "DISCOVERY",
        NOT: { fanSwipes: { some: { fanId } } },
      },
    });
    if (asked) {
      // Counted here rather than on arrival, so the number an artist is shown
      // means "someone came from my link and got my song" rather than
      // "someone loaded a page". The caller consumes the parameter once per
      // visit, so a refresh doesn't inflate it.
      await prisma.track
        .update({ where: { id: asked.id }, data: { shareOpens: { increment: 1 } } })
        .catch(() => {});
      // A new listener delivered by this link is credited to its artist.
      await recordArrival(fanId, "song", asked.id).catch(() => {});
      return NextResponse.json({ track: asked, fromShare: true });
    }
  }

  // Optional mood filter. Anything not in the fixed list is ignored rather
  // than rejected, so a stale bookmark degrades to the full feed.
  const requested = req.nextUrl.searchParams.get("genre");
  const genre = requested && (genresNow() as readonly string[]).includes(requested) ? requested : null;

  const genreClause = genre ? Prisma.sql`AND t."genre" = ${genre}` : Prisma.empty;

  /**
   * Whether to include tracks whose vocals the artist declared as AI.
   *
   * On by default: excluding by default would quietly bury the artists who
   * answered honestly, which punishes exactly the behaviour the question is
   * there to encourage.
   *
   * Null is treated as no AI vocals. It means nobody was ever asked — every track
   * submitted before the question existed, and the whole seeded catalogue —
   * and hiding those would empty the feed for anyone who switched the toggle.
   */
  /**
   * A new listener's first five cards are never AI vocals, whatever the
   * toggle says. First impressions decide whether someone stays, and people
   * were leaving on AI songs and artwork in their opening swipes. From the
   * sixth card the feed is normal. A shared link still plays its own song
   * first (handled above), since an artist sent that person there.
   */
  const FIRST_CARDS_NOT_AI = 5;
  const swipesSoFar = await prisma.fanSwipe.count({ where: { fanId } });
  const excludeAi = req.nextUrl.searchParams.get("ai") === "0" || swipesSoFar < FIRST_CARDS_NOT_AI;
  const aiClause = excludeAi
    ? Prisma.sql`AND (t."aiGenerated" IS NULL OR t."aiGenerated" = false)`
    : Prisma.empty;

  /**
   * Every sixth card is a recent submission.
   *
   * Counted off the listener's own swipes rather than rolled at random, so
   * it lands as a rhythm they can feel — a steady trickle of new music
   * between the catalogue — instead of clumping or vanishing by chance.
   *
   * Pure random was fair but slow: across a few hundred tracks a submission
   * collected about 0.29 votes a day, most of a year to reach 75. It also
   * buried the newest work under a catalogue that mostly exists to make the
   * feed feel full.
   *
   * Which recent track, though, is a weighted draw rather than "the newest
   * five". Two things that strictly-newest got wrong:
   *
   * One artist uploading a batch took the whole pool. Three of the five
   * slots were the same person on 11 Nov 2026, so for a day every sixth
   * card a listener saw was one artist. DISTINCT ON keeps only each
   * artist's newest unheard track, so a batch counts once.
   *
   * And newest-first is a cliff: a track is in the pool, then it is not.
   * The weight decays smoothly instead, so today's upload is likeliest,
   * last week's is still common, and a three-week-old one still turns up.
   * Past the cutoff nothing qualifies at all, because the point is new
   * music, not a second random feed.
   *
   * The ordering is the standard trick for sampling proportional to a
   * weight: with w = exp(-age/HALF), -ln(U)/w picks each row with
   * probability proportional to w, and the smallest key wins.
   *
   * Falls straight through to the normal pick when nothing qualifies, so
   * nobody sees a repeat or runs out early.
   */
  const EVERY = 6;
  /** Days at which a submission is e times less likely than one posted today. */
  const HALF = 14;
  /** Past this it is catalogue, not news, and the normal random pick has it. */
  const WINDOW_DAYS = 30;

  const dueANewOne = swipesSoFar > 0 && swipesSoFar % EVERY === 0;

  if (dueANewOne && !genre) {
    const recent = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      WITH candidates AS (
        SELECT DISTINCT ON (t."artistId")
               t."id",
               t."createdAt"
        FROM "Track" t
        WHERE t."status" = 'DISCOVERY'::"TrackStatus"
          AND t."artistId" IS NOT NULL
          ${inSeason("t")}
          AND t."createdAt" > NOW() - MAKE_INTERVAL(days => ${WINDOW_DAYS})
          ${aiClause}
          AND NOT EXISTS (
            SELECT 1 FROM "FanSwipe" s
            WHERE s."trackId" = t."id" AND s."fanId" = ${fanId}
          )
        ORDER BY t."artistId", t."createdAt" DESC
      )
      SELECT "id"
      FROM candidates
      ORDER BY
        -- GREATEST guards the 0 that RANDOM() can return, where LN is -inf.
        (-LN(GREATEST(RANDOM(), 1e-9)))
        * EXP(EXTRACT(EPOCH FROM (NOW() - "createdAt")) / 86400.0 / ${HALF}) ASC
      LIMIT 1
    `);
    if (recent.length > 0) {
      const track = await prisma.track.findUnique({ where: { id: recent[0].id } });
      if (track) return NextResponse.json({ track, fresh: true });
    }
  }

  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT t."id"
    FROM "Track" t
    WHERE t."status" = 'DISCOVERY'::"TrackStatus"
      ${genreClause}
      ${inSeason("t")}
      ${aiClause}
      AND NOT EXISTS (
        SELECT 1 FROM "FanSwipe" s
        WHERE s."trackId" = t."id" AND s."fanId" = ${fanId}
      )
    ORDER BY RANDOM()
    LIMIT 1
  `);

  // Out of tracks in this genre, but not out of tracks overall — tell the
  // client so it can offer a way back rather than a dead end.
  if (rows.length === 0 && genre) {
    const anyLeft = await prisma.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`
      SELECT COUNT(*)::bigint AS n
      FROM "Track" t
      WHERE t."status" = 'DISCOVERY'::"TrackStatus"
        ${inSeason("t")}
        ${aiClause}
        AND NOT EXISTS (
          SELECT 1 FROM "FanSwipe" s
          WHERE s."trackId" = t."id" AND s."fanId" = ${fanId}
        )
    `);
    return NextResponse.json({
      track: null,
      genreExhausted: true,
      othersAvailable: Number(anyLeft[0]?.n ?? 0),
    });
  }

  if (rows.length === 0) return NextResponse.json({ track: null });

  // Re-read through the client so the response shape stays in sync with the
  // schema rather than being hand-maintained in raw SQL.
  const track = await prisma.track.findUnique({ where: { id: rows[0].id } });
  return NextResponse.json({ track });
}
