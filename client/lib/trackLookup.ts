/**
 * Resolving a pasted Spotify link into something playable.
 *
 * Spotify's catalog API can't be used for this: it returns 403 without an
 * active-Premium app owner, and since Nov 2024 it no longer returns
 * `preview_url` to new applications at all. So we assemble the track from two
 * public sources that need no keys:
 *
 *   - Spotify oEmbed  -> title + album art (authoritative for the link given)
 *   - iTunes Search   -> the 30s preview audio, artist, album
 *   - Deezer Search   -> fallback preview when Apple doesn't carry the track
 *
 * WARNING about the Deezer fallback: its preview URLs are signed and expire
 * after a while. Storing one means the track plays for a day and then goes
 * silent — 58 of them died overnight once, taking 42% of the feed with them
 * and looking for all the world like a player bug. Anything saved from
 * Deezer must be re-resolved against iTunes before it is written, or
 * re-checked on a schedule. Prefer iTunes for anything persisted.
 *
 * The two preview sources matter: not everything on Spotify is on Apple
 * Music, and iTunes also rate-limits to 403 under load. Either would reject a
 * legitimate submission outright, so we try both before giving up.
 *
 * The Spotify id is still stored, because that's what a fan's
 * save-to-playlist needs later.
 */

export type ResolvedTrack = {
  title: string;
  artistName: string;
  albumName: string | null;
  artworkUrl: string | null;
  previewUrl: string;
  durationMs: number | null;
  /** Apple's own id for the preview, so the feed check can later confirm this
   *  track with a lookup instead of another rate-limited search. */
  appleTrackId: string | null;
  /** Apple's primary artist for this recording: their profile id and the
   *  name Apple lists them under. This is who the track charts as. */
  appleArtistId: string | null;
  appleArtistName: string | null;
};

export class TrackLookupError extends Error {}

/** Where an artist should write when an automatic lookup can't be trusted. */
const CONTACT_EMAIL = process.env.EMAIL_REPLY_TO ?? "officialmusicontherox@gmail.com";

type Oembed = { title: string; thumbnail_url?: string };

/**
 * The artist behind a Spotify track.
 *
 * oEmbed returns a title and nothing else — no artist — which is why the
 * preview lookup used to search on title alone and could attach a different
 * artist's recording to someone's submission. The track page carries the
 * real credits in its meta tags.
 */
/** What the submitted link itself says about the release. */
export type SpotifyRelease = {
  artist: string | null;
  /** The album the linked recording sits on, when Spotify names one. */
  album: string | null;
  /** Four-digit year of that release. */
  year: string | null;
};

/**
 * Artist, album and year, from one read of the track page.
 *
 * All three come out of the same `og:description`, which Spotify writes as
 * "Artist · Album · Song · 2026". Only the artist used to be taken from it.
 * The other two are what tell apart two recordings of one song, which is the
 * whole problem when an artist re-records something.
 */
export async function fetchSpotifyRelease(trackId: string): Promise<SpotifyRelease> {
  const empty: SpotifyRelease = { artist: null, album: null, year: null };
  try {
    const res = await fetch(`https://open.spotify.com/track/${trackId}`, {
      headers: {
        // Counter-intuitive but load-bearing: Spotify serves the rendered
        // page with its meta tags to crawlers, and an empty JavaScript shell
        // to anything that looks like a browser. Identify honestly as a bot.
        "user-agent": "MOTR/1.0 (+https://app.musicontherox.com)",
        accept: "*/*",
      },
    });
    if (!res.ok) return empty;
    const html = await res.text();

    const desc = html.match(/<meta property="og:description" content="([^"]+)"/)?.[1];
    const parts = desc ? desc.split("·").map((x) => decodeEntities(x.trim())) : [];

    // The musician tag is the more reliable name where Spotify writes one,
    // so it still wins for the artist. The description carries the rest.
    const musician = html.match(
      /<meta name="music:musician_description" content="([^"]+)"/
    )?.[1];

    // "Artist · Album · Song · 2026". A release with no album named drops the
    // second field rather than reordering, so the year is taken from the end
    // and the album only from the second position.
    const year = parts.find((x) => /^\d{4}$/.test(x)) ?? null;
    const album = parts.length >= 4 && !/^\d{4}$/.test(parts[1]) ? parts[1] : null;

    return {
      artist: musician ? decodeEntities(musician) : (parts[0] ?? null),
      album,
      year,
    };
  } catch {
    return empty;
  }
}

