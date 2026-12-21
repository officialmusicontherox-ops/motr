"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Prints what the phone tells the page about its screen. Nothing personal:
 * sizes, safe-area insets, and whether it runs as the home-screen app.
 *
 * Probes are elements sized or padded with the CSS value being read, then
 * measured, because env() and the viewport units cannot be read directly.
 * The red bar is pinned to bottom: 0, so the screenshot shows where the
 * phone says the bottom is.
 */
type Row = [string, string];

export default function ScreenCheck() {
  const safe = useRef<HTMLDivElement>(null);
  const svh = useRef<HTMLDivElement>(null);
  const lvh = useRef<HTMLDivElement>(null);
  const dvh = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const oldFrame = useRef<HTMLDivElement>(null);
  const oldBar = useRef<HTMLDivElement>(null);
  const newFrame = useRef<HTMLDivElement>(null);
  const newBar = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    const read = () => {
      const s = safe.current ? getComputedStyle(safe.current) : null;
      const px = (n: number | undefined) => (n === undefined ? "?" : `${Math.round(n)}`);
      const nav = navigator as Navigator & { standalone?: boolean };
      const ios = navigator.userAgent.match(/OS (\d+[_\d]*) like Mac/);
      setRows([
        ["Home-screen app (display-mode)", matchMedia("(display-mode: standalone)").matches ? "yes" : "no"],
        ["Home-screen app (iOS flag)", nav.standalone === undefined ? "n/a" : nav.standalone ? "yes" : "no"],
        ["iOS version", ios ? ios[1].replace(/_/g, ".") : "not iOS"],
        ["Screen height", px(screen.height)],
        ["Screen width", px(screen.width)],
        ["Window height (innerHeight)", px(innerHeight)],
        ["Page height (clientHeight)", px(document.documentElement.clientHeight)],
        ["Visible height (visualViewport)", px(window.visualViewport?.height)],
        ["100svh", px(svh.current?.getBoundingClientRect().height)],
        ["100lvh", px(lvh.current?.getBoundingClientRect().height)],
        ["100dvh", px(dvh.current?.getBoundingClientRect().height)],
        ["Safe area top", s ? s.paddingTop : "?"],
        ["Safe area bottom", s ? s.paddingBottom : "?"],
        ["Red bar bottom edge", px(bar.current?.getBoundingClientRect().bottom)],
        ["Pixel ratio", String(devicePixelRatio)],
        ["Old Discover frame bottom", px(oldFrame.current?.getBoundingClientRect().bottom)],
        ["Old Discover menu bottom", px(oldBar.current?.getBoundingClientRect().bottom)],
        ["New Discover frame bottom", px(newFrame.current?.getBoundingClientRect().bottom)],
        ["New Discover menu bottom", px(newBar.current?.getBoundingClientRect().bottom)],
      ]);
    };
    read();
    const t = setTimeout(read, 800);
    addEventListener("resize", read);
    window.visualViewport?.addEventListener("resize", read);
    return () => {
      clearTimeout(t);
      removeEventListener("resize", read);
      window.visualViewport?.removeEventListener("resize", read);
    };
  }, []);

  return (
    <div className="bg-bg text-ink min-h-screen px-5 pb-24" style={{ paddingTop: "calc(env(safe-area-inset-top) + 1rem)" }}>
      <h1 className="font-display text-xl uppercase tracking-wide">Screen check</h1>
      <p className="text-muted mt-1 text-sm">Take one screenshot of this whole screen.</p>
      <table className="mt-4 w-full text-sm">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-edge border-b">
              <td className="text-muted py-1.5 pr-3">{k}</td>
              <td className="py-1.5 text-right font-mono font-semibold">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <a href="/admin" className="text-gold mt-5 inline-block text-sm font-semibold">
        Back to admin
      </a>

      <div
        ref={safe}
        aria-hidden
        className="pointer-events-none invisible fixed left-0 top-0"
        style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
      />
      <div ref={svh} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 w-px" style={{ height: "100svh" }} />
      <div ref={lvh} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 w-px" style={{ height: "100lvh" }} />
      <div ref={dvh} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 w-px" style={{ height: "100dvh" }} />
      {/* Copies of the Discover frame, before and after the fix, each with
          a menu pinned to its bottom the way the real tab bar is. */}
      <div ref={oldFrame} aria-hidden className="pointer-events-none invisible fixed inset-0 overflow-y-auto">
        <div ref={oldBar} className="fixed inset-x-0 bottom-0 h-1" />
      </div>
      <div ref={newFrame} aria-hidden className="shell-fill pointer-events-none invisible fixed inset-0 overflow-y-auto">
        <div ref={newBar} className="fixed inset-x-0 bottom-0 h-1" />
      </div>
      <div ref={bar} aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 h-2 bg-red-600" />
    </div>
  );
}
