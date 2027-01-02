"use client";

import { useRef, useState } from "react";
import {
  BUNDLES,
  SPOTLIGHT_SPAN,
  centsNow,
  creditsNow,
  price,
  spotlightsLabel,
} from "@/lib/spotlightBundles";
import { safeSession } from "@/lib/storage";
import { Cross, Note } from "./icons";

const SWIPE_THRESHOLD = 100;
const EXIT_DISTANCE = 600;

/**
 * Once per visit on Discover. Session storage, so a new visit shows it again
 * and moving between tracks in the same visit never does. Battles shows it
 * more often, on its own count (BattleView).
 */
const SEEN_KEY = {
  discover: "motr_spotcard_discover",
} as const;

export function spotlightCardSeen(where: keyof typeof SEEN_KEY) {
  return safeSession.getItem(SEEN_KEY[where]) === "1";
}

export function markSpotlightCardSeen(where: keyof typeof SEEN_KEY) {
  safeSession.setItem(SEEN_KEY[where], "1");
}

/**
 * MOTR's own card in the rotation: what a Spotlight is and how to get one.
 *
 * Shaped and placed like the ad card so the habit already formed still
 * works, but it is plainly not a song: no Like or Nope, nothing that reads
 * as a vote. A Spotlight is promotion, never a vote, and this card says so.
 */
