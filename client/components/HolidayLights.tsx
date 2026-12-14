"use client";

import { useSyncExternalStore } from "react";

/**
 * A string of twinkling lights around the edge of the screen, for the
 * holiday season only. Switches itself off after HOLIDAY_LIGHTS_UNTIL.
 *
 * Built to cost next to nothing:
 *  - plain elements, no images, video or canvas;
 *  - only opacity is animated, which phones hand to the graphics chip; each
 *    bulb's glow is drawn once and never animated;
 *  - removed entirely while the app is in the background, so nothing runs;
 *  - steady, not twinkling, for anyone who has asked for reduced motion.
 *
 * It never gets in the way: taps and swipes pass straight through it, and
 * the bulbs keep to the outer few pixels, inside the padding every screen
 * already leaves around its text and buttons. The count follows the
 * screen's size, so phones, tablets and desktops all get an even string.
 */
const HOLIDAY_LIGHTS_UNTIL = new Date("2027-01-02T06:00:00Z"); // end of 1 January, Central

/** Checked once when the app loads, which is often enough for a season. */
const SEASON_OVER = Date.now() >= HOLIDAY_LIGHTS_UNTIL.getTime();

const COLORS = ["#ff4d4d", "#ffd23f", "#3ddc84", "#4da3ff", "#ff7ad9"];

type Size = { w: number; h: number; visible: boolean };
let cached: Size = { w: 0, h: 0, visible: false };

function read(): Size {
  const next = {
    w: window.innerWidth,
    h: window.innerHeight,
    visible: document.visibilityState === "visible",
  };
  if (next.w !== cached.w || next.h !== cached.h || next.visible !== cached.visible) cached = next;
  return cached;
}

function subscribe(onChange: () => void) {
  window.addEventListener("resize", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}

const SERVER: Size = { w: 0, h: 0, visible: false };

export default function HolidayLights() {
  const { w, h, visible } = useSyncExternalStore(subscribe, read, () => SERVER);
  if (SEASON_OVER || !visible || w === 0) return null;

  // Bulbs further apart on bigger screens, so a desktop isn't crowded.
  const gap = w >= 1024 ? 56 : w >= 640 ? 46 : 38;
  const across = Math.max(4, Math.round(w / gap));
  const down = Math.max(6, Math.round(h / gap));

  let n = 0;
  const bulbs = (count: number, edge: "top" | "bottom" | "left" | "right") =>
    Array.from({ length: count }, (_, i) => {
      const k = n++;
      const along = `${((i + 0.5) / count) * 100}%`;
      const color = COLORS[k % COLORS.length];
      // Different timing for each bulb, so the string twinkles unevenly.
      const style: React.CSSProperties = {
        background: color,
        boxShadow: `0 0 6px 1px ${color}`,
        animationDuration: `${1.6 + ((k * 7) % 10) / 10}s`,
        animationDelay: `${-((k * 0.37) % 2.4)}s`,
        ...(edge === "top" || edge === "bottom" ? { left: along } : { top: along }),
      };
      return <span key={`${edge}-${i}`} className={`holiday-bulb holiday-bulb-${edge}`} style={style} />;
    });

  return (
    <div aria-hidden className="holiday-lights">
      <div className="holiday-wire holiday-wire-top">{bulbs(across, "top")}</div>
      <div className="holiday-wire holiday-wire-bottom">{bulbs(across, "bottom")}</div>
      <div className="holiday-wire holiday-wire-left">{bulbs(down, "left")}</div>
      <div className="holiday-wire holiday-wire-right">{bulbs(down, "right")}</div>
    </div>
  );
}
