"use client";

import { useEffect, useRef, useState } from "react";
import type { Track } from "@/lib/types";
import AiBadge from "./AiBadge";
import { Cross, Disc, Flag, Heart, Note, Pause, Play } from "./icons";
import ReportSheet from "./ReportSheet";
import { clipPlayer, playClip } from "@/lib/clipPlayer";
import { swipeFeedback } from "@/lib/feedback";

const SWIPE_THRESHOLD = 100;
/** Higher than sideways on purpose: an upward flick must be meant. */
const UP_THRESHOLD = 130;
const EXIT_DISTANCE = 600;

/** Every track is a 30-second clip, no matter how long the source file is. */
const CLIP_SECONDS = 30;

/**
 * The notes that lift off a save.
 *
 * Fixed rather than random: a burst that is different every time reads as
 * noise, and the same shape each time becomes something you recognise. Spread,
 * delay and spin are hand-set so they fan out instead of marching.
 */
const SAVE_NOTES = [
  { left: "38%", drift: "-26px", delay: "0ms", spin: "-14deg", size: "h-4 w-4" },
  { left: "50%", drift: "2px", delay: "55ms", spin: "6deg", size: "h-5 w-5" },
  { left: "62%", drift: "24px", delay: "30ms", spin: "16deg", size: "h-4 w-4" },
  { left: "44%", drift: "-12px", delay: "100ms", spin: "-6deg", size: "h-3 w-3" },
  { left: "57%", drift: "16px", delay: "130ms", spin: "11deg", size: "h-3 w-3" },
];

export type Direction = "LEFT" | "RIGHT" | "UP";

