"use client";

import { shortGenre } from "@/lib/genres";
import { fetchRetry } from "@/lib/quietFetch";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import MotrShell from "./MotrShell";
import SponsoredCard from "./SponsoredCard";
import SpotlightCard, { markSpotlightCardSeen, spotlightCardSeen } from "./SpotlightCard";
import BoostCard, { nextBattlesCard } from "./BoostCard";
import AiBadge from "./AiBadge";
import { AppleMusicMark, SpotifyMark } from "./ServiceMarks";
import { Flag, Pause, Play, Share } from "./icons";
import ReportSheet from "./ReportSheet";
import { clipPlayer, playClip } from "@/lib/clipPlayer";
import { bumpSavedCount } from "@/lib/savedCount";
import { safeLocal } from "@/lib/storage";

type OpenSide = { previewUrl: string; title: string; artworkUrl: string | null; ai: boolean };

type Open = {
  ticket: string;
  genre: string;
  /** The other song's genre, on a boost battle between two genres. */
  genreB?: string | null;
  a: OpenSide;
  b: OpenSide;
};

type Side = {
  title: string;
  artistName: string;
  artworkUrl: string | null;
  ai: boolean;
  spotifyUrl: string;
  appleUrl: string | null;
  wins: number;
};

type Reveal = {
  id: string;
  pick: "A" | "B" | null;
  a: Side;
  b: Side;
  pct: { a: number; b: number } | null;
  closed: boolean;
  winner: "A" | "B" | null;
  week: string;
  closes: string;
  genre: string;
  genreB?: string | null;
};

type Letter = "A" | "B";

/** Each side keeps one colour, before and after the reveal. */
const TUBE: Record<Letter, { edge: string; glow: string }> = {
  A: { edge: "#b45cff", glow: "180, 92, 255" },
  B: { edge: "#38c6f4", glow: "56, 198, 244" },
};

const APP = "https://app.musicontherox.com";

const ADSENSE_CLIENT = process.env.NEXT_PUBLIC_ADSENSE_CLIENT;
const ADSENSE_SLOT = process.env.NEXT_PUBLIC_ADSENSE_SLOT;

/** An ad after every this many battles answered. */
const BATTLES_PER_AD = 5;
/** The Spotlight card, once per visit, after this many battles. */
const SPOT_CARD_AFTER = 3;

/** How long the finished battle takes to slide off before the next comes in. */
const LEAVE_MS = 220;
/** How long a tapped Vote holds the press before the reveal, so it registers. */
const PRESS_MS = 380;

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/** A delay for the staged reveal, read by .battle-rise and .battle-pop. */
const at = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A share of the vote counting up from zero, after a short delay. */
function CountUp({ to, delay }: { to: number; delay: number }) {
  const [n, setN] = useState(() => (reducedMotion() ? to : 0));
  useEffect(() => {
    if (reducedMotion()) return;
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 900));
      setN(Math.round(to * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, delay]);
  return <>{n}</>;
}

/**
 * Battles: two blind songs from one genre, and you pick one.
 *
 * Everyone gets the same battles, each one runs for the chart week, and the
 * song ahead when the week closes takes the win.
 *
 * No swiping here on purpose. A swipe is a reflex, and this is a choice
 * between two things, so it is made with a button after both have been
 * heard. The play buttons belong to the listener: either song, as many
 * times as they like, in any order.
 *
 * Blind in the same way Discover is: the cover, the title and the genre are
 * shown, and the artist is not. The browser is not sent the artist's name
 * before the vote, nor an id it could look one up with. A skip moves on
 * without a reveal, because the reveal is what a vote earns.
 */
