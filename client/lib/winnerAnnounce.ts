import { prisma } from "./prisma";
import { CHART_TZ, weekOf } from "./weekWindow";
import { sendEmail, chartWinnerEmail } from "./email";
import type { Recipient } from "./chartBlast";
import { artistUnsubscribeUrl } from "./nudges";
import { winnersWaiting } from "./winnersWaiting";

/**
 * Telling the week's winners they won, once their write-ups exist.
 *
 * The winners and nobody else: one email each, at most two a week. It used to
 * go to every listener and artist on the platform, until 28 December 2026.
 *
 * Goes out once a week. The claim row is what stops a corrected link, or a
 * second press, from mailing them again.
 */

/** One send per week, naming every winner that week. No schema change needed. */
function claimKey(weekStart: Date): string {
  return `winner:${weekStart.toISOString().slice(0, 10)}`;
}

function clockTime(at: Date) {
  return at.toLocaleString("en-US", {
    timeZone: CHART_TZ,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** Label for the seven days the winner won, "November 1 - November 7". */
function labelFor(weekStart: Date): string {
  return weekOf(new Date(weekStart.getTime() + 36 * 60 * 60 * 1000)).label;
}

export type WinnerAnnounceProgress = {
  total: number;
  cursor: number;
  sent: number;
  failed: number;
  done: boolean;
  skipped?: string;
  artistName?: string;
};

type Winner = Awaited<ReturnType<typeof prisma.chartWinner.findMany>>[number];

/** Top Artists first, then AI Artists, the same order as the Charts tab. */
function inOrder(ws: Winner[]): Winner[] {
  return [...ws].sort((x, y) => (x.kind === y.kind ? 0 : x.kind === "regular" ? -1 : 1));
}

/** What the email and the admin preview are given, one per chart. */
function forEmail(ws: Winner[]) {
  return inOrder(ws).map((w) => ({
    chart: w.kind === "ai" ? ("ai" as const) : ("regular" as const),
    artistName: w.artistName,
    writeUpUrl: w.writeUpUrl as string,
  }));
}

/**
 * The most recent locked week whose write-ups are all in, and which has not
 * been announced.
 *
 * All of them: from 22 November 2026 a week has a Top Artists winner and an
 * AI Artists winner, and the one email names both, so it waits until both
 * links are pasted. A week where only one chart had a winner needs only that
 * one. Most recent rather than oldest: if a week was missed, announcing it
 * weeks later as "this week's winner" would be wrong.
 */
async function pending() {
  const rows = await prisma.chartWinner.findMany({ orderBy: { weekStart: "desc" }, take: 10 });
  const weeks = new Map<string, Winner[]>();
  for (const r of rows) {
    const k = r.weekStart.toISOString();
    weeks.set(k, [...(weeks.get(k) ?? []), r]);
  }
  for (const ws of weeks.values()) {
    if (ws.some((w) => !w.writeUpUrl)) continue;
    const claimed = await prisma.chartBlastSend.findUnique({
      where: { sentOn: claimKey(ws[0].weekStart) },
    });
    if (!claimed?.doneAt) return { winners: inOrder(ws), claimed };
  }
  return { winners: null, claimed: null };
}

/**
 * The winners' own addresses. An account that won both charts gets one copy,
 * and a winner who unsubscribed gets none.
 */
async function winnerRecipients(ws: Winner[], appUrl: string): Promise<Recipient[]> {
  const ids = [...new Set(ws.flatMap((w) => (w.artistId ? [w.artistId] : [])))];
  const accounts = await prisma.artist.findMany({
    where: { id: { in: ids }, emailOptOut: false },
    select: { id: true, email: true, name: true },
  });
  return accounts
    .filter((a) => a.email.trim())
    .map((a) => ({
      email: a.email.trim(),
      name: a.name,
      unsubscribe: artistUnsubscribeUrl(a.id, appUrl),
    }));
}

/** "Name" or "Name and Name". */
function names(ws: { artistName: string }[]) {
  return ws.map((w) => w.artistName).join(" and ");
}

/** Who it would reach and what it would say. Sends nothing. */
export async function previewWinnerAnnounce(appUrl: string) {
  const { winners, claimed } = await pending();

  if (!winners) {
    const latest = await prisma.chartWinner.findFirst({ orderBy: { weekStart: "desc" } });
    const week = latest
      ? await prisma.chartWinner.findMany({ where: { weekStart: latest.weekStart } })
      : [];
    const missing = inOrder(week).filter((w) => !w.writeUpUrl);
    return {
      ready: false as const,
      reason: !latest
        ? "No week has been locked yet, so there is no winner to announce."
        : missing.length > 0
          ? `Waiting on the write-up for ${missing
              .map((w) => `${w.artistName} (${w.kind === "ai" ? "AI Artists" : "Top Artists"})`)
              .join(" and ")}. The email goes out once every winner for the week has one.`
          : "The latest winners have already been told.",
      recipients: 0,
    };
  }

  const people = await winnerRecipients(winners, appUrl);
  return {
    ready: true as const,
    artistName: names(winners),
    winners: forEmail(winners),
    weekLabel: labelFor(winners[0].weekStart),
    writeUpUrl: winners[0].writeUpUrl as string,
    recipients: people.length,
    unfinished:
      claimed && !claimed.doneAt
        ? { cursor: claimed.cursor, total: claimed.recipients, sent: claimed.sent }
        : null,
  };
}

/** Send it, and say how it went. */
export async function sendWinnerAnnounce(appUrl: string): Promise<WinnerAnnounceProgress> {
  const { winners } = await pending();
  if (!winners) {
    return {
      total: 0,
      cursor: 0,
      sent: 0,
      failed: 0,
      done: true,
      skipped:
        "Nothing to announce yet. The email goes out once both write-ups for the week are pasted in, and only once.",
    };
  }

  const key = claimKey(winners[0].weekStart);
  const artistName = names(winners);
  let row = await prisma.chartBlastSend.findUnique({ where: { sentOn: key } });

  if (row?.doneAt) {
    return {
      total: row.recipients,
      cursor: row.cursor,
      sent: row.sent,
      failed: row.failed,
      done: true,
      skipped: `${artistName} was already announced at ${clockTime(row.doneAt)}.`,
      artistName,
    };
  }

  if (!row) {
    const people = await winnerRecipients(winners, appUrl);
    if (people.length === 0) {
      return { total: 0, cursor: 0, sent: 0, failed: 0, done: true, skipped: "Neither winner has an address we can email." };
    }
    try {
      row = await prisma.chartBlastSend.create({
        data: {
          sentOn: key,
          weekLabel: labelFor(winners[0].weekStart),
          recipients: people.length,
          queue: JSON.stringify(people),
        },
      });
    } catch {
      row = await prisma.chartBlastSend.findUnique({ where: { sentOn: key } });
      if (!row) throw new Error("Could not claim this announcement.");
    }
  }

  let queue: Recipient[] | null = null;
  try {
    queue = row.queue ? JSON.parse(row.queue) : null;
  } catch {
    queue = null;
  }
  if (!queue) {
    queue = await winnerRecipients(winners, appUrl);
    await prisma.chartBlastSend.update({
      where: { id: row.id },
      data: { queue: JSON.stringify(queue), recipients: queue.length },
    });
  }

  // At most two, so all in one go. A winner who has already had an email today
  // stays in the queue, and the hourly job sends theirs the next day.
  let { sent, failed } = row;
  const told = queue.slice(0, row.cursor);
  const waiting: Recipient[] = [];
  for (const person of queue.slice(row.cursor)) {
    const result = await sendEmail(
      person.email,
      chartWinnerEmail({
        winners: forEmail(winners),
        weekLabel: row.weekLabel,
        unsubscribeUrl: person.unsubscribe,
      })
    );
    if (result.later) {
      waiting.push(person);
      continue;
    }
    told.push(person);
    if (result.ok) sent += 1;
    else failed += 1;
  }

  const cursor = told.length;
  const done = waiting.length === 0;
  await prisma.chartBlastSend.update({
    where: { id: row.id },
    data: { cursor, sent, failed, queue: JSON.stringify([...told, ...waiting]), doneAt: done ? new Date() : null },
  });

  return {
    total: queue.length,
    cursor,
    sent,
    failed,
    done,
    artistName,
    ...(done
      ? {}
      : {
          skipped: `${sent} sent. ${waiting.map((p) => p.name).join(" and ")} already had an email today, so theirs goes out by itself tomorrow.`,
        }),
  };
}

/** From the hourly job: finish an announcement that had to wait a day. */
export async function finishWinnerAnnounce(appUrl: string) {
  if ((await winnersWaiting()).length === 0) return { waiting: 0 };
  return sendWinnerAnnounce(appUrl);
}
