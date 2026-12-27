import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { FULL_LISTEN_MS } from "./discovery";

/**
 * What the A&R portal shows.
 *
 * The pitch is not "here are their Spotify numbers" — anyone can buy those,
 * and better. It is the thing only a blind-swipe platform can know: how a
 * record performs when nobody knows who made it, how far in people get before
 * they decide, and where it starts catching.
 *
 * Deliberately excluded: anything identifying a listener. A scout sees that a
 * track is landing in Texas, never who is in Texas.
 */

/** Under this many verdicts, a rate is noise and is labelled as such. */
export const CONFIDENCE_FLOOR = 20;

export type ScoutTrack = {
  id: string;
  title: string;
  artistName: string;
  genre: string | null;
  artworkUrl: string | null;
  rightSwipes: number;
  leftSwipes: number;
  totalSwipes: number;
  /** Share of verdicts that were saves. Null below the confidence floor. */
  saveRate: number | null;
  /** Share who heard the clip out before deciding — held attention. */
  fullListenRate: number | null;
  /** Median milliseconds before a verdict. Where people make their mind up. */
  medianDecisionMs: number | null;
  firstSwipeAt: string | null;
  lastSwipeAt: string | null;
  topCountries: { name: string; swipes: number }[];
  topRegions: { name: string; swipes: number }[];
  /**
   * How this compares with the established records in the same feed.
   * Null until the track itself has enough verdicts to be worth comparing.
   */
  benchmark: {
    /** Percentage points above (or below) the known-hit save rate. */
    deltaPoints: number;
    /** Named releases this track outperformed, blind, on the same listeners. */
    beats: { title: string; artistName: string; saveRate: number }[];
  } | null;
};

export type CatalogueBenchmark = {
  /** Pooled blind save rate of the established catalogue. */
  saveRate: number | null;
  verdicts: number;
  /** Individually rateable known records, best first. */
  tracks: { title: string; artistName: string; saveRate: number; verdicts: number }[];
};

type Row = {
  id: string;
  title: string;
  artistName: string;
  genre: string | null;
  artworkUrl: string | null;
  right_swipes: bigint;
  left_swipes: bigint;
  full_listens: bigint;
  with_listen: bigint;
  median_ms: number | null;
  first_swipe: Date | null;
  last_swipe: Date | null;
};

/**
 * The catalogue with its blind-test numbers.
 *
 * One query rather than one per track: at a few hundred tracks the difference
 * is invisible, at a few thousand it is the difference between a page and a
 * timeout, and this is the page a paying customer looks at first.
 */
