/**
 * After the curator-list import (20 Dec 2026): any artist whose confirmation hard
 * bounced has their songs pulled (hidden, reversible with optInArtist) and the
 * list is written for Jerrett to find new addresses.
 *
 *   DATABASE_URL="$NEON" npx tsx --env-file=.env scripts/pull-import-bounces.mts <out.tsv> [--apply]
 */
import { writeFileSync } from "node:fs";
import { prisma } from "../lib/prisma";
import { optOutArtist } from "../lib/optOut";
import { forfeitBrokenBattles } from "../lib/battles";
import { sendBattleResults } from "../lib/battleResults";

const out = process.argv[2];
const apply = process.argv.includes("--apply");
const since = new Date("2026-12-20T07:30:00Z");

const problems = await prisma.emailProblem.findMany({
  where: { createdAt: { gte: since }, kind: { in: ["bounced", "complained", "suppressed"] } },
  select: { email: true, kind: true, reason: true },
});
const byEmail = new Map(problems.map((p) => [p.email.toLowerCase(), p]));
const lines: string[] = [];
let pulled = 0;
for (const [email, p] of byEmail) {
  const a = await prisma.artist.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  if (!a) continue;
  const tracks = await prisma.track.findMany({ where: { artistId: a.id, status: { not: "REJECTED" } }, select: { title: true, artistName: true, source: true, externalId: true } });
  if (!tracks.length) continue;
  // Soft bounces (full inbox, temporary trouble) don't pull anyone; listed only.
  const soft = p.kind === "bounced" && /inbox was full|general bounce|might be able to send/i.test(p.reason ?? "");
  for (const t of tracks) lines.push([t.artistName, t.title, t.source === "SPOTIFY" ? `https://open.spotify.com/track/${t.externalId}` : "", email, soft ? "soft" : "pulled", `${p.kind}: ${(p.reason ?? "").replace(/\s+/g, " ").slice(0, 120)}`].join("\t"));
  if (apply && !soft) pulled += (await optOutArtist(a.id, "admin")).tracksPulled;
}
writeFileSync(out, lines.join("\n") + "\n");
console.log(`${byEmail.size} problem addresses · ${lines.length} songs listed · ${apply ? `${pulled} pulled` : "dry run"}`);
if (apply) console.log("battles forfeited:", await forfeitBrokenBattles(), "results:", JSON.stringify(await sendBattleResults()));
await prisma.$disconnect();
