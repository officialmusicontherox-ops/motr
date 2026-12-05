"use client";

import PageNav from "@/components/PageNav";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import { Disc } from "@/components/icons";
import { GENRES } from "@/lib/genres";
import { isEmailAddress } from "@/lib/emailAddress";

/** Songs per submission. Past this they start a fresh batch. */
const MAX_SONGS = 5;

type SongRow = { url: string; genre: string; ai: boolean | null };
type Accepted = { id: string; title: string; artistName: string };
type Rejected = { url: string; reason: string };

/**
 * The page frame, only when the form is the page itself. Defined out here,
 * not inside the form, so it is the same component on every render: one
 * made inside would be rebuilt on each keystroke and the field being typed
 * in would lose focus.
 */
function Frame({
  embedded,
  className,
  children,
}: {
  embedded: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  if (embedded) return <div>{children}</div>;
  return (
    <main className={className}>
      <PageNav />
      {children}
    </main>
  );
}

/**
 * The song submission form: up to five songs at a time, each with its link,
 * genre and the AI-vocals question.
 *
 * Used as its own page at /artists, and inside the artist page, where the
 * artist is already signed in: there `fixedEmail` fills in their registered
 * address so it is not asked, and `embedded` drops the page header and
 * frame. One form for both, so the two can never ask different questions.
 */
export default function SubmitSongs({
  embedded = false,
  fixedEmail,
  onSubmitted,
}: {
  embedded?: boolean;
  fixedEmail?: string;
  onSubmitted?: () => void;
} = {}) {
  const [artistEmail, setArtistEmail] = useState(fixedEmail ?? "");
  // Typed twice, because a mistyped address is an artist nobody can reach:
  // results, battle links and the weekly recap all go to it. Compared without
  // regard to capitals or stray spaces, which the address itself ignores.
  const [confirmEmail, setConfirmEmail] = useState(fixedEmail ?? "");
  // The email is asked once and every song in the batch goes under it. Making
  // an artist retype it per track was the whole reason anyone submitted one
  // song at a time.
  const [songs, setSongs] = useState<SongRow[]>([{ url: "", genre: "", ai: null }]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Phones that can hand an image straight to Instagram or TikTok through the
  // share sheet. Only read once a submission is done, never on the first
  // render, so the server's answer never shows.
  const [canShareFiles] = useState(() => {
    if (typeof navigator === "undefined" || typeof File === "undefined" || !navigator.canShare) return false;
    try {
      return navigator.canShare({ files: [new File([""], "x.png", { type: "image/png" })] });
    } catch {
      return false;
    }
  });

  /** Opens the phone's share sheet with the story graphic already attached. */
  /**
   * Each story graphic, fetched in the background the moment the success
   * screen appears, so "Share to your story" can hand it to the share sheet
   * inside the tap itself.
   *
   * An iPhone only opens the share sheet straight from a tap. This used to
   * fetch the graphic first and share it after, by which time the tap had
   * expired: the share was refused, the fallback new tab was blocked for the
   * same reason, and the button looked dead. Artists tapped it over and over.
   */
  const ready = useRef(new Map<string, File>());
  const [shareProblem, setShareProblem] = useState<string | null>(null);

  function prepareCards(tracks: { id: string; title: string }[]) {
    for (const t of tracks) {
      fetch(`/api/share-card/${t.id}`)
        .then((res) => (res.ok ? res.blob() : Promise.reject()))
        .then((blob) => {
          const name = `${t.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "motr"}-story.png`;
          ready.current.set(t.id, new File([blob], name, { type: blob.type || "image/png" }));
        })
        .catch(() => {});
    }
  }

  function shareStory(trackId: string) {
    setShareProblem(null);
    const file = ready.current.get(trackId);
    // Not loaded yet (a very slow connection): open the graphic instead,
    // still inside the tap, so it can be held down and saved.
    if (!file) {
      window.open(`/api/share-card/${trackId}`, "_blank", "noopener");
      return;
    }
    navigator.share({ files: [file] }).catch((e) => {
      // Closing the share sheet is not a failure.
      if (!(e instanceof DOMException && e.name === "AbortError")) setShareProblem(trackId);
    });
  }
  const [done, setDone] = useState<{ accepted: Accepted[]; rejected: Rejected[] } | null>(null);

  const filled = songs.filter((s) => s.url.trim() && s.genre && s.ai !== null);
  const emailOk = isEmailAddress(artistEmail);
  const emailsMatch = artistEmail.trim().toLowerCase() === confirmEmail.trim().toLowerCase();
  const canSubmit = filled.length > 0 && emailOk && emailsMatch && !pending;

  function setSong(i: number, patch: Partial<SongRow>) {
    setSongs((prev) => prev.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);

    const accepted: Accepted[] = [];
    const rejected: Rejected[] = [];

    // One request per song rather than one big one: each lookup hits Spotify
    // and Apple and takes a few seconds, and five of those in a single
    // request would sit too close to the serverless timeout. Sequential, so
    // a batch can't race itself creating the same artist twice.
    for (let i = 0; i < filled.length; i++) {
      setProgress({ at: i + 1, of: filled.length });
      const song = filled[i];
      try {
        const res = await fetch("/api/tracks/ingest", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            // The server reads which service the link is from. The field
            // keeps its old name; it carries either kind of link.
            source: "SPOTIFY",
            spotifyUrl: song.url.trim(),
            artistEmail,
            genre: song.genre,
            aiGenerated: song.ai,
            // Held back so the whole batch is confirmed in one email.
            deferEmail: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          rejected.push({ url: song.url.trim(), reason: data.error ?? "Couldn't add that one." });
        } else if (data.alreadyExisted) {
          rejected.push({ url: song.url.trim(), reason: "That track is already in the feed." });
        } else {
          accepted.push({
            id: data.track.id,
            title: data.track.title,
            artistName: data.track.artistName,
          });
        }
      } catch {
        rejected.push({ url: song.url.trim(), reason: "Network problem. Try that one again." });
      }
    }

    // Only now does anyone get told, and only once.
    if (accepted.length > 0) {
      await fetch("/api/tracks/submission-summary", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ artistEmail, trackIds: accepted.map((a) => a.id) }),
      }).catch(() => {});
    }

    setPending(false);
    setProgress(null);

    if (accepted.length === 0) {
      setError(rejected[0]?.reason ?? "Could not submit that track");
      return;
    }
    setDone({ accepted, rejected });
    if (canShareFiles) prepareCards(accepted);
    onSubmitted?.();
  }


  if (done) {
    const many = done.accepted.length > 1;
    return (
      <Frame embedded={embedded} className="bg-bg min-h-screen">
        <div
          className={`mx-auto flex max-w-lg flex-col items-center gap-4 text-center ${
            embedded ? "py-4" : "px-6 py-12"
          }`}
        >
          <Disc className="text-gold h-12 w-12" />
          <h1 className="font-display text-3xl uppercase tracking-wide">
            {many ? "You're in the feed" : "You're in the feed"}
          </h1>
          <p className="text-muted max-w-sm text-sm leading-relaxed">
            {many
              ? `All ${done.accepted.length} are live for fans to swipe on.`
              : `${done.accepted[0].title} by ${done.accepted[0].artistName} is live for fans to swipe on.`}
          </p>

          {/* Anything that didn't make it, named — so they can fix just that
              one rather than wondering which of five failed. */}
          {done.rejected.length > 0 && (
            <div className="border-nope/40 bg-nope/5 w-full rounded-2xl border p-4 text-left">
              <p className="text-nope text-sm font-semibold">
                {done.rejected.length} didn&apos;t go through
              </p>
              <ul className="mt-2 space-y-2">
                {done.rejected.map((r) => (
                  <li key={r.url} className="text-xs leading-relaxed">
                    <span className="text-muted block break-all">{r.url}</span>
                    <span className="text-muted/90">{r.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* The share ask goes here rather than in an email: this is the
              moment they've just finished and are most likely to act, and it
              doesn't depend on an email being opened. */}
          <div className="border-gold/40 bg-surface mt-2 w-full rounded-2xl border p-5 text-left">
            <p className="font-display text-gold text-lg uppercase tracking-wide">
              Now bring your people
            </p>
            <p className="text-muted mt-2 text-sm leading-relaxed">
              Your own fans are the listeners most likely to swipe right, and saves are what move
              the charts.{" "}
              {many ? "Each link opens on that track" : "This link opens on your track"} rather
              than a random one, so everyone you send lands straight on it. The graphic has a code
              on it people can scan, so it works on a story where a link does not.
            </p>

            {done.accepted.map((t) => {
              const shareUrl = `https://app.musicontherox.com/?track=${t.id}`;
              // Asking for the full listen isn't a nicety: a verdict reached
              // after the whole clip counts double, so one patient fan is
              // worth two who skip.
              const shareText = `My track "${t.title}" is on MOTR. Give it the full 30 seconds, then swipe right if you like it. Full listens count double: ${shareUrl}`;
              return (
                <div key={t.id} className="border-edge bg-bg mt-3 rounded-xl border p-3">
                  <p className="text-sm font-semibold text-ink">{t.title}</p>
                  <p className="text-gold mt-1 break-all text-xs">{shareUrl}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {/* First: this is the moment they are most likely to post.
                        On a phone it opens the share sheet with the graphic
                        already in it, so Instagram or TikTok is one tap away. */}
                    {canShareFiles && (
                      <button
                        onClick={() => shareStory(t.id)}
                        className="bg-gold text-bg rounded-full px-4 py-2 text-xs font-bold"
                      >
                        Share to your story
                      </button>
                    )}
                    <a
                      href={`/api/share-card/${t.id}`}
                      // Opened, not downloaded: a download sends an iPhone
                      // into the Files app with no way back. Open, it can be
                      // held down and saved to Photos like any picture.
                      target="_blank"
                      rel="noreferrer"
                      className={
                        canShareFiles
                          ? "border-edge hover:border-gold rounded-full border px-4 py-2 text-xs font-semibold transition"
                          : "bg-gold text-bg rounded-full px-4 py-2 text-xs font-bold"
                      }
                    >
                      {canShareFiles ? "Save graphic" : "Open story graphic"}
                    </a>
                    <button
                      onClick={() =>
                        navigator.clipboard?.writeText(shareText).then(
                          () => setCopied(t.id),
                          () => setCopied(null)
                        )
                      }
                      className="border-edge hover:border-gold rounded-full border px-4 py-2 text-xs font-semibold transition"
                    >
                      {copied === t.id ? "Copied" : "Copy post"}
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="border-edge hover:border-gold rounded-full border px-4 py-2 text-xs font-semibold transition"
                    >
                      WhatsApp
                    </a>
                    <a
                      href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="border-edge hover:border-gold rounded-full border px-4 py-2 text-xs font-semibold transition"
                    >
                      X
                    </a>
                  </div>
                  {shareProblem === t.id && (
                    <p className="text-muted mt-2 text-xs leading-relaxed">
                      Sharing didn&apos;t open on this phone. Tap{" "}
                      <span className="text-ink font-semibold">Save graphic</span>, hold the picture
                      down to save it, then post it from your photos.
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {!embedded && (
          <p className="text-muted max-w-sm text-xs leading-relaxed">
            Your page at{" "}
            <a href="/artist" className="text-gold underline underline-offset-4">
              app.musicontherox.com/artist
            </a>{" "}
            shows where you stand on the charts, your battle for the week, and a story graphic for
            every song.
          </p>
          )}

          <p className="text-muted max-w-sm text-xs leading-relaxed">
            We&apos;ve emailed {artistEmail} your story graphic, {many ? "these links" : "this link"}{" "}
            and a button that signs you straight into your artist page.
          </p>

          <div className="mt-1 flex flex-wrap justify-center gap-3">
            <button
              onClick={() => {
                setDone(null);
                setSongs([{ url: "", genre: "", ai: null }]);
                setCopied(null);
                setError(null);
              }}
              className="border-edge hover:border-gold rounded-full border px-6 py-3 text-sm font-semibold transition"
            >
              Submit {MAX_SONGS} more
            </button>
            <Link
              href="/"
              className="bg-gold text-bg rounded-full px-6 py-3 text-sm font-bold uppercase tracking-wide"
            >
              Go swipe
            </Link>
          </div>
        </div>
      </Frame>
    );
  }

  return (
    <Frame embedded={embedded} className="bg-bg min-h-screen pb-20">
      {!embedded && (
      <header className="border-edge border-b px-6 py-8 text-center">
        <Link href="/" aria-label="MOTR home" className="inline-block">
          <Image
            src="/motr-logo.png"
            alt="MOTR"
            width={1000}
            height={550}
            className="mx-auto h-16 w-auto"
          />
        </Link>
        <h1 className="font-display mt-6 text-4xl uppercase tracking-wide">Submit your song</h1>
        <p className="text-muted mx-auto mt-2 max-w-md text-sm leading-relaxed">
          Free to submit, and free to stay in the feed. Paste your Spotify or Apple
          Music link and listeners start hearing it.
        </p>
      </header>
      )}

      <form
        onSubmit={submit}
        className={`mx-auto flex max-w-lg flex-col gap-5 ${embedded ? "mt-2" : "mt-8 px-6"}`}
      >
        {/* Already signed in: their registered address, filled in and fixed,
            so every song lands on the account they are looking at. */}
        {fixedEmail ? (
          <p className="text-muted text-xs">
            Submitting as <span className="text-ink font-semibold">{fixedEmail}</span>
          </p>
        ) : (
        /* Asked once, at the top, and it covers every song below it. */
        <label className="block">
          <span className="motr-label block">Your email</span>
          <span className="text-muted mb-2 mt-1 block text-xs">
            Asked once. Every song you add below goes under this address.
          </span>
          {/* Artists come back months later and type a different address,
              which starts them a second, empty account that none of their
              earlier songs belong to. Said at the field rather than in the
              confirmation, which is too late to act on. */}
          <span className="text-muted mb-2 block text-xs">
            Submitted before? Use the same address, or{" "}
            <a href="/contact" className="text-gold underline underline-offset-2">
              contact us
            </a>{" "}
            to change it. It has to be an address that works: everything about your music goes
            there, and if we cannot reach you we may take your tracks out of the feed until you
            give us one that does.
          </span>
          <input
            type="email"
            value={artistEmail}
            onChange={(e) => setArtistEmail(e.target.value)}
            required
            placeholder="you@example.com"
            className={`bg-surface w-full rounded-xl border px-4 py-3 outline-none transition placeholder:text-neutral-600 ${
              artistEmail.trim() && !emailOk
                ? "border-nope focus:border-nope"
                : "border-edge focus:border-gold"
            }`}
          />
          {/* A browser accepts "jay@thehumblebrag" as a valid email, because
              the HTML rule does not require a dot. One artist submitted
              exactly that and could not be reached at all. Said while they
              are typing rather than after they press the button. */}
          {artistEmail.trim() && !emailOk && (
            <span className="text-nope mt-1 block text-xs">
              That address isn&apos;t complete. It needs an ending like .com or .co.uk after the
              domain, or we can&apos;t reach you.
            </span>
          )}
        </label>
        )}

        {!fixedEmail && (
        <label className="-mt-2 block">
          <span className="motr-label block">Confirm your email</span>
          <input
            type="email"
            value={confirmEmail}
            onChange={(e) => setConfirmEmail(e.target.value)}
            required
            autoComplete="off"
            placeholder="Type it again"
            className={`bg-surface mt-2 w-full rounded-xl border px-4 py-3 outline-none transition placeholder:text-neutral-600 ${
              confirmEmail.trim() && !emailsMatch
                ? "border-nope focus:border-nope"
                : "border-edge focus:border-gold"
            }`}
          />
          {confirmEmail.trim() && !emailsMatch && (
            <span className="text-nope mt-1 block text-xs">
              The two addresses don&apos;t match. Check both for a typo.
            </span>
          )}
        </label>
        )}

        {/* Stated as a requirement rather than an explanation, and given its
            own box. It was a grey footnote under the email field, and an
            increasing number of artists were submitting Spotify-only releases
            and only learning the rule from the refusal. */}
        <div className="border-gold/40 bg-gold/5 -mb-1 rounded-xl border px-4 py-3">
          <p className="text-sm leading-relaxed">
            <strong className="text-gold">Paste a Spotify or Apple Music song link.</strong>{" "}
            <span className="text-muted">
              If you use a Spotify link, the song also has to be on Apple Music, because that is
              where the 30-second clip we play comes from. A release that is only on Spotify has
              nothing for us to play, and we won&apos;t substitute someone else&apos;s recording to
              fill the gap.
            </span>
          </p>
          <p className="text-muted mt-2 text-xs leading-relaxed">
            It also has to be <strong className="text-ink">already released</strong>, and the link
            has to be to one song, not an album.
          </p>
          <p className="text-muted mt-1 text-xs leading-relaxed">
            <strong className="text-ink">Spotify:</strong> Share, then Copy Song Link.{" "}
            <strong className="text-ink">Apple Music:</strong> tap the three dots next to the song,
            then Share Song, then Copy Link.
          </p>
        </div>

        {songs.map((song, i) => (
          <div key={i} className="border-edge bg-surface/40 rounded-2xl border p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="motr-label">
                {songs.length > 1 ? `Song ${i + 1}` : "Spotify or Apple Music song link"}
              </span>
              {songs.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSongs(songs.filter((_, n) => n !== i))}
                  className="text-muted hover:text-nope text-xs underline underline-offset-2"
                >
                  Remove
                </button>
              )}
            </div>

            <input
              value={song.url}
              onChange={(e) => setSong(i, { url: e.target.value })}
              placeholder="Spotify or Apple Music song link"
              className="border-edge bg-bg focus:border-gold w-full rounded-xl border px-4 py-3 outline-none transition placeholder:text-neutral-600"
            />

            <span className="text-muted mb-2 mt-3 block text-xs">
              Genre. Decides which listeners it goes out to.
            </span>
            <div className="flex flex-wrap gap-2">
              {GENRES.map((g) => (
                <button
                  type="button"
                  key={g}
                  aria-pressed={song.genre === g}
                  onClick={() => setSong(i, { genre: song.genre === g ? "" : g })}
                  className={`rounded-full border px-3 py-1.5 text-sm transition ${
                    song.genre === g
                      ? "border-gold bg-gold text-bg font-semibold"
                      : "border-edge text-muted hover:border-gold/50 hover:text-ink"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            {/* Asked about the voice specifically, not about AI in general.
                "Was AI used?" was too wide to answer honestly: artists who
                used AI mastering, stem separation or an AI-assisted plugin
                read it as a yes they did not mean, and artists with a wholly
                synthetic singer justified a no on the grounds that they
                wrote and produced it themselves. The voice is the thing
                listeners filter on, and it is a question with one answer.

                Asked outright, because nothing else can answer it. Spotify's
                own AI credits are declared by the artist through their
                distributor, and neither Spotify's nor Apple's API exposes a
                flag anyone could read. No default is pre-selected: an
                unanswered question must not pass as a quiet "no". */}
            <span className="text-muted mb-2 mt-4 block text-xs">
              Are the vocals on this track AI-generated? Production, mixing and mastering
              don&apos;t count, only the voice. An instrumental is a no. Songs with AI vocals show
              a small AI mark on their artwork, and some listeners filter them out, so answering
              honestly is what keeps both worth having.
            </span>
            <div className="flex gap-2">
              {([
                [false, "No AI vocals"],
                [true, "Yes, AI vocals"],
              ] as const).map(([value, label]) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={song.ai === value}
                  onClick={() => setSong(i, { ai: song.ai === value ? null : value })}
                  className={`rounded-full border px-4 py-1.5 text-sm transition ${
                    song.ai === value
                      ? "border-gold bg-gold text-bg font-semibold"
                      : "border-edge text-muted hover:border-gold/50 hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}

        {songs.length < MAX_SONGS ? (
          <button
            type="button"
            onClick={() => setSongs([...songs, { url: "", genre: "", ai: null }])}
            className="border-edge hover:border-gold hover:text-gold rounded-full border border-dashed px-6 py-3 text-sm font-semibold transition"
          >
            + Add another song ({songs.length} of {MAX_SONGS})
          </button>
        ) : (
          <p className="text-muted text-center text-xs">
            {MAX_SONGS} songs is the most in one go. Send these, then you can add {MAX_SONGS} more.
          </p>
        )}

        {/* Said here because this is the moment somebody decides how many to
            send, and five strong songs earning two chart slots is better
            learned now than from the chart later. */}
        <p className="text-muted text-center text-xs leading-relaxed">
          Send as many as you like. Every song stays in the feed, and the charts count your two
          best songs each week. Songs with AI vocals have a chart of their own.
        </p>

        <button
          type="submit"
          disabled={!canSubmit}
          className="bg-gold text-bg rounded-full px-6 py-3.5 font-bold uppercase tracking-wide transition hover:brightness-110 disabled:opacity-30"
        >
          {pending
            ? progress
              ? `Checking ${progress.at} of ${progress.of}...`
              : "Submitting..."
            : filled.length > 1
              ? `Submit ${filled.length} songs`
              : "Submit to the feed"}
        </button>

        {pending && (
          <p className="text-muted text-center text-xs">
            Each song is matched to its Apple Music clip, which takes a few seconds. Don&apos;t
            close this.
          </p>
        )}

        {error && (
          <p className="border-nope/40 bg-nope/10 text-nope rounded-xl border p-3 text-sm">
            {error}
          </p>
        )}

        <p className="text-muted text-center text-xs leading-relaxed">
          Entering is free and always will be.{" "}
          <Link href="/faq" className="text-gold underline underline-offset-4">
            See how it works
          </Link>
        </p>
        <p className="text-muted text-center text-xs">
          Submitting means you agree to our{" "}
          <Link href="/terms" className="text-gold underline underline-offset-4">
            Terms
          </Link>
          , including that you hold the rights to the music you submit.
        </p>
      </form>
    </Frame>
  );
}
