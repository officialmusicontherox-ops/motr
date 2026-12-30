import { prisma } from "./prisma";

/**
 * Winners whose announcement has been started and not yet sent, because they
 * had already had an email that day. Theirs goes first the next day.
 */
export async function winnersWaiting(): Promise<string[]> {
  const row = await prisma.chartBlastSend.findFirst({
    where: { sentOn: { startsWith: "winner:" }, doneAt: null },
    orderBy: { sentAt: "desc" },
    select: { queue: true, cursor: true },
  });
  if (!row?.queue) return [];
  try {
    return (JSON.parse(row.queue) as { email: string }[]).slice(row.cursor).map((p) => p.email);
  } catch {
    return [];
  }
}
