import { NextResponse } from "next/server";
import { clearArtistSession } from "@/lib/artistAuth";
import { clearVerifiedEmail } from "@/lib/verifiedEmail";

export async function POST() {
  await clearArtistSession();
  // Otherwise the app sign-in would open the artist page again straight
  // away. It comes back the next time they sign in to the app.
  await clearVerifiedEmail();
  return NextResponse.json({ ok: true });
}
