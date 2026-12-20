import { prisma } from "./prisma";

/**
 * PR companies, labels and managers.
 *
 * One email address that sends for thirty artists is one account here, with
 * all thirty artists' songs on it. Left alone, that address would get every
 * battle link, result, chart email and nudge for every one of them, which is
 * how a company learns to mark MOTR as spam. So a company gets exactly two
 * kinds of email: a welcome once its artists are in, and a roundup each
 * Sunday covering all of them. Everything else is held at the send.
 *
 * Which addresses are companies is a list kept by hand (CompanyEmail), not a
 * guess from the catalogue. See the model for why.
 *
 * Kept free of any import from ./email, which calls into here.
 */

const norm = (email: string) => email.trim().toLowerCase();

/** Whether email to this address goes to a company. One primary-key lookup. */
export async function isCompanyEmail(email: string): Promise<boolean> {
  const row = await prisma.companyEmail.findUnique({ where: { email: norm(email) }, select: { email: true } });
  return row !== null;
}

/** Marks an address as a company, or back to an artist. */
export async function setCompanyEmail(email: string, company: boolean) {
  const key = norm(email);
  if (company) {
    await prisma.companyEmail.upsert({ where: { email: key }, create: { email: key }, update: {} });
  } else {
    await prisma.companyEmail.deleteMany({ where: { email: key } });
  }
}

/** Every artist account whose address is a company's. */
export async function companyAccountIds(): Promise<string[]> {
  const list = await prisma.companyEmail.findMany({ select: { email: true } });
  if (list.length === 0) return [];
  const accounts = await prisma.artist.findMany({
    where: { OR: list.map((c) => ({ email: { equals: c.email, mode: "insensitive" as const } })) },
    select: { id: true },
  });
  return accounts.map((a) => a.id);
}

export type RosterArtist = {
  /** The name the charts use for them. */
  name: string;
  songs: { id: string; title: string; createdAt: Date }[];
};

/** A company's artists, each with their songs on MOTR, by name. */
export async function rosterOf(accountId: string): Promise<RosterArtist[]> {
  const tracks = await prisma.track.findMany({
    where: { artistId: accountId, status: { not: "REJECTED" } },
    select: { id: true, title: true, createdAt: true, artistName: true, appleArtistName: true },
    orderBy: { createdAt: "asc" },
  });
  const byName = new Map<string, RosterArtist>();
  for (const t of tracks) {
    const name = (t.appleArtistName ?? t.artistName).trim();
    const key = name.toLowerCase();
    const entry = byName.get(key) ?? { name, songs: [] };
    entry.songs.push({ id: t.id, title: t.title, createdAt: t.createdAt });
    byName.set(key, entry);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
