"use client";

import Image from "next/image";
import { FULL_LISTEN_MS } from "@/lib/economics";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import HolidayLights from "./HolidayLights";
import MotrMenu from "./MotrMenu";
import InstallApp from "./InstallApp";
import SaleBanner from "./SaleBanner";
import { Bolt, Bookmark, Disc, Menu, Waveform, Note } from "./icons";
import PullToRefresh from "./PullToRefresh";
import SideRail from "./SideRail";
import { useUnseenSaves } from "@/lib/savedCount";
import { useUnseenBadges } from "@/lib/badgeNotices";

/**
 * Ad slots for the desktop gutters.
 *
 * Each side has its own so one can run while the other stays off: three units
 * on a page whose content is a single song card is a lot to ask of Google's
 * "valuable inventory" rule, and starting with one is the cheaper bet.
 */
const ADSENSE_CLIENT = process.env.NEXT_PUBLIC_ADSENSE_CLIENT;
const ADSENSE_RAIL_RIGHT = process.env.NEXT_PUBLIC_ADSENSE_RAIL_RIGHT;
const ADSENSE_RAIL_LEFT = process.env.NEXT_PUBLIC_ADSENSE_RAIL_LEFT;

// Only what a fan can actually use. Curating needs an approved account, so
// it sits in the menu rather than taking a quarter of the main navigation.
const TABS = [
  { href: "/", label: "Discover", Icon: Disc },
  // Second, next to the other way of judging music. Six items is the most
  // a phone's bottom bar holds, which is why the labels below are set a
  // little tighter than they were at five.
  { href: "/battles", label: "Battles", Icon: Bolt },
  { href: "/saved", label: "Saved", Icon: Bookmark },
  { href: "/charts", label: "Charts", Icon: Waveform },
  { href: "/spotlight", label: "Spotlight", Icon: Note },
];

/**
 * The running total, sitting on the Saved tab the way an unread count sits on
 * a mail icon.
 *
 * It is the only place in the feed loop that shows someone what they have
 * built up, and it animates on change so a save registers as having gone
 * somewhere rather than the card merely disappearing.
 */
