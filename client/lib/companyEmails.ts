import { prisma } from "./prisma";
import { companyRoundupEmail, companyWelcomeEmail, roundupText, sendEmail } from "./email";
import { companyAccountIds, rosterOf } from "./companyAccounts";
import { artistUnsubscribeUrl } from "./nudges";
import { createArtistLoginToken } from "./artistLoginLink";
import { leadersBetween } from "./scoutData";
import { settleFinishedWeeks } from "./battles";
import { recapDue } from "./weeklyRecap";
import { APP_URL } from "./appUrl";

/**
 * The only two emails a PR company, label or manager gets. See
 * ./companyAccounts for why.
 */

/**
 * How long a company has to be quiet before it is welcomed. An import of
 * thirty artists arrives over minutes, and the welcome has to list all of
 * them, so it waits for an hour with nothing new.
 */
export const WELCOME_QUIET_MINUTES = 60;

/**
 * The first week a company roundup covers: Sunday 27 December 2026, midnight
 * Central, so the first one goes out Sunday 3 January. The curator-list import
 * lands the week before, and a roundup straight after the welcome would only
 * repeat it (Jerrett, 20 Dec 2026).
 */
export const FIRST_ROUNDUP_WEEK = new Date("2026-12-27T06:00:00Z");

/** Run hourly. Welcomes each company whose artists have finished arriving. */
export async function sendCompanyWelcomes(opts: { limit?: number; appUrl?: string } = {}) {
  const appUrl = opts.appUrl ?? APP_URL;
  const ids = await companyAccountIds();
  if (ids.length === 0) return { eligible: 0, sent: 0, failed: 0 };

  const quietSince = new Date(Date.now() - WELCOME_QUIET_MINUTES * 60 * 1000);
  const due = await prisma.artist.findMany({
    where: {
      id: { in: ids },
      companyWelcomeAt: null,
      emailOptOut: false,
      tracks: { some: { status: { not: "REJECTED" } }, none: { createdAt: { gte: quietSince } } },
    },
    select: { id: true, email: true },
    take: opts.limit ?? 15,
  });

  let sent = 0;
  let failed = 0;
  for (const c of due) {
    // Claimed before sending, so two runs at once cannot both welcome them.
    const claim = await prisma.artist.updateMany({
      where: { id: c.id, companyWelcomeAt: null },
      data: { companyWelcomeAt: new Date() },
    });
    if (claim.count === 0) continue;

    const roster = await rosterOf(c.id);
    const link = await createArtistLoginToken(c.email, 24 * 60).catch(() => null);
    const pageUrl = link && link.ok ? `${appUrl}/artist/verify?token=${encodeURIComponent(link.token)}` : null;

    const result = await sendEmail(
      c.email,
      companyWelcomeEmail({
        roster: roster.map((a) => ({ name: a.name, songs: a.songs.map((s) => s.title) })),
        pageUrl,
        unsubscribeUrl: artistUnsubscribeUrl(c.id, appUrl),
        appUrl,
      }),
      { artist: true, company: true }
    );
    if (result.ok) {
      sent += 1;
      await new Promise((x) => setTimeout(x, 150));
    } else {
      if (!result.later) failed += 1;
      // Not sent, so not welcomed: the next run tries again.
      await prisma.artist.update({ where: { id: c.id }, data: { companyWelcomeAt: null } }).catch(() => {});
    }
  }
  return { eligible: due.length, sent, failed };
}

const quoted = (title: string) => `"${roundupText(title)}"`;

