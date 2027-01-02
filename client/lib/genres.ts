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
  // Out of season it is hidden, never removed: see holidayHidden below.
  "Holiday",
] as const;

export type Genre = (typeof GENRES)[number];

/**
 * When holiday music goes away: midnight Central as Saturday 26 December 2026
 * ends, the moment that week's battles close, so none of them is cut short.
 *
 * Hidden means out of the Discover feed, the genre menus and new battles.
 * The songs and their artists stay exactly as they are: results, saves,
 * charts, share links and the artist's own page all still work. To bring the
 * music back next season, set this to the end of that season.
 */
export const HOLIDAY_HIDDEN_FROM = new Date("2026-12-27T06:00:00Z");

export function holidayHidden(now: Date = new Date()): boolean {
  return now.getTime() >= HOLIDAY_HIDDEN_FROM.getTime();
}

/**
 * Words that make a song a holiday song whatever genre it was filed under.
 * About twenty Christmas and New Year songs sit in Pop, Country and others. Plain words
 * only, because lib/holiday.ts hands the same list to Postgres. The last is a
 * Christmas album (Vinya Alonso) whose own name does not say so.
 */
export const HOLIDAY_WORDS = "christmas|xmas|holidays|dear santa|santa claus|auld lang syne|happy new year|hidden feelings of december";
const HOLIDAY_RE = new RegExp(`\\b(${HOLIDAY_WORDS})\\b`, "i");

export function isHolidaySong(t: { genre: string | null; title: string; albumName?: string | null }): boolean {
  return t.genre === "Holiday" || HOLIDAY_RE.test(t.title) || HOLIDAY_RE.test(t.albumName ?? "");
}

/** The genres to offer right now. */
export function genresNow(now: Date = new Date()): readonly Genre[] {
  return holidayHidden(now) ? GENRES.filter((g) => g !== "Holiday") : GENRES;
}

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
