/**
 * Second pass on the curator-list songs Apple had no preview for (20 Dec 2026):
 * the ones the apostrophe fix or another Apple storefront now finds. Each
 * artist was emailed overnight that their song failed, so each gets the
 * "is live" confirmation for what goes in now.
 *
 *   DATABASE_URL="$NEON" npx tsx --env-file=.env scripts/add-import-retries.mts <list.tsv> [--dismiss-rest]
 * list.tsv: spotifyUrl \t link to add (Spotify or Apple) \t email \t list genre
 */
import { readFileSync } from "node:fs";
import { ingestSubmission } from "../lib/ingest";
import { sendSubmissionConfirmation } from "../lib/submissionConfirm";
import { prisma } from "../lib/prisma";
import { GENRES } from "../lib/genres";

const GENRE: Record<string, string> = {};
const put = (genre: string, tags: string[]) => tags.forEach((t) => (GENRE[t] = genre));
put("Pop", ["Commercial", "Electro Pop", "Adult Contemporary", "Singer Songwriter", "Dance Pop", "Bedroom / Lo-fi Pop", "Alt Pop", "Synthpop", "Hyperpop", "Not tagged", "World Music (Other)"]);
put("Rock", ["Pop Rock", "Pop Punk", "Alternative Rock", "Post-Hardcore", "Soft Rock", "Hard Rock", "Emo", "Punk", "Skate Punk", "Power Pop", "Metalcore", "Post-Punk", "Psychedelic Rock", "Surf Rock", "Rap Metal", "80s Rock", "Post-grunge", "Industrial", "Melodic Metal", "Electronicore", "Symphonic Metal", "Alternative Metal", "Gothic / Dark Wave"]);
put("Indie / Alternative", ["Indie Rock", "Indie Pop", "Alternative / Indie", "Dream Pop", "Indietronica", "Twee", "Lo-fi Rock", "Slowcore", "Shoegaze", "Chamber Pop"]);
put("Electronic / Dance", ["EDM", "Progressive House", "Future Bass", "Bass House / Electro House", "Slap House / Brazilian Bass", "Future House", "Trap (EDM)", "Disco", "Dubstep", "Deep House", "Trance", "Tech House", "Synthwave", "House (Old-school)", "Tropical House", "Psytrance", "Techno", "Melodic Dubstep", "Hardstyle", "Chill House", "Hard Techno", "Electronica", "Folktronica", "Electro", "Future Garage", "UK Garage", "Light Drum & Bass", "Tropical", "Downtempo", "Melbourne Bounce", "Electro Funk", "French / Filter House", "Witch House", "Chillstep", "Nu-disco", "Chillwave"]);
put("R&B / Soul / Jazz", ["Contemporary R&B", "Neo-Soul", "Funk", "Retro Soul", "Blues"]);
put("Hip-Hop / Rap", ["Rap", "Hip-Hop / Conscious", "Alternative Hip-Hop", "Autotune", "Old-school Hip-Hop", "Pop Rap", "Trap (Hip-hop)", "Country Rap", "Gangsta Rap", "Lo-fi Hip-Hop", "Drill", "Afrobeats / Afro-pop", "Dancehall"]);
put("Country / Americana", ["Country", "Americana", "Country Pop", "Bluegrass"]);
put("Folk / Acoustic", ["Indie Folk", "Folk", "Folk Pop", "Acoustic Folk", "Folk Rock"]);
put("Latin", ["Latin Pop", "World Music (Latin)", "Reggaeton", "Salsa"]);
put("Ambient / Instrumental", ["Solo Piano", "Neo / Modern Classical", "Crossover Classical"]);
put("Christian / Gospel", ["Christian"]);
put("Holiday", ["Holiday Music"]);

const lines = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"));
const byEmail = new Map<string, { id: string; title: string; artistName: string; artworkUrl?: string | null }[]>();
const tally = { added: 0, existed: 0, failed: 0 };
for (const [spotify, link, email, tag] of lines) {
  const apple = link.includes("apple.com");
  const res = await ingestSubmission(
    { source: apple ? "APPLE_MUSIC" : "SPOTIFY", spotifyUrl: link, artistEmail: email, genre: (GENRES as readonly string[]).includes(tag) ? tag : (GENRE[tag] ?? "Pop"), aiGenerated: false, deferEmail: true, adminBulk: true },
    true
  );
  const d = await res.json();
  if (res.ok && !d.alreadyExisted) {
    tally.added++;
    byEmail.set(email, [...(byEmail.get(email) ?? []), { id: d.track.id, title: d.track.title, artistName: d.track.artistName, artworkUrl: d.track.artworkUrl }]);
    await prisma.refusedSubmission.updateMany({ where: { spotifyUrl: spotify, artistEmail: { equals: email, mode: "insensitive" } }, data: { status: "ADDED" } });
  } else if (d.alreadyExisted) tally.existed++, console.log("already on MOTR:", link);
  else tally.failed++, console.log("failed:", link, String(d.error).slice(0, 90));
  await new Promise((r) => setTimeout(r, Number(process.env.GAP_MS ?? 1500)));
}
let confirmed = 0;
for (const [email, added] of byEmail) if ((await sendSubmissionConfirmation(email, added).catch(() => ({ ok: false }))).ok) confirmed++;
console.log(JSON.stringify(tally), "confirmations:", confirmed);

if (process.argv.includes("--dismiss-rest")) {
  const r = await prisma.refusedSubmission.updateMany({ where: { createdAt: { gte: new Date("2026-12-20T07:30:00Z") }, status: "PENDING" }, data: { status: "DISMISSED" } });
  console.log("import refusals left in Jerrett's file, cleared from the queue:", r.count);
}
await prisma.$disconnect();
process.exit(0);
