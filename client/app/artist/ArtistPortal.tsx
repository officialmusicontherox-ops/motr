"use client";

import { useEffect, useState } from "react";
import { GENRES, genresNow } from "@/lib/genres";
import MotrShell from "@/components/MotrShell";
import SubmitSongs from "@/components/SubmitSongs";

type Track = {
  id: string;
  title: string;
  artist: string;
  status: string;
  counting: boolean;
  ai: boolean;
  genre: string | null;
  outOfSeason: boolean;
  boostable: boolean;
  aiGenerated: boolean | null;
  pending: { genre: string | null; aiGenerated: boolean | null } | null;
  addedAt: string;
};

type Battle = {
  url: string;
  title: string;
  artist: string;
  closes: string;
  result: "won" | "lost" | "tie" | null;
  votesMine: number;
  votesTheirs: number;
  /** An extra battle from a Battle Boost. */
  boost: boolean;
};

type Me = {
  name: string;
  company: boolean;
  email: string;
  week: string;
  /** The one chart they are on this week. */
  chart: "regular" | "ai";
  chartPlace: number | null;
  /** Top N% of their chart this week; null until heard this week. */
  percentile: number | null;
  /** Share of verdicts on their songs this week that were saves. */
  saveRate: number | null;
  battleWins: number;
  spotlight: { live: boolean; queued: boolean; total: number };
  battles: Battle[];
  boost: { open: boolean; thisWeek: boolean; pending: { id: string; title: string }[] };
  tracks: Track[];
};

/**
 * An artist's own page: what their music is doing, and the card to post.
 *
 * One route for every artist. Nothing here is addressed by an artist id, so
 * there is no parameter anyone could edit to see somebody else's numbers: the
 * server reads who you are from the session cookie and answers only for that.
 */
