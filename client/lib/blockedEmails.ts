import { createHash } from "node:crypto";

/**
 * Addresses blocked from MOTR altogether: they cannot submit, and nothing is
 * ever emailed to them, sign-in links included.
 *
 * Kept as SHA-256 fingerprints of the domain rather than the domain itself,
 * so no company is named in the code. The first is the curator platform
 * whose staff addresses came through on the curator list as the senders of
 * its demo track; they are not artists (Jerrett, 20 Dec 2026).
 */
const BLOCKED_DOMAIN_HASHES = new Set(["28667106e7b783f125801c280ad8ba88933135aaea93fc7a0c7e9a98c05eb165"]);

const fingerprint = (d: string) => createHash("sha256").update(d).digest("hex");

export function isBlockedEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  // The domain and every parent of it, so mail.example.com is caught too.
  const parts = domain.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    if (BLOCKED_DOMAIN_HASHES.has(fingerprint(parts.slice(i).join(".")))) return true;
  }
  return false;
}
