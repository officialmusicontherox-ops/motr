import { NextResponse } from "next/server";
import { adoptAppleArtist, knownAppleArtist } from "./appleArtist";
import { isEmailAddress } from "./emailAddress";
import { isBlockedEmail } from "./blockedEmails";
import { newAccountName } from "./companyAccounts";
import { resetArtistNudges } from "./artistNudges";
import { sendSubmissionConfirmation } from "./submissionConfirm";
import { prisma } from "./prisma";
import {
  TrackLookupError,
  resolveAppleTrack,
  resolveSpotifyTrack,
  trackIdentity,
} from "./trackLookup";
import {
  appleLinkProblem,
  isAppleMusicLink,
  parseAppleMusicLink,
  singleSongFromAppleAlbum,
} from "./appleMusicUrl";
import {
  describeSpotifyLink,
  parseSpotifyTrackId,
  resolveSpotifyShortLink,
  singleTrackFromAlbum,
} from "./spotifyUrl";
import { optInArtist } from "./optOut";

// Two ways to ingest a track into the vetting queue:
//  - { source: "SPOTIFY", spotifyTrackId, submittedById? } -> we look up
//    the catalog metadata + preview_url via the Spotify Web API ourselves.
//  - { source, externalId, title, artistName, previewUrl, ... } -> caller
//    already resolved the catalog data (e.g. from Apple Music's MusicKit
//    JS on the client, which we don't have server credentials for yet).
/**
 * Everything the submit route does once it knows who is asking. Lives here so
 * a script with database access (the curator-list import, 20 Dec 2026) runs the
 * exact steps the public form and the admin bulk tool do.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function ingestSubmission(body: any, isAdmin: boolean): Promise<NextResponse> {
  // The admin batch tool. It never re-subscribes anyone: the public form
  // treats an artist submitting as consent to come back, but an admin adding
  // a song on someone's behalf is not that artist asking.
  const adminBulk = isAdmin && body.adminBulk === true;
  // A song an admin added on someone's behalf failing is the admin's to sort
  // out, not news for the artist: marked as already handled, the "your
  // submission failed" email skips it. The curator-list import of 20 Dec 2026
  // sent that email to 96 artists about songs they never sent themselves.
  const quiet = adminBulk ? { helpedAt: new Date() } : {};
  // deferEmail: the caller is submitting a batch and will ask for one
  // summary email once it's finished. Five songs in a sitting shouldn't mean
  // five near-identical emails to the artist and five more to the operator.
  const {
    source,
    submittedById,
    artistEmail: rawArtistEmail,
    requiredFanVotes,
    genre,
    aiGenerated,
    deferEmail,
  } = body;

  // Lower-cased the moment it arrives, because it is the key an artist record
  // is found by and Postgres treats Darwilli33@ and darwilli33@ as two
  // different artists. Two people submitted with a stray capital and ended up
  // with their catalogue split across two accounts, neither of which showed
  // the other's tracks.
  const artistEmail =
    typeof rawArtistEmail === "string" ? rawArtistEmail.trim().toLowerCase() : rawArtistEmail;

  // Checked here and not only in the form: a browser accepts an address with
  // no top-level domain, and this is the record every later email is sent to.
  if (artistEmail !== undefined && artistEmail !== null && artistEmail !== "") {
    if (!isEmailAddress(artistEmail)) {
      return NextResponse.json(
        {
          error:
            "That email address isn't complete. It needs an ending like .com or .co.uk after the domain.",
        },
        { status: 400 }
      );
    }
    if (isBlockedEmail(String(artistEmail))) {
      return NextResponse.json({ error: "Submissions from this address aren't accepted." }, { status: 403 });
    }
  }

  if (adminBulk && artistEmail) {
    const email = { equals: String(artistEmail), mode: "insensitive" as const };
    const [artist, fan, suppressed] = await Promise.all([
      prisma.artist.findFirst({ where: { email, emailOptOut: true }, select: { id: true } }),
      prisma.fan.findFirst({ where: { email, emailOptOut: true }, select: { id: true } }),
      prisma.suppressedEmail.findFirst({ where: { email }, select: { id: true } }),
    ]);
    if (artist || fan || suppressed) {
      return NextResponse.json(
        { error: "This person unsubscribed, so it was skipped.", unsubscribed: true },
        { status: 409 }
      );
    }
  }

  if (source !== "SPOTIFY" && source !== "APPLE_MUSIC") {
    return NextResponse.json(
      { error: "source must be SPOTIFY or APPLE_MUSIC" },
      { status: 400 }
    );
  }

  // The one link field takes either service. An Apple Music link is read
  // here and never reaches the Spotify handling below.
  const pasted = typeof body.spotifyUrl === "string" ? body.spotifyUrl.trim() : "";
  let apple = pasted && isAppleMusicLink(pasted) ? parseAppleMusicLink(pasted) : null;

  // A single shared from its own page is an album link with one song in it.
  // Take that song rather than sending the artist back to copy it again.
  if (apple && apple.kind === "album") {
    const single = await singleSongFromAppleAlbum(pasted);
    if (single) apple = { kind: "song", id: single.id, country: single.country };
  }

  // Every refusal leaves a row, so an artist who tried and failed shows up
  // in the admin queue instead of vanishing.
  const recordRefusal = async (reason: string) => {
    if (!pasted || !artistEmail) return;
    await prisma.refusedSubmission
      .upsert({
        where: { spotifyUrl_artistEmail: { spotifyUrl: pasted, artistEmail: String(artistEmail) } },
        update: { attempts: { increment: 1 }, reason, status: "PENDING" },
        create: { spotifyUrl: pasted, artistEmail: String(artistEmail), genre: genre ?? null, reason, ...quiet },
      })
      .catch(() => {});
  };

  if (apple && apple.kind !== "song") {
    const reason = appleLinkProblem(apple.kind);
    await recordRefusal(reason);
    return NextResponse.json({ error: reason }, { status: 400 });
  }

  // Artists paste a share link; accept the raw id or a spotify: URI too.
  let spotifyTrackId = apple
    ? null
    : (body.spotifyTrackId ?? (body.spotifyUrl ? parseSpotifyTrackId(body.spotifyUrl) : null));

  // Sharing from the Spotify iPhone app often produces a spotify.link short
  // URL, which carries no id and has to be followed to find one. Artists were
  // pasting exactly what Spotify handed them and being told it wasn't a track
  // link.
  if (!apple && !spotifyTrackId && source === "SPOTIFY" && body.spotifyUrl) {
    spotifyTrackId = await resolveSpotifyShortLink(String(body.spotifyUrl));
  }

  // The same for Spotify: an album link that holds a single song is that song.
  if (!apple && !spotifyTrackId && source === "SPOTIFY" && body.spotifyUrl) {
    spotifyTrackId = await singleTrackFromAlbum(String(body.spotifyUrl));
  }

  if (!apple && source === "SPOTIFY" && body.spotifyUrl && !spotifyTrackId) {
    const problem = describeSpotifyLink(String(body.spotifyUrl));
    const reason =
      problem === "album"
        ? "That's an album link. We need one song. In Spotify, open the album, tap the song you want, then Share and Copy link. The link should say /track/ in it, not /album/."
        : problem === "artist"
          ? "That's your artist page. We need one song. In Spotify, tap the song you want, then Share and Copy link. The link should say /track/ in it."
          : problem === "playlist"
            ? "That's a playlist link. We need one song. Open the playlist, tap the song you want, then Share and Copy link. The link should say /track/ in it."
            : problem === "episode"
              ? "That's a podcast episode rather than a song."
              : problem === "short"
                ? "We couldn't follow that spotify.link short link. Open the song in Spotify, choose Share, then Copy Song Link, and paste that instead."
                : "That doesn't look like a Spotify or Apple Music song link. In Spotify, open the song, choose Share, then Copy Song Link. In Apple Music, tap the three dots next to the song, then Share Song and Copy Link.";

    // Recorded like any other refusal. These used to return a 400 and leave
    // nothing behind: no track, no refusal row, no error. An artist would try
    // three times and the dashboard showed no sign any of it had happened.
    const url = String(body.spotifyUrl ?? "");
    if (url && artistEmail) {
      await prisma.refusedSubmission
        .upsert({
          where: {
            spotifyUrl_artistEmail: { spotifyUrl: url, artistEmail: String(artistEmail) },
          },
          update: { attempts: { increment: 1 }, reason, status: "PENDING" },
          create: {
            spotifyUrl: url,
            artistEmail: String(artistEmail),
            genre: genre ?? null,
            reason,
            ...quiet,
          },
        })
        .catch(() => {});
    }

    return NextResponse.json({ error: reason }, { status: 400 });
  }

  let normalized;
  if (apple && apple.kind === "song") {
    try {
      // The link names the exact recording, so this is one lookup with
      // nothing to match.
      const resolved = await resolveAppleTrack(apple.id, apple.country);
      normalized = {
        source: "APPLE_MUSIC" as const,
        externalId: apple.id,
        isrc: null,
        ...resolved,
      };
    } catch (e) {
      if (e instanceof TrackLookupError) {
        // Recorded, and reported in the daily submissions email.
        await recordRefusal(e.message);
        return NextResponse.json({ error: e.message }, { status: 422 });
      }
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Track lookup failed" },
        { status: 502 }
      );
    }
  } else if (source === "SPOTIFY" && spotifyTrackId && !body.previewUrl) {
    try {
      // Spotify's own catalog API can't supply a preview to new apps, so the
      // playable clip and artwork are assembled from public sources instead.
      const resolved = await resolveSpotifyTrack(spotifyTrackId);
      normalized = {
        source: "SPOTIFY" as const,
        externalId: spotifyTrackId,
        isrc: null,
        ...resolved,
      };
    } catch (e) {
      if (e instanceof TrackLookupError) {
        // Keep the attempt. Refusing is right, but the artist is often
        // correct and the track just needs adding by hand — which nothing
        // recorded, so it survived only as an email that could be missed.
        const url = String(body.spotifyUrl ?? "");
        if (url && artistEmail) {
          await prisma.refusedSubmission
            .upsert({
              where: {
                spotifyUrl_artistEmail: { spotifyUrl: url, artistEmail: String(artistEmail) },
              },
              // A retry bumps the count rather than adding another row.
              update: { attempts: { increment: 1 }, reason: e.message, status: "PENDING" },
              create: {
                spotifyUrl: url,
                artistEmail: String(artistEmail),
                genre: genre ?? null,
                reason: e.message,
                ...quiet,
              },
            })
            .catch(() => {});
        }

        return NextResponse.json({ error: e.message }, { status: 422 });
      }
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Track lookup failed" },
        { status: 502 }
      );
    }
  } else {
    const { externalId, title, artistName, previewUrl } = body;
    if (!externalId || !title || !artistName || !previewUrl) {
      return NextResponse.json(
        { error: "externalId, title, artistName, and previewUrl are required" },
        { status: 400 }
      );
    }
    normalized = {
      source,
      externalId,
      isrc: body.isrc ?? null,
      title,
      artistName,
      albumName: body.albumName ?? null,
      artworkUrl: body.artworkUrl ?? null,
      previewUrl,
      durationMs: body.durationMs ?? null,
      appleTrackId: null,
      appleArtistId: null,
      appleArtistName: null,
    };
  }

  if (!normalized.previewUrl) {
    return NextResponse.json(
      { error: "This track has no 30-second preview available from the source catalog" },
      { status: 422 }
    );
  }

  const existing = await prisma.track.findUnique({
    where: { source_externalId: { source: normalized.source, externalId: normalized.externalId } },
  });
  if (existing) {
    return NextResponse.json({ track: existing, alreadyExisted: true });
  }

  // The same recording by its other link. A song already in from Spotify
  // carries the Apple id it was matched to, so pasting its Apple Music link
  // (or the reverse) is caught here exactly, whatever the titles say.
  if (normalized.appleTrackId) {
    const twin = await prisma.track.findFirst({
      where: {
        appleTrackId: normalized.appleTrackId,
        status: { in: ["DISCOVERY", "VETTING", "GRADUATED"] },
      },
      select: { title: true, artistName: true },
    });
    if (twin) {
      return NextResponse.json(
        {
          error: `"${twin.title}" by ${twin.artistName} is already in the feed. Every track gets one entry, so it isn't competing against itself for swipes.`,
          alreadyExisted: true,
        },
        { status: 409 }
      );
    }
  }

  // An artist record is what a fee request/payment later attaches to, so
  // resolve (or create) one whenever we're given an email for the track.
  let artistId: string | null = null;
  // One artist, one account. An admin adding songs for someone uses whatever
  // address is on the list, so an artist already here under another address
  // keeps the account they have. The 20 Dec 2026 import skipped this and left
  // 62 artists on two or three accounts.
  const filedUnder = adminBulk && artistEmail ? await existingAccountOf(normalized.artistName, normalized.appleArtistId, String(artistEmail)) : null;
  if (filedUnder) {
    artistId = filedUnder.id;
  } else if (artistEmail) {
    // Looked up case-insensitively, and deliberately not an upsert.
    //
    // upsert matched on `email` exactly, but the table also carries a unique
    // index on lower(email). An artist stored as Name@gmail.com who then
    // submitted as name@gmail.com missed the lookup, fell through to the
    // create, and broke that index: a 500 on every attempt, with no way for
    // them to get in. Five of the artists on record have an uppercase letter
    // in their stored address.
    const found = await prisma.artist.findFirst({
      where: { email: { equals: artistEmail, mode: "insensitive" } },
      select: { id: true, emailOptOut: true },
    });

    if (found) {
      artistId = found.id;

      // Coming back is consent. An artist who unsubscribed had their music
      // pulled with them; submitting again says they want back in, so the
      // opt-out is lifted and whatever the opt-out took is restored. Their
      // address is never blocked, so returning is always possible.
      if (found.emailOptOut) await optInArtist(found.id);
    } else {
      const name = await newAccountName(String(artistEmail), normalized.artistName);
      artistId = await prisma.artist
        .create({ data: { email: artistEmail, name }, select: { id: true } })
        .then((a) => a.id)
        .catch(async () => {
          // Two submissions in the same moment can both miss the lookup and
          // both try to create. The loser reads back the winner's row rather
          // than failing a submission over a race.
          const raced = await prisma.artist.findFirst({
            where: { email: { equals: artistEmail, mode: "insensitive" } },
            select: { id: true },
          });
          return raced?.id ?? null;
        });
    }
  }

  // The unique constraint only catches the same Spotify link twice. A single
  // and its album release are different ids but the same recording, and a
  // song competing with itself for swipes is unfair to its own artist as
  // much as to everyone else.
  const identity = trackIdentity(normalized.artistName, normalized.title);
  const sameSong = (
    await prisma.track.findMany({
      where: { status: { in: ["DISCOVERY", "VETTING", "GRADUATED"] } },
      select: { id: true, title: true, artistName: true },
    })
  ).find((t) => trackIdentity(t.artistName, t.title) === identity);

  if (sameSong) {
    return NextResponse.json(
      {
        error: `"${sameSong.title}" by ${sameSong.artistName} is already in the feed. Every track gets one entry, so it isn't competing against itself for swipes.`,
        alreadyExisted: true,
      },
      { status: 409 }
    );
  }

  // No Apple match for this song: file it under the Apple artist this
  // name already has, so one artist never counts as two.
  const borrowed = normalized.appleArtistId ? null : await knownAppleArtist(normalized.artistName);

  const track = await prisma.track.create({
    data: {
      ...normalized,
      ...(borrowed ?? {}),
      submittedById: submittedById ?? null,
      artistId,
      genre: genre ?? null,
      // Only a real boolean is stored. Anything else stays null, which the
      // feed reads as "never asked" rather than as a declaration of no.
      aiGenerated: typeof aiGenerated === "boolean" ? aiGenerated : null,
      ...(typeof requiredFanVotes === "number" ? { requiredFanVotes } : {}),
    },
  });

  // And the reverse: older songs under this name that Apple could not place
  // move onto the id this one came with.
  if (track.appleArtistId) {
    await adoptAppleArtist(track.appleArtistId, track.appleArtistName, track.artistName).catch(() => 0);
  }

  // They came back, so the come-back emails start over. Without this an
  // artist who returns after two nudges only ever has one left.
  if (artistId) await resetArtistNudges(artistId);

  // The track is live, so any earlier refusal of it is history, not a job.
  // Without this a successful retry left the failure sitting in the admin
  // queue asking to be dealt with — a track can't be both live and refused.
  await prisma.refusedSubmission
    .updateMany({
      where: { status: "PENDING", spotifyUrl: { contains: normalized.externalId } },
      data: { status: "ADDED" },
    })
    .catch(() => {});

  // The artist hears back, and is asked to share while they're most
  // motivated to. Never awaited into failure: a mail problem must not turn a
  // good submission into an error for them.
  if (artistEmail && !deferEmail) {
    // The graphic rides along with the confirmation, while the artist is still
    // sitting there having just submitted. That is the moment they are most
    // likely to post it, and a separate email days later catches nobody.
    await sendSubmissionConfirmation(filedUnder?.email ?? String(artistEmail), [track]);
  }

  // No email to the operator per song: the day's submissions go out
  // together in the daily submissions email (lib/dailySubmissions.ts).

  return NextResponse.json(
    { track, alreadyExisted: false, ...(filedUnder ? { filedUnder: filedUnder.email } : {}) },
    { status: 201 }
  );
}

/**
 * The account an artist's live songs are already on, when it is not the one
 * this address belongs to. Matched the way the charts and Battles group an
 * artist: Apple's profile id, or the credited name where there is none. The
 * account with most of their songs, if they are somehow on several.
 */
export async function existingAccountOf(
  artistName: string,
  knownId: string | null | undefined,
  email: string
): Promise<{ id: string; email: string } | null> {
  const appleArtistId = knownId ?? (await knownAppleArtist(artistName))?.appleArtistId ?? null;
  const theirs = await prisma.track.findMany({
    where: {
      artistId: { not: null },
      status: { not: "REJECTED" },
      ...(appleArtistId ? { appleArtistId } : { artistName: { equals: artistName, mode: "insensitive" as const } }),
    },
    select: { artist: { select: { id: true, email: true } } },
  });
  const songs = new Map<string, { id: string; email: string; n: number }>();
  for (const { artist } of theirs) {
    if (!artist) continue;
    // Already on this address's own account: nothing to redirect.
    if (artist.email.trim().toLowerCase() === email.trim().toLowerCase()) return null;
    const cur = songs.get(artist.id) ?? { ...artist, n: 0 };
    cur.n += 1;
    songs.set(artist.id, cur);
  }
  const [most] = [...songs.values()].sort((a, b) => b.n - a.n);
  return most ? { id: most.id, email: most.email } : null;
}