function SavedBadge({ count }: { count: number }) {
  const [bumped, setBumped] = useState(false);
  const previous = useRef(count);

  useEffect(() => {
    if (count > previous.current) {
      setBumped(true);
      const t = setTimeout(() => setBumped(false), 420);
      previous.current = count;
      return () => clearTimeout(t);
    }
    previous.current = count;
  }, [count]);

  if (count < 1) return null;
  return (
    <span
      aria-hidden
      className={`bg-gold text-bg pointer-events-none absolute -top-1.5 -right-2.5 min-w-[1.05rem] rounded-full px-1 text-center text-[0.6rem] font-bold leading-[1.05rem] tabular-nums transition-transform duration-200 ${
        bumped ? "scale-125" : "scale-100"
      }`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * App chrome: brand header, an optional clip scrubber, and a fixed bottom
 * tab bar. Content scrolls between them.
 */
export default function MotrShell({
  children,
  clip,
  fill = false,
  logo = true,
}: {
  children: React.ReactNode;
  /**
   * False on a page that carries its own lettering, to leave the logo off
   * on a phone. Battles has the BATTLES mark in the same neon, and on a
   * phone the two stack directly on top of each other, which was one piece
   * of neon too many. On a laptop the nav row sits between them and the
   * logo stays.
   */
  logo?: boolean;
  clip?: { currentTime: number; duration: number } | null;
  /**
   * Locks the page to exactly one screen with no scrolling. The swipe feed
   * is a single card you act on — scrolling it means the buttons can sit
   * below the fold, and a vertical drag fights the horizontal swipe. Saved
   * and Curate are lists and genuinely need to scroll, so they don't set it.
   */
  fill?: boolean;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const savedCount = useUnseenSaves();
  const badgeCount = useUnseenBadges();
  const pct = clip
    ? Math.min(100, (clip.currentTime / (clip.duration || 30)) * 100)
    : 0;

  /**
   * A full-screen page must not let the document scroll behind it.
   *
   * The shell sizes itself to the viewport, but if that measurement comes out
   * even slightly tall the body overflows and the whole shell — logo and all —
   * gets pushed up out of view. Sticky doesn't save it, because what moved is
   * the document, not the shell's own scroll box. Locking the body means the
   * top of the page is always the top of the page.
   */
  //
  // Not in the home-screen app. There iOS (seen on 18.7) lays out the page
  // 47px shorter than the screen, the status bar's height, and with the body
  // locked it pinned the tab bar and the lights to that short bottom,
  // leaving an empty band under the tab bar. The screen-check page, which
  // has no lock, put bottom: 0 at the true bottom. The shell is pinned to
  // all four edges, so there is nothing in the document to scroll anyway.
  useEffect(() => {
    if (!fill || window.matchMedia("(display-mode: standalone)").matches) return;
    const { style } = document.body;
    const previous = style.overflow;
    style.overflow = "hidden";
    return () => {
      style.overflow = previous;
    };
  }, [fill]);

  return (
    <PullToRefresh>
    <div
      className={`bg-bg pt-safe flex flex-col ${
        // dvh, not vh: on mobile the browser's own chrome makes vh taller
        // than what you can actually see, which is itself a cause of scroll.
        // Auto rather than hidden: when it all fits there is nothing to
        // scroll and no scrollbar, but on a landscape phone the buttons stay
        // reachable instead of being clipped away.
        //
        // Pinned to all four edges rather than given a viewport height.
        // After the Spotlight card was skipped on an iPhone, the screen
        // came out about 120px short, with an empty band above the tab bar
        // until the app was closed: the measured height had gone wrong.
        // Edges don't depend on that measurement.
        fill ? "fixed inset-0 overflow-y-auto" : "min-h-screen"
      }`}
    >
      <MotrMenu open={menuOpen} onClose={() => setMenuOpen(false)} />
      <HolidayLights />
      <InstallApp />
      <SaleBanner />

      {/* Pinned: the menu button must never scroll out of reach. */}
      <header
        className={`bg-bg/95 sticky top-0 z-30 flex shrink-0 flex-col items-center px-5 pb-1.5 pt-3 backdrop-blur ${
          fill ? "pt-2" : ""
        }`}
      >
        <Link href="/" aria-label="MOTR home" className={logo ? "" : "hidden md:block"}>
          <Image
            src="/motr-logo.png"
            alt="MOTR"
            width={1000}
            height={550}
            priority
            className={fill ? "h-14 w-auto sm:h-16" : "h-20 w-auto"}
          />
        </Link>

        {/* Desktop gets a real nav row. A fixed bottom bar is a phone idiom —
            on a laptop it strands the controls at the bottom of a big screen. */}
        <nav className="border-edge mt-3 hidden w-full max-w-2xl items-center justify-center gap-1 border-t pt-2 md:flex">
          {TABS.map(({ href, label, Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-2 text-[0.68rem] font-semibold uppercase tracking-[0.12em] transition ${
                  active ? "bg-surface-2 text-gold" : "text-muted hover:text-ink"
                }`}
              >
                <span className="relative flex items-center">
                  <Icon className="h-4 w-4" />
                  {href === "/saved" && <SavedBadge count={savedCount} />}
                </span>
                {label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className={`flex items-center gap-2 rounded-full px-3 py-2 text-[0.68rem] font-semibold uppercase tracking-[0.12em] transition ${
              menuOpen ? "bg-surface-2 text-gold" : "text-muted hover:text-ink"
            }`}
          >
            {/* Badges moved into the menu, so its unread count moves with
                it. Without this a new badge would unlock silently. Pinned to
                the icon like Saved's, or it floats to the bar's corner. */}
            <span className="relative flex items-center">
              <Menu className="h-4 w-4" />
              {badgeCount > 0 && <SavedBadge count={badgeCount} />}
            </span>
            Menu
          </button>
        </nav>

        {clip &&
          (() => {
            // The rule is worth two votes, so it deserves to be visible on the
            // thing people are already watching. A sentence under the card
            // gets read once and forgotten; a target on the progress bar
            // teaches it while they listen, and rewards them when they reach
            // it. This is the whole reason someone would sit through 30
            // seconds instead of deciding at four.
            const doubleAt = (FULL_LISTEN_MS / ((clip.duration || 30) * 1000)) * 100;
            const earned = clip.currentTime * 1000 >= FULL_LISTEN_MS;

            return (
              <div className="mt-3 w-full max-w-sm">
                <p
                  className={`motr-label text-center transition-colors ${
                    earned ? "text-gold" : ""
                  }`}
                >
                  {earned ? "Counts double" : "Listening to clip"}
                </p>
                <p className="mt-1 text-center text-sm tabular-nums">
                  <span className="text-gold font-semibold">{fmt(clip.currentTime)}</span>
                  <span className="text-muted"> / {fmt(clip.duration || 30)}</span>
                  {!earned && (
                    <span className="text-muted/70"> · 2× at {fmt(FULL_LISTEN_MS / 1000)}</span>
                  )}
                </p>
                <div className="bg-surface-2 relative mt-2 h-1 w-full rounded-full">
                  <div
                    className={`h-1 rounded-full ${earned ? "bg-gold" : "bg-gold/60"}`}
                    style={{ width: `${pct}%`, transition: "width 200ms linear" }}
                  />
                  {/* Where the double begins. Visible from the first second,
                      so it reads as a goal rather than a surprise. */}
                  <span
                    className={`absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-full ${
                      earned ? "bg-gold" : "bg-muted/60"
                    }`}
                    style={{ left: `${doubleAt}%` }}
                    aria-hidden="true"
                  />
                  <span
                    className={`bg-gold absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow transition-all ${
                      earned ? "h-4 w-4 ring-2 ring-[color:var(--motr-gold)]/40" : "h-3.5 w-3.5"
                    }`}
                    style={{ left: `${pct}%`, transition: "left 200ms linear" }}
                  />
                </div>
              </div>
            );
          })()}
      </header>

      {/* Desktop only, and only where the gutter is genuinely wide enough.
          Separate slots per side so each can be switched on by itself and
          reported on separately. */}
      <SideRail client={ADSENSE_CLIENT} slot={ADSENSE_RAIL_RIGHT} side="right" />
      <SideRail client={ADSENSE_CLIENT} slot={ADSENSE_RAIL_LEFT} side="left" />

      {/* Bottom padding clears the fixed tab bar so actions never sit under it. */}
      <main
        className={
          fill
            ? // min-h-0 lets this shrink below its content, which is what
              // allows the card inside to size itself to the space left.
              "pb-nav flex min-h-0 flex-1 flex-col items-center px-5 pt-2 md:px-8 md:pb-4"
            : "pb-nav-tall flex flex-1 flex-col items-center px-5 pt-4 md:px-8 md:pb-16"
        }
      >
        {children}
      </main>

      <nav className="border-edge bg-bg/95 pb-safe fixed inset-x-0 bottom-0 z-20 border-t backdrop-blur md:hidden">
        <ul className="mx-auto flex max-w-md">
          {TABS.map(({ href, label, Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <li key={href} className="flex-1">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex flex-col items-center gap-1.5 py-3 text-[0.56rem] font-semibold uppercase tracking-[0.06em] transition ${
                    active ? "text-gold" : "text-muted hover:text-ink"
                  }`}
                >
                  <span className="relative flex items-center">
                    <Icon className="h-[18px] w-[18px]" />
                    {href === "/saved" && <SavedBadge count={savedCount} />}
                  </span>
                  {label}
                  <span
                    className={`bg-gold h-0.5 w-6 rounded-full transition-opacity ${
                      active ? "opacity-100" : "opacity-0"
                    }`}
                  />
                </Link>
              </li>
            );
          })}

          {/* Sits with the other destinations rather than off on its own. */}
          <li className="flex-1">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className={`flex w-full flex-col items-center gap-1.5 py-3 text-[0.56rem] font-semibold uppercase tracking-[0.06em] transition ${
                menuOpen ? "text-gold" : "text-muted hover:text-ink"
              }`}
            >
              <span className="relative flex items-center">
                <Menu className="h-[18px] w-[18px]" />
                {badgeCount > 0 && <SavedBadge count={badgeCount} />}
              </span>
              Menu
              <span
                className={`bg-gold h-0.5 w-6 rounded-full transition-opacity ${
                  menuOpen ? "opacity-100" : "opacity-0"
                }`}
              />
            </button>
          </li>
        </ul>
      </nav>
    </div>
    </PullToRefresh>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}
