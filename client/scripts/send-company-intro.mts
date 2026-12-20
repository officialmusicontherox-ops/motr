/**
 * One-off, 20 Dec 2026: the reintroduction email to every address on the
 * company list (CompanyEmail), before the curator-list import.
 *
 *   npx tsx scripts/send-company-intro.mts --preview <file.html>       writes the email, sends nothing
 *   DATABASE_URL="$NEON" npx tsx scripts/send-company-intro.mts --test <address>
 *   DATABASE_URL="$NEON" npx tsx scripts/send-company-intro.mts --send [--at <ISO time>] --log <file>
 *
 * --at hands the time to Resend, which holds the email and sends it itself,
 * so the laptop can be closed. --log records each address as it is sent and
 * skips anything already in it, so a run stopped halfway can be run again.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { companyIntroEmail, sendEmail } from "../lib/email";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const mail = companyIntroEmail();

if (args.includes("--preview")) {
  const out = arg("--preview")!;
  writeFileSync(out, mail.html.replace(/<!--artist-extras:light-->/g, ""));
  console.log(`Subject: ${mail.subject}\nWritten to ${out}`);
  process.exit(0);
}

if (args.includes("--test")) {
  const to = arg("--test")!;
  const r = await sendEmail(to, mail, { replyable: true, artist: false });
  console.log(to, r);
  process.exit(0);
}

if (args.includes("--send")) {
  const at = arg("--at");
  const log = arg("--log");
  if (!log) {
    console.error("Give --log <file> so a second run cannot send twice.");
    process.exit(1);
  }
  const done = new Set(existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  const { prisma } = await import("../lib/prisma");
  const list = (await prisma.companyEmail.findMany({ select: { email: true }, orderBy: { email: "asc" } })).map((c) => c.email);
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const to of list) {
    if (done.has(to)) continue;
    // Not an artist email, so the company hold does not apply; opt-outs and
    // dead addresses are still skipped inside sendEmail.
    const r = await sendEmail(to, mail, { replyable: true, artist: false, scheduledAt: at });
    if (r.ok) {
      sent += 1;
      appendFileSync(log, `${to}\n`);
    } else if ("suppressed" in r && r.suppressed) {
      skipped += 1;
      console.log(`skipped ${to}: ${r.error}`);
    } else {
      failed += 1;
      console.log(`FAILED ${to}: ${r.error}`);
    }
    await new Promise((x) => setTimeout(x, 150));
  }
  console.log(`${list.length} on the list · sent ${sent} · skipped ${skipped} · failed ${failed}${at ? ` · scheduled for ${at}` : ""}`);
  await prisma.$disconnect();
  process.exit(0);
}

console.error("Use --preview, --test or --send.");
process.exit(1);