/** The artist alone, for callers that want nothing else. */
export async function fetchSpotifyArtist(trackId: string): Promise<string | null> {
  return (await fetchSpotifyRelease(trackId)).artist;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    // Numeric ones in either spelling: Spotify writes an apostrophe as &#x27;,
    // and left in, "Bear&#x27;s Den" never matches Bear's Den on Apple.
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

/**
 * A stable key for "this is the same song by the same artist".
 *
 * The unique constraint on (source, externalId) only stops the *same Spotify
 * link* going in twice. A single and its album release have different ids,
 * so the same recording could appear repeatedly and compete with itself for
 * swipes — unfair to the artist and to everyone else in the feed.
 */
export function trackIdentity(artistName: string, title: string): string {
  const norm = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      // Version tails describe the same song: "- Radio Edit", "(Remastered)".
      .replace(/\s*[-–(\[]\s*(radio edit|single version|remaster(ed)?( \d+)?|studio version.*|album version|explicit|clean|mono|stereo|feat\.?.*|ft\.?.*|with .*)\s*[)\]]?\s*$/gi, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return `${norm(artistName.split(/[,&]/)[0])}|${norm(title)}`;
}

/** Loose comparison: accents, case, punctuation and "feat." all vary by source. */
function normaliseName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(feat|ft|featuring|with|and)\b/g, "&")
    .replace(/[^a-z0-9&]+/g, " ")
    .trim();
}

/**
 * Does this candidate credit the artist we're looking for?
 *
 * Only the lead artist has to match. Sources disagree constantly about
 * collaborators — Spotify's "Luis Martelo, Badoxa" is Apple's "Luis Martelo
 * & Badoxa" or just "Luis Martelo" — but they agree on who leads.
 */

/**
 * Is this Apple result credited to the artist Spotify says made the track?
 *
 * The previous rule split the expected name on "&" to pull out a lead artist,
 * then accepted any candidate whose name merely *contained* it. That is right
 * for "Calvin Harris & Dua Lipa" and catastrophic for a band whose own name
 * contains an ampersand: "Loveless & Company" collapsed to "Loveless", which
 * appears inside "Patty Loveless", and an artist's track played a stranger's
 * recording under their name.
 *
 * So: the full name has to be credited, or the two lead artists have to agree
 * exactly. A surname landing somewhere inside a longer name is no longer
 * enough. This refuses more than it used to, and that is the right direction —
 * a refusal lands in the failed queue and can be added by hand, while wrong
 * audio goes out under someone's name and is found by the artist.
 */
export function artistMatches(expected: string, candidate: string): boolean {
  const full = normaliseName(expected);
  const cand = normaliseName(candidate);
  if (!full || !cand) return false;

  if (full === cand) return true;

  // Credited among several artists — but only as a whole credit, never as a
  // fragment of one. "Luis Martelo" is genuinely one of "Luis Martelo &
  // Friends"; "Tribe" is not one of "A Tribe Called Quest".
  const segments = candidate
    .split(/[,&]/)
    .map((s) => normaliseName(s))
    .filter(Boolean);
  if (segments.includes(full)) return true;

  // Genuine collaborations: lead artist against lead artist, both reduced the
  // same way, and identical rather than one sitting inside the other.
  const lead = normaliseName(expected.split(/[,&]/)[0]);
  const candidateLead = segments[0];
  if (!lead || !candidateLead) return false;

  return lead === candidateLead;
}

