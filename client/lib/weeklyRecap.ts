import { emailedToday, low } from "./emailDay";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { lastCompleteWeek, CHART_TZ, type Week } from "./weekWindow";
import { leadersBetween } from "./scoutData";
import { CHART_START } from "./weekWindow";
import { sendEmail, weeklyRecapEmail, type Attachment } from "./email";
import { renderShareCard } from "./shareCard";

/**
 * What each artist's week came to, sent on a Sunday morning.
 *
 * Only to artists something happened to. An artist who placed is told where,
 * and gets a graphic saying so, because the person most likely to promote
 * MOTR this week is the one who just did well on it. An artist who did not
 * place is told their own number instead. An artist whose music was not kept
 * at all is told nothing: a weekly note amounting to "nobody listened" is how
 * a mailing list dies.
 */

/** Nothing before this. The chart needs enough in it to be worth reading. */
export const RECAP_START = CHART_START;

/**
 * Position comes from the public chart, never from a second calculation.
 *
 * An artist who is told "#6" opens the chart to check, so the two have to
 * agree by construction rather than by two rules that happen to match today.
 * leadersBetween is what /api/charts renders, including its tiebreak and its
 * cut at ten, and including artists who have opted out of email: leaving them
 * out here would shift everyone below them up a place and the email would
 * contradict the page.
 */

type Row = { artistId: string; name: string; email: string; saves: bigint; fullListens: bigint; verdicts: bigint; topTrack: string | null };