/** What happened to one company's artists in a week, by artist. Empty when nothing did. */
export async function roundupFor(
  accountId: string,
  week: { start: Date; end: Date },
  chart: Awaited<ReturnType<typeof leadersBetween>>
): Promise<{ name: string; lines: string[] }[]> {
  const roster = await rosterOf(accountId);
  if (roster.length === 0) return [];

  const nameOfTrack = new Map<string, string>();
  for (const a of roster) for (const s of a.songs) nameOfTrack.set(s.id, a.name.toLowerCase());
  const trackIds = [...nameOfTrack.keys()];

  const lines = new Map<string, string[]>(roster.map((a) => [a.name.toLowerCase(), []]));
  const add = (key: string | undefined, line: string) => {
    if (key && lines.has(key)) lines.get(key)!.push(line);
  };

  // Chart places, as the public chart shows them.
  chart.artists.forEach((e, i) => {
    if (e.artistId === accountId) add(e.name.trim().toLowerCase(), `Placed #${i + 1} on Top Artists.`);
  });
  chart.aiArtists.forEach((e, i) => {
    if (e.artistId === accountId) add(e.name.trim().toLowerCase(), `Placed #${i + 1} on AI Artists.`);
  });

  // The week's winners, where already decided.
  const winners = await prisma.chartWinner.findMany({
    where: { weekStart: week.start, artistId: accountId },
    select: { artistName: true, kind: true },
  });
  for (const w of winners) {
    add(
      w.artistName.trim().toLowerCase(),
      `Won the week on ${w.kind === "ai" ? "AI Artists" : "Top Artists"}, which earns a full write-up on Music On The Rox.`
    );
  }

  // Battles from the week. One nobody voted in was not fought and is left out.
  const battles = await prisma.battle.findMany({
    where: {
      weekStart: { gte: week.start, lt: week.end },
      settledAt: { not: null },
      cancelledAt: null,
      OR: [{ trackAId: { in: trackIds } }, { trackBId: { in: trackIds } }],
    },
    select: { trackAId: true, trackBId: true, winnerId: true, votesA: true, votesB: true, forfeitAt: true },
  });
  const titleOf = new Map<string, string>();
  for (const a of roster) for (const s of a.songs) titleOf.set(s.id, s.title);
  for (const b of battles) {
    for (const side of [b.trackAId, b.trackBId]) {
      if (!nameOfTrack.has(side)) continue;
      const title = quoted(titleOf.get(side) ?? "");
      if (b.winnerId === side) add(nameOfTrack.get(side), `${title} won its battle.`);
      else if (b.winnerId) add(nameOfTrack.get(side), `${title} lost its battle.`);
      else if (b.votesA + b.votesB > 0) add(nameOfTrack.get(side), `${title} tied its battle.`);
    }
  }

  // Songs that went on MOTR that week.
  for (const a of roster) {
    const fresh = a.songs.filter((s) => s.createdAt >= week.start && s.createdAt < week.end);
    if (fresh.length) add(a.name.toLowerCase(), `New on MOTR: ${fresh.map((s) => quoted(s.title)).join(", ")}.`);
  }

  return roster
    .map((a) => ({ name: a.name, lines: lines.get(a.name.toLowerCase()) ?? [] }))
    .filter((a) => a.lines.length > 0);
}

/**
 * Run hourly on Sundays, alongside the artist recap and in the same window.
 * Each company is marked with the week once handled, so later runs carry on
 * from where an earlier one stopped and nobody is written to twice.
 */
export async function sendCompanyRoundups(opts: { force?: boolean; appUrl?: string } = {}) {
  const appUrl = opts.appUrl ?? APP_URL;
  const { due, week, why } = recapDue();
  if (!due && !opts.force) return { skipped: why, week: week.label, eligible: 0, sent: 0, failed: 0 };
  // Not even when forced: this is a decision about dates, not timing.
  if (week.start < FIRST_ROUNDUP_WEEK) {
    return { skipped: "Company roundups start Sunday 3 January 2027.", week: week.label, eligible: 0, sent: 0, failed: 0 };
  }

  // The week's battles have to be counted before they can be reported.
  await settleFinishedWeeks().catch(() => 0);

  const ids = await companyAccountIds();
  const companies = await prisma.artist.findMany({
    where: {
      id: { in: ids },
      emailOptOut: false,
      OR: [{ companyDigestWeek: null }, { companyDigestWeek: { lt: week.start } }],
    },
    select: { id: true, email: true },
  });
  if (companies.length === 0) return { skipped: null, week: week.label, eligible: 0, sent: 0, failed: 0 };

  const chart = await leadersBetween(week.start, week.end);
  let sent = 0;
  let failed = 0;
  const started = Date.now();

  for (const c of companies) {
    // Inside the request's time limit; the next hourly run carries on.
    if (Date.now() - started > 8000) break;
    const artists = await roundupFor(c.id, week, chart);
    if (artists.length > 0) {
      const result = await sendEmail(
        c.email,
        companyRoundupEmail({ week: week.label, artists, unsubscribeUrl: artistUnsubscribeUrl(c.id, appUrl), appUrl }),
        { artist: true, company: true }
      );
      if (!result.ok) {
        if (!result.later) failed += 1;
        continue;
      }
      sent += 1;
      await new Promise((x) => setTimeout(x, 150));
    }
    // Marked even when there was nothing to say, so the week is not looked at again.
    await prisma.artist.update({ where: { id: c.id }, data: { companyDigestWeek: week.start } }).catch(() => {});
  }

  return { skipped: null, week: week.label, eligible: companies.length, sent, failed };
}
