/**
 * Addresses blocked from MOTR altogether: they cannot submit, and nothing is
 * ever emailed to them, sign-in links included.
 *
 * SubmitHub's own staff addresses came through on the SubmitHub list as the
 * senders of its demo track. They are not artists (Jerrett, 20 Dec 2026).
 */
const BLOCKED_DOMAINS = ["submithub.com"];

export function isBlockedEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  return BLOCKED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}
