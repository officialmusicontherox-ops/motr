import { prisma } from "./prisma";
import { sendEmail, spotlightReminderEmail } from "./email";
import { isEmailAddress } from "./emailAddress";
import { unsubscribeUrl } from "./nudges";

/**
 * A reminder to every listener holding Spotlights they have not spent.
 *
 * A button, sent whenever the admin chooses, so it is not once-only. Each
 * press walks the holders in id order a batch at a time; the button passes
 * back the last id it reached, so a batch cut short by the time limit picks
 * up exactly where it stopped and nobody is written to twice in one press.
 */

const BATCH_MAX = 8;
const BATCH_BUDGET_MS = 4500;
const PACE_MS = 550;

const holderWhere = { spotlightCredits: { gt: 0 }, email: { not: null }, emailOptOut: false };

export async function previewSpotlightReminder() {
  const [holders, credits] = await Promise.all([
    prisma.fan.count({ where: holderWhere }),
    prisma.fan.aggregate({ where: holderWhere, _sum: { spotlightCredits: true } }),
  ]);
  return { holders, credits: credits._sum.spotlightCredits ?? 0 };
}

export type SpotlightReminderProgress = {
  after: string | null;
  remaining: number;
  sent: number;
  failed: number;
  skipped: number;
  done: boolean;
};

export async function sendSpotlightReminder(
  appUrl: string,
  after: string | null
): Promise<SpotlightReminderProgress> {
  const where = after ? { ...holderWhere, id: { gt: after } } : holderWhere;
  const batch = await prisma.fan.findMany({
    where,
    orderBy: { id: "asc" },
    take: BATCH_MAX,
    select: { id: true, email: true, spotlightCredits: true },
  });

  const startedAt = Date.now();
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let last = after;

  for (const f of batch) {
    if (Date.now() - startedAt > BATCH_BUDGET_MS) break;
    last = f.id;
    const email = (f.email ?? "").trim();
    if (!isEmailAddress(email)) {
      skipped += 1;
      continue;
    }
    const result = await sendEmail(
      email,
      spotlightReminderEmail({ credits: f.spotlightCredits, unsubscribeUrl: unsubscribeUrl(f.id, appUrl) })
    );
    if (result.ok) sent += 1;
    else if (result.later) skipped += 1;
    else failed += 1;
    await new Promise((r) => setTimeout(r, PACE_MS));
  }

  const remaining = last
    ? await prisma.fan.count({ where: { ...holderWhere, id: { gt: last } } })
    : 0;
  return { after: last, remaining, sent, failed, skipped, done: remaining === 0 };
}