export default function SpotlightCard({
  onDismiss,
  nextLabel = "Back to music",
  swipe = true,
}: {
  onDismiss: () => void;
  nextLabel?: string;
  /** False on Battles, where nothing is swiped: buttons only. */
  swipe?: boolean;
}) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const startX = useRef(0);

  function leave(direction: -1 | 1) {
    setDx(direction * EXIT_DISTANCE);
    setTimeout(onDismiss, 180);
  }

  async function buy(id: string) {
    setBusy(id);
    try {
      const res = await fetch("/api/spotlight/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bundle: id }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.url) {
        window.location.assign(d.url);
        return;
      }
      setClosed(true);
    } catch {
      setClosed(true);
    } finally {
      setBusy(null);
    }
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!swipe) return;
    // Taps on the price buttons and links stay taps.
    if ((e.target as HTMLElement).closest("button, a")) return;
    setDragging(true);
    startX.current = e.clientX;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    if (dragging) setDx(e.clientX - startX.current);
  }

  function onPointerUp() {
    if (!dragging) return;
    setDragging(false);
    if (Math.abs(dx) > SWIPE_THRESHOLD) leave(dx > 0 ? 1 : -1);
    else setDx(0);
  }

  return (
    // Sized like whatever it stands in for: the song card on Discover (a
    // phone-width card, a wide 26rem one on desktop) and the full battle area
    // on Battles.
    <div
      className={`mx-auto flex min-h-0 w-full flex-1 flex-col select-none ${
        swipe ? "max-w-sm md:max-w-2xl md:justify-center" : "max-w-3xl md:mt-2"
      }`}
    >
      <div
        className={`relative flex min-h-0 flex-1 flex-col ${swipe ? "md:h-[26rem] md:flex-none" : ""}`}
      >
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          style={{
            transform: `translateX(${dx}px) rotate(${dx / 22}deg)`,
            transition: dragging ? "none" : "transform 180ms ease-out",
            // As the song card does: the card owns the gesture, so a drag
            // can't also pull or pan the page underneath it.
            touchAction: swipe ? "none" : "pan-y",
          }}
          className={`border-gold/40 bg-surface relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] border shadow-2xl ${
            swipe ? "cursor-grab active:cursor-grabbing" : ""
          }`}
        >
          {/* A soft gold light from the top, in either theme. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-56"
            style={{
              background:
                "radial-gradient(ellipse at 50% 0%, color-mix(in srgb, var(--color-gold, #dcb55f) 22%, transparent), transparent 70%)",
            }}
          />

          <div className="border-edge relative flex shrink-0 items-center justify-between border-b px-4 py-2.5">
            <span className="motr-label text-gold">From MOTR</span>
            <button
              onClick={onDismiss}
              aria-label="Close"
              className="text-muted hover:text-ink flex items-center gap-1.5 text-xs font-semibold transition"
            >
              Skip
              <Cross className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Stacked on a phone; side by side on desktop, the way the song
              card puts its artwork beside its details. */}
          {/* Sized to fit a phone's card without scrolling. If a very short
              screen still runs out of room, it scrolls from the top rather
              than cutting the heading off. */}
          <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto px-5 py-3 text-center md:flex-row md:gap-8 md:px-8 md:py-4">
            <div className="flex flex-col items-center md:w-1/2">
              {/* Dropped on short phones, where the room goes to the prices. */}
              <div className="border-gold/50 bg-gold/10 text-gold mb-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border md:mb-4 md:h-16 md:w-16 [@media(max-height:740px)]:hidden">
                <Note className="h-5 w-5 md:h-8 md:w-8" />
              </div>

              <p className="font-display text-ink text-xl uppercase leading-tight tracking-wide md:text-3xl">
                Put an artist in the Spotlight
              </p>
              <p className="text-muted mt-1.5 max-w-xs text-sm leading-snug">
                Swipe up on a song you love and that artist goes on the
                Spotlight tab for {SPOTLIGHT_SPAN}, named, where everyone sees
                them.
              </p>
            </div>

            <div className="flex w-full flex-col items-center md:w-1/2">
              {closed ? (
                <p className="text-muted mt-4 text-sm md:mt-0">
                  Spotlights aren&apos;t on sale just yet. Check back shortly.
                </p>
              ) : (
                <div className="mt-3 grid w-full max-w-xs grid-cols-3 gap-2 md:mt-0">
                  {BUNDLES.map((b) => {
                    const best = "note" in b && b.note === "Most popular";
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => buy(b.id)}
                        disabled={busy !== null}
                        className={`flex flex-col items-center rounded-2xl border px-2 py-2.5 transition disabled:opacity-40 ${
                          best
                            ? "border-gold bg-gold/10"
                            : "border-edge bg-surface-2 hover:border-gold"
                        }`}
                      >
                        <span className="text-gold text-xl font-bold tabular-nums leading-none">
                          {busy === b.id ? "..." : price(centsNow(b.id))}
                        </span>
                        <span className="text-ink mt-1.5 text-[0.7rem] font-semibold leading-tight">
                          {spotlightsLabel(creditsNow(b.id))}
                        </span>
                        {creditsNow(b.id) > b.credits ? (
                          <span className="text-gold mt-1 text-[0.55rem] font-bold uppercase tracking-widest">
                            Double
                          </span>
                        ) : "note" in b && b.note && (
                          <span className="text-gold mt-1 text-[0.55rem] font-bold uppercase tracking-widest">
                            {b.note}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <p className="text-ink mt-3 text-xs font-semibold">
                Artists: Spotlight your own song.
              </p>

              <p className="text-ink mt-2 text-xs font-semibold">
                All sales are final. Spotlights are non-refundable.
              </p>

              {/* No separate "see who's in the Spotlight" link: the gold
                  Spotlight button under the card goes to the same place. */}
              <p className="text-muted/80 mt-2 max-w-xs text-[0.65rem] leading-snug">
                A Spotlight is promotion, never a vote. It never counts toward
                the charts.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="relative z-10 mt-3 flex shrink-0 items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => leave(-1)}
          className="border-edge bg-surface-2 text-muted hover:border-gold hover:text-gold flex flex-1 items-center justify-center gap-2 rounded-2xl border py-3 transition"
        >
          <Cross className="h-5 w-5" />
          <span className="text-left leading-tight">
            <span className="motr-verdict block text-lg">Skip</span>
            <span className="text-muted block text-[0.6rem] uppercase tracking-widest">
              {nextLabel}
            </span>
          </span>
        </button>
        <a
          href="/spotlight"
          className="border-gold bg-gold text-bg flex flex-1 items-center justify-center gap-2 rounded-2xl border py-3 transition hover:opacity-90"
        >
          <Note className="h-5 w-5" />
          <span className="text-left leading-tight">
            <span className="motr-verdict block text-lg">Spotlight</span>
            <span className="block text-[0.6rem] uppercase tracking-widest opacity-80">
              Open the tab
            </span>
          </span>
        </a>
      </div>
    </div>
  );
}
