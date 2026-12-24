/**
 * Accounts are named and shared the right way, on the local test database.
 *   DATABASE_URL=<local> npx tsx scripts/test-account-names.mts
 */
if (!/@localhost[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Local test database only");
const { prisma } = await import("../lib/prisma");
const { ingestSubmission, existingAccountOf } = await import("../lib/ingest");
const { setCompanyEmail, isCompanyEmail } = await import("../lib/companyAccounts");

const D = "zz-testlabel.co.uk";
const mails = [`a@${D}`, `b@${D}`, `c@${D}`, "zztest.artist@gmail.com", "zztest.pr@gmail.com", "zztest.second@gmail.com", "zztest.co@optonline.net", "zztest.solo@optonline.net"];
const clean = async () => {
  await prisma.track.deleteMany({ where: { externalId: { startsWith: "zztest" } } });
  await prisma.artist.deleteMany({ where: { email: { in: mails } } });
  await prisma.companyEmail.deleteMany({ where: { email: { in: mails } } });
};
let n = 0;
const add = async (email: string, artistName: string) => {
  n++;
  const r = await ingestSubmission({ source: "SPOTIFY", externalId: `zztest${n}`, title: `Zz Song ${n}`, artistName, previewUrl: "https://example.com/a.mp3", artistEmail: email, genre: "Pop", deferEmail: true, adminBulk: true }, true);
  if (r.status !== 201) throw new Error(JSON.stringify(await r.json()));
};
const name = async (email: string) => (await prisma.artist.findUnique({ where: { email } }))?.name ?? null;
let bad = 0;
const check = (what: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (!ok) bad++;
  console.log(ok ? "ok  " : "FAIL", what, ok ? "" : `got ${got}, wanted ${want}`);
};
await clean();
try {
  await setCompanyEmail(mails[0], true);
  await add(mails[0], "Zz Artist One");
  check("company marked first is named after its domain", await name(mails[0]), "Zz Testlabel");
  await prisma.artist.update({ where: { email: mails[0] }, data: { name: "Test Label Group" } });
  await add(mails[1], "Zz Artist Two");
  check("new colleague takes the company's name", await name(mails[1]), "Test Label Group");
  check("and is marked as a company", await isCompanyEmail(mails[1]), true);
  await add(mails[3], "Zz Artist Three");
  check("an artist on gmail keeps their own name", await name(mails[3]), "Zz Artist Three");
  await add(mails[4], "Zz Artist Four");
  await setCompanyEmail(mails[4], true);
  check("marked a company later: renamed", await name(mails[4]), "Zztest Pr");
  await setCompanyEmail(mails[4], false);
  check("marked back: the artist's name returns", await name(mails[4]), "Zz Artist Four");
  await add(mails[5], "Zz Artist Three");
  check("second address for the same artist makes no account", await name(mails[5]), null);
  check("the song went to their existing account", (await existingAccountOf("Zz Artist Three", null, mails[5]))?.email, mails[3]);
  await setCompanyEmail(mails[6], true);
  await add(mails[7], "Zz Artist Five");
  check("sharing an internet provider with a company changes nothing", await name(mails[7]), "Zz Artist Five");
  check("and is not marked as a company", await isCompanyEmail(mails[7]), false);
} finally {
  await clean();
}
console.log(bad ? `${bad} FAILED` : "all passed");
await prisma.$disconnect();
process.exit(bad ? 1 : 0);
