import crypto from "crypto";
import { cookies } from "next/headers";

/**
 * Proof that this browser signed in to MOTR with a given email address.
 *
 * Set only by the two sign-ins that prove an address: Google, which says the
 * address is verified, and the emailed sign-in link, which only its inbox can
 * open. Nothing else can produce it. In particular an address typed at a
 * Spotlight checkout is saved to the listener account unchecked, and that
 * must never count as proof, which is why this is a signed cookie of its own
 * and not a field on the account.
 *
 * It carries the listener id it was issued to, and is only honoured while
 * that same listener is the one signed in, so a cookie left behind by a
 * previous account on a shared computer proves nothing.
 *
 * Used to open an artist's page without a second sign-in link when the app
 * sign-in was made with the artist's own email. See requireArtist.
 */

const COOKIE_NAME = "motr_verified_email";
// The same life as the listener session it rides alongside.
const TTL_MS = 180 * 24 * 60 * 60 * 1000;

function secret(): string {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (!s) throw new Error("ADMIN_SESSION_SECRET is not set");
  return s;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", `verified-email:${secret()}`).update(payload).digest("hex");
}

/** The cookie as a value, for the sign-in routes that build their own response. */
export function verifiedEmailCookie(fanId: string, email: string) {
  const expiresAt = Date.now() + TTL_MS;
  const payload = `${fanId}.${Buffer.from(email.trim().toLowerCase(), "utf8").toString("base64url")}.${expiresAt}`;
  return {
    name: COOKIE_NAME,
    value: `${payload}.${sign(payload)}`,
    options: {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: TTL_MS / 1000,
    },
  };
}

/** The proven address and the listener it was proven by, or null. */
export async function readVerifiedEmail(): Promise<{ fanId: string; email: string } | null> {
  return parseVerifiedEmail((await cookies()).get(COOKIE_NAME)?.value);
}

/** The check itself, apart from the cookie jar, so it can be tested. */
export function parseVerifiedEmail(token: string | undefined): { fanId: string; email: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [fanId, emailB64, expiresAtStr, signature] = parts;
  const expected = sign(`${fanId}.${emailB64}.${expiresAtStr}`);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (!(Number(expiresAtStr) > Date.now())) return null;
  const email = Buffer.from(emailB64, "base64url").toString("utf8");
  if (!fanId || !email.includes("@")) return null;
  return { fanId, email };
}

export async function clearVerifiedEmail() {
  (await cookies()).delete(COOKIE_NAME);
}