export default function BattleView() {
  /** undefined while loading, null when there is nothing left to vote on. */
  const [battle, setBattle] = useState<Open | null | undefined>(undefined);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [playing, setPlaying] = useState<Letter | null>(null);
  const [heard, setHeard] = useState<Record<Letter, boolean>>({ A: false, B: false });
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  /**
   * Bumped by every load, so a load still retrying in the background gives
   * up once a newer one has started or the page has been left.
   */
  const loadGen = useRef(0);
  useEffect(() => () => { loadGen.current += 1; }, []);
  const [copied, setCopied] = useState(false);
  const [reporting, setReporting] = useState(false);
  /** The side just voted for, held for a moment before the reveal. */
  const [chosen, setChosen] = useState<Letter | null>(null);
  /** The finished battle sliding off, while the next one loads. */
  const [leaving, setLeaving] = useState(false);
  /** Bumped for every battle served, so each one slides in fresh. */
  const [round, setRound] = useState(0);
  /** Whether this battle was reached by somebody's shared link. */
  const viaShare = useRef(false);
  /** Battles answered, vote or skip, since the last ad. */
  const sinceAd = useRef(0);
  const [showAd, setShowAd] = useState(false);
  /** Battles answered this visit, for the Spotlight card after the third. */
  const answered = useRef(0);
  const [showSpot, setShowSpot] = useState(false);
  /** Which of MOTR's own cards this visit shows: they take turns by visit. */
  const [houseCard, setHouseCard] = useState<"spotlight" | "boost">("spotlight");

  const stop = useCallback(() => {
    clipPlayer()?.pause();
    setPlaying(null);
    setProgress(0);
  }, []);

  const load = useCallback(
    async (asked?: string | null, side?: string | null, holdMs = 0) => {
      stop();
      setReporting(false);
      setCopied(false);
      // Sliding off: the finished battle stays on screen while the next one
      // is fetched, and is swapped out once both are done.
      if (!holdMs) {
        setReveal(null);
        setBattle(undefined);
      }
      const gen = ++loadGen.current;
      const started = Date.now();
      const swap = async () => {
        const left = holdMs - (Date.now() - started);
        if (left > 0) await wait(left);
        setHeard({ A: false, B: false });
        setChosen(null);
        setLeaving(false);
        setRound((r) => r + 1);
      };
      try {
        const q = new URLSearchParams();
        // The same switch the swipe feed honours.
        try {
          if (safeLocal.getItem("motr_allow_ai") === "0") q.set("ai", "0");
        } catch {
          // Storage refused. Everything is included, which is the default.
        }
        if (asked) q.set("b", asked);
        // Which artist's link it was, so a new listener it brings is
        // credited to them. Only ever sent with the battle it came with.
        if (asked && (side === "A" || side === "B")) q.set("s", side);
        // Never a failure message. Until a battle arrives the listener sees
        // "Finding a battle...", and the request keeps being tried, a little
        // further apart each time, for as long as they stay on the page.
        let d: { battle?: Open | null; reveal?: Reveal | null; viaShare?: boolean } | null = null;
        for (let attempt = 0; d === null; attempt++) {
          if (gen !== loadGen.current) return;
          if (attempt > 0) {
            await wait(Math.min(3000 * attempt, 15000));
            if (gen !== loadGen.current) return;
          }
          try {
            const res = await fetchRetry(`/api/battles/next?${q}`);
            // Signed out since the page opened: reloading brings back the
            // sign-in screen instead of retrying a request that cannot work.
            if (res.status === 401) {
              window.location.reload();
              return;
            }
            if (res.ok) d = await res.json();
          } catch {
            // Dropped connection or unreadable answer. Tried again.
          }
          if (attempt === 0 && d === null && holdMs) {
            // The finished battle was being held on screen. It goes, and
            // "Finding a battle..." shows while the retries carry on.
            await swap();
            setReveal(null);
            setBattle(undefined);
          }
        }
        if (gen !== loadGen.current) return;
        await swap();
        viaShare.current = !!d.viaShare;
        setReveal(d.reveal ?? null);
        setBattle(d.battle ?? null);
      } catch {
        // Nothing above is expected to throw. If something does, the page
        // stays on "Finding a battle..." rather than showing an error.
      }
    },
    [stop]
  );

  // A shared link names its battle. It is served first, and the marker is
  // taken out of the address bar so "Next battle" and a refresh carry on
  // through the rest instead of returning here.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = params.get("b");
    if (asked) window.history.replaceState({}, "", window.location.pathname);
    void load(asked, params.get("s"));
  }, [load]);

  // One shared audio element, the same one the swipe card uses, so the
  // unlock a listener earned by tapping play anywhere still holds here.
  useEffect(() => {
    const a = clipPlayer();
    if (!a) return;
    const onEnd = () => {
      setPlaying(null);
      setProgress(0);
    };
    const onTime = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
    a.addEventListener("ended", onEnd);
    a.addEventListener("timeupdate", onTime);
    return () => {
      a.removeEventListener("ended", onEnd);
      a.removeEventListener("timeupdate", onTime);
      // A clip must not outlive the tab it was started on.
      a.pause();
    };
  }, []);

  function toggle(side: Letter) {
    if (!battle) return;
    const a = clipPlayer();
    if (!a) return;
    if (playing === side) {
      a.pause();
      setPlaying(null);
      return;
    }
    setPlaying(side);
    setProgress(0);
    setHeard((h) => ({ ...h, [side]: true }));
    // Started inside the tap, with nothing awaited first, or iOS refuses it.
    void playClip(side === "A" ? battle.a.previewUrl : battle.b.previewUrl).then((ok) => {
      if (!ok) setPlaying((p) => (p === side ? null : p));
    });
  }

  async function answer(pick: Letter | "SKIP") {
    if (!battle || busy || leaving) return;
    setBusy(true);
    stop();
    // The press shows at once and holds for a moment, so the vote is seen to
    // land before the reveal replaces it.
    if (pick !== "SKIP") setChosen(pick);
    const held = wait(pick === "SKIP" ? 0 : PRESS_MS);
    try {
      const res = await fetchRetry("/api/battles/vote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket: battle.ticket, pick, viaShare: viaShare.current }),
      });
      // 409 is a battle already answered or closed since it was served.
      // Either way the right move is the next one.
      if (res.status === 409 || pick === "SKIP") {
        if (pick === "SKIP") sinceAd.current += 1;
        next();
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const d = await res.json();
      await held;
      // The song they picked goes into Saved, so the tab's count moves the
      // way it does for a right swipe.
      bumpSavedCount();
      sinceAd.current += 1;
      setChosen(null);
      setBattle(null);
      setReveal(d.reveal);
    } catch {
      // The vote could not be saved even after a retry. No failure message:
      // a fresh battle is fetched, which serves this one again if the vote
      // never landed.
      setChosen(null);
      void load();
    } finally {
      setBusy(false);
    }
  }

  /**
   * On to the next battle, with an ad first after every fifth one answered.
   *
   * Counted in battles answered, votes and skips alike, the way Discover
   * counts swipes. The ad takes the screen while the next battle loads
   * underneath, so it is ready the moment the ad is passed.
   */
  function next() {
    if (leaving) return;
    answered.current += 1;
    let adNow = false;
    let spotNow = false;
    if (ADSENSE_CLIENT && ADSENSE_SLOT && sinceAd.current >= BATTLES_PER_AD) {
      sinceAd.current = 0;
      adNow = true;
    }
    // Once per visit, after the third battle; never on top of an ad. The
    // Spotlight card and the Battle Boost card take turns by visit.
    if (!adNow && answered.current >= SPOT_CARD_AFTER && !spotlightCardSeen("battles")) {
      markSpotlightCardSeen("battles");
      setHouseCard(nextBattlesCard());
      spotNow = true;
    }
    // The finished battle slides off first, then the card or the next
    // battle slides in.
    setLeaving(true);
    if (adNow || spotNow) {
      window.setTimeout(() => {
        if (adNow) setShowAd(true);
        if (spotNow) setShowSpot(true);
      }, LEAVE_MS);
    }
    void load(undefined, undefined, LEAVE_MS);
  }

  async function copyLink() {
    if (!reveal) return;
    try {
      await navigator.clipboard.writeText(`${APP}/battles?b=${reveal.id}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard refused. Nothing else to offer, and nothing broken.
    }
  }

  const ready = heard.A && heard.B;
  const other = (s: Letter): Letter => (s === "A" ? "B" : "A");

  return (
    <MotrShell fill logo={false}>
      <div className="flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        {showAd && ADSENSE_CLIENT && ADSENSE_SLOT && (
          <div className="battle-in flex min-h-0 flex-1 flex-col">
            <SponsoredCard
              client={ADSENSE_CLIENT}
              slot={ADSENSE_SLOT}
              nextLabel="Next battle"
              swipe={false}
              onDismiss={() => setShowAd(false)}
            />
          </div>
        )}

        {showSpot && !showAd && (
          <div className="battle-in flex min-h-0 flex-1 flex-col">
            {houseCard === "boost" ? (
              <BoostCard nextLabel="Next battle" onDismiss={() => setShowSpot(false)} />
            ) : (
              <SpotlightCard swipe={false} nextLabel="Next battle" onDismiss={() => setShowSpot(false)} />
            )}
          </div>
        )}

        {/* Hidden rather than unmounted while an ad is up, so the battle
            loading underneath keeps its state. */}
        <div className={showAd || showSpot ? "hidden" : "contents"}>
        {/* The brush lettering itself, made to match the MOTR logo, with its
            black ground turned into transparency so it sits on either theme. */}
        <Image
          src="/battles-title.png"
          alt="Battles"
          width={1000}
          height={296}
          priority
          className="motr-page-logo mx-auto h-16 w-auto shrink-0 md:h-16"
        />
        <p className="text-muted mx-auto mt-1.5 max-w-md shrink-0 text-center text-xs md:text-sm">
          {reveal
            ? reveal.closed
              ? `Final result · ${reveal.week}`
              : `Your pick is in Saved. Voting closes ${reveal.closes} at midnight Central.`
            : "Two songs, head to head. The artists are shown after you vote."}
        </p>

        {battle === undefined && !reveal && (
          <p className="text-muted mt-10 text-center text-sm">Finding a battle...</p>
        )}

        {battle === null && !reveal && (
          <div className="mt-10 flex flex-col items-center gap-3 text-center">
            <p className="font-display text-xl uppercase tracking-wide">
              You&apos;ve voted in them all
            </p>
            <p className="text-muted max-w-xs text-sm">
              That&apos;s every battle this week. New ones open Sunday, and the winners are settled Saturday at midnight Central.
            </p>
            <>
                <p className="text-ink mt-3 max-w-xs text-sm">
                  Keep going in Discover, with hundreds of songs and no names attached.
                </p>
                <Link
                  href="/"
                  className="bg-gold text-bg mt-1 rounded-full px-6 py-3 text-sm font-bold"
                >
                  Go to Discover <span aria-hidden>&rarr;</span>
                </Link>
                <Link
                  href="/charts"
                  className="border-gold/50 text-gold mt-3 rounded-full border px-5 py-2 text-sm font-semibold"
                >
                  See who&apos;s ahead
                </Link>
            </>
          </div>
        )}

        {(battle || reveal) && (
          // Keyed per battle, and again when a card is passed, so each one
          // slides in; slides off to the left on Next battle or Skip.
          <div
            key={`${round}-${showAd || showSpot}`}
            className={`flex min-h-0 flex-1 flex-col ${leaving ? "battle-out" : "battle-in"}`}
          >
            {/* The same pill the Discover card carries. */}
            <p className="mt-2 flex shrink-0 justify-center">
              <span className="border-neon/50 text-neon rounded-full border px-3 py-0.5 text-[0.68rem] font-semibold uppercase tracking-widest">
                {(() => {
                  const g = battle?.genre ?? reveal?.genre;
                  const gB = battle ? battle.genreB : reveal?.genreB;
                  // A boost battle can pair two genres: "Rock vs Country".
                  return gB ? `${shortGenre(g)} vs ${shortGenre(gB)}` : shortGenre(g);
                })()}
              </span>
            </p>

            <div className="battle-grid relative mt-2 grid min-h-0 flex-1 grid-cols-2 gap-3 md:gap-6">
              {(["A", "B"] as const).map((side) => (
                <Panel
                  key={side}
                  side={side}
                  open={battle ? (side === "A" ? battle.a : battle.b) : null}
                  revealed={reveal ? (side === "A" ? reveal.a : reveal.b) : null}
                  pct={reveal?.pct ? (side === "A" ? reveal.pct.a : reveal.pct.b) : null}
                  // Lit means "the one that matters here": your pick while
                  // voting is open, the winner once it has closed.
                  lit={
                    !reveal ||
                    (reveal.closed ? reveal.winner !== other(side) : reveal.pick !== other(side))
                  }
                  badge={
                    reveal?.closed && reveal.winner === side
                      ? "Winner"
                      : reveal?.pick === side
                        ? "Your pick"
                        : null
                  }
                  decided={!!reveal}
                  chosen={chosen === null ? null : chosen === side ? "me" : "other"}
                  playing={playing === side}
                  heard={heard[side]}
                  progress={playing === side ? progress : 0}
                  canChoose={ready && !busy}
                  onPlay={() => toggle(side)}
                  onChoose={() => void answer(side)}
                />
              ))}

              {/* Between the two, over the gap, the way a fight card has it. */}
              <div
                aria-hidden
                className="pointer-events-none absolute left-1/2 top-[38%] z-10 -translate-x-1/2 -translate-y-1/2"
              >
                <Image
                  src="/battles-vs.png"
                  alt=""
                  width={480}
                  height={296}
                  priority
                  className="h-14 w-auto drop-shadow-[0_0_12px_rgba(0,0,0,0.95)] md:h-20"
                />
              </div>
            </div>

            <div className="mt-3 flex shrink-0 flex-col items-center gap-1 pb-1">
              {reveal ? (
                <div className="battle-rise flex w-full max-w-md flex-col items-center" style={at(750)}>
                <div className="flex w-full gap-2">
                  <button
                    // Copies the link and nothing else. Saving or sharing the
                    // picture sent an iPhone into the Files app with no way
                    // back. The link still shows the battle's picture when
                    // it is pasted into a post or a message.
                    onClick={() => void copyLink()}
                    className={`flex flex-1 items-center justify-center gap-2 rounded-full border py-3 text-sm font-bold transition ${
                      copied ? "border-gold bg-gold/10 text-gold" : "border-gold/60 text-gold hover:bg-gold/10"
                    }`}
                  >
                    <Share className="h-4 w-4" />
                    {copied ? "Link copied" : "Copy link"}
                  </button>
                  <button
                    onClick={next}
                    disabled={leaving}
                    className="bg-gold text-bg flex-[1.4] rounded-full py-3 text-sm font-bold"
                  >
                    Next battle
                  </button>
                </div>
                {/* Set well apart from Next battle, and named for where it
                    goes, so nobody taps it thinking it is the next battle. */}
                {/* On a two-genre boost battle, the genre of the song they picked. */}
                {(reveal.genreB && reveal.pick === "B" ? reveal.genreB : reveal.genre) && (
                  <>
                    <div className="battle-more mt-5 flex w-full items-center gap-3" aria-hidden>
                      <span className="bg-edge h-px flex-1" />
                      <span className="text-muted text-[0.65rem] uppercase tracking-widest">or</span>
                      <span className="bg-edge h-px flex-1" />
                    </div>
                    <Link
                      href={`/?genre=${encodeURIComponent(
                        reveal.genreB && reveal.pick === "B" ? reveal.genreB : reveal.genre
                      )}`}
                      className="battle-more border-edge text-ink hover:border-gold hover:text-gold mt-4 flex w-full items-center justify-center gap-2 rounded-full border py-3 text-sm font-semibold transition"
                    >
                      Hear more {shortGenre(reveal.genreB && reveal.pick === "B" ? reveal.genreB : reveal.genre)} in Discover
                      <span aria-hidden>&rarr;</span>
                    </Link>
                  </>
                )}
                </div>
              ) : (
                <>
                  <p className="text-muted h-4 text-xs">
                    {ready ? "" : "Play both to vote or skip."}
                  </p>
                  {/* Counts for nobody and shows nothing. A forced pick
                      between two songs somebody dislikes is a coin toss,
                      and a coin toss is worse data than no vote.

                      Locked until both have been played, like the vote.
                      Open from the start, skips ran three to one over
                      votes: it was a next button, and battles were being
                      passed over unheard. */}
                  <button
                    onClick={() => void answer("SKIP")}
                    disabled={busy || !ready || leaving}
                    className="text-muted hover:text-ink text-xs underline underline-offset-4 transition disabled:no-underline disabled:opacity-70"
                  >
                    Skip this one
                  </button>
                </>
              )}

              {/* Small and soft red, centred at the very bottom: there for
                  anyone who hears something wrong, without drawing taps. */}
              <button
                type="button"
                onClick={() => setReporting(true)}
                className="text-nope/70 hover:text-nope mt-2 inline-flex items-center gap-1 text-[0.7rem] font-semibold transition"
              >
                <Flag className="h-3 w-3" />
                Report this battle
              </button>
            </div>
          </div>
        )}
        {reporting && (battle || reveal) && (
          <ReportSheet
            target={battle ? { source: "battles", ticket: battle.ticket } : { source: "battles", battleId: reveal!.id }}
            heading="Report this battle"
            onClose={() => setReporting(false)}
          />
        )}
        </div>
      </div>

    </MotrShell>
  );
}

function Panel({
  side,
  open,
  revealed,
  pct,
  lit,
  badge,
  decided,
  chosen,
  playing,
  heard,
  progress,
  canChoose,
  onPlay,
  onChoose,
}: {
  side: Letter;
  open: OpenSide | null;
  revealed: Side | null;
  pct: number | null;
  lit: boolean;
  badge: string | null;
  decided: boolean;
  /** Set for the moment after a vote: "me" was picked, "other" was not. */
  chosen: "me" | "other" | null;
  playing: boolean;
  /** Played at least once, which is what the vote waits for. */
  heard: boolean;
  progress: number;
  canChoose: boolean;
  onPlay: () => void;
  onChoose: () => void;
}) {
  const tube = TUBE[side];

  return (
    <div className="flex min-h-0 flex-col">
      {/* Three rings of tube, one inside the next. Borders on nested boxes
          rather than shadows, because the artwork that arrives on the
          reveal would paint straight over an inset shadow. */}
      <div
        className="battle-rings flex min-h-0 flex-1 flex-col rounded-[26px] border-2 p-[3px] transition-all duration-300"
        style={{
          // A stage, so it is dark in both themes and the tube reads as lit.
          background: "#0c0c10",
          borderColor: lit ? tube.edge : "#2a2a30",
          boxShadow:
            chosen === "me"
              ? `0 0 34px rgba(${tube.glow}, 0.95)`
              : lit && chosen !== "other"
                ? `0 0 18px rgba(${tube.glow}, ${playing ? 0.8 : 0.42})`
                : "none",
          opacity: chosen === "other" ? 0.4 : lit ? 1 : 0.6,
          transform: chosen === "me" ? "scale(1.035)" : chosen === "other" ? "scale(0.96)" : "none",
        }}
      >
        <div
          className="flex min-h-0 flex-1 flex-col rounded-[21px] border-2 p-[3px] transition-colors duration-300"
          style={{ borderColor: lit ? `rgba(${tube.glow}, 0.75)` : "#232328" }}
        >
          <div
            // Sized by the space it is given, and measured as a container,
            // so the layout inside follows the panel's real shape rather
            // than the screen's: see .battle-box in globals.css.
            className="battle-box relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border-2 transition-all duration-300"
            style={{
              borderColor: lit ? `rgba(${tube.glow}, 0.55)` : "#1e1e22",
              boxShadow: lit ? `inset 0 0 22px rgba(${tube.glow}, ${playing ? 0.24 : 0.1})` : "none",
            }}
          >
            <div className={`battle-stage flex h-full w-full flex-col ${side === "A" ? "from-right" : ""}`}>
            {revealed ? (
              <>
                {/* The whole cover, square, the way the artist made it, and
                    nothing laid over it. In a tall panel it sits on top with
                    the result under it; in a wide one, beside it. */}
                <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-black battle-cover">
                  {revealed.artworkUrl && (
                    // Sharpens out of the pre-vote blur: see .battle-unblur.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={revealed.artworkUrl} alt="" className="battle-unblur h-full w-full object-cover" />
                  )}
                  <AiBadge on={revealed.ai} />
                </div>

                {/* Three groups down the space under the cover: who it is at
                    the top, the score in the middle, the record at the
                    bottom. On a phone that space is tall, and one group
                    centred in it floated in an empty box. */}
                <div className="flex min-h-0 flex-1 flex-col justify-between gap-1.5 px-3 py-2.5 text-white battle-text">
                  <div className="min-w-0">
                    {badge && (
                      <span style={at(450)} className="battle-pop bg-gold text-bg mb-1.5 inline-block rounded-full px-2 py-0.5 text-[0.58rem] font-bold uppercase tracking-widest">
                        {badge}
                      </span>
                    )}
                    <p className="truncate text-sm font-semibold leading-snug">{revealed.title}</p>
                    <p style={at(300)} className="battle-rise truncate text-xs leading-snug text-neutral-400">
                      {revealed.artistName}
                    </p>
                  </div>

                  {/* A share of the vote and never a count of it. Only a
                      battle nobody has voted in has no score. */}
                  {pct !== null ? (
                    <p
                      className="battle-rise font-display text-3xl leading-none md:text-3xl"
                      style={{ ...at(300), color: tube.edge, textShadow: `0 0 12px rgba(${tube.glow}, 0.7)` }}
                    >
                      <CountUp to={pct} delay={350} />%
                    </p>
                  ) : (
                    <p className="text-[0.68rem] uppercase tracking-widest text-neutral-500">
                      Voting is open
                    </p>
                  )}

                  <p style={at(550)} className="battle-rise text-[0.62rem] font-semibold uppercase tracking-widest text-neutral-400">
                    Battle Wins · {revealed.wins}
                  </p>
                </div>
              </>
            ) : (
              <>
                {/* The cover still plays the song when tapped, but the visible
                    button sits below it, in the panel by the listening bar. */}
                <button
                  type="button"
                  onClick={onPlay}
                  aria-label={
                    playing ? `Pause ${open?.title ?? "song"}` : `Play ${open?.title ?? "song"}`
                  }
                  className="relative aspect-square w-full shrink-0 overflow-hidden bg-black battle-cover"
                >
                  {open?.artworkUrl && (
                    // Blurred until the vote, so a name printed on the cover
                    // can't give the song away. See .battle-blur.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={open.artworkUrl} alt="" className="battle-blur h-full w-full object-cover" />
                  )}
                  <AiBadge on={open?.ai} />
                </button>
                <div className="flex min-h-0 flex-1 flex-col justify-between gap-2 px-3 py-2.5 text-white battle-text">
                  <div className="min-w-0">
                    {/* Holds two lines of title and two of note whatever the
                        song is called, so both play buttons line up. */}
                    <div className="battle-names">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug">{open?.title}</p>
                    {/* Said out loud, as on Discover, because a missing name
                        otherwise reads as something broken. */}
                    <p className="battle-note mt-1 text-xs leading-snug text-neutral-300">Artist shown after you vote</p>
                    </div>
                  </div>

                  {/* The play button, in the room between the title and the
                      listening bar, near the thumb. */}
                  <div className="flex min-h-0 flex-1 items-center justify-center">
                    <button
                      type="button"
                      onClick={onPlay}
                      aria-label={
                        playing ? `Pause ${open?.title ?? "song"}` : `Play ${open?.title ?? "song"}`
                      }
                      className="battle-play flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 bg-black/60 text-white transition active:scale-95 md:h-14 md:w-14"
                      style={{ borderColor: tube.edge, boxShadow: `0 0 14px rgba(${tube.glow}, 0.6)` }}
                    >
                      {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                    </button>
                  </div>

                  {/* Where this song stands, in the space the reveal fills
                      later. It is also what "Play both to vote" means: the
                      vote opens once both say Played. */}
                  <div className="min-w-0">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full transition-[width] duration-200"
                        style={{
                          width: playing ? `${Math.round(progress * 100)}%` : heard ? "100%" : "0%",
                          background: tube.edge,
                          boxShadow: playing || heard ? `0 0 8px rgba(${tube.glow}, 0.7)` : "none",
                          opacity: heard && !playing ? 0.55 : 1,
                        }}
                      />
                    </div>
                    <p
                      className="battle-listen mt-1.5 whitespace-nowrap text-[0.68rem] font-semibold uppercase tracking-wide"
                      style={{ color: playing || heard ? tube.edge : "#c4c4c4" }}
                    >
                      {playing ? "Playing" : heard ? "Played ✓" : "Tap play to listen"}
                    </p>
                  </div>
                </div>
              </>
            )}
            </div>
          </div>
        </div>
      </div>

      {decided ? (
        // Both services under every song, so each listener opens the one
        // they use. Logos only on a phone, where the panel is narrow.
        <div style={at(650)} className="battle-rise mt-2.5 flex gap-2">
          {revealed && (
            <a
              href={revealed.spotifyUrl}
              target="_blank"
              rel="noopener"
              aria-label={`Open ${revealed.title} in Spotify`}
              className="border-edge text-muted hover:text-ink flex flex-1 items-center justify-center gap-2 rounded-full border py-2.5 text-sm transition"
            >
              <SpotifyMark className="h-4 w-4 text-[#1DB954]" />
              <span className="hidden md:inline">Spotify</span>
            </a>
          )}
          {revealed?.appleUrl && (
            <a
              href={revealed.appleUrl}
              target="_blank"
              rel="noopener"
              aria-label={`Open ${revealed.title} in Apple Music`}
              className="border-edge text-muted hover:text-ink flex flex-1 items-center justify-center gap-2 rounded-full border py-2.5 text-sm transition"
            >
              <AppleMusicMark className="h-4 w-4 text-[#FA2D48]" />
              <span className="hidden md:inline">Apple Music</span>
            </a>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={onChoose}
          disabled={!canChoose}
          aria-label={open ? `Vote for ${open.title}` : "Vote"}
          className="mt-2.5 rounded-full border-2 py-2.5 text-sm font-bold uppercase tracking-widest transition disabled:opacity-35"
          style={{
            borderColor: tube.edge,
            color: tube.edge,
            boxShadow: canChoose ? `0 0 14px rgba(${tube.glow}, 0.45)` : "none",
          }}
        >
          Vote
        </button>
      )}
    </div>
  );
}
