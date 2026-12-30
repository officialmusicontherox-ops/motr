import { prisma } from "./prisma";
import { battleLostEmail, battleResultsEmail, battleTieEmail, battleWonEmail } from "./email";
import { artistUnsubscribeUrl } from "./nudges";
import { byAccount, emailedToday, mailAccounts, type MailOptions } from "./battleMail";

/**
 * Tells each artist how their battle went, as soon as it is decided.
 *
 * A battle is decided when its week closes, or mid-week when the other
 * song is pulled. Either way it becomes settled, and every settled battle
 * with a side not yet told is picked up here. Run after a Battles request
 * has been answered, so it rides on traffic the app already has: no timer,
 * and no extra wake-ups for the database.
 *
 * One email per account, however many of its songs were in a battle. A
 * battle that closes with no winner, a tie or one nobody voted in, gets the
 * tie email on both sides. A pulled song is marked done and not mentioned.
 *
 * Bounded per call, because a request has about ten seconds in all.
 */
const BUDGET_MS = 4000;
const APP = "https://app.musicontherox.com";

/** Every settled side whose artist has not had the result. */
async function pendingSides() {
  const battles = await prisma.battle.findMany({
    where: {
      settledAt: { not: null },
      cancelledAt: null,
      OR: [{ resultSentAAt: null }, { resultSentBAt: null }],
    },
    orderBy: { settledAt: "asc" },
    select: { id: true, trackAId: true, trackBId: true, winnerId: true, resultSentAAt: true, resultSentBAt: true },
  });
  return battles.flatMap((b) =>
    (["A", "B"] as const).flatMap((side) => {
      if (side === "A" ? b.resultSentAAt : b.resultSentBAt) return [];
      const trackId = side === "A" ? b.trackAId : b.trackBId;
      const outcome = !b.winnerId ? ("tie" as const) : b.winnerId === trackId ? ("won" as const) : ("lost" as const);
      return [{ battleId: b.id, side, trackId, outcome }];
    })
  );
}

/** Artists still owed a result, who hear that before anything newer. */
export async function awaitingResult(): Promise<Set<string>> {
  return new Set((await byAccount(await pendingSides())).map((a) => a.artistId));
}

export async function sendBattleResults(
  opts: { now?: Date; send?: MailOptions["send"]; budgetMs?: number } = {}
): Promise<{ sent: number; skipped: number }> {
  const pending = await pendingSides();
  if (pending.length === 0) return { sent: 0, skipped: 0 };
  const now = opts.now ?? new Date();

  const all = await byAccount(pending);
  // Marked done so they are not looked at again: a song that was pulled, and
  // one with no account to write to.
  const placed = new Set(all.flatMap((a) => a.songs.map((s) => s.battleId + s.side)));
  const pulled = new Set(
    all.flatMap((a) => a.songs.filter((s) => s.status === "REJECTED").map((s) => s.battleId + s.side))
  );
  // Epoch, not now: nothing was sent, so it must not count as today's email.
  for (const s of pending.filter((p) => pulled.has(p.battleId + p.side) || !placed.has(p.battleId + p.side))) {
    await prisma.battle.updateMany({
      where: { id: s.battleId },
      data: s.side === "A" ? { resultSentAAt: new Date(0) } : { resultSentBAt: new Date(0) },
    });
  }

  const had = await emailedToday(now);
  const accounts = all
    .map((a) => ({ ...a, songs: a.songs.filter((s) => s.status !== "REJECTED") }))
    .filter((a) => a.songs.length > 0 && !had.has(a.artistId));

  const { sent, skipped, failed } = await mailAccounts(
    "resultSent",
    accounts,
    (a) => {
      const unsubscribeUrl = artistUnsubscribeUrl(a.artistId, APP);
      if (a.songs.length > 1) return battleResultsEmail({ songs: a.songs, unsubscribeUrl });
      const { title, outcome } = a.songs[0];
      const one = outcome === "tie" ? battleTieEmail : outcome === "won" ? battleWonEmail : battleLostEmail;
      return one({ title, unsubscribeUrl });
    },
    { budgetMs: opts.budgetMs ?? BUDGET_MS, now, send: opts.send }
  );
  return { sent, skipped: skipped + failed };
}