export async function scoutCatalogue(params?: {
  genre?: string | null;
  sort?: "saveRate" | "swipes" | "recent";
  limit?: number;
}): Promise<ScoutTrack[]> {
  const genre = params?.genre?.trim() || null;
  const limit = Math.min(Math.max(params?.limit ?? 200, 1), 500);

  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT
      t."id", t."title", t."artistName", t."genre", t."artworkUrl",
      COUNT(*) FILTER (WHERE s."direction" = 'RIGHT')::bigint AS right_swipes,
      COUNT(*) FILTER (WHERE s."direction" = 'LEFT')::bigint  AS left_swipes,
      COUNT(*) FILTER (WHERE s."listenMs" >= ${FULL_LISTEN_MS})::bigint AS full_listens,
      COUNT(*) FILTER (WHERE s."listenMs" IS NOT NULL)::bigint AS with_listen,
      PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY s."listenMs")::float AS median_ms,
      MIN(s."createdAt") AS first_swipe,
      MAX(s."createdAt") AS last_swipe
    FROM "Track" t
    LEFT JOIN "FanSwipe" s ON s."trackId" = t."id"
    WHERE t."status" <> 'REJECTED'
      -- Submissions only. Tracks with no artist behind them are the seeded
      -- catalogue: major-label records that exist so a new listener has
      -- something to swipe. A scout is here to find people who aren't signed
      -- yet, and showing them how Kacey Musgraves performs is both useless
      -- and a fair reason to doubt everything else on the page.
      AND t."artistId" IS NOT NULL
      ${genre ? Prisma.sql`AND t."genre" = ${genre}` : Prisma.empty}
    GROUP BY t."id"
    HAVING COUNT(s."id") > 0
    ORDER BY MAX(s."createdAt") DESC NULLS LAST
    LIMIT ${limit}
  `);

  const ids = rows.map((r) => r.id);
  const [countries, regions, benchmark] = await Promise.all([
    geographyFor(ids, "countryName"),
    geographyFor(ids, "region"),
    catalogueBenchmark(),
  ]);

  const tracks: ScoutTrack[] = rows.map((r) => {
    const right = Number(r.right_swipes);
    const left = Number(r.left_swipes);
    const total = right + left;
    const withListen = Number(r.with_listen);

    return {
      id: r.id,
      title: r.title,
      artistName: r.artistName,
      genre: r.genre,
      artworkUrl: r.artworkUrl,
      rightSwipes: right,
      leftSwipes: left,
      totalSwipes: total,
      // Below the floor a rate is one or two people's opinion wearing a
      // percentage sign. Null so the UI can say "too early" rather than
      // print 100% and be believed.
      saveRate: total >= CONFIDENCE_FLOOR ? right / total : null,
      fullListenRate:
        withListen >= CONFIDENCE_FLOOR ? Number(r.full_listens) / withListen : null,
      medianDecisionMs: r.median_ms === null ? null : Math.round(r.median_ms),
      firstSwipeAt: r.first_swipe ? r.first_swipe.toISOString() : null,
      lastSwipeAt: r.last_swipe ? r.last_swipe.toISOString() : null,
      topCountries: countries.get(r.id) ?? [],
      topRegions: regions.get(r.id) ?? [],
      benchmark: null,
    };
  });

  // Comparison is applied after the rates exist, and only to tracks that have
  // earned a rate of their own — comparing an unrated track against anything
  // would be inventing a result.
  for (const track of tracks) {
    if (track.saveRate === null || benchmark.saveRate === null) continue;
    track.benchmark = {
      deltaPoints: Math.round((track.saveRate - benchmark.saveRate) * 100),
      beats: benchmark.tracks
        .filter((known) => known.saveRate < track.saveRate!)
        .slice(0, 2)
        .map(({ title, artistName, saveRate }) => ({ title, artistName, saveRate })),
    };
  }

  const sort = params?.sort ?? "recent";
  if (sort === "saveRate") {
    // Unrated tracks sink rather than floating to the top on a null.
    tracks.sort((a, b) => (b.saveRate ?? -1) - (a.saveRate ?? -1));
  } else if (sort === "swipes") {
    tracks.sort((a, b) => b.totalSwipes - a.totalSwipes);
  }

  return tracks;
}

/**
 * Where each track's swipes came from, top few places only.
 *
 * City is captured but not surfaced: at this volume a city can be one person,
 * and "who saved this" is not something a scout gets to know.
 */
async function geographyFor(
  trackIds: string[],
  column: "countryName" | "region"
): Promise<Map<string, { name: string; swipes: number }[]>> {
  const out = new Map<string, { name: string; swipes: number }[]>();
  if (trackIds.length === 0) return out;

  const field = column === "countryName" ? Prisma.sql`"countryName"` : Prisma.sql`"region"`;

  const rows = await prisma.$queryRaw<{ trackId: string; name: string; n: bigint }[]>(Prisma.sql`
    SELECT "trackId", ${field} AS name, COUNT(*)::bigint AS n
    FROM "FanSwipe"
    WHERE "trackId" IN (${Prisma.join(trackIds)})
      AND ${field} IS NOT NULL
    GROUP BY "trackId", ${field}
    ORDER BY "trackId", n DESC
  `);

  for (const row of rows) {
    const list = out.get(row.trackId) ?? [];
    if (list.length < 4) list.push({ name: row.name, swipes: Number(row.n) });
    out.set(row.trackId, list);
  }
  return out;
}

/** `score` is what ranks: a save counts 2 if the listener heard the clip out. */
export type WeeklySong = {
  id: string;
  title: string;
  artistName: string;
  artworkUrl: string | null;
  aiGenerated: boolean | null;
  saves: number;
  score: number;
  verdicts: number;
};

export type WeeklyArtist = {
  artistId: string;
  name: string;
  saves: number;
  score: number;
  verdicts: number;
  tracks: number;
};

/**
 * The last seven days, ranked.
 *
 * Ranked on saves rather than save rate on purpose. A rate off three verdicts
 * puts a track nobody has heard at the top of the page, which is worse than
 * useless to someone deciding where to spend an afternoon — and at this
 * volume that would happen every week. Saves are a blunter measure but they
 * cannot be gamed by a small sample, and the rate is shown alongside so the
 * reader can judge for themselves.
 */
export async function weeklyLeaders(days = 7): Promise<{
  songs: WeeklySong[];
  artists: WeeklyArtist[];
  aiArtists: WeeklyArtist[];
  since: string;
}> {
  return leadersBetween(new Date(Date.now() - days * 24 * 60 * 60 * 1000), undefined, { songs: true });
}

/**
 * The same chart over an explicit window.
 *
 * The weekly chart is a calendar week now, Sunday to Saturday, rather than
 * the last seven days from whenever someone happens to look: a position is
 * something an artist is told about and screenshots, so it has to mean the
 * same thing to them on Sunday as it did on Friday.
 */
/**
 * The first chart week that counts only an artist's best two songs.
 *
 * Sunday 15 November 2026, midnight Central. Before it, Top Artists and the
 * weekly winner added up every song an artist had, which let a big
 * catalogue win on volume: each song is another card in the feed, so more
 * songs meant more saves without any one of them being liked more. From
 * this week the artist chart counts the same two songs per artist the song
 * chart allows.
 *
 * Weeks that ended before it keep the old count. Their winners were
 * announced and written up, and a look-back has to show what was true then.
 */
export const BEST_TWO_FROM = new Date("2026-11-15T06:00:00Z");

/** Whether a window is counted on an artist's best two songs. */
export function countsBestTwo(until?: Date): boolean {
  // An open window (the rolling month) is a live board, so today's rule.
  return !until || until.getTime() > BEST_TWO_FROM.getTime();
}

/**
 * The first chart week with two artist charts: Top Artists and AI Artists.
 *
 * Sunday 22 November 2026, midnight Central. From this week a song marked
 * as AI vocals counts toward the AI Artists chart and every other song
 * toward Top Artists, so neither kind of artist is ranked against the
 * other. Each chart has its own top ten, its own winner and its own
 * write-up. A song nobody has marked either way counts as regular.
 *
 * The kind is the song's, not the artist's, so nobody is labelled an AI
 * artist for one AI song. An artist with both kinds appears once, on the
 * chart where their best two of that kind add up to more that week.
 *
 * Weeks that ended before it keep the single combined chart they were
 * decided on.
 */
export const AI_CHART_FROM = new Date("2026-11-22T06:00:00Z");

/** Whether a window is split into Top Artists and AI Artists. */
export function splitsAiChart(until?: Date): boolean {
  return !until || until.getTime() > AI_CHART_FROM.getTime();
}

/**
 * The first chart week where the chart and the weekly winner settle ties the
 * same way: Sunday 20 December 2026, midnight Central.
 *
 * Level on score goes to the artist more listeners judged, then to whoever
 * got there first. The winner used to prefer the smaller catalogue instead,
 * and that week it named an artist the chart did not have at number one.
 *
 * Earlier weeks keep the rules they were decided on. Their winners were
 * announced and written up.
 */
export const TIES_FROM = new Date("2026-12-20T06:00:00Z");

function settlesTies(until?: Date): boolean {
  return !until || until.getTime() > TIES_FROM.getTime();
}

/** Which artist chart: Top Artists, or AI Artists. */
export type ChartKind = "regular" | "ai";

/**
 * Each artist's total over a window, for Top Artists and the weekly winner.
 *
 * Grouped by Apple's artist id, falling back to the credited name, so an
 * account that posts several artists has each chart on their own. A
 * feature counts toward the lead artist, because Apple files it there.
 *
 * Per song first, then each artist's top songs summed: two from
 * BEST_TWO_FROM, all of them before it.
 */
export function artistTotalsSql(opts: {
  since: Date;
  until?: Date;
  limit: number;
  /** The weekly winner needs at least one save to count at all. */
  needSave?: boolean;
  /** Only matters before TIES_FROM, when the winner had a tie rule of its own. */
  order?: "chart" | "winner";
  /**
   * Which chart's songs to count. Left out, or for a window before
   * AI_CHART_FROM, every song counts, as it did then.
   */
  kind?: ChartKind;
}) {
  const { since, until, limit } = opts;
  const upper = until ? Prisma.sql`AND s."createdAt" < ${until}` : Prisma.empty;
  const perArtist = countsBestTwo(until) ? SONGS_PER_ARTIST : 100000;
  const having = opts.needSave ? Prisma.sql`HAVING SUM(saves) > 0` : Prisma.empty;
  const order = settlesTies(until)
    ? Prisma.sql`ORDER BY score DESC, verdicts DESC, reached ASC NULLS LAST, name ASC`
    : opts.order === "winner"
      ? Prisma.sql`ORDER BY score DESC, tracks ASC`
      : Prisma.sql`ORDER BY score DESC, verdicts DESC`;
  // Which of an artist's own level songs count, settled the same way.
  const songTie = settlesTies(until) ? Prisma.sql`, reached ASC NULLS LAST, "id"` : Prisma.empty;

  const per = Prisma.sql`
      SELECT t."id", t."artistId",
        COALESCE(t."appleArtistId", 'name:' || t."artistName") AS k,
        COALESCE(t."appleArtistName", t."artistName") AS name,
        COALESCE(t."aiGenerated", false) AS ai,
        COUNT(*) FILTER (WHERE s."direction" = 'RIGHT') AS saves,
        COALESCE(SUM(s."weight") FILTER (WHERE s."direction" = 'RIGHT'), 0) AS score,
        COUNT(s."id") AS verdicts,
        MAX(s."createdAt") FILTER (WHERE s."direction" = 'RIGHT') AS reached
      FROM "Track" t
      JOIN "FanSwipe" s ON s."trackId" = t."id"
      WHERE t."artistId" IS NOT NULL
        AND t."status" <> 'REJECTED'
        AND s."createdAt" >= ${since}
        ${upper}
      GROUP BY t."id"`;

  // One combined chart: every week before AI_CHART_FROM, and anything that
  // asks for no particular chart.
  if (!opts.kind || !splitsAiChart(until)) {
    return Prisma.sql`
    WITH per AS (${per}),
    ranked AS (
      SELECT per.*,
        ROW_NUMBER() OVER (PARTITION BY k, name ORDER BY score DESC, verdicts DESC${songTie}) AS r
      FROM per
    )
    SELECT MIN("artistId") AS "artistId", name,
      SUM(saves)::bigint AS saves,
      SUM(score)::bigint AS score,
      SUM(verdicts)::bigint AS verdicts,
      COUNT(*)::bigint AS tracks,
      MAX(reached) AS reached
    FROM ranked
    WHERE r <= ${perArtist}
    GROUP BY k, name
    ${having}
    ${order}
    LIMIT ${limit}
  `;
  }

  /*
   * Two charts, and each artist on only one of them.
   *
   * The kind is the song's, never the artist's: an artist is not labelled AI
   * for having made one AI song. Each artist gets a total for their best two
   * regular songs and one for their best two AI songs, and appears only on
   * the chart where that total is higher this week, ties going to Top
   * Artists. The other kind's songs count toward nothing that week.
   */
  return Prisma.sql`
    WITH per AS (${per}),
    ranked AS (
      SELECT per.*,
        ROW_NUMBER() OVER (PARTITION BY k, name, ai ORDER BY score DESC, verdicts DESC${songTie}) AS r
      FROM per
    ),
    sides AS (
      SELECT k, name, ai, MIN("artistId") AS "artistId",
        SUM(saves) AS saves, SUM(score) AS score, SUM(verdicts) AS verdicts, COUNT(*) AS tracks,
        MAX(reached) AS reached
      FROM ranked
      WHERE r <= ${perArtist}
      GROUP BY k, name, ai
    ),
    chosen AS (
      SELECT sides.*,
        ROW_NUMBER() OVER (PARTITION BY k, name ORDER BY score DESC, ai ASC) AS pick
      FROM sides
    )
    SELECT "artistId", name,
      SUM(saves)::bigint AS saves,
      SUM(score)::bigint AS score,
      SUM(verdicts)::bigint AS verdicts,
      SUM(tracks)::bigint AS tracks,
      MAX(reached) AS reached
    FROM chosen
    WHERE pick = 1 AND ai = ${opts.kind === "ai"}
    GROUP BY k, name, "artistId"
    ${having}
    ${order}
    LIMIT ${limit}
  `;
}

/** How many songs one artist may hold on the song chart at once. */
export const SONGS_PER_ARTIST = 2;

/** How many the song chart shows. */
export const CHART_SIZE = 10;

/**
 * Keeps one catalogue from becoming the chart.
 *
 * A prolific artist could hold most of the top ten on modest saves apiece
 * while a better single song by someone with one release sat below it. That
 * makes the list a discography rather than a chart, and it is the one shape
 * that looks like bought placement from outside even though nothing here can
 * be bought.
 *
 * Grouped by the account that submitted, not the credit on the track, so a
 * collaboration counts against the artist who entered it rather than slipping
 * past the cap as a different name. From BEST_TWO_FROM the artist chart
 * counts the same two songs per artist; see artistTotalsSql.
 */
function capPerArtist<
  T extends { artistId: string | null; id: string; artistName: string; appleArtistId?: string | null },
>(rows: T[]): T[] {
  const held = new Map<string, number>();
  const out: T[] = [];
  for (const r of rows) {
    if (out.length >= CHART_SIZE) break;
    // By Apple's artist id where there is one, so an account posting
    // several artists does not have them share one artist's allowance.
    const key = r.appleArtistId ?? `name:${(r.artistName ?? r.id).toLowerCase()}`;
    const n = held.get(key) ?? 0;
    if (n >= SONGS_PER_ARTIST) continue;
    held.set(key, n + 1);
    out.push(r);
  }
  return out;
}

/**
 * A window's charts: Top Artists, AI Artists, and (for the scout portal
 * only) the top songs. The public Charts tab no longer has a song chart.
 *
 * For a window before AI_CHART_FROM, `artists` is the single combined chart
 * that week was decided on and `aiArtists` is empty.
 */
export async function leadersBetween(
  since: Date,
  until?: Date,
  opts: { songs?: boolean } = {}
): Promise<{ songs: WeeklySong[]; artists: WeeklyArtist[]; aiArtists: WeeklyArtist[]; since: string }> {
  const upper = until ? Prisma.sql`AND s."createdAt" < ${until}` : Prisma.empty;
  const split = splitsAiChart(until);

  type ArtistRow = { artistId: string; name: string; saves: bigint; score: bigint; verdicts: bigint; tracks: bigint };
  const [songRows, artistRows, aiRows] = await Promise.all([
    opts.songs
      ? prisma.$queryRaw<
          {
            id: string;
            title: string;
            artistName: string;
            artistId: string | null;
            appleArtistId: string | null;
            artworkUrl: string | null;
            aiGenerated: boolean | null;
            saves: bigint;
            score: bigint;
            verdicts: bigint;
          }[]
        >(Prisma.sql`
      SELECT t."id", t."title", t."artistName", t."artistId", t."appleArtistId", t."artworkUrl", t."aiGenerated",
        COUNT(*) FILTER (WHERE s."direction" = 'RIGHT')::bigint AS saves,
        COALESCE(SUM(s."weight") FILTER (WHERE s."direction" = 'RIGHT'), 0)::bigint AS score,
        COUNT(s."id")::bigint AS verdicts
      FROM "Track" t
      JOIN "FanSwipe" s ON s."trackId" = t."id"
      WHERE t."artistId" IS NOT NULL
        AND t."status" <> 'REJECTED'
        AND s."createdAt" >= ${since}
        ${upper}
      GROUP BY t."id"
      ORDER BY score DESC, verdicts DESC
      -- Deeper than the ten shown: the per-artist cap below drops rows, and
      -- the chart still has to come out ten long.
      LIMIT 60
    `)
      : Promise.resolve([]),
    prisma.$queryRaw<ArtistRow[]>(
      artistTotalsSql({ since, until, limit: CHART_SIZE, kind: split ? "regular" : undefined })
    ),
    split
      ? prisma.$queryRaw<ArtistRow[]>(artistTotalsSql({ since, until, limit: CHART_SIZE, kind: "ai" }))
      : Promise.resolve([] as ArtistRow[]),
  ]);

  const toArtist = (r: ArtistRow): WeeklyArtist => ({
    artistId: r.artistId,
    name: r.name,
    saves: Number(r.saves),
    score: Number(r.score),
    verdicts: Number(r.verdicts),
    tracks: Number(r.tracks),
  });

  return {
    since: since.toISOString(),
    songs: capPerArtist(songRows).map((r) => ({
      id: r.id,
      title: r.title,
      artistName: r.artistName,
      artworkUrl: r.artworkUrl,
      aiGenerated: r.aiGenerated ?? null,
      saves: Number(r.saves),
      score: Number(r.score),
      verdicts: Number(r.verdicts),
    })),
    artists: artistRows.map(toArtist),
    aiArtists: aiRows.map(toArtist),
  };
}

/**
 * How the established records in the feed perform, blind.
 *
 * The seeded catalogue is major-label music that exists so a new listener has
 * something to swipe. It is not worth *listing* to a scout — but as a
 * yardstick it is the most valuable thing here, because it is measured on the
 * same listeners, in the same week, under the same rules, with no name
 * attached to either side.
 *
 * "Beats a proven hit under blind conditions" is a sentence no catalogue of
 * stream counts can produce, and it is the reason to get on a plane.
 *
 * Pooled as well as per-track: pooling reaches a trustworthy sample far
 * sooner than any single record does, so the comparison is usable while the
 * platform is still small.
 */
export async function catalogueBenchmark(): Promise<CatalogueBenchmark> {
  const rows = await prisma.$queryRaw<
    { title: string; artistName: string; right_swipes: bigint; total: bigint }[]
  >(Prisma.sql`
    SELECT t."title", t."artistName",
      COUNT(*) FILTER (WHERE s."direction" = 'RIGHT')::bigint AS right_swipes,
      COUNT(s."id")::bigint AS total
    FROM "Track" t
    JOIN "FanSwipe" s ON s."trackId" = t."id"
    WHERE t."artistId" IS NULL AND t."status" <> 'REJECTED'
    GROUP BY t."id"
  `);

  let pooledRight = 0;
  let pooledTotal = 0;
  const rateable: CatalogueBenchmark["tracks"] = [];

  for (const r of rows) {
    const right = Number(r.right_swipes);
    const total = Number(r.total);
    pooledRight += right;
    pooledTotal += total;
    if (total >= CONFIDENCE_FLOOR) {
      rateable.push({ title: r.title, artistName: r.artistName, saveRate: right / total, verdicts: total });
    }
  }

  rateable.sort((a, b) => b.saveRate - a.saveRate);

  return {
    saveRate: pooledTotal >= CONFIDENCE_FLOOR ? pooledRight / pooledTotal : null,
    verdicts: pooledTotal,
    tracks: rateable,
  };
}

/** Headline numbers for the top of the portal. */
export async function scoutSummary() {
  const [tracks, swipes, geoRows, regionRows, genres, benchmark] = await Promise.all([
    prisma.track.count({ where: { status: { not: "REJECTED" }, artistId: { not: null } } }),
    prisma.fanSwipe.count({ where: { track: { artistId: { not: null } } } }),
    prisma.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT s."countryName" AS name, COUNT(*)::bigint AS n
      FROM "FanSwipe" s
      JOIN "Track" t ON t."id" = s."trackId"
      WHERE s."countryName" IS NOT NULL AND t."artistId" IS NOT NULL
      GROUP BY s."countryName" ORDER BY n DESC LIMIT 8
    `),
    // States and provinces separately: the audience is US-heavy, so "United
    // States" on its own says almost nothing a scout can act on.
    prisma.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT s."region" AS name, COUNT(*)::bigint AS n
      FROM "FanSwipe" s
      JOIN "Track" t ON t."id" = s."trackId"
      WHERE s."region" IS NOT NULL AND t."artistId" IS NOT NULL
      GROUP BY s."region" ORDER BY n DESC LIMIT 8
    `),
    prisma.track.findMany({
      where: { status: { not: "REJECTED" }, artistId: { not: null }, genre: { not: null } },
      select: { genre: true },
      distinct: ["genre"],
      orderBy: { genre: "asc" },
    }),
    catalogueBenchmark(),
  ]);

  return {
    tracks,
    swipes,
    benchmark,
    countries: geoRows.map((r) => ({ name: r.name, swipes: Number(r.n) })),
    regions: regionRows.map((r) => ({ name: r.name, swipes: Number(r.n) })),
    genres: genres.map((g) => g.genre).filter((g): g is string => Boolean(g)),
  };
}

/**
 * How hard an artist works their own release.
 *
 * Deliberately separate from the save rate, and the two answer different
 * questions. A save rate says whether strangers liked the record when they
 * did not know whose it was. This says whether the artist can move people:
 * how many opened their card, and how many of those went on to listen.
 *
 * Both matter to an A&R desk and neither substitutes for the other. A record
 * that tests well with an artist who cannot bring an audience is a different
 * proposition from one that tests the same with an artist who can, and the
 * second one is the harder thing to buy.
 *
 * Carries no addresses, so it is safe to put in front of a scout.
 */
export type ArtistPromotion = {
  artistId: string | null;
  artistName: string;
  tracks: number;
  /** Times their song share links were opened to their song, all time. */
  shareOpens: number;
  /** New listeners an artist's own link delivered, inside the window. */
  broughtIn: number;
  /** Of those, how many came by a song link and how many by a battle link. */
  viaSong: number;
  viaBattle: number;
  /** Of those, how many saved the song (song link) or voted for it (battle link). */
  savesFromThem: number;
  /** The song that brought the most, then the most opened. */
  topTrack: string | null;
};

/**
 * Which artists bring an audience.
 *
 * Counted only from arrivals MOTR wrote down at the moment an artist's link
 * delivered a brand-new listener (lib/arrival.ts): a song share link, or the
 * artist's own side of a battle link. Each listener once, never a returning
 * one. This replaced an inference from whichever song a new listener swiped
 * first, which credited every new listener to somebody, sent or not.
 * Arrivals are recorded from 2 December 2026; nothing before that counts.
 */
export async function artistPromotion(days = 30): Promise<ArtistPromotion[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const rows = await prisma.$queryRawUnsafe<
    {
      artistId: string | null;
      artistName: string;
      tracks: bigint;
      shareOpens: bigint;
      broughtIn: bigint;
      viaSong: bigint;
      viaBattle: bigint;
      savesFromThem: bigint;
      topTrack: string | null;
    }[]
  >(
    `
    WITH arr AS (
      SELECT f."arrivedTrackId" AS tid,
             count(*) AS n,
             count(*) FILTER (WHERE f."arrivedVia" = 'song') AS songs,
             count(*) FILTER (WHERE f."arrivedVia" = 'battle') AS battles,
             count(*) FILTER (
               WHERE (f."arrivedVia" = 'song' AND EXISTS (
                        SELECT 1 FROM "FanSwipe" s
                        WHERE s."fanId" = f.id AND s."trackId" = f."arrivedTrackId" AND s.direction = 'RIGHT'))
                  OR (f."arrivedVia" = 'battle' AND EXISTS (
                        SELECT 1 FROM "BattleVote" v JOIN "Battle" b ON b.id = v."battleId"
                        WHERE v."fanId" = f.id AND v."battleId" = f."arrivedBattleId"
                          AND ((v.pick = 'A' AND b."trackAId" = f."arrivedTrackId")
                            OR (v.pick = 'B' AND b."trackBId" = f."arrivedTrackId"))))
             ) AS saved
      FROM "Fan" f
      WHERE f."arrivedAt" >= $1 AND f."arrivedTrackId" IS NOT NULL
      GROUP BY f."arrivedTrackId"
    )
    SELECT t."artistId",
           t."artistName" AS "artistName",
           count(*) AS tracks,
           sum(t."shareOpens") AS "shareOpens",
           coalesce(sum(arr.n), 0) AS "broughtIn",
           coalesce(sum(arr.songs), 0) AS "viaSong",
           coalesce(sum(arr.battles), 0) AS "viaBattle",
           coalesce(sum(arr.saved), 0) AS "savesFromThem",
           (ARRAY_AGG(t.title ORDER BY coalesce(arr.n, 0) DESC, t."shareOpens" DESC))[1] AS "topTrack"
    FROM "Track" t
    LEFT JOIN arr ON arr.tid = t.id
    GROUP BY t."artistId", t."artistName"
    HAVING sum(t."shareOpens") > 0 OR coalesce(sum(arr.n), 0) > 0
    ORDER BY coalesce(sum(arr.n), 0) DESC, sum(t."shareOpens") DESC
    `,
    since
  );

  return rows.map((r) => ({
    artistId: r.artistId,
    artistName: r.artistName,
    tracks: Number(r.tracks),
    shareOpens: Number(r.shareOpens),
    broughtIn: Number(r.broughtIn),
    viaSong: Number(r.viaSong),
    viaBattle: Number(r.viaBattle),
    savesFromThem: Number(r.savesFromThem),
    topTrack: r.topTrack,
  }));
}