/** Every artist with a save in the week, best first. */
async function weekStandings(week: Week) {
  return prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT t."artistId" AS "artistId",
      MIN(a."name") AS name,
      MIN(a."email") AS email,
      COUNT(*) FILTER (WHERE s."direction" = 'RIGHT')::bigint AS saves,
      COUNT(*) FILTER (WHERE s."direction" = 'RIGHT' AND s."weight" > 1)::bigint AS "fullListens",
      COUNT(s."id")::bigint AS verdicts,
      (ARRAY_AGG(t."title" ORDER BY t."fanRightSwipes" DESC))[1] AS "topTrack"
    FROM "Track" t
    JOIN "Artist" a ON a."id" = t."artistId"
    JOIN "FanSwipe" s ON s."trackId" = t."id"
    WHERE t."artistId" IS NOT NULL
      AND t."status" <> 'REJECTED'
      AND a."emailOptOut" = false
      AND s."createdAt" >= ${week.start}
      AND s."createdAt" < ${week.end}
    GROUP BY t."artistId"
    HAVING COUNT(*) FILTER (WHERE s."direction" = 'RIGHT') > 0
    ORDER BY saves DESC, verdicts DESC
  `);
}

export type Recap = {
  artistId: string;
  name: string;
  email: string;
  saves: number;
  /** Of those saves, how many heard the clip out. Those count double. */
  fullListens: number;
  position: number | null;
  /** Which chart `position` is on. An artist on both is told their better place. */
  chart: "regular" | "ai";
  /** Their best-performing track that week, for the graphic. */
  track: { id: string; title: string; artworkUrl: string | null } | null;
};

/**
 * Who has not had the Sunday recap yet, while it can still go out: from the
 * start of Sunday to Monday afternoon. Other automatic emails wait for it.
 */
export async function recapsOwed(now = new Date()): Promise<string[]> {
  const week = lastCompleteWeek(now);
  if (week.start < RECAP_START || now.getTime() > week.end.getTime() + 39 * 60 * 60 * 1000) return [];
  const [rows, already] = await Promise.all([
    weekStandings(week),
    prisma.weeklyRecapSend.findMany({ where: { weekStart: week.start }, select: { artistId: true } }),
  ]);
  const sent = new Set(already.map((a) => a.artistId));
  return rows.filter((r) => !sent.has(r.artistId)).map((r) => r.email);
}

/** The better of an artist's two chart places, and which chart it is on. */
function placeFor(regular: number | null, ai: number | null): { position: number | null; chart: "regular" | "ai" } {
  if (ai !== null && (regular === null || ai < regular)) return { position: ai, chart: "ai" };
  return { position: regular, chart: "regular" };
}

/** Who would be written to for a given week, and what each would be told. */
export async function recapsFor(week: Week): Promise<Recap[]> {
  const rows = await weekStandings(week);
  const already = await prisma.weeklyRecapSend.findMany({
    where: { weekStart: week.start },
    select: { artistId: true },
  });
  const sent = new Set(already.map((a) => a.artistId));

  const chart = await leadersBetween(week.start, week.end);
  const rankOf = new Map(chart.artists.map((a, i) => [a.artistId, i + 1]));
  const aiRankOf = new Map(chart.aiArtists.map((a, i) => [a.artistId, i + 1]));

  const out: Recap[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (sent.has(r.artistId)) continue;

    const track = r.topTrack
      ? await prisma.track.findFirst({
          where: { artistId: r.artistId, title: r.topTrack },
          select: { id: true, title: true, artworkUrl: true },
        })
      : null;

    out.push({
      artistId: r.artistId,
      name: r.name,
      email: r.email,
      saves: Number(r.saves),
      fullListens: Number(r.fullListens),
      ...placeFor(rankOf.get(r.artistId) ?? null, aiRankOf.get(r.artistId) ?? null),
      track,
    });
  }
  // Chart order, placed first. The batch is read top down when it is checked.
  out.sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || b.saves - a.saves);
  return out;
}

/** Whether a recap is due right now, and for which week. */
export function recapDue(now = new Date()): { due: boolean; week: Week; why: string } {
  const week = lastCompleteWeek(now);

  if (week.start < RECAP_START) {
    return { due: false, week, why: `The weekly recap starts on 1 November 2026.` };
  }

  // Sunday morning in the chart's own zone, so the schedule can run hourly
  // and not care which side of a daylight-saving change it is on.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CHART_TZ,
    weekday: "short",
    hour: "numeric",
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? -1) % 24;

  // Monday finishes anybody who had already had an email on Sunday.
  if (weekday !== "Sun" && weekday !== "Mon") return { due: false, week, why: `Recaps go out on Sunday (it is ${weekday}).` };
  // From 10am, with the next few hourly runs finishing anything the first
  // one did not reach. Each run skips whoever already has theirs.
  if (hour < 10 || hour > 14) return { due: false, week, why: `Recaps go out from 10am Central (it is ${hour}:00).` };

  return { due: true, week, why: "" };
}

async function cardFor(r: Recap, position: number): Promise<Attachment[]> {
  if (!r.track) return [];
  try {
    // Square rather than story: a chart result gets posted to a feed as often
    // as to a story, and it is less than half the weight.
    const res = await renderShareCard({
      trackId: r.track.id,
      title: r.track.title,
      artistName: r.name,
      artworkUrl: r.track.artworkUrl,
      square: true,
    });
    return [
      {
        filename: `motr-number-${position}-this-week.png`,
        content: Buffer.from(await res.arrayBuffer()),
      },
    ];
  } catch {
    // A graphic that will not draw must not cost them the email.
    return [];
  }
}

export async function sendWeeklyRecaps(appUrl: string, opts: { force?: boolean } = {}) {
  const { due, week, why } = recapDue();
  if (!due && !opts.force) return { skipped: why, week: week.label, eligible: 0, sent: 0, failed: 0 };

  const had = await emailedToday();
  const recaps = (await recapsFor(week)).filter((r) => !had.has(low(r.email)));
  let sent = 0;
  let failed = 0;
  const started = Date.now();

  for (const r of recaps) {
    // Stop inside the request's time limit; the next hourly run carries on.
    if (Date.now() - started > 8000) break;
    const attachments = r.position ? await cardFor(r, r.position) : [];
    const result = await sendEmail(
      r.email,
      weeklyRecapEmail({
        name: r.name,
        week: week.label,
        position: r.position,
        chart: r.chart,
        saves: r.saves,
        fullListens: r.fullListens,
        trackTitle: r.track?.title ?? null,
        attachments,
        appUrl,
      }),
      { artist: true }
    );

    if (!result.ok) {
      if (!result.later) failed += 1;
      continue;
    }
    sent += 1;
    // Under Resend's ten-a-second limit, leaving room for anything else
    // sending at the same moment.
    await new Promise((x) => setTimeout(x, 150));
    // Written as it goes, so a retry after a partial failure never mails
    // anyone twice.
    await prisma.weeklyRecapSend
      .create({ data: { artistId: r.artistId, weekStart: week.start, position: r.position } })
      .catch(() => {});
  }

  return { skipped: null, week: week.label, eligible: recaps.length, sent, failed };
}
