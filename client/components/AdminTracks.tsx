"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AdminSection, { Pager } from "./AdminSection";
import { Chevron, Pause, Play } from "./icons";
import { GENRES } from "@/lib/genres";

type Track = {
  id: string;
  title: string;
  artistName: string;
  albumName: string | null;
  artworkUrl: string | null;
  previewUrl: string;
  genre: string | null;
  aiGenerated: boolean | null;
  status: string;
  fanRightSwipes: number;
  fanLeftSwipes: number;
  weightedRightVotes: number;
  weightedTotalVotes: number;
  addedAt: string;
  submittedBy: { name: string; email: string } | null;
  swipes: number;
  previewSource: "iTunes" | "Deezer" | "Other";
  previewExpires: boolean;
  avgListenMs: number | null;
  measuredSwipes: number;
  convictionRate: number | null;
  votesThisWeek: number;
};

type Counts = { live: number; pulled: number; submitted: number };

const SORTS = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "title", label: "Title A–Z" },
  { key: "artist", label: "Artist A–Z" },
  { key: "popular", label: "Most liked" },
] as const;

const VIEWS = [
  { key: "live", label: "In rotation", hint: "Playing in the fan feed right now" },
  { key: "submitted", label: "Artist submissions", hint: "Sent in by a real artist" },
  { key: "pulled", label: "Pulled", hint: "Removed from rotation" },
] as const;

