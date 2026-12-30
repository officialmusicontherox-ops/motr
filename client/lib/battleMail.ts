import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { EMAIL_GROUP_MAX, sendArtistGroup } from "./email";
import { isEmailAddress } from "./emailAddress";
import { dayStart } from "./weekWindow";

/**
 * How every battle email goes out: the link when a battle opens, the result,
 * and the battle part of the Wednesday email Jerrett sends (lib/chartBlast.ts).
 *
 * One rule covers all three: an artist gets at most one battle email a day.
 * On Wednesday 30 December 2026 more than 500 got two or three. The opening
 * email had gone out a few at a time since Sunday and was still going when an
 * automatic reminder, since removed, went to everybody at once.
 *
 * So these go in groups of a hundred, and all of them claim through here,
 * where anybody who already had one today is left for another day.
 */

export type Side = { battleId: string; side: "A" | "B" };
export type Account<S extends Side = Side> = {
  artistId: string;
  email: string | null;
  optedOut: boolean;
  songs: S[];
};
type Kind = "notified" | "reminded" | "resultSent";

const column = (kind: Kind, side: "A" | "B") => Prisma.raw(`"${kind}${side}At"`);
const of = (sides: Side[], side: "A" | "B") => sides.filter((s) => s.side === side).map((s) => s.battleId);

type Db = Pick<typeof prisma, "$queryRaw">;

/** Every artist who has had a battle email since midnight Central. */
export async function emailedToday(now = new Date(), db: Db = prisma): Promise<Set<string>> {
  const since = dayStart(now);
  const side = (s: "A" | "B", track: Prisma.Sql) => Prisma.sql`
    SELECT t."artistId" AS id FROM "Battle" b JOIN "Track" t ON t."id" = b.${track}
    WHERE t."artistId" IS NOT NULL
      AND GREATEST(b.${column("notified", s)}, b.${column("reminded", s)}, b.${column("resultSent", s)}) >= ${since}`;
  const rows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`${side("A", Prisma.raw('"trackAId"'))} UNION ${side("B", Prisma.raw('"trackBId"'))}`
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * Take these accounts' songs for this run, and return what was won.
 *
 * Under a lock, because the result and the opening email can be sent by two
 * requests at the same moment and each has to see what the other has taken.
 */
export async function claim<S extends Side>(kind: Kind, accounts: Account<S>[], now: Date): Promise<Account<S>[]> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('battle-mail'))`;
    const had = await emailedToday(now, tx);
    const free = accounts.filter((a) => !had.has(a.artistId));
    const sides = free.flatMap((a) => a.songs);
    const won = new Set<string>();
    for (const s of ["A", "B"] as const) {
      const ids = of(sides, s);
      if (ids.length === 0) continue;
      const col = column(kind, s);
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`UPDATE "Battle" SET ${col} = ${now} WHERE "id" IN (${Prisma.join(ids)}) AND ${col} IS NULL RETURNING "id"`
      );
      rows.forEach((r) => won.add(r.id + s));
    }
    return free
      .map((a) => ({ ...a, songs: a.songs.filter((x) => won.has(x.battleId + x.side)) }))
      .filter((a) => a.songs.length > 0);
  });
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
    if (again.length) await release(kind, again.flatMap((a) => a.songs));

    sent += outcomes.filter((o) => o === "sent").length;
    failed += outcomes.filter((o) => o === "failed").length;
    skipped += won.length - due.length + outcomes.filter((o) => o === "skipped").length;
    handled += group.length - again.length;
    // Refused outright: a later run tries again, not this one.
    if (again.length) break;
  }
  return { sent, failed, skipped, remaining: accounts.length - handled };
}

/**
 * The battle part of the Wednesday email, for these addresses: an artist's
 * own open battles, or "none" where they already had a battle email today.
 * Anybody missing from the map is in no open battle.
 *
 * Takes the songs as it goes, so no other battle email follows the same day,
 * and marks them told: the link is in this one.
 */
export async function battlesForMidweek(
  emails: string[],
  weekStart: Date,
  now = new Date()
): Promise<Map<string, { battleId: string; side: "A" | "B"; title: string; artistName: string }[] | "none">> {
  const low = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  const out = new Map<string, { battleId: string; side: "A" | "B"; title: string; artistName: string }[] | "none">();
  if (low.length === 0) return out;
  const side = (s: "A" | "B") => Prisma.sql`
    SELECT b."id" AS "battleId", ${s} AS side, t."title", t."artistName", ar."id" AS "artistId", ar."email"
    FROM "Battle" b
    JOIN "Track" t ON t."id" = b.${Prisma.raw(`"track${s}Id"`)}
    JOIN "Artist" ar ON ar."id" = t."artistId"
    WHERE b."weekStart" = ${weekStart} AND b."settledAt" IS NULL AND b."cancelledAt" IS NULL AND b."forfeitAt" IS NULL
      AND t."status" <> 'REJECTED' AND LOWER(TRIM(ar."email")) IN (${Prisma.join(low)})`;
  const rows = await prisma.$queryRaw<
    { battleId: string; side: "A" | "B"; title: string; artistName: string; artistId: string; email: string }[]
  >(Prisma.sql`${side("A")} UNION ALL ${side("B")}`);

  const accounts = new Map<string, Account<(typeof rows)[number]>>();
  for (const r of rows) {
    const cur = accounts.get(r.artistId) ?? { artistId: r.artistId, email: r.email, optedOut: false, songs: [] };
    cur.songs.push(r);
    accounts.set(r.artistId, cur);
    out.set(r.email.trim().toLowerCase(), "none");
  }
  if (accounts.size === 0) return out;

  const won = await claim("reminded", [...accounts.values()], now);
  for (const s of ["A", "B"] as const) {
    const ids = of(won.flatMap((a) => a.songs), s);
    const field = `notified${s}At`;
    if (ids.length) await prisma.battle.updateMany({ where: { id: { in: ids }, [field]: null }, data: { [field]: now } });
  }
  for (const a of won) out.set(a.email!.trim().toLowerCase(), a.songs);
  return out;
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
