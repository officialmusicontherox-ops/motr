"use client";

import { useCallback, useEffect, useState } from "react";
import MotrShell from "./MotrShell";
import { useRefreshOnReturn } from "@/lib/useRefreshOnReturn";

type ChartArtist = { rank: number; id: string; name: string };

type Charts = {
  /** Top Artists: every song not marked as AI vocals. */
  artists: ChartArtist[];
  /** AI Artists: songs with AI vocals. Optional so an older payload still renders. */
  aiArtists?: ChartArtist[];
  /** False for a week before 22 November 2026, which had one chart. */
  aiChart?: boolean;
  /** Battle Wins, by artist. Optional so an older cached payload still renders. */
  battles?: ChartArtist[];
  since: string;
  days: number;
  /** "October 4 - October 10", or "Last 30 days". */
  label: string;
  range: Range;
  /** The Sunday of the week being shown, as YYYY-MM-DD. */
  week?: string;
  /** Weeks that can be looked back at, newest first. */
  weeks?: { key: string; label: string; shortLabel: string }[];
};

type Range = "week" | "month";
type Board = "artists" | "ai" | "battles";

/** Often enough to feel live, and only while someone is watching. */
const POLL_MS = 60_000;

/**
 * The public charts.
 *
 * Ranks only. The counts behind them are small at this stage, and a number one
 * with three saves printed beside it invites the wrong conclusion about the
 * platform, where the rank on its own is the part an artist screenshots.
 *
 * Kept current three ways: a poll while the page is open, a refetch when the
 * app comes back to the foreground, and an uncached endpoint so neither can be
 * handed a stale answer.
 */
