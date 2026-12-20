/**
 * The correction to the 18 companies sent a "submission failed" email in
 * error on 20 Dec 2026. Counts as their welcome, so the company welcome is
 * marked sent first and the hourly job never sends a second email.
 *
 *   DATABASE_URL="$NEON" npx tsx --env-file=.env scripts/send-company-correction.mts <emails.txt> [--test <addr>] [--send]
 */
import { readFileSync } from "node:fs";
import { prisma } from "../lib/prisma";
import { sendEmail, companyCorrectionEmail } from "../lib/email";
import { createArtistLoginToken } from "../lib/artistLoginLink";
import { APP_URL } from "../lib/appUrl";

const emails = readFileSync(process.argv[2], "utf8").split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
const test = process.argv.includes("--test") ? process.argv[process.argv.indexOf("--test") + 1] : null;
const send = process.argv.includes("--send");

for (const email of emails) {
  const a = await prisma.artist.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true, email: true, emailOptOut: true } });
  if (!a || a.emailOptOut) {
    console.log("skip (no account or opted out):", email);
    continue;
  }
  if (send) await prisma.artist.updateMany({ where: { id: a.id, companyWelcomeAt: null }, data: { companyWelcomeAt: new Date() } });
  const link = await createArtistLoginToken(a.email, 24 * 60).catch(() => null);
  const pageUrl = link && link.ok ? `${APP_URL}/artist/verify?token=${encodeURIComponent(link.token)}` : `${APP_URL}/artist`;
  const { subject, html } = companyCorrectionEmail(pageUrl);
  if (test) {
    const r = await sendEmail(test, { subject, html }, { replyable: true, artist: false });
    console.log("test to", test, JSON.stringify(r));
    break;
  }
  if (send) {
    const r = await sendEmail(a.email, { subject, html }, { replyable: true, artist: false });
    console.log(r.ok ? "sent" : "FAILED", a.email);
  } else console.log("would send:", a.email);
}
await prisma.$disconnect();
process.exit(0);