/**
 * Does this Apple result claim to be the same song?
 *
 * Nothing checked the title before: a candidate was accepted on artist alone,
 * so a correctly-matched artist could still hand back an entirely different
 * song from their own catalogue. "Outlaw" was served as "You'll Never Leave
 * Harlan Alive" that way.
 *
 * Store-specific suffixes are stripped from both sides first, because Apple
 * and Spotify disagree constantly about "- Radio Edit", "(feat. …)" and
 * remaster tags on what is plainly the same recording.
 */
export function titleMatches(expected: string, candidate: string): boolean {
  // Spotify writes "Song - Summer Mix" where Apple writes "Song (Summer Mix)"
  // for the identical recording, so brackets and dashes are flattened to
  // nothing rather than treated as a boundary. What does get removed is the
  // part that genuinely isn't the song's identity: featured-artist credits,
  // and the store tags each side adds on its own.
  const strip = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[([\-–]\s*(feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]?/g, " ")
      .replace(
        /\b(remaster(ed)?(\s*\d{4})?|explicit|clean|mono|stereo|bonus track|single version|album version|radio edit)\b/g,
        " "
      )
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const a = strip(expected);
  const b = strip(candidate);
  return Boolean(a) && a === b;
}

export async function fetchSpotifyOembed(trackId: string): Promise<Oembed> {
  const res = await fetch(
    `https://open.spotify.com/oembed?url=${encodeURIComponent(
      `https://open.spotify.com/track/${trackId}`
    )}`,
    { headers: { accept: "application/json" } }
  );
  if (!res.ok) {
    throw new TrackLookupError("Couldn't read that Spotify link. Is the track public?");
  }
  return res.json();
}

/**
 * oEmbed titles carry featured-artist tails like
 * "Get Lucky (feat. Pharrell Williams and Nile Rodgers)". Good for display,
 * noisy for search — this trims it for matching.
 */
export function searchableTitle(title: string): string {
  return title
    .replace(/\s*[([]\s*(feat|ft|with)\.?[^)\]]*[)\]]/gi, "")
    .replace(/\s*-\s*(remaster(ed)?|radio edit|single version).*$/i, "")
    .trim();
}

type ItunesResult = {
  /** Apple's own id, so a verified track can later be re-checked by lookup
   *  rather than by another rate-limited search. */
  trackId?: number;
  trackName: string;
  artistName: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
  /** ISO date; only the year is used, to tell a re-recording from the original. */
  releaseDate?: string;
  /** The primary artist Apple files this recording under. */
  artistId?: number;
};

/**
 * Playable iTunes candidates, best-guess order preserved.
 *
 * Returns every match rather than the first, because the first is regularly
 * the wrong artist — a cover, an interlude, a same-titled song — and the
 * right recording sits further down. Taking only the first meant a real
 * release could be refused while its correct match went unexamined.
 */
export async function searchItunesAll(term: string, limit = 15): Promise<ItunesResult[]> {
  return (await searchItunesChecked(term, limit)).results;
}

/**
 * The same search, but saying whether Apple refused rather than answered.
 *
 * Apple throttles at roughly twenty searches a minute and replies 403/429
 * once you cross it. Collapsing that into an empty result set is actively
 * harmful for the identity check: "Apple has never heard of this track" and
 * "Apple wouldn't talk to us just now" look identical, and the second one was
 * being written into the database as a permanent UNVERIFIED verdict that
 * nothing would ever revisit.
 */
export async function searchItunesChecked(
  term: string,
  limit = 15
): Promise<{ results: ItunesResult[]; throttled: boolean }> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    term
  )}&media=music&entity=song&limit=${limit}`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    return { results: [], throttled: false };
  }

  if (res.status === 403 || res.status === 429) return { results: [], throttled: true };
  if (!res.ok) return { results: [], throttled: false };

  const data = (await res.json().catch(() => ({}))) as { results?: ItunesResult[] };
  return { results: (data.results ?? []).filter((r) => r.previewUrl), throttled: false };
}

export async function searchItunes(term: string): Promise<ItunesResult | null> {
  return (await searchItunesAll(term, 5))[0] ?? null;
}