export default function AdminTracks({ onChanged }: { onChanged: () => void }) {
  const [view, setView] = useState<(typeof VIEWS)[number]["key"]>("live");
  const [sort, setSort] = useState<(typeof SORTS)[number]["key"]>("newest");
  const [q, setQ] = useState("");
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Track | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  /** The one row showing its controls. */
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Paged on the server: every track can be reached, 50 at a time.
  // The page belongs to the tab, sort and search it was chosen under, so
  // changing any of them starts again from the first page without an
  // extra render.
  const filterKey = `${view}|${sort}|${q.trim()}`;
  const [paged, setPaged] = useState({ key: filterKey, n: 0 });
  const pageNum = paged.key === filterKey ? paged.n : 0;
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const listTop = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ view, sort, page: String(pageNum) });
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/admin/tracks?${params}`);
    if (!res.ok) return;
    const d = await res.json();
    // The last song on the last page was just pulled or moved: step back a
    // page rather than sit on an empty one with no way back.
    if (d.tracks.length === 0 && pageNum > 0) {
      setPaged({ key: filterKey, n: pageNum - 1 });
      return;
    }
    setTracks(d.tracks);
    setCounts(d.counts);
    setTotal(d.total ?? d.tracks.length);
    setPageSize(d.pageSize ?? 10);
  }, [view, sort, q, pageNum, filterKey]);

  useEffect(() => {
    // Cleared just after paint rather than inside it (same moment to the eye).
    queueMicrotask(() => setTracks(null));
    const t = setTimeout(load, q ? 300 : 0); // debounce typing, not tab switches
    return () => clearTimeout(t);
  }, [load, q]);

  function goToPage(p: number) {
    setPaged({ key: filterKey, n: p });
    listTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function preview(t: Track) {
    if (playing === t.id) {
      audioRef.current?.pause();
      setPlaying(null);
      return;
    }
    audioRef.current?.pause();
    const a = new Audio(t.previewUrl);
    audioRef.current = a;
    a.play().catch(() => setPlaying(null));
    a.onended = () => setPlaying(null);
    setPlaying(t.id);
  }

  /**
   * Label a track as having AI vocals, or clear the label.
   *
   * Three states rather than two: the submit-form question only reaches
   * artists from now on, so everything already in the feed is genuinely
   * unknown until someone says otherwise. Recording an unknown as "not AI"
   * would make the listener's filter a promise the data can't keep.
   */
  async function setAi(t: Track, aiGenerated: boolean | null) {
    setBusy(t.id);
    await fetch("/api/admin/tracks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trackId: t.id, action: "SET_AI", aiGenerated }),
    });
    setBusy(null);
    onChanged?.();
    load();
  }

  async function setGenre(t: Track, genre: string) {
    setBusy(t.id);
    await fetch("/api/admin/tracks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trackId: t.id, action: "SET_GENRE", genre }),
    });
    setBusy(null);
    setFlash(`"${t.title}" moved to ${genre}. It'll go out to ${genre} listeners from now on.`);
    load();
  }

  async function setPreview(t: Track) {
    if (!linkDraft.trim()) return;
    setBusy(t.id);
    const res = await fetch("/api/admin/tracks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trackId: t.id, action: "SET_PREVIEW", previewUrl: linkDraft.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      setFlash(data.error ?? "That link didn't work.");
      return;
    }
    setFixing(null);
    setLinkDraft("");
    setFlash(
      data.via === "spotify"
        ? `Re-read from Spotify: now "${data.track.title}" by ${data.track.artistName}.`
        : `Audio replaced for "${t.title}".`
    );
    load();
  }

  async function act(t: Track, action: "PULL" | "RESTORE", note: string) {
    setBusy(t.id);
    const res = await fetch("/api/admin/tracks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trackId: t.id, action, note }),
    });
    setBusy(null);
    setConfirming(null);
    if (!res.ok) return;
    setFlash(
      action === "PULL"
        ? `"${t.title}" pulled. Listeners won't be shown it again.`
        : `"${t.title}" is back in rotation.`
    );
    load();
    onChanged();
  }

  return (
    <AdminSection
      title="Tracks"
      description="Every song on MOTR. Tap one for its genre, AI vocals, stats and fixes. Pull anything that should not be playing."
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as (typeof SORTS)[number]["key"])}
            aria-label="Sort tracks"
            className="rounded-full border border-edge bg-surface px-4 py-2 text-sm outline-none transition focus:border-gold"
          >
            {SORTS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search title or artist"
            className="w-56 lg:w-80 rounded-full border border-edge bg-surface px-4 py-2 text-sm outline-none transition focus:border-gold placeholder:text-neutral-600"
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            onClick={() => setView(v.key)}
            title={v.hint}
            className={`rounded-full px-4 py-1.5 text-sm ${
              view === v.key
                ? "bg-gold text-bg font-semibold"
                : "border border-edge text-muted transition hover:border-gold/50 hover:text-ink"
            }`}
          >
            {v.label}
            {counts && (
              <span className="ml-1.5 opacity-70">
                {v.key === "live"
                  ? counts.live
                  : v.key === "pulled"
                    ? counts.pulled
                    : v.key === "submitted"
                      ? counts.submitted
                      : 0}
              </span>
            )}
          </button>
        ))}
      </div>

      <p className="mt-2 text-xs text-muted">
        {VIEWS.find((v) => v.key === view)?.hint} · Listen times are recorded from 3 August 2026
        onward, so swipes before then show none.
      </p>

      {flash && (
        <p className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
          {flash}{" "}
          <button onClick={() => setFlash(null)} className="underline underline-offset-2">
            dismiss
          </button>
        </p>
      )}

      {/* Where a new page scrolls back to, so pressing Next at the foot of
          a long list does not leave you at the foot of the next one. */}
      <div ref={listTop} className="scroll-mt-4" />

      {tracks === null ? (
        <p className="mt-4 text-sm text-muted">Loading...</p>
      ) : tracks.length === 0 ? (
        <p className="mt-4 rounded-xl border border-edge bg-surface p-6 text-center text-sm text-muted">
          {q ? `Nothing matching "${q}".` : "Nothing here."}
        </p>
      ) : (
        <ul className="border-edge divide-edge mt-4 divide-y overflow-hidden rounded-xl border">
          {tracks.map((t) => {
            // The gate runs on weighted votes, so progress has to be shown in
            // the same currency — otherwise a track reads as "40 of 75" while
            // the platform considers it 52.
            const votes = t.weightedTotalVotes;
            const rate = votes ? t.weightedRightVotes / votes : 0;
            const people = t.fanRightSwipes + t.fanLeftSwipes;
            const open = openRow === t.id;
            const pull = t.status === "REJECTED" ? (
                  <button
                    disabled={busy === t.id}
                    onClick={() => act(t, "RESTORE", "")}
                    className="shrink-0 rounded-full bg-hot px-3 py-1 text-xs font-bold text-bg disabled:opacity-40"
                  >
                    Put back
                  </button>
                ) : (
                  <button
                    disabled={busy === t.id}
                    onClick={() => setConfirming(t)}
                    className="shrink-0 rounded-full border border-nope/40 px-3 py-1 text-xs font-medium text-nope transition hover:bg-nope/10 disabled:opacity-40"
                  >
                    Pull
                  </button>
                );
            return (
              <li key={t.id} className={`bg-surface px-3 py-2.5 ${open ? "" : "hover:bg-surface-2/50"}`}>
                <div className="flex items-center gap-3">
                <button
                  onClick={() => preview(t)}
                  aria-label={playing === t.id ? `Pause ${t.title}` : `Play ${t.title}`}
                  title="Listen before pulling it"
                  className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-surface-2"
                >
                  {t.artworkUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={t.artworkUrl} alt="" className="h-full w-full object-cover" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white">
                    {playing === t.id ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </span>
                </button>

                {/* One line each for the song and who made it. Everything you
                    can change is one tap away, so a page of songs is a page
                    of songs and not a page of menus. */}
                <button
                  onClick={() => setOpenRow(open ? null : t.id)}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{t.title}</span>
                    <span className="block truncate text-xs text-muted">{t.artistName}</span>
                  </span>
                  <span className="hidden w-40 shrink-0 truncate text-xs text-muted lg:block">
                    {t.genre ?? "no genre set"}
                  </span>
                  <span className="flex shrink-0 justify-center lg:w-8">
                  {t.aiGenerated === true && (
                    <span className="border-gold/50 text-gold shrink-0 rounded-full border px-1.5 py-px text-[0.6rem] font-bold">
                      AI
                    </span>
                  )}
                  </span>
                  {(t.genre === null || t.previewExpires) && (
                    <span className="bg-nope h-2 w-2 shrink-0 rounded-full" title="Needs a look" />
                  )}
                  <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted lg:w-28">
                    {votes === 0 ? (
                      "--"
                    ) : (
                      <>
                        <span className="text-ink font-semibold">{Math.round(rate * 100)}%</span>
                        <span className="hidden lg:inline"> of {votes} vote{votes === 1 ? "" : "s"}</span>
                      </>
                    )}
                  </span>
                  <Chevron className={`text-muted h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
                </button>

                {/* On a phone Pull is inside the row, so a scrolling thumb can't hit it. */}
                <span className="hidden lg:block">{pull}</span>
                </div>

                {open && (
                <div className="mt-3 space-y-3 border-t border-edge pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-muted">
                    <span className="sr-only">Genre for {t.title}</span>
                    <select
                      value={t.genre ?? ""}
                      disabled={busy === t.id}
                      onChange={(e) => setGenre(t, e.target.value)}
                      className="rounded-md border border-edge bg-bg px-2 py-1.5 text-xs outline-none transition focus:border-gold disabled:opacity-40"
                    >
                      <option value="" disabled>
                        no genre set
                      </option>
                      {GENRES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                    {t.genre === null && <span className="text-nope">routes nowhere</span>}
                  </label>

                  {/* A select, matching the genre control directly above
                      it. The first version was a button that cycled through
                      the three states, and it read as a status label rather
                      than a control — nobody would think to click it. */}
                  <label className="flex items-center gap-1.5 text-xs text-muted">
                    <span className="sr-only">AI vocals for {t.title}</span>
                    <select
                      value={t.aiGenerated === null ? "" : t.aiGenerated ? "yes" : "no"}
                      disabled={busy === t.id}
                      onChange={(e) =>
                        setAi(
                          t,
                          e.target.value === "yes" ? true : e.target.value === "no" ? false : null
                        )
                      }
                      className={`rounded-md border bg-bg px-2 py-1.5 text-xs outline-none transition focus:border-gold disabled:opacity-40 ${
                        t.aiGenerated === true ? "border-gold/50 text-gold" : "border-edge"
                      }`}
                    >
                      <option value="">AI vocals: not asked</option>
                      <option value="yes">AI vocals: yes</option>
                      <option value="no">AI vocals: no</option>
                    </select>
                  </label>
                <button
                  onClick={() => {
                    setFixing(fixing === t.id ? null : t.id);
                    setLinkDraft("");
                  }}
                  className="shrink-0 rounded-full border border-edge px-3 py-1.5 text-xs text-muted transition hover:border-gold hover:text-gold"
                >
                  {fixing === t.id ? "Cancel" : "Fix track"}
                </button>
                <span className="lg:hidden">{pull}</span>

                </div>
                <div className="space-y-0.5 text-xs text-muted">
                  <p className="tabular-nums">
                    {votes === 0
                      ? "no votes yet"
                      : `${Math.round(rate * 100)}% of ${votes} vote${votes === 1 ? "" : "s"}`}
                  </p>
                  {/* Only worth saying when the two differ — otherwise it's
                      noise on every row. */}
                  {votes > people && (
                    <p
                      className="text-gold/80"
                      title="Listeners who heard the full clip before deciding count twice"
                    >
                      from {people} listener{people === 1 ? "" : "s"}
                    </p>
                  )}

                  {/* What streaming numbers can't tell you: whether people
                      stayed. Says so explicitly when there's nothing yet,
                      rather than rendering blank and looking broken. */}
                  {t.avgListenMs !== null ? (
                    <>
                      <p className="text-gold">
                        {(t.avgListenMs / 1000).toFixed(1)}s average listen
                        <span className="text-muted"> of 30s</span>
                      </p>
                      {t.convictionRate !== null && t.fanRightSwipes > 0 && (
                        <p title="Share of saves that came after most of the clip had played">
                          {Math.round(t.convictionRate * 100)}% saved after hearing it out
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-muted/70 italic">no listen data yet</p>
                  )}
                  {t.votesThisWeek > 0 && <p>{t.votesThisWeek} vote{t.votesThisWeek === 1 ? "" : "s"} this week</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs text-muted">
                    Added {new Date(t.addedAt).toLocaleDateString()} ·{" "}
                    {t.submittedBy ? (
                      <span className="text-gold">
                        Submitted by {t.submittedBy.name} ({t.submittedBy.email})
                      </span>
                    ) : (
                      "Catalog: no artist attached, so it exists to keep the feed full"
                    )}
                  </p>
                    <span
                      title={
                        t.previewExpires
                          ? "Deezer links expire after about a day — worth replacing with an iTunes one"
                          : "iTunes links don't expire"
                      }
                      className={`rounded-full border px-2 py-0.5 text-[0.6rem] font-semibold ${
                        t.previewExpires
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                          : "border-edge text-muted"
                      }`}
                    >
                      {t.previewSource}
                      {t.previewExpires && " · expires"}
                    </span>
                </div>
                </div>
                )}
                {open && fixing === t.id && (
                  <div className="mt-3 w-full border-t border-edge pt-3">
                    <label className="block text-xs text-muted">
                      <strong className="text-ink">Spotify link</strong> — fixes a track
                      matched to the wrong recording: re-reads title, artist, artwork and
                      audio, and refuses if it can&apos;t confirm they belong together.
                      <br />
                      <strong className="text-ink">Apple Music or iTunes link</strong>, or a
                      direct audio link — replaces the audio only.
                      <br />
                      Whatever you paste is played before it&apos;s saved.
                      <input
                        value={linkDraft}
                        onChange={(e) => setLinkDraft(e.target.value)}
                        placeholder="Spotify, Apple Music or iTunes link"
                        className="mt-2 w-full rounded-lg border border-edge bg-bg px-3 py-2 text-sm outline-none transition focus:border-gold placeholder:text-neutral-600"
                      />
                    </label>
                    <button
                      onClick={() => setPreview(t)}
                      disabled={busy === t.id || !linkDraft.trim()}
                      className="mt-2 rounded-full bg-gold px-4 py-1.5 text-sm font-bold text-bg disabled:opacity-40"
                    >
                      {busy === t.id ? "Checking..." : "Use this audio"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {tracks && tracks.length > 0 && (
        <Pager page={pageNum} pageSize={pageSize} total={total} onPage={goToPage} />
      )}

      {confirming && (
        <PullDialog
          track={confirming}
          onCancel={() => setConfirming(null)}
          onConfirm={(note) => act(confirming, "PULL", note)}
        />
      )}
    </AdminSection>
  );
}

function PullDialog({
  track,
  onCancel,
  onConfirm,
}: {
  track: Track;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-edge bg-surface p-6">
        <h3 className="text-lg font-semibold">Pull &ldquo;{track.title}&rdquo;?</h3>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Fans stop being shown it immediately. Nothing is deleted — swipes, saves and any payment
          record stay intact, and you can put it back at any time.
        </p>

        {track.submittedBy && (
          <p className="mt-2 rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-muted">
            An artist submitted this — {track.submittedBy.email}. Consider telling them why.
          </p>
        )}

        <label className="mt-4 block">
          <span className="text-sm font-semibold">Reason (optional)</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. audio is the wrong track"
            className="mt-2 w-full rounded-lg border border-edge bg-bg px-3 py-2.5 text-sm outline-none transition focus:border-gold placeholder:text-neutral-600"
          />
        </label>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded-full border border-edge px-5 py-2.5 text-sm font-semibold transition hover:text-ink"
          >
            Cancel
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              onConfirm(note);
            }}
            className="rounded-full bg-nope px-5 py-2.5 text-sm font-bold text-ink disabled:opacity-40"
          >
            {busy ? "Pulling..." : "Pull from rotation"}
          </button>
        </div>
      </div>
    </div>
  );
}
