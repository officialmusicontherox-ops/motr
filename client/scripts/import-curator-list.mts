/**
 * The curator-list import, 20 Dec 2026. Every song goes through ingestSubmission,
 * the same steps as the submit form and the admin bulk tool (admin rights:
 * no hourly limit, nobody who unsubscribed is signed back up, songs already on
 * MOTR are skipped). One confirmation per address once its songs are in; a
 * company's is held and it gets the company welcome instead.
 *
 *   DATABASE_URL="$NEON" npx tsx --env-file=.env scripts/import-curator-list.mts <csv> --log <file> [--limit N]
 *
 * Skipped: rows with no Spotify link, no email (Private / Not shown), blocked
 * addresses, and addresses known to bounce. The log records each address once
 * it is finished, so the script can be stopped and run again.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { ingestSubmission } from "../lib/ingest";
import { sendSubmissionConfirmation } from "../lib/submissionConfirm";
import { isUndeliverable } from "../lib/emailProblems";
import { isBlockedEmail } from "../lib/blockedEmails";
import { isEmailAddress } from "../lib/emailAddress";
import { prisma } from "../lib/prisma";

const args = process.argv.slice(2);
const csvPath = args[0];
const arg = (n: string) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : undefined);
const log = arg("--log");
const limit = Number(arg("--limit") ?? Infinity);
if (!csvPath || !log) {
  console.error("Give the CSV path and --log <file>.");
  process.exit(1);
}

/** The list's genre tags onto MOTR's genres. Nothing new is created. */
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

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") row.push(field), (field = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field), rows.push(row), (row = []), (field = "");
    } else field += ch;
  }
  if (field || row.length) row.push(field), rows.push(row);
  return rows;
}

const rows = parseCsv(readFileSync(csvPath, "utf8").replace(/^\uFEFF/, ""));
const h = rows.shift()!.map((x) => x.trim().toLowerCase());
const [iA, iS, iG, iE] = ["artist", "spotify", "genre", "email"].map((c) => h.indexOf(c));

/** Rebecca Marks's Arista address bounced; these artists have another contact
 *  in the list (Jerrett's call, 20 Dec 2026). The rest of her rows are skipped. */
const ARISTA = "rebecca.marks@aristarecordings.com";
function reroute(email: string, artist: string): string {
  if (email !== ARISTA) return email;
  const a = artist.toLowerCase();
  if (a.startsWith("thomas day")) return "ava@tallulahprmgmt.com";
  if (a.startsWith("carolesdaughter")) return "nadiaalimedia@gmail.com";
  if (["devon cole", "jade lemac", "mike posner", "paul russell", "rosie", "weston estate", "zach hood"].some((n) => a.startsWith(n))) return "nadiaalipr@gmail.com";
  return email;
}
/** Songs from an earlier, interrupted run count as added, so the confirmation is whole. */
const IMPORT_START = new Date("2026-12-20T07:30:00Z");

const unmapped = new Set<string>();
const byEmail = new Map<string, { url: string; genre: string; artist: string }[]>();
let noLink = 0;
let noEmail = 0;
for (const r of rows) {
  const url = (r[iS] ?? "").trim();
  const email = reroute((r[iE] ?? "").split(";")[0].trim().toLowerCase(), (r[iA] ?? "").trim());
  if (!isEmailAddress(email)) {
    noEmail++;
    continue;
  }
  if (!url) {
    noLink++;
    continue;
  }
  const tag = (r[iG] ?? "").trim();
  const genre = GENRE[tag];
  if (!genre) unmapped.add(tag);
  const list = byEmail.get(email) ?? [];
  if (!list.some((x) => x.url === url)) list.push({ url, genre: genre ?? "Pop", artist: r[iA] });
  byEmail.set(email, list);
}
if (unmapped.size) {
  console.error(`Unmapped genres, fix before importing: ${[...unmapped].join(", ")}`);
  process.exit(1);
}

const done = new Set(existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")[0]) : []);
console.log(`${byEmail.size} addresses, ${[...byEmail.values()].reduce((n, l) => n + l.length, 0)} songs · ${noLink} rows with no link, ${noEmail} with no email · ${done.size} addresses already done`);

let handled = 0;
const totals = { added: 0, existed: 0, unsubscribed: 0, failed: 0, bounced: 0, blocked: 0, confirmed: 0 };
for (const [email, songs] of byEmail) {
  if (done.has(email)) continue;
  if (handled >= limit) break;
  handled++;

  if (isBlockedEmail(email)) {
    totals.blocked++;
    appendFileSync(log, `${email}\tblocked\n`);
    continue;
  }
  if (await isUndeliverable(email)) {
    totals.bounced++;
    appendFileSync(log, `${email}\tbounced\n`);
    continue;
  }

  const added: { id: string; title: string; artistName: string; artworkUrl?: string | null }[] = [];
  const notes: string[] = [];
  const accountId = (await prisma.artist.findUnique({ where: { email }, select: { id: true } }))?.id;
  for (const s of songs) {
    try {
      const res = await ingestSubmission(
        { source: "SPOTIFY", spotifyUrl: s.url, artistEmail: email, genre: s.genre, aiGenerated: false, deferEmail: true, adminBulk: true },
        true
      );
      const data = await res.json();
      if (data.unsubscribed) totals.unsubscribed++, notes.push("unsubscribed");
      else if (data.alreadyExisted && data.track && accountId && data.track.artistId === accountId && new Date(data.track.createdAt) >= IMPORT_START) {
        totals.added++;
        added.push({ id: data.track.id, title: data.track.title, artistName: data.track.artistName, artworkUrl: data.track.artworkUrl });
      } else if (data.alreadyExisted) totals.existed++, notes.push("existed");
      else if (!res.ok) totals.failed++, notes.push(`failed: ${data.error ?? res.status} ${s.url}`);
      else {
        totals.added++;
        added.push({ id: data.track.id, title: data.track.title, artistName: data.track.artistName, artworkUrl: data.track.artworkUrl });
      }
    } catch (e) {
      totals.failed++;
      notes.push(`threw: ${e instanceof Error ? e.message : e} ${s.url}`);
    }
  }
  if (added.length) {
    const mail = await sendSubmissionConfirmation(email, added).catch(() => ({ ok: false }));
    if (mail.ok) totals.confirmed++;
  }
  appendFileSync(log, `${email}\tadded ${added.length}/${songs.length}\t${notes.join(" | ")}\n`);
  if (handled % 25 === 0) console.log(`${handled} addresses · ${JSON.stringify(totals)}`);
}
console.log(`finished this run: ${handled} addresses · ${JSON.stringify(totals)}`);
process.exit(0);