type DeezerResult = {
  title: string;
  artist: { name: string };
  album?: { title?: string; cover_big?: string; cover_medium?: string };
  preview?: string;
  duration?: number;
};

/**
 * Deezer's search needs no key and carries plenty that Apple doesn't,
 * including a lot of independent and non-US releases.
 */
/** Every playable Deezer candidate — see searchItunesAll for why not just one. */
export async function searchDeezerAll(term: string, limit = 15): Promise<DeezerResult[]> {
  try {
    const res = await fetch(
      `https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=${limit}`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: DeezerResult[] };
    return (data.data ?? []).filter((r) => r.preview);
  } catch {
    return [];
  }
}

export async function searchDeezer(term: string): Promise<DeezerResult | null> {
  return (await searchDeezerAll(term, 5))[0] ?? null;
}

/** iTunes serves 100x100 by default; the same asset exists at larger sizes. */
function upscaleArtwork(url: string | undefined): string | null {
  if (!url) return null;
  return url.replace(/\/\d+x\d+bb\.(jpg|png)$/, "/600x600bb.$1");
}

/**
 * Turns a pasted Spotify link into something playable.
 *
 * The rule that matters: **we never attach audio we can't confirm belongs to
 * the artist who submitted it.** An earlier version searched on title alone
 * and stored whichever artist iTunes returned, so a track called "Sodade"
 * came back as Cesária Evora's recording under the submitter's own artwork.
 * An artist seeing their picture over someone else's song is the worst thing
 * this app can do, so a lookup that can't be verified is refused outright.
 */
/** Past three same-named artists we are no longer looking at the submitter. */
// A common name is shared by many artists: Apple has nineteen called ARIA, and
// the one who sent us "Theme Song for a Villain" is the tenth. Up to twenty
// are read, ten to a request, which is fewer requests than three one by one.
const MAX_ARTIST_IDS = 20;
const IDS_PER_LOOKUP = 10;

/**
 * Every playable song Apple files under this artist.
 *
 * Apple's /search and /lookup endpoints do not answer from the same place. A
 * small artist's release is routinely missing from search under every word
 * order, and under attribute=artistTerm too, while a lookup of that artist's
 * id lists it plainly. Names are not unique either: "Wavy Josef" answers to
 * two Apple artist ids, one holding nothing but guest features and the other
 * holding the real catalogue, and search returns the features.
 *
 * So the name is resolved to ids and each catalogue is read directly. This is
 * the route a person takes by hand -- search the artist, open them, read down
 * the list -- and it reached all six of the tracks that had to be added by
 * hand, none of which any phrasing of a search query could find.
 */
export async function appleArtistCatalogue(
  spotifyArtist: string
): Promise<{ songs: ItunesResult[]; throttled: boolean }> {
  const lead = spotifyArtist.split(/[,&]/)[0].trim();
  if (!lead) return { songs: [], throttled: false };

  let res: Response;
  try {
    res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(
        lead
      )}&media=music&entity=musicArtist&limit=25`
    );
  } catch {
    return { songs: [], throttled: false };
  }
  if (res.status === 403 || res.status === 429) return { songs: [], throttled: true };
  if (!res.ok) return { songs: [], throttled: false };

  const data = (await res.json().catch(() => ({}))) as {
    results?: { artistId?: number; artistName?: string }[];
  };

  // Only names the matcher would accept anyway, so a lookup is never spent on
  // an artist we would go on to reject.
  const ids = (data.results ?? [])
    .filter((a) => a.artistId && artistMatches(spotifyArtist, a.artistName ?? ""))
    .slice(0, MAX_ARTIST_IDS)
    .map((a) => a.artistId as number);

  const songs: ItunesResult[] = [];
  let throttled = false;

  for (let i = 0; i < ids.length; i += IDS_PER_LOOKUP) {
    const batch = ids.slice(i, i + IDS_PER_LOOKUP);
    let look: Response;
    try {
      look = await fetch(
        `https://itunes.apple.com/lookup?id=${batch.join(",")}&entity=song&limit=200`
      );
    } catch {
      continue;
    }
    if (look.status === 403 || look.status === 429) {
      throttled = true;
      continue;
    }
    if (!look.ok) continue;

    const body = (await look.json().catch(() => ({}))) as {
      results?: (ItunesResult & { wrapperType?: string })[];
    };
    for (const x of body.results ?? []) {
      if (x.wrapperType === "track" && x.previewUrl) songs.push(x);
    }
  }

  return { songs, throttled };
}