export default function SwipeCard({
  track,
  onSwipe,
  disabled,
  onProgress,
  credits = 0,
  onNeedCredits,
}: {
  track: Track;
  onSwipe: (direction: Direction, listenDurationMs: number) => void;
  /** How many Spotlights this listener is holding. */
  credits?: number;
  /** Reached for a Spotlight without holding one. */
  onNeedCredits?: () => void;
  disabled: boolean;
  /** Lets the shell render the clip scrubber above the card. */
  onProgress?: (currentTime: number, duration: number) => void;
}) {
  // Shared across cards — see lib/clipPlayer.ts for why this isn't an
  // <audio> tag inside the card.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const [dx, setDx] = useState(0);
  const [reporting, setReporting] = useState(false);
  const [dy, setDy] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [exiting, setExiting] = useState<Direction | null>(null);
  const dragStartX = useRef(0);
  const dragStartY = useRef(0);

  useEffect(() => {
    const a = clipPlayer();
    audioRef.current = a;
    if (!a) return;

    // What the <audio> element's JSX handlers used to do.
    const onTime = () => {
      // Source files can be full-length; the product is a 30s clip.
      if (a.currentTime >= CLIP_SECONDS) {
        a.pause();
        setCurrentTime(CLIP_SECONDS);
        onProgress?.(CLIP_SECONDS, CLIP_SECONDS);
        return;
      }
      setCurrentTime(a.currentTime);
      onProgress?.(a.currentTime, CLIP_SECONDS);
    };
    const onMeta = () => setDuration(Math.min(a.duration || CLIP_SECONDS, CLIP_SECONDS));
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    a.addEventListener("timeupdate", onTime);
    a.addEventListener("loadedmetadata", onMeta);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);

    setCurrentTime(0);
    setDuration(CLIP_SECONDS);
    onProgress?.(0, CLIP_SECONDS);

    // Refused on the very first clip of a session, when the element has not
    // yet been unlocked by a tap. Every clip after that plays on its own.
    void playClip(track.previewUrl);

    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("loadedmetadata", onMeta);
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.previewUrl]);

  useEffect(() => {
    // No shortcuts behind the report sheet.
    if (disabled || reporting) return;
    function onKey(e: KeyboardEvent) {
      // Don't hijack keys meant for whatever the user is actually focused on.
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) return;

      if (e.key === "ArrowLeft") commitSwipe("LEFT");
      if (e.key === "ArrowRight") commitSwipe("RIGHT");
      if (e.key === " " || e.code === "Space") {
        e.preventDefault(); // otherwise the page scrolls
        togglePlay();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, currentTime, reporting]);

  function togglePlay() {
    const a = audioRef.current ?? clipPlayer();
    if (!a) return;
    if (isPlaying) {
      a.pause();
      return;
    }
    // Replaying after the clip ran out restarts it.
    if (a.currentTime >= CLIP_SECONDS) a.currentTime = 0;
    // This tap is what unlocks the element on iOS, so playback has to start
    // inside the handler rather than after an await.
    void playClip(track.previewUrl).then(setIsPlaying);
  }

  function commitSwipe(direction: Direction) {
    if (exiting || disabled) return;

    /**
     * Reaching for a Spotlight without one.
     *
     * The card must not leave. Everything below commits the exit animation,
     * and the queue cannot advance a swipe it is not going to record, so the
     * card would fly off and never be replaced. Spring it back instead and
     * let the queue make the offer.
     */
    if (direction === "UP" && credits < 1) {
      setDx(0);
      setDy(0);
      onNeedCredits?.();
      return;
    }

    // Here rather than in the queue's success handler: the cue has to land on
    // the gesture itself. A round trip later and it feels like the app is
    // reacting to the network instead of to them.
    // Up is a save as well as a Spotlight, so it gets the save's cue.
    swipeFeedback(direction === "UP" ? "RIGHT" : direction);
    setExiting(direction);
    if (direction === "UP") {
      setDy(-EXIT_DISTANCE);
    } else {
      setDx(direction === "RIGHT" ? EXIT_DISTANCE : -EXIT_DISTANCE);
    }
    const listenDurationMs = Math.round(currentTime * 1000);
    setTimeout(() => onSwipe(direction, listenDurationMs), 180);
  }

  function onPointerDown(e: React.PointerEvent) {
    if (disabled || exiting) return;
    setDragging(true);
    dragStartX.current = e.clientX - dx;
    dragStartY.current = e.clientY - dy;
    (e.target as Element).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!dragging) return;
    setDx(e.clientX - dragStartX.current);
    // Downward does nothing, so it is not tracked: letting the card follow a
    // downward drag only teaches a gesture that has no meaning.
    setDy(Math.min(0, e.clientY - dragStartY.current));
  }

  function onPointerUp() {
    if (!dragging) return;
    setDragging(false);
    // Up wins only when it is clearly the gesture being made. Without the
    // comparison a diagonal flick toward the top right would fire a
    // Spotlight when the listener meant an ordinary save.
    if (dy < -UP_THRESHOLD && Math.abs(dy) > Math.abs(dx)) commitSwipe("UP");
    else if (dx > SWIPE_THRESHOLD) commitSwipe("RIGHT");
    else if (dx < -SWIPE_THRESHOLD) commitSwipe("LEFT");
    else {
      setDx(0);
      setDy(0);
    }
  }

  const rotation = dx / 22;
  const up = Math.min(Math.max(-dy / UP_THRESHOLD, 0), 1);
  // Sideways stamps give way to the upward one, so a diagonal drag does not
  // show LIKE and SPOTLIGHT fighting each other.
  const sideways = 1 - up;
  const yes = Math.min(Math.max(dx / SWIPE_THRESHOLD, 0), 1) * sideways;
  const nope = Math.min(Math.max(-dx / SWIPE_THRESHOLD, 0), 1) * sideways;
  const played = duration ? currentTime / duration : 0;

  /**
   * The verdict, as color.
   *
   * Driven by the same drag distance as the NOPE/LIKE stamps rather than any
   * new state, so the two can never disagree — and because tapping a button
   * throws the card the full exit distance, a tap glows exactly like a swipe.
   *
   * Colour is added to the wording, never instead of it: on its own it would
   * mean nothing to anyone who can't separate red from green.
   */
  const verdict = yes > 0 ? "yes" : nope > 0 ? "no" : null;
  const strength = Math.max(yes, nope);
  // The same greens and reds the buttons and stamps already use.
  const rgb = verdict === "yes" ? "71, 202, 65" : "211, 50, 73";
  // Mirrors FULL_LISTEN_MS on the server, in seconds. The 2s of slack is so a
  // listener who decides as the clip fades still gets the credit.
  const countsDouble = currentTime >= 28;

  return (
    <div className="swipe-wrap mx-auto flex min-h-0 w-full max-w-sm flex-1 flex-col select-none md:max-w-2xl md:justify-center">
      {/* The stack layers live in their own positioning context so they can't
          spill over the action buttons below. */}
      <div className="relative flex min-h-0 flex-1 flex-col md:max-h-[26rem] md:flex-none">
        {/* Anchored to the stack, not to the card: the card is already
            translating off screen when this plays, and notes riding along
            with it would leave with it. */}
        {exiting === "RIGHT" && (
          <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            {SAVE_NOTES.map((n, i) => (
              <span
                key={i}
                className="absolute bottom-10"
                style={{
                  left: n.left,
                  animation: "motr-note-rise 900ms ease-out forwards",
                  animationDelay: n.delay,
                  opacity: 0,
                  ["--motr-note-drift" as string]: n.drift,
                  ["--motr-note-spin" as string]: n.spin,
                }}
              >
                <Note className={`text-gold ${n.size}`} />
              </span>
            ))}
          </div>
        )}

        <div className="bg-surface/40 absolute inset-x-6 -bottom-2 top-5 -rotate-2 rounded-[28px]" />
        <div className="bg-surface/70 absolute inset-x-3 -bottom-1 top-2.5 rotate-1 rounded-[28px]" />

      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          transform: `translate(${dx}px, ${dy}px) rotate(${rotation}deg)`,
          transition: dragging
            ? "none"
            : "transform 180ms ease-out, box-shadow 180ms ease-out, border-color 180ms ease-out",
          touchAction: "none",
          // Grows with the drag, so the card is lit before it's committed and
          // a half-hearted pull reads as exactly that.
          ...(verdict
            ? {
                boxShadow: `0 0 ${18 + strength * 46}px ${strength * 8}px rgba(${rgb}, ${0.38 * strength})`,
                borderColor: `rgba(${rgb}, ${0.25 + 0.65 * strength})`,
              }
            : {}),
        }}
        className="neon-card relative flex min-h-0 flex-1 cursor-grab flex-col overflow-hidden rounded-[28px] active:cursor-grabbing"
      >
        {/* Inner wash, from the edge the card is heading toward. Sits above
            the artwork but below the stamps and controls, and never takes a
            pointer event. */}
        {/* Report, in the card's own top-left corner. Kept small and dim so
            it is findable without competing with the song. Its press never
            starts a drag. */}
        <button
          type="button"
          aria-label="Report this song"
          title="Report this song"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setReporting(true);
          }}
          className="absolute left-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white/70 backdrop-blur-sm transition hover:text-[#ff5a5a]"
        >
          <Flag className="h-3.5 w-3.5" />
        </button>
        {reporting && (
          <ReportSheet
            target={{ source: "discover", trackId: track.id }}
            heading="Report this song"
            onClose={() => setReporting(false)}
          />
        )}

        {verdict && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-[5] rounded-[28px]"
            style={{
              opacity: strength,
              background: `linear-gradient(to ${verdict === "yes" ? "left" : "right"}, rgba(${rgb}, 0.34), rgba(${rgb}, 0.06) 45%, transparent 70%)`,
            }}
          />
        )}
        <div
          className="text-hot border-hot pointer-events-none absolute left-5 top-5 z-10 -rotate-12 rounded-xl border-4 px-3 py-1 text-2xl font-black"
          style={{ opacity: yes }}
        >
          LIKE
        </div>
        <div
          className="text-nope border-nope pointer-events-none absolute right-5 top-5 z-10 rotate-12 rounded-xl border-4 px-3 py-1 text-2xl font-black"
          style={{ opacity: nope }}
        >
          NOPE
        </div>
        {/* Centred rather than in a corner, because the gesture it belongs to
            comes from the middle of the card and goes straight up. */}
        <div
          className="text-gold border-gold pointer-events-none absolute inset-x-0 top-5 z-10 mx-auto w-fit rounded-xl border-4 px-3 py-1 text-2xl font-black"
          style={{ opacity: up }}
        >
          SPOTLIGHT
        </div>

        {/* Stacked on a phone; side-by-side on a wider screen, where a tall
            single column would leave the artwork tiny and the sides empty. */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row md:items-stretch">
        {/* Capped against the viewport, not left to flex.
            A percentage height on an image inside a flex item doesn't
            reliably resolve — the picture takes its natural size, grows the
            card, and pushes the Nope/Like buttons off the bottom of the
            screen where nothing can scroll them back. A hard ceiling in svh
            means the controls always have room, whatever the phone. */}
        <div className="bg-bg relative flex max-h-[34svh] min-h-0 flex-1 grow-[99] justify-center md:grow-0 overflow-hidden sm:max-h-[40svh] md:max-h-none md:w-1/2 md:flex-none">
          {/* The same cover, blurred and enlarged, behind the real one, so a
              square picture in a wider box sits on its own colours instead of
              two black bars. The wide layout fills the box already. */}
          {track.artworkUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={track.artworkUrl}
              alt=""
              aria-hidden
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-60 blur-2xl md:hidden"
            />
          )}
          {track.artworkUrl ? (
            // Wrapped so the AI mark sits on the corner of the artwork itself,
            // not out in the margin beside a narrower picture.
            <div className="relative h-full max-w-full md:w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={track.artworkUrl}
                alt=""
                // Equal h/w in viewport units keeps it square and bounded
                // without needing an intrinsic size to resolve against.
                className="h-full max-h-full w-auto max-w-full object-contain md:h-full md:w-full md:object-cover"
                draggable={false}
              />
              <AiBadge on={track.aiGenerated} />
            </div>
          ) : (
            <div className="from-surface-2 to-bg flex aspect-square h-full max-w-full items-center justify-center bg-gradient-to-br md:aspect-auto md:h-full md:w-full">
              <Disc className="text-gold/25 h-16 w-16" />
            </div>
          )}
        </div>

        {/* min-w-0 is load-bearing: a flex item will not shrink below its
            content width without it, so the truncate on the title below never
            fired and a long title ran under the card's overflow-hidden edge. */}
        {/* Takes whatever height the capped artwork leaves, so the play button
            sits in the middle of that room instead of above a gap. */}
        <div className="flex min-w-0 shrink-0 grow flex-col px-5 pb-3 pt-2 md:flex-1 md:justify-center md:px-7">
          {/* The title is the only thing a listener is given, so on the wide
              layout it wraps to two lines rather than being cut: there is
              vertical room there and no reason to spend the title on it.

              min-h is two lines of text-2xl. The column is centred, so without
              it a two-line title would re-centre the block and nudge the
              subtitle, the genre pill and the play button. Reserving the
              second line means nothing below moves, whatever the title. */}
          <h2 className="truncate text-xl font-bold md:line-clamp-2 md:min-h-[4rem] md:text-2xl md:whitespace-normal">
            {track.title}
          </h2>
          {/* No artist name here, deliberately: the whole promise of the feed
              is a verdict on the song rather than on whoever made it, and a
              name is the one thing that makes a listener decide before the
              clip has played.

              Said out loud rather than left as a gap, because an absence
              reads as a bug. This also tells them what saving gets them,
              which is the one thing that makes a right swipe worth more than
              a shrug. */}
          {/* The name is deliberately not revealed here. It was tried on the
              exiting card and does not work: the card clears the screen in
              180ms, so the reveal is gone before it can be read. The payoff
              belongs somewhere the eye is actually resting, which is the gap
              before the next track and the Saved tab. */}
          <p className="text-muted mt-0.5 truncate text-sm">Artist revealed when you save it</p>

          {track.genre && (
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="border-neon/50 text-neon rounded-full border px-2.5 py-0.5 text-[0.65rem] font-medium">
                {track.genre}
              </span>
            </div>
          )}

          {/* Play control, its ring filling in neon as the clip runs. */}
          <div className="mt-3 flex grow items-center justify-center md:grow-0">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="relative flex size-[clamp(4rem,calc(14svh-2rem),6rem)] items-center justify-center md:size-20"
            >
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
                <circle cx="50" cy="50" r="46" fill="none" stroke="var(--motr-border)" strokeWidth="4" />
                <circle
                  cx="50"
                  cy="50"
                  r="46"
                  fill="none"
                  stroke="var(--motr-neon)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 46}
                  strokeDashoffset={2 * Math.PI * 46 * (1 - played)}
                />
              </svg>
              <span className="flex flex-col items-center leading-none">
                {isPlaying ? <Pause className="h-7 w-7" /> : <Play className="h-7 w-7" />}
                <span className="text-muted mt-1.5 text-[11px] tabular-nums">
                  {fmt(currentTime)}
                </span>
              </span>
            </button>
          </div>
        </div>
        </div>
      </div>

      </div>

      {/* Tap targets, so swiping is optional rather than required. Labelled
          left/right to match the gesture they stand in for. */}
      <div className="relative z-10 mt-3 flex shrink-0 items-center justify-center gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => commitSwipe("LEFT")}
          className="border-nope/30 bg-surface-2 text-nope hover:border-nope group flex flex-1 items-center justify-center gap-1.5 rounded-2xl border py-2.5 transition disabled:opacity-40"
        >
          <Cross className="h-4 w-4" />
          <span className="text-left leading-tight">
            <span className="motr-verdict block text-base">Nope</span>
            <span className="text-muted block text-[0.6rem] uppercase tracking-widest">
              Not for me
            </span>
          </span>
        </button>

        {/* Between the two verdicts, because that is where the gesture it
            stands for starts. Round and gold rather than another rectangle:
            it is not a third verdict, and it must not look like one. The
            count is on it so nobody taps it expecting something free. */}
        <button
          type="button"
          disabled={disabled}
          onClick={() => commitSwipe("UP")}
          aria-label={
            credits > 0
              ? `Spotlight this artist, ${credits} left`
              : "Spotlight this artist"
          }
          title="Spotlight this artist"
          className="border-gold/40 bg-surface-2 text-gold hover:border-gold relative flex h-[3.1rem] w-[3.1rem] shrink-0 flex-col items-center justify-center rounded-full border transition disabled:opacity-40"
        >
          <Note className="h-5 w-5" />
          <span className="mt-0.5 text-[0.55rem] font-bold uppercase tracking-widest">
            Up
          </span>
          {credits > 0 && (
            <span className="bg-gold text-bg absolute -right-1 -top-1 min-w-[1.05rem] rounded-full px-1 text-center text-[0.6rem] font-bold leading-[1.05rem] tabular-nums">
              {credits > 9 ? "9+" : credits}
            </span>
          )}
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => commitSwipe("RIGHT")}
          className="border-hot/30 bg-surface-2 text-hot hover:border-hot group flex flex-1 items-center justify-center gap-1.5 rounded-2xl border py-2.5 transition disabled:opacity-40"
        >
          <span className="text-right leading-tight">
            <span className="motr-verdict block text-base">Like</span>
            <span className="text-muted block text-[0.6rem] uppercase tracking-widest">
              Save song
            </span>
          </span>
          <Heart className="h-4 w-4" />
        </button>
      </div>

      {/* One line, both breakpoints, replacing the old hint rather than
          sitting under it — the swipe screen has to fit a phone without
          scrolling, so this can't cost any height. It turns gold the moment
          the listener has actually earned the double, which teaches the rule
          far better than the sentence does. */}
      <p
        className={`motr-label mt-1.5 flex shrink-0 items-center justify-center gap-2 whitespace-nowrap transition-all ${
          countsDouble
            ? "border-gold/50 bg-gold/10 text-gold rounded-full border px-3 py-0.5 text-[0.62rem]"
            : "text-[0.55rem]"
        }`}
      >
        <Note className="text-gold h-3 w-3" />
        {countsDouble ? (
          <span>This vote counts double</span>
        ) : (
          <>
            {/* Kept short deliberately: the line is nowrap so it can never
                add a second row, which means it must still fit a 320px
                phone without pushing the page sideways. */}
            <span className="md:hidden">Full listens count double</span>
            <span className="hidden md:inline">
              ← Nope · → Like · Space to play · full listens count double
            </span>
          </>
        )}
        <Note className="text-gold h-3 w-3" />
      </p>
    </div>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}
