import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { CHART_TZ } from "./weekWindow";

/**
 * One email per address per day, Central time. No exceptions for what the
 * email is about.
 *
 * Every email MOTR sends goes through sendEmail or sendArtistGroup, and both
 * take the address's day here first. The table's key is the address and the
 * day, so the database itself refuses a second one, whichever part of the app
 * is asking and however close together they ask.
 *
 * What does not go today is not lost: each sender leaves its own marker
 * unset when told "later", and its next run tries again.
 */

export const low = (email: string) => email.trim().toLowerCase();

/** "2026-12-30", in Central time. */
export function dayOf(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: CHART_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Take today for these addresses. Returns the ones that were still free. */
export async function claimDay(emails: string[], subject: string, at = new Date()): Promise<Set<string>> {
  const list = [...new Set(emails.map(low))];
  if (list.length === 0) return new Set();
  const day = dayOf(at);
  const rows = await prisma.$queryRaw<{ email: string }[]>(Prisma.sql`
    INSERT INTO "EmailDay" ("email", "day", "subject")
    VALUES ${Prisma.join(list.map((e) => Prisma.sql`(${e}, ${day}, ${subject.slice(0, 200)})`))}
    ON CONFLICT DO NOTHING RETURNING "email"`);
  return new Set(rows.map((r) => r.email));
}

/** Give the day back, only when the email certainly did not go. */
export async function releaseDay(emails: string[], at = new Date()) {
  await prisma.emailDay.deleteMany({ where: { day: dayOf(at), email: { in: emails.map(low) } } });
}

/** Every address that has had its email today, or which of these have. */
export async function emailedToday(at = new Date(), only?: string[]): Promise<Set<string>> {
  const rows = await prisma.emailDay.findMany({
    where: { day: dayOf(at), ...(only ? { email: { in: only.map(low) } } : {}) },
    select: { email: true },
  });
  return new Set(rows.map((r) => r.email));
}

/** A month is plenty to look back on. */
export async function pruneEmailDays() {
  await prisma.emailDay.deleteMany({ where: { day: { lt: dayOf(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)) } } });
}