/** The artist's own recording of `title`, from their Apple catalogue. */
async function findInArtistCatalogue(
  spotifyArtist: string,
  title: string,
  release: { album: string | null; year: string | null } = { album: null, year: null }
): Promise<{ hit: ItunesResult | null; throttled: boolean }> {
  const { songs, throttled } = await appleArtistCatalogue(spotifyArtist);
  // A catalogue listing holds every release an artist has, so it is the most
  // likely place of all to contain two recordings of one song.
  const matches = songs.filter(
    (c) => titleMatches(title, c.trackName) && artistMatches(spotifyArtist, c.artistName)
  );
  return { hit: pickRecording(matches, release), throttled };
}

/**
 * A request to Apple that tries once more after a pause when Apple says
 * "too many requests" (403 or 429). Asked in quick succession, Apple refuses
 * for a moment, and a refusal read as "nothing found" turned real songs away.
 */
async function appleFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status !== 403 && res.status !== 429) return res;
  await new Promise((r) => setTimeout(r, 2000));
  return fetch(url, init);
}

/**
 * The recording found through its album, when the artist has too much music
 * for the catalogue read to reach it. Apple's artist lookup stops at 200
 * songs, so for anyone with a long discography (DVBBS, Bowling For Soup,
 * Conor Maynard) a release past the first 200 was invisible, and a search
 * ranks their hits above it. Spotify names the album the link sits on, and an
 * album's tracklist is short enough to read whole.
 */
async function findInAlbum(
  spotifyArtist: string,
  title: string,
  release: { album: string | null; year: string | null }
): Promise<{ hit: ItunesResult | null; throttled: boolean }> {
  if (!release.album) return { hit: null, throttled: false };
  const lead = spotifyArtist.split(/[,&]/)[0].trim();
  const bare = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s*-\s*(single|ep)\s*$/i, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const want = bare(release.album);

  let res: Response;
  try {
    res = await appleFetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${lead} ${release.album}`)}&media=music&entity=album&limit=25`
    );
  } catch {
    return { hit: null, throttled: false };
  }
  if (res.status === 403 || res.status === 429) return { hit: null, throttled: true };
  if (!res.ok) return { hit: null, throttled: false };
  const data = (await res.json().catch(() => ({}))) as {
    results?: { collectionId?: number; collectionName?: string; artistName?: string }[];
  };
  const albums = (data.results ?? [])
    .filter((a) => a.collectionId && bare(a.collectionName ?? "") === want && artistMatches(spotifyArtist, a.artistName ?? ""))
    .slice(0, 3);

  let throttled = false;
  for (const a of albums) {
    let look: Response;
    try {
      look = await appleFetch(`https://itunes.apple.com/lookup?id=${a.collectionId}&entity=song`);
    } catch {
      continue;
    }
    if (look.status === 403 || look.status === 429) {
      throttled = true;
      continue;
    }
    if (!look.ok) continue;
    const body = (await look.json().catch(() => ({}))) as { results?: (ItunesResult & { wrapperType?: string })[] };
    const songs = (body.results ?? []).filter((x) => x.wrapperType === "track" && x.previewUrl);
    const hit = pickRecording(
      songs.filter((c) => titleMatches(title, c.trackName) && artistMatches(spotifyArtist, c.artistName)),
      release
    );
    if (hit) return { hit, throttled };
  }
  return { hit: null, throttled };
}

