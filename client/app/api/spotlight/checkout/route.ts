import { NextRequest, NextResponse } from "next/server";
import { getFanSession } from "@/lib/fanAuth";
import { stripe } from "@/lib/stripe";
import { SALE, SPOTLIGHT_SPAN, bundle, centsNow, creditsNow, percentOffFor, spotlightsLabel } from "@/lib/spotlightBundles";

/**
 * Start a purchase.
 *
 * Prices are built into the session rather than kept as Products in the
 * Stripe dashboard. One fewer thing to keep in sync: the price lives in
 * lib/spotlightBundles.ts, which is also what the offer sheet renders from,
 * so the two can never disagree.
 *
 * Nothing is credited here. The balance only moves when Stripe says the
 * money landed, which is the webhook's job — a listener who closes the tab
 * mid-payment must not end up with Spotlights they did not pay for.
 */
export async function POST(req: NextRequest) {
  const fanId = await getFanSession();
  if (!fanId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  if (!stripe) {
    return NextResponse.json({ error: "Not open yet" }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const b = bundle(body?.bundle);
  if (!b) return NextResponse.json({ error: "Unknown bundle" }, { status: 400 });

  // Any sale price is decided here, on the server, so the charge is exactly
  // what the offer showed and nobody can name their own price.
  const off = percentOffFor(b.id);
  const cents = centsNow(b.id);
  const credits = creditsNow(b.id);
  const bonus = credits - b.credits;

  const base = process.env.APP_URL ?? "https://app.musicontherox.com";
  // Only a path from our own app, never whatever the body says. An absolute
  // URL here would turn checkout into an open redirect.
  const back =
    typeof body?.returnTo === "string" && /^\/[^/\\]/.test(body.returnTo)
      ? body.returnTo
      : "/";

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: cents,
          product_data: {
            name: off
              ? `${b.label}, ${off}% off, ${SALE.name}`
              : bonus > 0
                ? `${spotlightsLabel(credits)}, ${SALE.name}`
                : b.label,
            description:
              credits === 1
                ? `One Spotlight on MOTR. ${SPOTLIGHT_SPAN} on the Spotlight tab. Non-refundable.`
                : `${credits} Spotlights on MOTR. Each one is ${SPOTLIGHT_SPAN} on the Spotlight tab. Non-refundable.`,
          },
        },
      },
    ],
    // Both are read back in the webhook. client_reference_id is the one
    // Stripe shows in the dashboard, so a refund can be traced to a listener.
    client_reference_id: fanId,
    metadata: { fanId, bundle: b.id, credits: String(credits), bonus: String(bonus), percentOff: String(off) },
    // Stripe collects an email for the receipt either way. Saying what it
    // is for turns a required field into the thing that makes a purchase
    // recoverable, which matters most for the listeners who buy without an
    // account.
    custom_text: {
      submit: {
        message:
          "All sales are final. Spotlights are non-refundable. We'll save your Spotlights to this email, so you still have them if you come back on another phone or browser.",
      },
    },
    success_url: `${base}${back}${back.includes("?") ? "&" : "?"}spotlights=${credits}`,
    cancel_url: `${base}${back}`,
  });

  return NextResponse.json({ url: session.url });
}
