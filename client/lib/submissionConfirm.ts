import { prisma } from "./prisma";
import { sendEmail, submissionReceivedEmail } from "./email";
import { storyCardAttachment } from "./artistSharePage";
import { createArtistLoginToken } from "./artistLoginLink";
import { APP_URL } from "./appUrl";

/**
 * The email an artist gets the moment they submit: their story graphic, their
 * share links, and a link that signs them straight into their artist page.
 *
 * It does the job of the artist page email too, which an hourly job used to
 * send up to eighty minutes later. That one is marked as sent here, so the
 * artist never gets both.
 */
export async function sendSubmissionConfirmation(
  email: string,
  tracks: { id: string; title: string; artistName: string; artworkUrl?: string | null }[]
) {
  if (tracks.length === 0) return { ok: false as const };

  const artist = await prisma.artist.findFirst({
    where: { email: { equals: email.trim(), mode: "insensitive" } },
    select: { id: true, name: true, sharePageEmailAt: true },
  });

  // A day rather than the usual half hour: this is read on a phone later as
  // often as straight away, and it only reaches the inbox that owns the songs.
  const link = await createArtistLoginToken(email, 24 * 60).catch(() => null);
  const pageUrl =
    link && link.ok ? `${APP_URL}/artist/verify?token=${encodeURIComponent(link.token)}` : null;

  const result = await sendEmail(
    email,
    submissionReceivedEmail({
      name: artist?.name ?? null,
      tracks: tracks.map((t) => ({ id: t.id, title: t.title, artistName: t.artistName })),
      pageUrl,
      // One graphic even for a batch. The rest are on their page, and a
      // five-megabyte email helps nobody.
      attachments: await storyCardAttachment(tracks[0]),
    }),
    // A receipt for something they submitted moments ago.
    { transactional: true, artist: true }
  );

  // They already had an email today. Unmarked, so the hourly artist page email
  // picks these songs up tomorrow and nothing is lost.
  if (result.later && artist) {
    await prisma.artist.update({ where: { id: artist.id }, data: { sharePageEmailAt: null } }).catch(() => {});
  }
  if (result.ok && artist && !artist.sharePageEmailAt) {
    await prisma.artist
      .update({ where: { id: artist.id }, data: { sharePageEmailAt: new Date() } })
      .catch(() => {});
  }
  return result;
}
