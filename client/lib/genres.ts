// Fixed list so artist-selected genres and curator-selected genres always
// match exactly — routing does a straight containment check, not fuzzy text.
export const GENRES = [
  "Hip-Hop / Rap",
  // Jazz folded in on 11 Dec 2026.
  "R&B / Soul / Jazz",
  "Pop",
  "Indie / Alternative",
  // Metal / Punk folded in on 11 Dec 2026.
  "Rock",
  "Electronic / Dance",
  // House / Techno folded in on 11 Dec 2026.
  "Country / Americana",
  "Latin",
  // Afrobeats folded into Hip-Hop / Rap on 11 Dec 2026, songs and battles
  // included. Don't bring it back as its own genre.
  "Folk / Acoustic",
  // Renamed from Ambient / Experimental on 11 Dec 2026: it is where
  // instrumental tracks are filed.
  "Ambient / Instrumental",
  // Added 2026-08-13. Christian and gospel are a large, well-organised scene
  // with their own playlists, stations and press, and filing them under Pop
  // sent them to curators who don't cover the music.
  "Christian / Gospel",
  // Sits with the others rather than first. It led the list for two days so
  // it would be found on arrival, which made it read as the thing MOTR was
  // pushing rather than one genre among sixteen.
  //
  // After Christmas: drop this entry and retire the seeded tracks with
  //   UPDATE "Track" SET status='REJECTED' WHERE genre='Holiday' AND "artistId" IS NULL;
  "Holiday",
] as const;

export type Genre = (typeof GENRES)[number];

/**
 * A genre short enough for a chip or pill on a phone. Mostly the first part
 * of the name, but the merged genres keep the part their artists look for:
 * a jazz artist should see Jazz, and instrumentals are filed under
 * Ambient / Instrumental.
 */
const SHORT: Record<string, string> = {
  "R&B / Soul / Jazz": "R&B / Jazz",
  "Ambient / Instrumental": "Instrumental",
};
export function shortGenre(genre: string | null | undefined): string {
  if (!genre) return "";
  return SHORT[genre] ?? genre.split(" /")[0];
}

/** What kind of outlet a curator runs — drives how you verify them. */
export const OUTLET_TYPES = [
  "Spotify playlist",
  "Apple Music playlist",
  "TikTok",
  "Instagram Reels",
  "YouTube Shorts",
  "YouTube channel",
  "Blog / zine",
  "Radio show",
  "Podcast",
  "Newsletter",
] as const;

export type OutletType = (typeof OUTLET_TYPES)[number];
