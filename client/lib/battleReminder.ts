import { prisma } from "./prisma";
import { Prisma } from "@prisma/client";
import { EMAIL_GROUP_MAX, battleReminderEmail, sendArtistGroup } from "./email";
import { isEmailAddress } from "./emailAddress";
import { artistUnsubscribeUrl } from "./nudges";
import { battleWeek } from "./battles";

/**
 * The Wednesday reminder: every artist whose battle is still open gets
 * their link again. One email per account, listing each open battle.
 *
 * Runs from the hourly cron on Wednesdays, a hundred emails to a request, so
 * a full week goes out in the first run or two. Each side carries a marker
 * that is claimed before sending, so a run that stops partway is finished by
 * the next hour's run and nobody is written to twice. Only sides that were
 * already told their battle is open are reminded, so a battle paired that
 * same morning does not get two emails in a row.
 */

type Side = { battleId: string; side: "A" | "B" };

/** Take these sides for this run. Returns the ones no other run had taken. */
async function claim(sides: Side[]): Promise<Set<string>> {
  const ids = (side: "A" | "B") => sides.filter((s) => s.side === side).map((s) => s.battleId);
  const [a, b] = [ids("A"), ids("B")];
  const [wonA, wonB] = await Promise.all([
    a.length
      ? prisma.$queryRaw<{ id: string }[]>(Prisma.sql`UPDATE "Battle" SET "remindedAAt" = NOW() WHERE "id" IN (${Prisma.join(a)}) AND "remindedAAt" IS NULL RETURNING "id"`)
      : [],
    b.length
      ? prisma.$queryRaw<{ id: string }[]>(Prisma.sql`UPDATE "Battle" SET "remindedBAt" = NOW() WHERE "id" IN (${Prisma.join(b)}) AND "remindedBAt" IS NULL RETURNING "id"`)
      : [],
  ]);
  return new Set([...wonA.map((r) => `${r.id}A`), ...wonB.map((r) => `${r.id}B`)]);
}

/** Hand sides back for the next run, when their email certainly did not go. */
async function release(sides: Side[]) {
  const ids = (side: "A" | "B") => sides.filter((s) => s.side === side).map((s) => s.battleId);
  await Promise.all([
    prisma.battle.updateMany({ where: { id: { in: ids("A") } }, data: { remindedAAt: null } }),
    prisma.battle.updateMany({ where: { id: { in: ids("B") } }, data: { remindedBAt: null } }),
  ]);
}

function isWednesdayCentral(now: Date) {
  return (
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short" }).format(now) === "Wed"
  );
}

export async function sendBattleReminders(appUrl: string, budgetMs = 6000, now = new Date()) {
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
  for (let i = 0; i < list.length; i += EMAIL_GROUP_MAX) {
    if (Date.now() - started > budgetMs) break;
    const group = list.slice(i, i + EMAIL_GROUP_MAX);

    // Claimed first so a second run cannot send it too.
    const won = await claim(group.flatMap((a) => a.songs));
    const due = group
      .map((a) => ({ ...a, songs: a.songs.filter((s) => won.has(s.battleId + s.side)) }))
      .filter((a) => a.songs.length > 0 && !a.optedOut && isEmailAddress(a.email));

    const outcomes = await sendArtistGroup(
      due.map((a) => ({
        to: a.email!,
        template: battleReminderEmail({
          songs: a.songs.map((s) => ({
            title: s.title,
            artistName: s.artistName,
            url: `${appUrl}/battles?b=${s.battleId}&s=${s.side}`,
          })),
          unsubscribeUrl: artistUnsubscribeUrl(a.artistId, appUrl),
        }),
      }))
    ).catch((e) => {
      // Only the lookups before the send can throw, so nothing went out.
      console.error("[battle reminder] group not sent:", e);
      return due.map(() => "retry" as const);
    });
    const again = due.filter((_, n) => outcomes[n] === "retry");
    if (again.length) await release(again.flatMap((a) => a.songs));

    sent += outcomes.filter((o) => o === "sent").length;
    failed += outcomes.filter((o) => o === "failed").length;
    handled += group.length - again.length;
    // Refused outright: the next hour's run tries again, not this one.
    if (again.length) break;
  }
  return { sent, failed, remaining: list.length - handled };
}
