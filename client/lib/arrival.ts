import { prisma } from "./prisma";

/**
 * Notes that a brand-new listener reached MOTR through an artist's link.
 *
 * This is what "brought in" counts. It used to be inferred from whichever
 * song a new listener happened to swipe first, which credited artists for
 * whoever the feed served them to. Now it is written down at the moment an
 * artist's link actually delivers someone.
 *
 * Only counted for an account that is new and has done nothing yet: made in
 * the last couple of hours, no swipes, no battle votes, nothing recorded
 * before. A listener who used MOTR anonymously and then signed in arrives
 * with their old swipes already on the account, so they are never counted.
 * Set once; the first artist link to deliver someone keeps the credit.
 */
const NEW_FOR_MS = 2 * 60 * 60 * 1000;

export async function recordArrival(
  fanId: string,
  via: "song" | "battle",
  trackId: string,
  battleId: string | null = null
) {
  const voted = await prisma.battleVote.count({ where: { fanId } });
  if (voted > 0) return;
  await prisma.fan.updateMany({
    where: {
      id: fanId,
      arrivedVia: null,
      createdAt: { gte: new Date(Date.now() - NEW_FOR_MS) },
      swipes: { none: {} },
    },
    data: { arrivedVia: via, arrivedTrackId: trackId, arrivedBattleId: battleId, arrivedAt: new Date() },
  });
}
