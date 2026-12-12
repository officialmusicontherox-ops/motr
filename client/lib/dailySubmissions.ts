import { prisma } from "./prisma";
import { dailySubmissionsEmail, sendEmail } from "./email";
import { periodWindow } from "./weekWindow";

/**
 * Yesterday's submissions, midnight to midnight Central, in one email to the
 * operator. Runs once a day, in the morning. Sends nothing on a day with no
 * submissions and no refusals.
 */
export async function sendDailySubmissions(now = new Date()) {
  const to = process.env.EMAIL_REPLY_TO;
  if (!to) return { sent: false, reason: "EMAIL_REPLY_TO is not set" };

  const today = periodWindow("day", now);
  const day = periodWindow("day", new Date(today.start.getTime() - 1));
  const range = { gte: day.start, lt: day.end };

  const [tracks, refused] = await Promise.all([
    prisma.track.findMany({
      where: { createdAt: range },
      select: { title: true, artistName: true, genre: true, aiGenerated: true, artist: { select: { email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.refusedSubmission.findMany({
      where: { status: "PENDING", updatedAt: range },
      select: { spotifyUrl: true, artistEmail: true, reason: true },
      orderBy: { updatedAt: "asc" },
    }),
  ]);

  if (tracks.length === 0 && refused.length === 0) return { sent: false, reason: "nothing submitted" };

  const dayLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(day.start);

  const mail = dailySubmissionsEmail({
    dayLabel,
    added: tracks.map((t) => ({
      title: t.title,
      artistName: t.artistName,
      genre: t.genre,
      aiGenerated: t.aiGenerated,
      submitterEmail: t.artist?.email ?? null,
    })),
    refused: refused.map((r) => ({ url: r.spotifyUrl, artistEmail: r.artistEmail, reason: r.reason })),
  });
  const result = await sendEmail(to, mail, { transactional: true });
  return { sent: result.ok, tracks: tracks.length, refused: refused.length };
}
