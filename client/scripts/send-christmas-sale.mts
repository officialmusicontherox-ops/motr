/**
 * The Christmas Week Sale email (double Spotlights, plus Battle Boost), to
 * every artist with music on MOTR and every listener with an address, nobody
 * twice, nobody who has opted out. Preview by default; --send to send.
 *
 * Sent with Resend's scheduledAt, so it goes out shortly after the sale
 * starts (12:15 AM Central, Sunday 20 December) even if this machine is
 * asleep by then. Each address is recorded as it is handed to Resend, so a
 * rerun after a failure never sends anyone a second copy.
 */
import fs from "node:fs";
const { prisma } = await import("../lib/prisma.ts");
const { christmasSaleEmail, sendEmail, toPlainText } = await import("../lib/email.ts");
const { artistUnsubscribeUrl, unsubscribeUrl } = await import("../lib/nudges.ts");
const { isEmailAddress } = await import("../lib/emailAddress.ts");
const APP = "https://app.musicontherox.com";
const SEND_AT = "2026-12-20T06:15:00.000Z";

const artists = await prisma.artist.findMany({
  where: { emailOptOut: false, tracks: { some: { status: { not: "REJECTED" } } } },
  select: { id: true, email: true },
  orderBy: { id: "asc" },
});
const fans = await prisma.fan.findMany({
  where: { emailOptOut: false, email: { not: null } },
  select: { id: true, email: true },
  orderBy: { id: "asc" },
});
const seen = new Set<string>();
const list: { email: string; listener: boolean; unsub: string }[] = [];
for (const a of artists) {
  const e = a.email.trim().toLowerCase();
  if (!isEmailAddress(e) || seen.has(e)) continue;
  seen.add(e);
  list.push({ email: e, listener: false, unsub: artistUnsubscribeUrl(a.id, APP) });
}
for (const f of fans) {
  const e = (f.email ?? "").trim().toLowerCase();
  if (!isEmailAddress(e) || seen.has(e)) continue;
  seen.add(e);
  list.push({ email: e, listener: true, unsub: unsubscribeUrl(f.id, APP) });
}
const a = christmasSaleEmail({ listener: false, unsubscribeUrl: `${APP}/unsubscribe?artist=preview` });
const l = christmasSaleEmail({ listener: true, unsubscribeUrl: `${APP}/unsubscribe` });
fs.writeFileSync("/mnt/shared/MyFiles/Downloads/MOTR Christmas Sale email (artists).html", `<!doctype html><meta charset="utf-8">` + a.html);
fs.writeFileSync("/mnt/shared/MyFiles/Downloads/MOTR Christmas Sale email (listeners).html", `<!doctype html><meta charset="utf-8">` + l.html);
console.log(`  artists: ${list.filter((x) => !x.listener).length}, listeners: ${list.filter((x) => x.listener).length}\n  subject: ${a.subject}\n  send at: ${SEND_AT}\n`);
if (!process.argv.includes("--send")) {
  console.log("--- artist version ---\n" + toPlainText(a.html));
  console.log("\n--- listener version ---\n" + toPlainText(l.html));
  process.exit(0);
}
const LOG = process.env.SENT_LOG ?? "/tmp/claude-1000/s/404184927211/scratchpad/christmas-sent.txt";
const done = new Set(fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean) : []);
const take = Number(process.argv.find((x) => x.startsWith("--take="))?.slice(7) ?? 1000);
const todo = list.filter((r) => !done.has(r.email)).slice(0, take);
let sent = 0, skipped = 0;
for (const r of todo) {
  const res = await sendEmail(r.email, christmasSaleEmail({ listener: r.listener, unsubscribeUrl: r.unsub }), { scheduledAt: SEND_AT });
  if (res.ok) sent++; else skipped++;
  fs.appendFileSync(LOG, r.email + "\n");
  await new Promise((x) => setTimeout(x, 600));
}
console.log(`  SCHEDULED ${sent}, not sent ${skipped} | left after this: ${list.length - done.size - todo.length}`);
process.exit(0);
