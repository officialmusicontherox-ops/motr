"use client";

import { safeLocal } from "@/lib/storage";
import { Bolt, Cross } from "./icons";

/**
 * Which of MOTR's own cards the Battles tab shows this visit. It takes
 * turns with the Spotlight card from one visit to the next, so a listener
 * still sees at most one card a visit, never two.
 */
const TURN_KEY = "motr_battles_card_turn";

export function nextBattlesCard(): "spotlight" | "boost" {
  const last = safeLocal.getItem(TURN_KEY);
  const now = last === "spotlight" ? "boost" : "spotlight";
  safeLocal.setItem(TURN_KEY, now);
  return now;
}

/**
 * The Battle Boost card on the Battles tab, for the artists who vote there.
 * Laid out like the Spotlight card, buttons only, and it leads to the
 * artist page, where the song is picked and paid for.
 */
export default function BoostCard({
  onDismiss,
  nextLabel = "Next battle",
}: {
  onDismiss: () => void;
  nextLabel?: string;
}) {
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col select-none md:mt-2">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="border-gold/40 bg-surface relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] border shadow-2xl">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-56"
            style={{
              background:
                "radial-gradient(ellipse at 50% 0%, color-mix(in srgb, var(--color-gold, #dcb55f) 22%, transparent), transparent 70%)",
            }}
          />

          <div className="border-edge relative flex shrink-0 items-center justify-between border-b px-4 py-2.5">
            <span className="motr-label text-gold">For artists</span>
            <button
              onClick={onDismiss}
              aria-label="Close"
              className="text-muted hover:text-ink flex items-center gap-1.5 text-xs font-semibold transition"
            >
              Skip
              <Cross className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto px-5 py-3 text-center">
            <div className="border-gold/50 bg-gold/10 text-gold mb-3 flex h-12 w-12 shrink-0 items-center justify-center rounded-full border md:h-16 md:w-16 [@media(max-height:740px)]:hidden">
              <Bolt className="h-6 w-6 md:h-8 md:w-8" />
            </div>
            <p className="font-display text-ink text-xl uppercase leading-tight tracking-wide md:text-3xl">
              Give your song another battle
            </p>
            <p className="text-muted mt-2 max-w-xs text-sm leading-snug md:max-w-sm">
              Battle Boost puts one of your songs into an extra battle for $5. It&apos;s matched with
              another artist, in any genre, and moved toward the front for listeners.
            </p>
            <p className="text-muted/80 mt-3 max-w-xs text-[0.65rem] leading-snug">
              Still a blind vote, so a win isn&apos;t guaranteed. Pick your song on your artist page.
            </p>
            <p className="text-ink mt-2 text-[0.7rem] font-semibold leading-snug">
              All sales are final. Battle Boosts are non-refundable.
            </p>
          </div>
        </div>
      </div>

      <div className="relative z-10 mt-3 flex shrink-0 items-center justify-center gap-3">
        <button
          type="button"
          onClick={onDismiss}
          className="border-edge bg-surface-2 text-muted hover:border-gold hover:text-gold flex flex-1 items-center justify-center gap-2 rounded-2xl border py-3 transition"
        >
          <Cross className="h-5 w-5" />
          <span className="text-left leading-tight">
            <span className="motr-verdict block text-lg">Skip</span>
            <span className="text-muted block text-[0.6rem] uppercase tracking-widest">{nextLabel}</span>
          </span>
        </button>
        <a
          href="/artist"
          className="border-gold bg-gold text-bg flex flex-1 items-center justify-center gap-2 rounded-2xl border py-3 transition hover:opacity-90"
        >
          <Bolt className="h-5 w-5" />
          <span className="text-left leading-tight">
            <span className="motr-verdict block text-lg">Boost</span>
            <span className="block text-[0.6rem] uppercase tracking-widest opacity-80">Your artist page</span>
          </span>
        </a>
      </div>
    </div>
  );
}