/**
 * The last resort: the search on music.apple.com itself. The public search
 * API above is far weaker than the website's: for "Conor Maynard P.G.N.L." it
 * returned "Dancing Queen", while the website, logged out, puts the song
 * first. Its results page carries each song's id, and the public lookup
 * then supplies the clip, so nothing is taken on trust: title and artist are
 * still checked exactly as for any other match. If Apple changes the page,
 * this finds nothing and the song is refused as before.
 */
async function findViaAppleWebsite(
  spotifyArtist: string,
  title: string,
  release: { album: string | null; year: string | null }
): Promise<ItunesResult | null> {
  const lead = spotifyArtist.split(/[,&]/)[0].trim();
  // The full artist and full title together, exactly as a person would type
  // them; then the main artist with the bare title if that finds nothing.
  const terms = [...new Set([`${spotifyArtist} ${title}`, `${lead} ${searchableTitle(title)}`])];
  for (const term of terms) {
    const hit = await searchAppleWebsite(term, spotifyArtist, title, release);
    if (hit) return hit;
  }
  return null;
}

async function searchAppleWebsite(
  term: string,
  spotifyArtist: string,
  title: string,
  release: { album: string | null; year: string | null }
): Promise<ItunesResult | null> {
  let html: string;
  try {
    const res = await appleFetch(`https://music.apple.com/us/search?term=${encodeURIComponent(term)}`, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; MOTR/1.0; +https://app.musicontherox.com)" },
    });
    if (!res.ok) return null;
    html = await res.text();
  } catch {
    return null;
  }
  const ids = [
    ...new Set(
      [...html.matchAll(/music\.apple\.com\/[a-z]{2}\/(?:album\/[^"?]*\?i=|song\/[^"/]*\/)(\d+)/g)].map((m) => m[1])
    ),
  ].slice(0, 20);
  if (!ids.length) return null;
  try {
    const look = await appleFetch(`https://itunes.apple.com/lookup?id=${ids.join(",")}&country=us`);
    if (!look.ok) return null;
    const body = (await look.json().catch(() => ({}))) as { results?: (ItunesResult & { wrapperType?: string })[] };
    const songs = (body.results ?? []).filter((x) => x.wrapperType === "track" && x.previewUrl);
    return pickRecording(
      songs.filter((c) => titleMatches(title, c.trackName) && artistMatches(spotifyArtist, c.artistName)),
      release
    );
  } catch {
    return null;
  }
}

/**
 * Which of several same-titled recordings the link actually points at.
 *
 * An artist who re-records a song has two recordings with one title, and
 * Apple's relevance order picks between them. For an artist who submitted the
 * 2026 acoustic versions of two songs, it returned the 2023 originals, so the
 * feed played recordings he had never sent us and he had no way to correct it:
 * his links were right, so resubmitting changed nothing.
 *
 * Spotify's own page names the album and the year of the linked release, so
 * both are used to break the tie. Apple's order is still the fallback, which
 * keeps every single-recording case behaving exactly as it did.
 */
function pickRecording(
  candidates: ItunesResult[],
  release: { album: string | null; year: string | null }
): ItunesResult | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Same flattening as titleMatches: the two stores punctuate album names
  // differently on what is plainly the same release.
  const flatten = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\b(deluxe|edition|remaster(ed)?|explicit|single|ep)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  if (release.album) {
    const want = flatten(release.album);
    const sameAlbum = candidates.find((c) => flatten(c.collectionName ?? "") === want);
    if (sameAlbum) return sameAlbum;
  }

  if (release.year) {
    const sameYear = candidates.find((c) => (c.releaseDate ?? "").slice(0, 4) === release.year);
    if (sameYear) return sameYear;
  }

  return candidates[0];
}

