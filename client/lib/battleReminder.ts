import { prisma } from "./prisma";
import { battleReminderEmail, sendEmail } from "./email";
import { isEmailAddress } from "./emailAddress";
import { artistUnsubscribeUrl } from "./nudges";
import { battleWeek } from "./battles";

/**
 * The Wednesday reminder: every artist whose battle is still open gets
 * their link again. One email per account, listing each open battle.
 *
 * Runs from the hourly cron on Wednesdays. Each side carries a marker that
 * is claimed before sending, so a run that stops partway is finished by the
 * next hour's run and nobody is written to twice. Only sides that were
 * already told their battle is open are reminded, so a battle paired that
 * same morning does not get two emails in a row.
 */

const PACE_MS = 550;

function isWednesdayCentral(now: Date) {
  return (
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short" }).format(now) === "Wed"
  );
}

export async function sendBattleReminders(appUrl: string, budgetMs = 7000) {
  const now = new Date();
  if (!isWednesdayCentral(now)) return { skipped: "Not Wednesday in Central time.", sent: 0, failed: 0, remaining: 0 };

  const week = battleWeek(now);
  const battles = await prisma.battle.findMany({
    where: {
      weekStart: week.start,
      cancelledAt: null,
      settledAt: null,
      forfeitAt: null,
      OR: [
        { remindedAAt: null, notifiedAAt: { not: null } },
        { remindedBAt: null, notifiedBAt: { not: null } },
      ],
    },
    orderBy: { createdAt: "asc" },
  });
  const sides = battles.flatMap((b) => [
    ...(b.remindedAAt || !b.notifiedAAt ? [] : [{ battleId: b.id, side: "A" as const, trackId: b.trackAId }]),
    ...(b.remindedBAt || !b.notifiedBAt ? [] : [{ battleId: b.id, side: "B" as const, trackId: b.trackBId }]),
  ]);
  if (sides.length === 0) return { sent: 0, failed: 0, remaining: 0 };

  const tracks = await prisma.track.findMany({
    where: { id: { in: sides.map((s) => s.trackId) } },
    select: { id: true, title: true, artistName: true, artist: { select: { id: true, email: true, emailOptOut: true } } },
  });
  const byId = new Map(tracks.map((t) => [t.id, t]));

  type Acct = { artistId: string; email: string | null; optedOut: boolean; songs: { battleId: string; side: "A" | "B"; title: string; artistName: string }[] };
  const accounts = new Map<string, Acct>();
  for (const s of sides) {
    const t = byId.get(s.trackId);
    if (!t?.artist) continue;
    const cur = accounts.get(t.artist.id) ?? { artistId: t.artist.id, email: t.artist.email, optedOut: t.artist.emailOptOut, songs: [] };
    cur.songs.push({ battleId: s.battleId, side: s.side, title: t.title, artistName: t.artistName });
    accounts.set(t.artist.id, cur);
  }

  const started = Date.now();
  let sent = 0;
  let failed = 0;
  let handled = 0;
  const list = [...accounts.values()];
  for (const a of list) {
    if (Date.now() - started > budgetMs) break;
    handled += 1;

    // Claim each side first so a second run cannot send it too.
    const won: Acct["songs"] = [];
    for (const s of a.songs) {
      const field = s.side === "A" ? "remindedAAt" : "remindedBAt";
      const r = await prisma.battle.updateMany({ where: { id: s.battleId, [field]: null }, data: { [field]: new Date() } });
      if (r.count === 1) won.push(s);
    }
    if (won.length === 0 || a.optedOut || !isEmailAddress(a.email)) continue;

    const result = await sendEmail(
      a.email,
      battleReminderEmail({
        songs: won.map((s) => ({ title: s.title, artistName: s.artistName, url: `${appUrl}/battles?b=${s.battleId}&s=${s.side}` })),
        unsubscribeUrl: artistUnsubscribeUrl(a.artistId, appUrl),
      }),
      { artist: true }
    );
    if (result.ok) sent += 1;
    else failed += 1;
    await new Promise((r) => setTimeout(r, PACE_MS));
  }
  return { sent, failed, remaining: list.length - handled };
}
