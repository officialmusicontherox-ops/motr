import { prisma } from "./prisma";
import { battleOpenEmail } from "./email";
import { isEmailAddress } from "./emailAddress";
import { artistUnsubscribeUrl } from "./nudges";
import { battleHousekeeping, battleWeek } from "./battles";
import { busy, byAccount, mailAccounts, type MailOptions } from "./battleMail";
import { awaitingResult } from "./battleResults";
import { low } from "./emailDay";

/**
 * Telling artists their song is in a battle this week.
 *
 * There is no separate record of the mailing. Each battle carries a marker
 * per side for when that side's artist was told, and the send works from
 * whichever markers are still empty. That makes three things true without
 * any extra bookkeeping: nobody is written to twice, a battle paired later
 * in the week is picked up by the next send, and a send that was interrupted
 * carries on from where it stopped.
 *
 * One email per account, listing every song of theirs in a battle, so a
 * manager who submits for several artists hears once.
 *
 * An artist who was in last week's battles hears how that went first, and
 * gets this one another day; see lib/emailDay.ts.
 */

const BATCH_BUDGET_MS = 4500;

/** Every account still to be told, with the songs to tell them about. */
export async function pendingBattleNotices(now = new Date()) {
  const battles = await prisma.battle.findMany({
    where: {
      weekStart: battleWeek(now).start,
      cancelledAt: null,
      settledAt: null,
      OR: [{ notifiedAAt: null }, { notifiedBAt: null }],
    },
    orderBy: { createdAt: "asc" },
  });
  return byAccount(
    battles.flatMap((b) => [
      ...(b.notifiedAAt ? [] : [{ battleId: b.id, side: "A" as const, trackId: b.trackAId }]),
      ...(b.notifiedBAt ? [] : [{ battleId: b.id, side: "B" as const, trackId: b.trackBId }]),
    ])
  );
}

/** Those who can be told today, and how many have to wait for tomorrow. */
async function readyToday(now: Date) {
  const pending = await pendingBattleNotices(now);
  if (pending.length === 0) return { ready: pending, waiting: 0 };
  const [wait, owed] = await Promise.all([busy(now), awaitingResult()]);
  const ready = pending.filter((p) => !wait.has(low(p.email ?? "")) && !owed.has(p.artistId));
  return { ready, waiting: pending.length - ready.length };
}

export type BattleNoticeProgress = {
  remaining: number;
  sent: number;
  failed: number;
  skipped: number;
  done: boolean;
};

/** What the button would do, without doing it. */
export async function previewBattleNotice() {
  await battleHousekeeping();
  const week = battleWeek();
  const { ready, waiting } = await readyToday(new Date());
  const battles = await prisma.battle.count({ where: { weekStart: week.start, cancelledAt: null } });
  const reachable = ready.filter((p) => !p.optedOut && isEmailAddress(p.email)).length;
  return { weekLabel: week.label, battles, toSend: reachable, unreachable: ready.length - reachable, waiting };
}

/**
 * Email each artist the link to their battle.
 *
 * Runs on its own after Battles requests (see app/api/battles/next), so a
 * battle is announced as soon as it is paired: the Sunday the week opens,
 * or mid-week when a new artist is paired. The admin button calls the same
 * thing and is only needed to hurry it along.
 */
export async function sendBattleNotice(
  appUrl: string,
  opts: { budgetMs?: number; housekeeping?: boolean; now?: Date; send?: MailOptions["send"] } = {}
): Promise<BattleNoticeProgress> {
  if (opts.housekeeping !== false) await battleHousekeeping();
  const now = opts.now ?? new Date();
  const { ready } = await readyToday(now);

  const run = await mailAccounts(
    "notified",
    ready,
    (a) =>
      battleOpenEmail({
        songs: a.songs.map((s) => ({
          title: s.title,
          artistName: s.artistName,
          url: `${appUrl}/battles?b=${s.battleId}&s=${s.side}`,
        })),
        unsubscribeUrl: artistUnsubscribeUrl(a.artistId, appUrl),
      }),
    { budgetMs: opts.budgetMs ?? BATCH_BUDGET_MS, now, send: opts.send }
  );
  return { ...run, done: run.remaining <= 0 };
}