export async function resolveSpotifyTrack(trackId: string): Promise<ResolvedTrack> {
  const [oembed, release] = await Promise.all([
    fetchSpotifyOembed(trackId),
    fetchSpotifyRelease(trackId),
  ]);
  const spotifyArtist = release.artist;

  const displayTitle = oembed.title?.trim();
  if (!displayTitle) {
    throw new TrackLookupError("That Spotify link didn't return a track title.");
  }
  if (!spotifyArtist) {
    throw new TrackLookupError(
      `We couldn't read the artist from that Spotify link. Check it's a public track link — and ` +
        `if it is, email it to ${CONTACT_EMAIL} and we'll add it by hand.`
    );
  }

  const title = searchableTitle(displayTitle);
  const lead = spotifyArtist.split(/[,&]/)[0].trim();

  // Apple only. Its preview links are permanent, where Deezer signs and
  // expires its own within about a day — storing one buys a track that plays
  // today and is silent tomorrow, which is how the feed emptied once before.
  //
  // Several phrasings, because Apple's relevance ranking is inconsistent
  // about which word order finds a small artist.
  const terms = [
    `${lead} ${title}`,
    `${title} ${lead}`,
    `${spotifyArtist} ${title}`,
  ];

  const accept = (hit: ItunesResult): ResolvedTrack => ({
    title: displayTitle,
    // Spotify's credits, not Apple's — this is the artist's own link.
    artistName: spotifyArtist,
    albumName: hit.collectionName ?? null,
    artworkUrl: oembed.thumbnail_url ?? upscaleArtwork(hit.artworkUrl100),
    previewUrl: hit.previewUrl as string,
    durationMs: hit.trackTimeMillis ?? null,
    appleTrackId: hit.trackId ? String(hit.trackId) : null,
    // Apple names the primary artist on its own, with collaborators in the
    // track title, so this needs no parsing and survives a comma in a name.
    appleArtistId: hit.artistId ? String(hit.artistId) : null,
    appleArtistName: hit.artistName ?? null,
  });

  // Whether Apple refused to answer at any point, which is not the same thing
  // as Apple having nothing.
  let throttled = false;

  // First, the same search a person would run on music.apple.com.
  const viaSite = await findViaAppleWebsite(spotifyArtist, title, release);
  if (viaSite?.previewUrl) return accept(viaSite);

  for (const term of terms) {
    // Every playable result, not just the first: the first is regularly a
    // cover, an interlude or a same-titled song by someone far more famous,
    // and the real recording sits below it.
    const { results, throttled: refused } = await searchItunesChecked(term, 20);
    if (refused) throttled = true;
    // Both have to agree. The artist alone was never enough — it let a
    // correctly-identified artist hand back the wrong song of theirs, and a
    // near-miss on the name hand back someone else's entirely.
    const matches = results.filter(
      (c) => artistMatches(spotifyArtist, c.artistName) && titleMatches(title, c.trackName)
    );
    const hit = pickRecording(matches, release);
    if (hit?.previewUrl) return accept(hit);
  }

  // Search finding nothing is not the same as Apple having nothing, so the
  // artist's own catalogue is read before anything is refused. Six of the six
  // tracks that had to be added by hand were sitting in it.
  const catalogue = await findInArtistCatalogue(spotifyArtist, title, release);
  if (catalogue.throttled) throttled = true;
  if (catalogue.hit?.previewUrl) return accept(catalogue.hit);

  // Past the catalogue's 200-song reach: the album Spotify names, read whole.
  const viaAlbum = await findInAlbum(spotifyArtist, title, release);
  if (viaAlbum.throttled) throttled = true;
  if (viaAlbum.hit?.previewUrl) return accept(viaAlbum.hit);


  // Apple declined to answer rather than answering nothing. Saying the release
  // isn't on Apple Music here would be a guess, and the wrong one: it sends an
  // artist away to check a link that was right all along, which is how one of
  // them came to submit the same track three times in a day.
  if (throttled) {
    throw new TrackLookupError(
      `Apple limits how often we can ask about a track, and we reached that limit while checking ` +
        `"${displayTitle}". Nothing is wrong with your link. Give it a minute and send it again.`
    );
  }

  // Nothing Apple has can be confirmed as theirs. Refusing is right: serving
  // an unverified match would put another artist's recording under this
  // artist's name and artwork.
  throw new TrackLookupError(
    `We found "${displayTitle}" on Spotify but couldn't find a matching preview from Apple for ` +
      `${spotifyArtist}, so we haven't added it. We won't put another artist's audio under your ` +
      `name. This almost always means the release is on Spotify but not yet on Apple Music. ` +
      `If it is on Apple Music, paste its Apple Music link instead and it goes straight in. ` +
      `Otherwise submit it again once it's live there, or email the link to ${CONTACT_EMAIL} ` +
      `and we'll add it by hand.`
  );
}