export default function ChartsView() {
  const [data, setData] = useState<Charts | null>(null);
  const [range, setRange] = useState<Range>("week");
  /** Which week is being looked at. Empty means the one in progress. */
  const [week, setWeek] = useState<string>("");
  const [board, setBoard] = useState<Board>("artists");
  const [failed, setFailed] = useState(false);
  /** The weeks to pick from, kept from the last weekly answer. */
  const [weeks, setWeeks] = useState<NonNullable<Charts["weeks"]>>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/charts?range=${range}${range === "week" && week ? `&week=${week}` : ""}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error();
      const d: Charts = await res.json();
      setData(d);
      if (d.weeks?.length) setWeeks(d.weeks);
      setFailed(false);
    } catch {
      // Only an error if there's nothing on screen yet. A failed refresh
      // behind a chart that's already showing should leave it alone.
      setData((current) => {
        if (!current) setFailed(true);
        return current;
      });
    }
  }, [range, week]);

  /**
   * Polls only while the page is actually being looked at.
   *
   * The interval used to run whatever the tab was doing, so one chart left
   * open in a background tab queried the database every minute for as long as
   * the tab existed. Neon suspends after five minutes idle and bills for the
   * time it is awake, which made a forgotten tab a standing charge.
   *
   * Nothing is lost by stopping: useRefreshOnReturn below already refetches
   * when the app comes back after a real absence, which is the moment the
   * numbers matter again.
   */
  useEffect(() => {
    load();
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (!timer) timer = setInterval(load, POLL_MS);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const live = range === "month" || !week || week === data?.week;
    const onVisibility = () =>
      document.visibilityState === "visible" && live ? start() : stop();

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load, range, week, data?.week]);

  useRefreshOnReturn(load);

  return (
    // Full screen and never scrolls: all ten rows share the height left
    // under the controls. Two columns of five once there is the width.
    <MotrShell fill>
      <div className="flex min-h-0 w-full max-w-md flex-1 flex-col md:max-w-2xl">
        <header className="mb-3 shrink-0 text-center">
          <h1 className="chart-title font-display text-2xl uppercase tracking-wide">Charts</h1>
          <p className="chart-sub text-muted mt-1.5 text-sm leading-relaxed">
            The artists listeners backed hardest, heard with no artist name attached.
          </p>
        </header>

        {/* One picker for the period: the week in progress, any past week,
            or the last 30 days. It used to be a week dropdown with separate
            This week / This month buttons under it, two controls for one
            choice. The weeks are remembered from the last weekly answer, so
            the list is still there while the 30-day view is showing. */}
        <div className="mb-2.5 flex shrink-0 justify-center">
          <label className="sr-only" htmlFor="chart-period">
            Which period
          </label>
          <select
            id="chart-period"
            value={range === "month" ? "month" : week || data?.week || weeks[0]?.key || ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "month") {
                setRange("month");
                setWeek("");
              } else {
                setRange("week");
                setWeek(v === weeks[0]?.key ? "" : v);
              }
              setData(null);
            }}
            className="border-edge bg-surface text-ink focus:border-gold rounded-full border px-4 py-1.5 text-sm font-semibold outline-none transition"
          >
            {weeks.length === 0 && <option value="">This week</option>}
            {weeks.map((w, i) => (
              <option key={w.key} value={w.key}>
                {i === 0 ? `This week (${w.label})` : w.label}
              </option>
            ))}
            <option value="month">Last 30 days</option>
          </select>
        </div>

        {/* One board at a time. Two top tens stacked is a scroll, and this
            page is screenshotted every week. */}
        <div className="mb-2.5 flex shrink-0 justify-center gap-2">
          {(
            [
              ["artists", "Artists"],
              ["ai", "AI Artists"],
              ["battles", "Battle Wins"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setBoard(key)}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
                board === key
                  ? "border-gold bg-gold/10 text-gold"
                  : "border-edge text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {data && (
          <p className="chart-closes motr-label text-muted mb-3 shrink-0 text-center">
            {/* The dates are already in the picker, so this line only says
                what they don't: whether the week is still open. */}
            {data.range === "month"
              ? "Updated live"
              : !week || week === weeks[0]?.key
                ? "Closes Saturday at midnight"
                : "Final standings"}
          </p>
        )}

        {failed && (
          <p className="text-muted py-10 text-center text-sm">
            Couldn&apos;t load the charts. Check back in a moment.
          </p>
        )}

        {!data && !failed && (
          <p className="text-muted py-10 text-center text-sm">Loading...</p>
        )}

        {data && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <section className={board === "artists" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <h2 className="chart-board-label motr-label text-gold mb-1.5 shrink-0">Top artists</h2>
              <p className="chart-desc text-muted mb-2.5 shrink-0 text-xs leading-relaxed">
                {/* Each older rule is said out loud for the weeks it decided,
                    so a look-back explains itself. */}
                {range === "week" && (data.week ?? "") < "2026-11-15"
                  ? "Every song an artist had, added together. That was the rule for weeks before November 15."
                  : range === "week" && data.aiChart === false
                    ? "Each artist's two best songs, added together. Songs with AI vocals got a chart of their own from November 22."
                    : "Each artist's two best songs, added together. An artist with songs of both kinds is on whichever chart they are stronger on this week."}
              </p>
              {data.artists.length === 0 ? (
                <Empty />
              ) : (
                <ol className="chart-list">
                  {data.artists.map((artist) => (
                    <li
                      key={`${artist.rank}-${artist.name}`}
                      className="chart-row border-edge bg-surface flex items-center gap-3 rounded-xl border px-3"
                    >
                      <Rank n={artist.rank} />
                      <span className="min-w-0 flex-1 truncate font-medium">{artist.name}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className={board === "ai" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <h2 className="chart-board-label motr-label text-gold mb-1.5 shrink-0">AI artists</h2>
              <p className="chart-desc text-muted mb-2.5 shrink-0 text-xs leading-relaxed">
                Songs with AI vocals, on a chart of their own so neither kind is ranked against the
                other. Each artist&apos;s two best, added together, with its own weekly winner and
                write-up. An artist is on one chart a week, whichever they are stronger on.
              </p>
              {data.aiChart === false ? (
                <p className="border-edge bg-surface text-muted rounded-xl border p-4 text-sm leading-relaxed">
                  The AI Artists chart starts with the week of November 22. Before that, every song
                  was on one chart.
                </p>
              ) : (data.aiArtists ?? []).length === 0 ? (
                <Empty />
              ) : (
                <ol className="chart-list">
                  {(data.aiArtists ?? []).map((artist) => (
                    <li
                      key={`${artist.rank}-${artist.name}`}
                      className="chart-row border-edge bg-surface flex items-center gap-3 rounded-xl border px-3"
                    >
                      <Rank n={artist.rank} />
                      <span className="min-w-0 flex-1 truncate font-medium">{artist.name}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className={board === "battles" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <h2 className="chart-board-label motr-label text-gold mb-1.5 shrink-0">Battle wins</h2>
              <p className="chart-desc text-muted mb-2.5 shrink-0 text-xs leading-relaxed">
                Two songs, usually from one genre, no names, and listeners pick one. Whoever has the
                bigger share when the week closes takes the win. This board stands alone: it has
                no effect on either artist chart or on the weekly winners.
              </p>
              {(data.battles ?? []).length === 0 ? (
                <Empty />
              ) : (
                <ol className="chart-list">
                  {(data.battles ?? []).map((artist) => (
                    <li
                      key={`${artist.rank}-${artist.name}`}
                      className="chart-row border-edge bg-surface flex items-center gap-3 rounded-xl border px-3"
                    >
                      <Rank n={artist.rank} />
                      <span className="min-w-0 flex-1 truncate font-medium">{artist.name}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <p className="chart-foot text-muted/70 shrink-0 pb-1 text-center text-xs leading-relaxed">
              Updated continuously. Position is earned by listeners keeping the song, and there is
              no way to buy a place on this list.
            </p>
          </div>
        )}
      </div>
    </MotrShell>
  );
}

function Rank({ n }: { n: number }) {
  return (
    <span
      className={`w-6 shrink-0 text-center text-lg font-bold tabular-nums ${
        n <= 3 ? "text-gold" : "text-muted"
      }`}
    >
      {n}
    </span>
  );
}

function Empty() {
  return (
    <p className="border-edge bg-surface text-muted rounded-xl border p-4 text-sm leading-relaxed">
      Nothing has been played in this period yet. The chart fills in as people swipe.
    </p>
  );
}
