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
  await fixAccountName(key, company);
}

/** Mail services anyone can use, so the domain says nothing about a company. */
const PERSONAL_MAIL =
  /^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|zoho|fastmail|hey|tutanota|comcast|att|sbcglobal|verizon|cox|charter|bellsouth|btinternet|orange|wanadoo|free|laposte|libero|t-online|qq|163|yandex|optonline|optimum|earthlink|frontier|frontiernet|windstream|rr|juno|netzero|shaw|rogers|telus|sympatico|bigpond|optusnet|sky|virginmedia|talktalk|ntlworld|blueyonder|duck|posteo|mailbox|hushmail|seznam|wp|o2|onet|interia|naver|daum|hanmail|rediffmail|ziggo|telenet|bluewin|telia|email|usa|inbox)\.[a-z.]+$/;

/** The company's own domain, or null for a personal mail service. */
function companyDomain(email: string): string | null {
  const domain = norm(email).split("@")[1] ?? "";
  return domain && !PERSONAL_MAIL.test(domain) ? domain : null;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a name is one of the artists credited on these songs. */
const isCredited = (name: string, songs: { artistName: string; appleArtistName: string | null }[]) =>
  songs.some(
    (t) =>
      sameName(t.artistName, name) ||
      (t.appleArtistName !== null && sameName(t.appleArtistName, name)) ||
      t.artistName.split(/,|&|\s+x\s+/i).some((part) => sameName(part, name))
  );

const SONG_NAMES = { artistName: true, appleArtistName: true } as const;

/**
 * What a company's account is called: the name its colleagues' accounts at
 * the same domain already carry, or one made from the address. Never an
 * artist's name.
 */
export async function companyNameFor(email: string): Promise<string> {
  const domain = companyDomain(email);
  if (domain) {
    const colleagues = await prisma.artist.findMany({
      where: { email: { endsWith: `@${domain}`, mode: "insensitive" } },
      select: { name: true, email: true, tracks: { select: SONG_NAMES } },
    });
    const votes = new Map<string, number>();
    for (const c of colleagues) {
      if (norm(c.email) === norm(email) || isCredited(c.name, c.tracks)) continue;
      if (!(await isCompanyEmail(c.email))) continue;
      votes.set(c.name, (votes.get(c.name) ?? 0) + 1);
    }
    const [best] = [...votes].sort((a, b) => b[1] - a[1]);
    if (best) return best[0];
  }
  const labels = (domain ?? "").split(".").slice(0, -1);
  if (labels.length > 1 && /^(co|com|org|net)$/.test(labels[labels.length - 1])) labels.pop();
  const word = domain ? labels[labels.length - 1] : norm(email).split("@")[0];
  return word
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * The name for an account about to be created. Every place that creates one
 * asks here. A company gets the company's name; a new contact at a domain
 * already on the company list is a company too, and is marked as one. The
 * 20 Dec 2026 import named 90 company accounts after one of their artists.
 */
export async function newAccountName(email: string, artistName: string): Promise<string> {
  if (await isCompanyEmail(email)) return companyNameFor(email);
  const domain = companyDomain(email);
  const known = domain
    ? await prisma.companyEmail.findFirst({ where: { email: { endsWith: `@${domain}` } }, select: { email: true } })
    : null;
  if (!known) return artistName;
  await prisma.companyEmail.upsert({ where: { email: norm(email) }, create: { email: norm(email) }, update: {} });
  return companyNameFor(email);
}

/**
 * Marked a company after its account was made: an artist's name on it gives
 * way to the company's. Marked back to an artist: the reverse, when all the
 * songs are by one artist.
 */
async function fixAccountName(email: string, company: boolean) {
  const account = await prisma.artist.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, name: true, tracks: { select: SONG_NAMES } },
  });
  if (!account || account.tracks.length === 0) return;
  const credited = isCredited(account.name, account.tracks);
  let name: string | null = null;
  if (company && credited) name = await companyNameFor(email);
  if (!company && !credited) {
    const artists = new Set(account.tracks.map((t) => t.artistName.trim()));
    if (artists.size === 1) name = [...artists][0];
  }
  if (name) await prisma.artist.update({ where: { id: account.id }, data: { name } });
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
