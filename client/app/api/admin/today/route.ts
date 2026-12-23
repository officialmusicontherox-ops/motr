import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/adminAuth";
import { stripe } from "@/lib/stripe";
import { periodWindow } from "@/lib/weekWindow";

/**
 * How today is going, for the Today tab: visitors, battle votes, earnings.
 *
 * Today is midnight to now, Central, the same day Traffic and Reports use.
 * Read when the tab is opened and never on a timer. Earnings count only
 * MOTR's own checkouts, by the same tags the Money tab reads, and are null
 * rather than zero when Stripe can't be asked.
 */
export const dynamic = "force-dynamic";

async function earnedSince(start: Date): Promise<number | null> {
  if (!stripe) return null;
  try {
    const sessions = await stripe.checkout.sessions
      .list({
        limit: 100,
        status: "complete",
        created: { gte: Math.floor(start.getTime() / 1000) },
        expand: ["data.payment_intent.latest_charge.balance_transaction"],
      })
      .autoPagingToArray({ limit: 500 });

    let kept = 0;
    for (const s of sessions) {
      const meta = s.metadata ?? {};
      if ((meta.kind !== "boost" && !meta.bundle) || s.payment_status !== "paid") continue;
      const pi = s.payment_intent as Stripe.PaymentIntent | null;
      const charge = (pi?.latest_charge ?? null) as Stripe.Charge | null;
      const bt = (charge?.balance_transaction ?? null) as Stripe.BalanceTransaction | null;
      kept += (bt?.amount ?? s.amount_total ?? 0) - (bt?.fee ?? 0) - (charge?.amount_refunded ?? 0);
    }
    return kept;
  } catch {
    return null;
  }
}

export async function GET() {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const start = periodWindow("day", new Date()).start;
  const [visitors, votes, earnedCents] = await Promise.all([
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(DISTINCT "visitorId")::bigint AS n FROM "Visit" WHERE "createdAt" >= ${start}
    `,
    // A skip is not a vote.
    prisma.battleVote.count({ where: { createdAt: { gte: start }, pick: { not: "SKIP" } } }),
    earnedSince(start),
  ]);

  return NextResponse.json({ visitors: Number(visitors[0]?.n ?? 0), votes, earnedCents });
}