export default function ArtistPortal() {
  const [me, setMe] = useState<Me | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Guarded so a reply arriving after the artist has navigated away doesn't
    // set state on a component that is no longer there.
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/artist/me", { cache: "no-store" });
        if (!alive) return;
        if (res.status === 401) {
          setNeedsSignIn(true);
          return;
        }
        const body = await res.json();
        if (alive) setMe(body);
      } catch {
        if (alive) setNeedsSignIn(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // The same header, tabs and menu as every other page, so there is always
  // a way back into the app. This page used to stand alone with none.
  if (loading) {
    return (
      <MotrShell>
        <p className="text-muted py-20 text-center text-sm">Loading...</p>
      </MotrShell>
    );
  }

  if (needsSignIn || !me)
    return (
      <MotrShell>
        <SignIn />
      </MotrShell>
    );

  return (
    <MotrShell>
      <Dashboard me={me} />
    </MotrShell>
  );
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function request(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    await fetch("/api/artist/signin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    }).catch(() => {});
    setBusy(false);
    setSent(true);
  }

  return (
    <div className="mx-auto w-full max-w-sm py-6">
      <h1 className="font-display text-center text-3xl uppercase tracking-wide">Your page</h1>
      <p className="text-muted mt-3 text-center text-sm leading-relaxed">
        See how your music is doing on MOTR and get a card you can post.
      </p>
      <p className="text-muted mt-2 text-center text-xs leading-relaxed">
        Tip: sign in to the MOTR app with the email you submitted your music with, and this page
        opens on its own from the menu.
      </p>

      {sent ? (
        <div className="border-edge bg-surface mt-6 rounded-2xl border p-5 text-center">
          <p className="text-sm leading-relaxed">
            If that address has music on MOTR, a sign-in link is on its way. It works once and
            lasts 30 minutes.
          </p>
        </div>
      ) : (
        <form onSubmit={request} className="mt-6 flex flex-col gap-3">
          <label htmlFor="artist-email" className="motr-label text-muted">
            The email you submitted with
          </label>
          <input
            id="artist-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="border-edge bg-surface focus:border-gold rounded-xl border px-4 py-3 text-sm outline-none transition"
          />
          <button
            type="submit"
            disabled={busy}
            className="bg-gold text-bg rounded-full px-6 py-3.5 text-sm font-bold uppercase tracking-wide disabled:opacity-40"
          >
            {busy ? "Sending..." : "Email me a link"}
          </button>
        </form>
      )}
    </div>
  );
}

function Dashboard({ me }: { me: Me }) {
  if (me.company) return <CompanyPage me={me} />;
  return (
    <div className="mx-auto w-full max-w-md py-2 md:max-w-4xl">
      <header className="mb-6">
        <p className="motr-label text-muted">This week · {me.week}</p>
        <h1 className="font-display mt-1 text-3xl uppercase tracking-wide">{me.name}</h1>
      </header>

      {me.tracks.length > 0 && (
        <div className="mb-8 grid gap-4 md:grid-cols-2">
          <BattleSection me={me} />
          <DiscoverySection me={me} />
        </div>
      )}

      <h2 className="font-display mb-3 text-xl uppercase tracking-wide">Your songs</h2>
      {me.tracks.length === 0 ? (
        <p className="border-edge bg-surface text-muted rounded-xl border p-4 text-sm leading-relaxed">
          Nothing in the feed yet. Once a track is in, it shows up here.
        </p>
      ) : (
        // Two across on a laptop, so a wide screen is not one long column.
        <ul className="space-y-3 md:grid md:grid-cols-2 md:items-start md:gap-3 md:space-y-0">
          {me.tracks.map((t, i) => (
            <TrackCard key={`${i}-${t.id}`} track={t} />
          ))}
        </ul>
      )}

      <SubmitMore email={me.email} />

      <div className="border-edge bg-surface mt-6 space-y-2.5 rounded-xl border border-dashed p-4">
        <p className="text-muted text-xs leading-relaxed">
          A verdict reached after the full 30 seconds counts double, so one patient listener is
          worth two who skip.
        </p>
        <p className="text-muted text-xs leading-relaxed">
          There are two charts, each with its own weekly winner and write-up: Top Artists, and
          AI Artists for songs with AI vocals, so neither kind is ranked against the other. You
          are on one of them each week: your two best songs of each kind are added up, and you
          appear on whichever chart that total is higher. Send as many songs as you like: every
          one stays in the feed, and each is another chance to be one of your best two.
        </p>
      </div>

      <div className="mt-6 flex justify-center">
        <button
          onClick={async () => {
            await fetch("/api/artist/signout", { method: "POST" });
            window.location.href = "/artist";
          }}
          className="text-muted hover:text-ink text-xs underline underline-offset-4 transition"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

/**
 * A label or PR company's page: a list of its artists, and each artist's
 * songs and battles on a screen of its own once the name is tapped.
 */
function CompanyPage({ me }: { me: Me }) {
  const [q, setQ] = useState("");
  const [artist, setArtist] = useState<string | null>(null);

  const groups = new Map<string, Track[]>();
  for (const t of me.tracks) groups.set(t.artist, [...(groups.get(t.artist) ?? []), t]);

  if (artist && groups.has(artist)) {
    const songs = groups.get(artist)!;
    const battles = me.battles.filter((b) => b.artist === artist);
    return (
      <div className="mx-auto w-full max-w-md py-2 md:max-w-2xl">
        <button
          onClick={() => {
            setArtist(null);
            window.scrollTo({ top: 0 });
          }}
          className="text-muted hover:text-gold mb-4 text-sm font-semibold transition"
        >
          ← All artists
        </button>
        <p className="motr-label text-muted">This week · {me.week}</p>
        <h1 className="font-display mt-1 text-3xl uppercase tracking-wide">{artist}</h1>

        <div className="mt-6">
          <BattleSection me={{ ...me, battles, tracks: songs }} roster />
        </div>

        <h2 className="font-display mb-3 mt-8 text-xl uppercase tracking-wide">
          {songs.length === 1 ? "Song" : `Songs (${songs.length})`}
        </h2>
        <ul className="space-y-3">
          {songs.map((t, i) => (
            <TrackCard key={`${i}-${t.id}`} track={t} />
          ))}
        </ul>
      </div>
    );
  }

  const needle = q.trim().toLowerCase();
  const names = [...groups.keys()]
    .sort((x, y) => x.localeCompare(y))
    .filter((n) => !needle || n.toLowerCase().includes(needle));

  return (
    <div className="mx-auto w-full max-w-md py-2 md:max-w-2xl">
      <header className="mb-5">
        <p className="motr-label text-muted">This week · {me.week}</p>
        <h1 className="font-display mt-1 text-3xl uppercase tracking-wide">Your artists</h1>
        <p className="text-muted mt-1 text-sm">
          {groups.size} {groups.size === 1 ? "artist" : "artists"} on MOTR. Tap a name to see their songs and battles.
        </p>
      </header>

      {groups.size > 8 && (
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search your artists"
          className="border-edge bg-surface text-ink placeholder:text-muted mb-3 w-full rounded-full border px-4 py-2.5 text-sm"
        />
      )}

      {groups.size === 0 ? (
        <p className="border-edge bg-surface text-muted rounded-xl border p-4 text-sm">
          None of your artists are in the feed right now.
        </p>
      ) : names.length === 0 ? (
        <p className="text-muted text-sm">No artist matches that.</p>
      ) : (
        <ul className="border-edge bg-surface divide-edge divide-y overflow-hidden rounded-xl border">
          {names.map((n) => (
            <li key={n}>
              <button
                onClick={() => {
                  setArtist(n);
                  window.scrollTo({ top: 0 });
                }}
                className="hover:bg-surface-2 flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition"
              >
                <span className="truncate font-semibold">{n}</span>
                <span className="text-muted shrink-0 text-sm">→</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-8 flex justify-center">
        <button
          onClick={async () => {
            await fetch("/api/artist/signout", { method: "POST" });
            window.location.href = "/artist";
          }}
          className="text-muted hover:text-ink text-xs underline underline-offset-4 transition"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

function TrackCard({ track }: { track: Track }) {
  const [copied, setCopied] = useState<"caption" | "link" | null>(null);
  const flash = (what: "caption" | "link") => {
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };
  // Asking for a change to the song's details. It goes to the admin and
  // nothing changes until they approve it.
  const [editing, setEditing] = useState(false);
  const [genre, setGenre] = useState(track.genre ?? "");
  const [ai, setAi] = useState<"" | "yes" | "no">(
    track.aiGenerated === null ? "" : track.aiGenerated ? "yes" : "no"
  );
  const [pending, setPending] = useState(track.pending);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setProblem(null);
    const res = await fetch("/api/artist/track-change", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        trackId: track.id,
        genre: genre || undefined,
        aiGenerated: ai === "" ? undefined : ai === "yes",
      }),
    }).catch(() => null);
    setSaving(false);
    const d = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      setProblem(d.error ?? "Couldn't send that. Try again.");
      return;
    }
    setPending(d.request);
    setEditing(false);
  }
  const shareUrl = `https://app.musicontherox.com/?track=${track.id}`;
  const caption = `My track "${track.title}" is on MOTR. Give it 30 seconds and swipe right if you like it: ${shareUrl}`;

  return (
    <li className="border-edge bg-surface rounded-2xl border p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">
          {track.title}
          {track.ai && (
            <span className="text-muted border-edge ml-2 rounded-full border px-1.5 py-px align-middle text-[0.6rem] font-semibold">
              AI
            </span>
          )}
        </span>
        <span className="border-edge text-muted shrink-0 rounded-full border px-2 py-0.5 text-[0.68rem]">
          {track.outOfSeason ? "Back next season" : track.status === "DISCOVERY" ? "In rotation" : track.status.toLowerCase()}
        </span>
      </div>

      <p className="text-muted mt-1 text-xs">
        {track.genre ?? "No genre"} ·{" "}
        {track.aiGenerated === null ? "AI vocals not answered" : track.aiGenerated ? "AI vocals" : "No AI vocals"}
        {!editing && (
          <>
            {" · "}
            <button
              onClick={() => setEditing(true)}
              className="text-gold underline underline-offset-2"
            >
              Edit details
            </button>
          </>
        )}
      </p>

      {pending && !editing && (
        <p className="border-gold/40 bg-gold/5 mt-2 rounded-lg border px-3 py-2 text-xs">
          Sent for review:
          {pending.genre ? ` genre to ${pending.genre}` : ""}
          {pending.genre && pending.aiGenerated !== null ? "," : ""}
          {pending.aiGenerated !== null ? ` AI vocals to ${pending.aiGenerated ? "yes" : "no"}` : ""}. It
          updates once approved.
        </p>
      )}

      {editing && (
        <div className="border-edge bg-surface-2 mt-2 space-y-2 rounded-xl border p-3">
          <label className="block text-xs">
            <span className="text-muted mb-1 block">Genre</span>
            <select
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="border-edge bg-bg text-ink w-full rounded-lg border px-2 py-2 text-sm outline-none focus:border-gold"
            >
              {!track.genre && <option value="">Choose a genre</option>}
              {GENRES.filter((g) => genresNow().includes(g) || g === track.genre).map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs">
            <span className="text-muted mb-1 block">Are the vocals AI-generated?</span>
            <select
              value={ai}
              onChange={(e) => setAi(e.target.value as "" | "yes" | "no")}
              className="border-edge bg-bg text-ink w-full rounded-lg border px-2 py-2 text-sm outline-none focus:border-gold"
            >
              {track.aiGenerated === null && <option value="">Choose one</option>}
              <option value="no">No AI vocals</option>
              <option value="yes">Yes, AI vocals</option>
            </select>
          </label>
          <p className="text-muted text-xs leading-relaxed">
            Changes are checked by MOTR before they show. Your song stays as it is until then.
          </p>
          {problem && <p className="text-nope text-xs">{problem}</p>}
          <div className="flex gap-2">
            <button
              onClick={() => void save()}
              disabled={saving}
              className="bg-gold text-bg flex-1 rounded-full py-2 text-xs font-bold disabled:opacity-40"
            >
              {saving ? "Sending..." : "Submit for review"}
            </button>
            <button
              onClick={() => {
                setEditing(false);
                setProblem(null);
              }}
              className="border-edge text-muted hover:text-ink flex-1 rounded-full border py-2 text-xs font-semibold transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {track.counting && (
        <p className="mt-2">
          <span className="bg-gold/15 text-gold rounded-full px-2.5 py-1 text-[0.68rem] font-semibold">
            Counting toward {track.ai ? "AI Artists" : "Top Artists"} this week
          </span>
        </p>
      )}

      <div className="border-edge mt-4 flex gap-3 border-t pt-4">
        {/* The card itself, so there is no guessing what gets posted. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/share-card/${track.id}`}
          alt={`Share card for ${track.title}`}
          className="border-edge h-[96px] w-[54px] shrink-0 rounded-md border object-cover"
        />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 self-center">
          <a
            href={`/api/share-card/${track.id}`}
            // Opened, not downloaded: see the submit page.
            target="_blank"
            rel="noreferrer"
            className="bg-gold text-bg rounded-full px-3 py-2 text-center text-xs font-bold"
          >
            Story card
          </a>
          <a
            href={`/api/share-card/${track.id}?shape=post`}
            target="_blank"
            rel="noreferrer"
            className="border-edge hover:border-gold rounded-full border px-3 py-2 text-center text-xs font-semibold transition"
          >
            Post card
          </a>
          <button
            onClick={() =>
              navigator.clipboard?.writeText(caption).then(
                () => flash("caption"),
                () => {}
              )
            }
            className="border-edge hover:border-gold rounded-full border px-3 py-2 text-xs font-semibold transition"
          >
            {copied === "caption" ? "Copied" : "Copy caption"}
          </button>
          <button
            onClick={() =>
              navigator.clipboard?.writeText(shareUrl).then(
                () => flash("link"),
                () => {}
              )
            }
            className="border-edge hover:border-gold rounded-full border px-3 py-2 text-xs font-semibold transition"
          >
            {copied === "link" ? "Copied" : "Copy link"}
          </button>
        </div>
      </div>
    </li>
  );
}

/**
 * More songs without leaving the page: the same form as the submit page,
 * up to five at a time with the same questions, under the address they are
 * signed in with. Closed until asked for, so the stats stay the first thing
 * on the page.
 */
function SubmitMore({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="border-edge bg-surface mt-6 rounded-2xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-display text-lg uppercase tracking-wide">Submit more music</p>
          <p className="text-muted text-xs">Up to five songs at a time, free.</p>
        </div>
        <button
          onClick={() => setOpen((o) => !o)}
          className={`shrink-0 rounded-full px-4 py-2 text-xs font-bold transition ${
            open ? "border-edge text-muted hover:text-ink border" : "bg-gold text-bg"
          }`}
        >
          {open ? "Close" : "Add songs"}
        </button>
      </div>
      {open && (
        <div className="border-edge mt-4 border-t pt-4">
          <SubmitSongs embedded fixedEmail={email} />
        </div>
      )}
    </section>
  );
}

/** A boxed section with a heading, shared by Battles and Discovery. */
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-edge bg-surface rounded-2xl border p-5">
      <h2 className="font-display text-xl uppercase tracking-wide">{title}</h2>
      {children}
    </section>
  );
}

/** A big figure with a label under it. */
function Figure({ value, label, gold }: { value: string; label: string; gold?: boolean }) {
  return (
    <div className="border-edge bg-bg rounded-xl border p-3 text-center">
      <p className={`font-display text-3xl tabular-nums ${gold ? "text-gold" : "text-ink"}`}>{value}</p>
      <p className="text-muted mt-1 text-[0.7rem] leading-snug">{label}</p>
    </div>
  );
}

/**
 * This week's battle, as their share of the vote, and their wins.
 * The opponent's share is shown because a battle means nothing without it.
 */
function BattleSection({ me, roster = false }: { me: Me; roster?: boolean }) {
  // A roster can be in dozens of battles at once; the rest are a tap away.
  const [all, setAll] = useState(false);
  const shown = all ? me.battles : me.battles.slice(0, 3);
  return (
    <Panel title={me.battles.length > 1 ? `Battles (${me.battles.length})` : "Battles"}>
      {me.battles.length === 0 ? (
        <p className="text-muted mt-3 text-sm leading-relaxed">
          Not in a battle this week. You&apos;ll be paired as soon as another artist in your genre
          joins.
        </p>
      ) : (
        shown.map((b, i) => {
          const total = b.votesMine + b.votesTheirs;
          const mine = total > 0 ? Math.round((b.votesMine / total) * 100) : null;
          return (
            <div key={`${i}-${b.url}`} className="mt-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {b.boost && (
                    <p className="text-gold text-[0.62rem] font-bold uppercase tracking-widest">
                      Boost battle
                    </p>
                  )}
                  <p className="truncate font-semibold">{b.title}</p>
                  {me.company && b.artist && <p className="text-muted truncate text-xs">{b.artist}</p>}
                  <p className="text-muted text-xs">
                    {b.result === "won"
                      ? "You won this one."
                      : b.result
                        ? "Decided early this week."
                        : `Voting closes ${b.closes} at midnight Central`}
                  </p>
                </div>
                <a
                  href={b.url}
                  className="bg-gold text-bg shrink-0 rounded-full px-4 py-2 text-xs font-bold"
                >
                  Open battle
                </a>
              </div>

              {mine === null ? (
                <p className="text-muted mt-4 text-sm">
                  No votes yet. Send your battle link to your fans to get it going.
                </p>
              ) : (
                <div className="mt-4">
                  <div className="flex items-baseline justify-between text-sm">
                    <span>
                      <span className="text-gold font-display text-3xl tabular-nums">{mine}%</span>{" "}
                      <span className="text-muted text-xs">your song</span>
                    </span>
                    <span className="text-muted text-xs tabular-nums">
                      {100 - mine}% other song
                    </span>
                  </div>
                  <div className="bg-edge mt-2 h-2.5 overflow-hidden rounded-full">
                    <div className="bg-gold h-full rounded-full" style={{ width: `${mine}%` }} />
                  </div>
                  <p className="text-muted mt-2 text-xs">
                    {mine > 50 ? "You're ahead." : mine === 50 ? "Dead even." : "You're behind."}{" "}
                    Share of the vote {b.result ? "in the end" : "so far"}.
                  </p>
                </div>
              )}
            </div>
          );
        })
      )}

      {me.battles.length > 3 && (
        <button
          onClick={() => setAll((a) => !a)}
          className="border-edge hover:border-gold hover:text-gold mt-4 w-full rounded-full border py-2 text-sm font-semibold transition"
        >
          {all ? "Show fewer" : `Show all ${me.battles.length} battles`}
        </button>
      )}

      {/* All-time wins are counted for the whole account, so not shown per artist. */}
      {!roster && (
        <div className="border-edge mt-5 flex items-center justify-between border-t pt-4 text-sm">
          <span className="text-muted">Battle Wins, all time</span>
          <span className="text-ink font-display text-2xl tabular-nums">{me.battleWins}</span>
        </div>
      )}

      <BoostCard me={me} />
    </Panel>
  );
}

/**
 * Battle Boost: an extra battle for a song they pick, for $5. The song is
 * chosen here, before checkout, so every payment is tied to a song.
 */
function BoostCard({ me }: { me: Me }) {
  const songs = me.tracks.filter((t) => t.status === "DISCOVERY" && t.genre && t.boostable);
  const [trackId, setTrackId] = useState(songs[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [justBought] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("boost")
  );

  if (!me.boost.open || songs.length === 0) return null;

  async function buy() {
    if (!trackId || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/artist/boost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trackId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.url) throw new Error(d.error ?? "Couldn't start checkout");
      window.location.href = d.url;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Couldn't start checkout");
      setBusy(false);
    }
  }

  return (
    <div className="border-gold/40 bg-gold/5 mt-5 rounded-xl border p-4">
      <p className="font-display text-gold text-lg uppercase tracking-wide">Battle Boost</p>
      <p className="text-muted mt-1 text-sm leading-relaxed">
        Want another battle this week? Put a song into an extra battle for $5. It&apos;s matched
        with another artist, in any genre, and moved toward the front for listeners. It&apos;s still a blind
        vote, so a win isn&apos;t guaranteed.
      </p>
      <p className="text-muted mt-2 text-xs">
        {me.boost.thisWeek
          ? "Bought now, it's matched right away."
          : "Bought Thursday to Saturday, it starts Sunday."}
      </p>

      {justBought && (
        <p className="text-gold mt-3 text-sm font-semibold">
          Boost bought. Your boost battle shows up here once it&apos;s matched.
        </p>
      )}

      {me.boost.pending.map((p, i) => (
        <p key={`${i}-${p.id}`} className="text-ink mt-2 text-sm">
          Boost bought: <span className="font-semibold">{p.title}</span>. Its battle starts Sunday.
        </p>
      ))}

      <div className="mt-3 flex gap-2">
        {songs.length > 1 && (
          <select
            value={trackId}
            onChange={(e) => setTrackId(e.target.value)}
            aria-label="Song to boost"
            className="border-edge bg-bg text-ink min-w-0 flex-1 rounded-full border px-3 py-2 text-sm"
          >
            {songs.map((t, i) => (
              <option key={`${i}-${t.id}`} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        )}
        <button
          onClick={() => void buy()}
          disabled={busy || !trackId}
          className="bg-gold text-bg shrink-0 rounded-full px-4 py-2 text-sm font-bold disabled:opacity-60"
        >
          {busy ? "Opening checkout..." : songs.length === 1 ? `Boost ${songs[0].title} for $5` : "Boost for $5"}
        </button>
      </div>
      {problem && <p className="text-nope mt-2 text-xs">{problem}</p>}
      <p className="text-ink mt-3 text-xs font-semibold">
        All sales are final. Battle Boosts are non-refundable.
      </p>
      <a href="/faq#battle-boost" className="text-muted hover:text-ink mt-3 inline-block text-xs underline underline-offset-4">
        How Battle Boost works
      </a>
    </div>
  );
}

/** Where they stand in Discovery this week, in percentages. */
function DiscoverySection({ me }: { me: Me }) {
  const chartName = me.chart === "ai" ? "AI Artists" : "Top Artists";
  return (
    <Panel title="Discovery">
      {me.percentile === null ? (
        <p className="text-muted mt-3 text-sm leading-relaxed">
          Not ranked yet this week. Your standing shows here once listeners hear your songs.
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Figure value={`Top ${me.percentile}%`} label={`of ${chartName} this week`} gold />
            <Figure
              value={me.saveRate === null ? "—" : `${me.saveRate}%`}
              label="of listens on your songs ended in a save"
            />
          </div>
          <p className="mt-4 text-sm leading-relaxed">
            {me.chartPlace ? (
              <>
                You&apos;re <span className="text-gold font-bold">#{me.chartPlace}</span> on{" "}
                {chartName} this week.
              </>
            ) : (
              <>Not in the {chartName} top ten yet. Your two best songs this week are what count.</>
            )}
          </p>
        </>
      )}

      {/* A listener backing them. Never who bought it or how long is left. */}
      {me.spotlight.total > 0 && (
        <div className="border-edge mt-4 border-t pt-4 text-sm">
          {me.spotlight.live ? (
            <p>
              <span className="text-gold font-semibold">You&apos;re in the Spotlight right now.</span>{" "}
              A listener put you there.{" "}
              <a href="/spotlight" className="text-gold underline underline-offset-2">
                See it
              </a>
            </p>
          ) : me.spotlight.queued ? (
            <p>
              <span className="text-gold font-semibold">A listener has put you in the Spotlight.</span>{" "}
              It starts as soon as a place opens up.
            </p>
          ) : (
            <p className="text-muted">
              Listeners have put you in the Spotlight {me.spotlight.total}{" "}
              {me.spotlight.total === 1 ? "time" : "times"}.
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}
