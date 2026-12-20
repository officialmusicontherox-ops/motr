import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getAdminSession } from "@/lib/adminAuth";
import { stripe } from "@/lib/stripe";

/**
 * MOTR's earnings, read from Stripe when the Money tab is opened. Read only:
 * nothing here can move money or change anything in Stripe.
 *
 * The Stripe account is shared with the submission fees on musicontherox.com,
 * so earnings count only MOTR's own checkouts, which carry their own tags (a
 * Spotlight bundle or kind "boost"). Balance and payouts can't be split that
 * way: they are the whole account's, and the panel says so.
 */
export const dynamic = "force-dynamic";

type Row = { at: number; kind: "spotlight" | "boost"; gross: number; fee: number; net: number; refunded: number; disputed: boolean };

function centralStart(unit: "day" | "week" | "month"): number {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour12: false })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day);
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const day = unit === "month" ? 1 : unit === "week" ? d - dow : d;
  // Midnight Central for that date, found by trying both possible offsets.
  for (const off of [6, 5]) {
    const t = Date.UTC(y, m - 1, day, off, 0, 0);
    const h = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hour12: false }).format(new Date(t));
    if (h === "0" || h === "24") return t;
  }
  return Date.UTC(y, m - 1, day, 6);
}

export async function GET() {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!stripe) return NextResponse.json({ error: "Stripe isn't set up on this deploy." }, { status: 503 });

  try {
    const sessions = await stripe.checkout.sessions
      .list({ limit: 100, status: "complete", expand: ["data.payment_intent.latest_charge.balance_transaction"] })
      .autoPagingToArray({ limit: 2000 });

    const rows: Row[] = [];
    for (const s of sessions) {
      const meta = s.metadata ?? {};
      const kind = meta.kind === "boost" ? "boost" : meta.bundle ? "spotlight" : null;
      if (!kind || s.payment_status !== "paid") continue;
      const pi = s.payment_intent as Stripe.PaymentIntent | null;
      const charge = (pi?.latest_charge ?? null) as Stripe.Charge | null;
      const bt = (charge?.balance_transaction ?? null) as Stripe.BalanceTransaction | null;
      const gross = bt?.amount ?? s.amount_total ?? 0;
      const fee = bt?.fee ?? 0;
      rows.push({ at: s.created * 1000, kind, gross, fee, net: gross - fee, refunded: charge?.amount_refunded ?? 0, disputed: !!charge?.disputed });
    }

    const sum = (from: number) => {
      const r = rows.filter((x) => x.at >= from);
      const t = (f: (x: Row) => number) => r.reduce((n, x) => n + f(x), 0);
      return {
        sales: r.length,
        spotlight: r.filter((x) => x.kind === "spotlight").length,
        boost: r.filter((x) => x.kind === "boost").length,
        gross: t((x) => x.gross),
        fees: t((x) => x.fee),
        refunds: t((x) => x.refunded),
        kept: t((x) => x.net - x.refunded),
      };
    };

    const [balance, payouts] = await Promise.all([stripe.balance.retrieve(), stripe.payouts.list({ limit: 6 })]);
    const usd = (list: { amount: number; currency: string }[]) => list.filter((b) => b.currency === "usd").reduce((n, b) => n + b.amount, 0);

    return NextResponse.json({
      periods: {
        today: sum(centralStart("day")),
        week: sum(centralStart("week")),
        month: sum(centralStart("month")),
        all: sum(0),
      },
      disputes: rows.filter((x) => x.disputed).length,
      account: {
        available: usd(balance.available),
        pending: usd(balance.pending),
        payouts: payouts.data.map((p) => ({ amount: p.amount, arrival: p.arrival_date * 1000, status: p.status })),
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Stripe didn't answer." }, { status: 502 });
  }
}
