import { NextRequest, NextResponse } from "next/server";
import { requireArtist } from "@/lib/artistAuth";
import { stripe } from "@/lib/stripe";
import { BOOST_CENTS, boostLandsThisWeek, boostableTrack } from "@/lib/battleBoost";

/**
 * Start a Battle Boost purchase for one of the artist's own songs.
 *
 * The song is chosen first and carried in the session's metadata, so every
 * payment is tied to a song. Nothing is created here: the boost only exists
 * once Stripe's webhook says the money landed.
 */
export async function POST(req: NextRequest) {
  const session = await requireArtist();
  if (!session.ok) return NextResponse.json({ error: session.error }, { status: session.status });
  if (!stripe) return NextResponse.json({ error: "Not open yet" }, { status: 503 });

  const { trackId } = await req.json().catch(() => ({}));
  if (typeof trackId !== "string") return NextResponse.json({ error: "Pick a song" }, { status: 400 });
  const track = await boostableTrack(session.artistId, trackId);
  if (!track) return NextResponse.json({ error: "That song can't be boosted" }, { status: 400 });

  const base = process.env.APP_URL ?? "https://app.musicontherox.com";
  const when = boostLandsThisWeek()
    ? "Matched right away with another artist."
    : "Bought Thursday to Saturday, so its battle starts Sunday.";

  const checkout = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: BOOST_CENTS,
          product_data: {
            name: `Battle Boost: ${track.title}`,
            description: `One extra blind battle on MOTR. ${when} A win is not guaranteed. Non-refundable.`,
          },
        },
      },
    ],
    client_reference_id: session.artistId,
    metadata: { kind: "boost", artistId: session.artistId, trackId: track.id },
    // Beside the pay button, where it cannot be missed.
    custom_text: { submit: { message: "All sales are final. Battle Boosts are non-refundable." } },
    success_url: `${base}/artist?boost=1`,
    cancel_url: `${base}/artist`,
  });

  return NextResponse.json({ url: checkout.url });
}
