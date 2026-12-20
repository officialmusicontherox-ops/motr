/**
 * Marks PR companies, labels and managers from the SubmitHub list, before
 * their artists are imported, so the first email they get is the company
 * welcome and not thirty separate ones.
 *
 *   npx tsx scripts/mark-companies.mts "<path to SubmitHub artists with emails.csv>"          (lists only)
 *   DATABASE_URL="$NEON" npx tsx scripts/mark-companies.mts "<csv>" --apply                     (writes)
 *
 * An address is a company when it sent for two or more different artists.
 * "Alex Iva x Jovynn" and "Alex Iva" are one artist, not two: names are split
 * on x, &, feat. and commas, and two rows sharing any one of those names count
 * as the same artist.
 */
import { readFileSync } from "node:fs";
import { isBlockedEmail } from "../lib/blockedEmails";

const [path, flag] = process.argv.slice(2);
if (!path) {
  console.error("Give the CSV path.");
  process.exit(1);
}

/** Minimal CSV reader: quoted fields, doubled quotes, commas inside quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const rows = parseCsv(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
const header = rows.shift()!.map((h) => h.trim().toLowerCase());
const iArtist = header.indexOf("artist");
const iEmail = header.indexOf("email");
if (iArtist < 0 || iEmail < 0) {
  console.error("The CSV needs Artist and Email columns.");
  process.exit(1);
}

const parts = (name: string) =>
  name
    .toLowerCase()
    .split(/\s+x\s+|\s*&\s*|\s+feat\.?\s+|\s+ft\.?\s+|\s*,\s*|\s+with\s+/)
    .map((p) => p.replace(/[()]/g, "").trim())
    .filter(Boolean);

/** address -> the distinct artists it sent for, each a set of name parts. */
const byEmail = new Map<string, { names: Set<string>; groups: Set<string>[] }>();
for (const r of rows) {
  const artist = (r[iArtist] ?? "").trim();
  const cell = (r[iEmail] ?? "").trim();
  if (!artist || !cell.includes("@")) continue;
  for (const email of cell.split(/;\s*/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@") && !isBlockedEmail(e))) {
    const entry = byEmail.get(email) ?? { names: new Set(), groups: [] };
    entry.names.add(artist);
    const mine = new Set(parts(artist));
    // Merge every group sharing a name part with this artist into one.
    const keep: Set<string>[] = [];
    for (const g of entry.groups) {
      if ([...g].some((p) => mine.has(p))) g.forEach((p) => mine.add(p));
      else keep.push(g);
    }
    keep.push(mine);
    entry.groups = keep;
    byEmail.set(email, entry);
  }
}

/**
 * An address with one of its artists' names in it is that artist's own,
 * used for their band or side project too: music.sammcleod@gmail.com sent
 * for Sam McLeod and horsebread, and is not a company.
 */
const letters = (v: string) => v.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
function ownAddress(email: string, groups: Set<string>[]) {
  const addr = letters(email.replace(/\.[a-z]+$/, ""));
  return groups.some((g) => [...g].some((p) => letters(p).length >= 4 && addr.includes(letters(p))));
}

const skipped: string[] = [];
const companies = [...byEmail.entries()]
  .filter(([email, e]) => {
    if (e.groups.length < 2) return false;
    if (ownAddress(email, e.groups)) {
      skipped.push(`${email}\t${[...e.names].join(" | ")}`);
      return false;
    }
    return true;
  })
  .sort((a, b) => b[1].groups.length - a[1].groups.length);

for (const [email, e] of companies) {
  console.log(`${e.groups.length}\t${email}\t${[...e.names].slice(0, 6).join(" | ")}${e.names.size > 6 ? " | ..." : ""}`);
}
console.log(`\n${companies.length} company addresses`);
if (skipped.length) console.log(`\nLeft as artists (their own name is in the address):\n${skipped.join("\n")}`);

if (flag === "--apply") {
  const { setCompanyEmail } = await import("../lib/companyAccounts");
  for (const [email] of companies) await setCompanyEmail(email, true);
  console.log(`Marked ${companies.length} addresses as companies.`);
  process.exit(0);
}