/**
 * A song submitted as an Apple Music link.
 *
 * The link carries Apple's own id for the recording, so there is nothing to
 * match and nothing to guess: one lookup returns the exact song, its clip,
 * its artwork and the artist it is filed under.
 */
export async function resolveAppleTrack(
  appleTrackId: string,
  country: string | null
): Promise<ResolvedTrack> {
  const ask = async (cc: string | null) => {
    const res = await fetch(
      `https://itunes.apple.com/lookup?id=${appleTrackId}${cc ? `&country=${cc}` : ""}`
    );
    if (res.status === 403 || res.status === 429) return "throttled" as const;
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      results?: (ItunesResult & { kind?: string; wrapperType?: string })[];
    };
    return (data.results ?? []).find((r) => r.wrapperType === "track") ?? null;
  };

  // The store the link came from first, then the US one. An id that is in
  // neither does not exist as far as we can play it.
  let hit: Awaited<ReturnType<typeof ask>> = null;
  try {
    hit = await ask(country);
    if (!hit && country && country !== "us") hit = await ask(null);
  } catch {
    hit = null;
  }

  if (hit === "throttled") {
    throw new TrackLookupError(
      "Apple limits how often we can ask about a track, and we reached that limit just now. " +
        "Nothing is wrong with your link. Give it a minute and send it again."
    );
  }
  if (!hit) {
    throw new TrackLookupError(
      `We couldn't find that song on Apple Music. Check the link opens the song itself, then ` +
        `send it again, or email it to ${CONTACT_EMAIL} and we'll add it by hand.`
    );
  }
  if (hit.kind && hit.kind !== "song") {
    throw new TrackLookupError(
      "That link is a music video rather than a song. In Apple Music, open the song itself, " +
        "tap the three dots, then Share Song and Copy Link."
    );
  }
  if (!hit.previewUrl) {
    throw new TrackLookupError(
      `Apple has "${hit.trackName}" but no 30-second clip for it yet, so there is nothing for ` +
        `listeners to hear. That usually clears a day or two after release. Send it again then, ` +
        `or email the link to ${CONTACT_EMAIL}.`
    );
  }

  return {
    title: hit.trackName,
    artistName: hit.artistName,
    albumName: hit.collectionName ?? null,
    artworkUrl: upscaleArtwork(hit.artworkUrl100),
    previewUrl: hit.previewUrl,
    durationMs: hit.trackTimeMillis ?? null,
    appleTrackId,
    appleArtistId: hit.artistId ? String(hit.artistId) : null,
    appleArtistName: hit.artistName ?? null,
  };
}

/** Used by the backfill, where all we have is what's already in the row. */
export async function resolveBySearch(
  title: string,
  artistName: string
): Promise<ResolvedTrack | null> {
  const itunes = await searchItunes(`${artistName} ${title}`);
  if (!itunes?.previewUrl) return null;

  return {
    title: itunes.trackName,
    artistName: itunes.artistName,
    albumName: itunes.collectionName ?? null,
    artworkUrl: upscaleArtwork(itunes.artworkUrl100),
    previewUrl: itunes.previewUrl,
    durationMs: itunes.trackTimeMillis ?? null,
    appleTrackId: itunes.trackId ? String(itunes.trackId) : null,
    appleArtistId: itunes.artistId ? String(itunes.artistId) : null,
    appleArtistName: itunes.artistName ?? null,
  };
}
