"use client";

import { useEffect, useRef, useState } from "react";

/** The tallest unit asked for, and the shortest worth showing. */
const TALLEST = 600;
const SHORTEST = 250;

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

/**
 * A desktop-only ad in the empty gutter beside the card.
 *
 * Only from 1280px up. Below that the gutter is narrower than the unit and
 * showing one would squeeze the card, which is the thing people came for.
 *
 * Kept well clear of the card rather than tucked against it. A swipe on
 * desktop is a mouse drag, and an ad sitting under where someone starts that
 * drag is a stream of accidental clicks: Google counts those as invalid
 * traffic, and enough of them costs the account rather than the placement.
 *
 * Nothing renders without a slot id, so this is safe to ship before the unit
 * exists in AdSense.
 */
export default function SideRail({
  client,
  slot,
  side,
}: {
  client?: string;
  slot?: string;
  side: "left" | "right";
}) {
  const pushed = useRef(false);

  // Hiding the rail with CSS still left the <ins> in the page at zero width,
  // and the push below ran anyway, so every phone logged
  // "adsbygoogle.push() error: No slot size for availableWidth=0".
  // Matching the breakpoint in JS means the element is never created at all
  // below it, which is also one less ad request on mobile.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1280px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  /**
   * Where the ad sits and how tall it is, from the room under the header.
   *
   * It was centred on the window at a fixed 600, which on a laptop slid its
   * top, and the "Sponsored" label with it, underneath the header. Measured
   * once: the header only ever gets shorter afterwards (the sale banner being
   * closed), and an ad must not change size after it has loaded.
   */
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    if (!wide || box) return;
    const id = window.requestAnimationFrame(() => {
      const header = document.querySelector(".motr-header");
      const top = Math.round(header?.getBoundingClientRect().bottom ?? 160) + 12;
      // 24 for the label, 20 so it never touches the bottom of the window.
      const height = Math.min(TALLEST, window.innerHeight - top - 44);
      setBox({ top, height });
    });
    return () => window.cancelAnimationFrame(id);
  }, [wide, box]);
  const fits = box !== null && box.height >= SHORTEST;

  useEffect(() => {
    // Never push into something that is not on screen with a real width.
    if (!client || !slot || !wide || !fits) return;
    // Strict mode mounts twice in development; pushing the same slot twice
    // makes AdSense log "already have ads in them" and render nothing.
    if (pushed.current) return;
    pushed.current = true;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // A blocked or failed ad must never break the page.
    }
  }, [client, slot, wide, fits]);

  if (!client || !slot || !wide || !fits || !box) return null;

  return (
    <aside
      aria-label="Advertisement"
      style={{ top: box.top }}
      className={`pointer-events-auto fixed z-10 block ${
        side === "left" ? "left-6 2xl:left-10" : "right-6 2xl:right-10"
      }`}
    >
      {/* 160 wide from 1280px, 300 from 1536px. The gutter beside the card is
          around 600px on a normal desktop, so the wider unit fits with room
          to spare and is worth appreciably more than a skyscraper. One
          responsive unit rather than two fixed ones, so the page makes a
          single ad request either way. The 2px over each size is the border:
          without it the unit had 158 to work with, too narrow for a 160 ad,
          so Google sent 120s with a white strip beside them. */}
      <div className="border-edge bg-surface w-[162px] overflow-hidden rounded-xl border 2xl:w-[302px]">
        <p className="motr-label text-muted/70 px-2 pb-1 pt-1.5 text-center text-[0.6rem]">
          Sponsored
        </p>
        <ins
          className="adsbygoogle block"
          style={{ display: "block", width: "100%", height: box.height }}
          data-ad-client={client}
          data-ad-slot={slot}
        />
      </div>
    </aside>
  );
}
