import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { EMAIL_GROUP_MAX, sendArtistGroup } from "./email";
import { isEmailAddress } from "./emailAddress";
import { emailedToday, low } from "./emailDay";
import { recapsOwed } from "./weeklyRecap";
import { winnersWaiting } from "./winnersWaiting";

/**
 * How the battle emails go out: the link when a battle opens, and the result.
 * The Wednesday reminder is part of the email Jerrett sends by button (see
 * lib/chartBlast.ts), and nothing sends it automatically.
 *
 * In groups of a hundred. They used to go a few at a time, and on Wednesday 30
 * December 2026 Sunday's were still going when a reminder went to everybody:
 * more than 500 artists got two or three emails that day. Nobody can now, see
 * lib/emailDay.ts; whoever has had their one today is left for another day.
 */

export type Side = { battleId: string; side: "A" | "B" };
export type Account<S extends Side = Side> = {
  artistId: string;
  email: string | null;
  optedOut: boolean;
  songs: S[];
};
type Kind = "notified" | "resultSent";

const column = (kind: Kind, side: "A" | "B") => Prisma.raw(`"${kind}${side}At"`);
const of = (sides: Side[], side: "A" | "B") => sides.filter((s) => s.side === side).map((s) => s.battleId);

/**
 * Addresses to leave alone for now: those with their one email today already,
 * and those something with a fixed day is still owed to. The Sunday recap has
 * two days to go out, so it goes before a battle email, and so does a winner's
 * announcement.
 */
export async function busy(now = new Date()): Promise<Set<string>> {
  const [had, owed, winners] = await Promise.all([emailedToday(now), recapsOwed(now), winnersWaiting()]);
  return new Set([...had, ...owed, ...winners].map(low));
}

/** Take these accounts' songs for this run, and return what was won. */
async function claim<S extends Side>(kind: Kind, accounts: Account<S>[], now: Date): Promise<Account<S>[]> {
  const sides = accounts.flatMap((a) => a.songs);
  const won = new Set<string>();
  for (const s of ["A", "B"] as const) {
    const ids = of(sides, s);
    if (ids.length === 0) continue;
    const col = column(kind, s);
    const rows = await prisma.$queryRaw<{ id: string }[]>(
      Prisma.sql`UPDATE "Battle" SET ${col} = ${now} WHERE "id" IN (${Prisma.join(ids)}) AND ${col} IS NULL RETURNING "id"`
    );
    rows.forEach((r) => won.add(r.id + s));
  }
  return accounts
    .map((a) => ({ ...a, songs: a.songs.filter((x) => won.has(x.battleId + x.side)) }))
    .filter((a) => a.songs.length > 0);
}

/** Hand sides back for the next run, when their email certainly did not go. */
async function release(kind: Kind, sides: Side[]) {
  for (const s of ["A", "B"] as const) {
    const ids = of(sides, s);
    if (ids.length) await prisma.battle.updateMany({ where: { id: { in: ids } }, data: { [`${kind}${s}At`]: null } });
  }
}

export type MailRun = { sent: number; failed: number; skipped: number; remaining: number };
export type MailOptions = {
  budgetMs: number;
  now?: Date;
  /** Stands in for the real sender in tests. */
  send?: typeof sendArtistGroup;
};

/** Send one kind of battle email to these accounts, one email each. */
export async function mailAccounts<S extends Side>(
  kind: Kind,
  accounts: Account<S>[],
  template: (a: Account<S>) => { subject: string; html: string },
  { budgetMs, now = new Date(), send = sendArtistGroup }: MailOptions
): Promise<MailRun> {
  const started = Date.now();
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let handled = 0;

  for (let i = 0; i < accounts.length; i += EMAIL_GROUP_MAX) {
    if (Date.now() - started > budgetMs) break;
    const group = accounts.slice(i, i + EMAIL_GROUP_MAX);

    // Claimed first, so a second run arriving together cannot send it too.
    // Somebody who opted out or cannot be reached is claimed and not written to.
    const won = await claim(kind, group, now);
    const due = won.filter((a) => !a.optedOut && isEmailAddress(a.email));

    const outcomes = await send(due.map((a) => ({ to: a.email!, template: template(a) }))).catch((e) => {
      // Only the lookups before the send can throw, so nothing went out.
      console.error(`[battle mail] ${kind} group not sent:`, e);
      return due.map(() => "retry" as const);
    });
    const again = due.filter((_, n) => outcomes[n] === "retry");
    const later = due.filter((_, n) => outcomes[n] === "later");
    await release(kind, [...again, ...later].flatMap((a) => a.songs));

    sent += outcomes.filter((o) => o === "sent").length;
    failed += outcomes.filter((o) => o === "failed").length;
    skipped += won.length - due.length + outcomes.filter((o) => o === "skipped").length;
    handled += group.length - again.length;
    // Refused outright: a later run tries again, not this one.
    if (again.length) break;
  }
  return { sent, failed, skipped, remaining: accounts.length - handled };
}

export type OpenBattle = { battleId: string; side: "A" | "B"; title: string; artistName: string };

/** The battle part of the Wednesday email: this address's own open battles. */
export async function battlesForMidweek(email: string, weekStart: Date): Promise<OpenBattle[]> {
  const side = (s: "A" | "B") => Prisma.sql`
    SELECT b."id" AS "battleId", ${s} AS side, t."title", t."artistName"
    FROM "Battle" b
    JOIN "Track" t ON t."id" = b.${Prisma.raw(`"track${s}Id"`)}
    JOIN "Artist" ar ON ar."id" = t."artistId"
    WHERE b."weekStart" = ${weekStart} AND b."settledAt" IS NULL AND b."cancelledAt" IS NULL AND b."forfeitAt" IS NULL
      AND t."status" <> 'REJECTED' AND LOWER(TRIM(ar."email")) = ${low(email)}`;
  return prisma.$queryRaw<OpenBattle[]>(Prisma.sql`${side("A")} UNION ALL ${side("B")}`);
}

/** Their link was in the Wednesday email, so the opening email is not needed. */
export async function markTold(battles: OpenBattle[]) {
  for (const s of ["A", "B"] as const) {
    const ids = of(battles, s);
    const field = `notified${s}At`;
    if (ids.length) await prisma.battle.updateMany({ where: { id: { in: ids }, [field]: null }, data: { [field]: new Date() } });
  }
}

/** Put battle sides under the account their song belongs to. */
export async function byAccount<S extends Side & { trackId: string }>(
  sides: S[]
): Promise<Account<S & { title: string; artistName: string; status: string }>[]> {
  if (sides.length === 0) return [];
  const tracks = await prisma.track.findMany({
    where: { id: { in: [...new Set(sides.map((s) => s.trackId))] } },
    select: {
      id: true,
      title: true,
      artistName: true,
      status: true,
      artist: { select: { id: true, email: true, emailOptOut: true } },
    },
  });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const out = new Map<string, Account<S & { title: string; artistName: string; status: string }>>();
  for (const s of sides) {
    const t = byId.get(s.trackId);
    if (!t?.artist) continue;
    const cur = out.get(t.artist.id) ?? {
      artistId: t.artist.id,
      email: t.artist.email,
      optedOut: t.artist.emailOptOut,
      songs: [],
    };
    cur.songs.push({ ...s, title: t.title, artistName: t.artistName, status: t.status });
    out.set(t.artist.id, cur);
  }
  return [...out.values()];
}
