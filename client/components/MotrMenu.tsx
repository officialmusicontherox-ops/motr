"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowOut, Disc, Doc, Info, Mail, Plus, Seal, Shield, User } from "./icons";
import InstallApp from "./InstallApp";
import { canVibrate, feedbackEnabled, setFeedbackEnabled, swipeFeedback } from "@/lib/feedback";
import { safeLocal } from "@/lib/storage";

const LINKS = [
  // Moved out of the tab bar on 10 Nov 2026 to make room for Spotlight: five
  // labelled tabs is too many on a phone. Its unread count now rides on the
  // menu button, so an unlocked badge is still noticed.
  // First, so the menu is always a way back to the main screen from
  // anywhere, including pages reached from the menu itself.
  // Each with its own icon, so the list can be scanned rather than read.
  { href: "/", label: "Home", note: "Back to Discover", Icon: Disc },
  { href: "/badges", label: "Your badges", note: "What you have unlocked so far", Icon: Seal },
  { href: "/submit", label: "Submit your song", note: "Free. Spotify or Apple Music link", Icon: Plus },
  { href: "/artist", label: "Your artist page", note: "Your songs, stats and battle", Icon: User },
  { href: "/faq", label: "How it works", note: "Thirty seconds, no names, your call", Icon: Info },
  { href: "/contact", label: "Contact", note: "Questions, press, support", Icon: Mail },
  { href: "/privacy", label: "Privacy", note: "What we collect and why", Icon: Shield },
  { href: "/terms", label: "Terms", note: "What you agree to by using MOTR", Icon: Doc },
];

export default function MotrMenu({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  // Escape to dismiss, and don't let the page scroll behind the drawer.
  const [signingOut, setSigningOut] = useState(false);
  const [light, setLight] = useState(false);

  // Read from the document rather than from storage: the inline script in
  // layout.tsx has already applied the saved theme by now, so the DOM is the
  // one source that can't disagree with what's on screen.
  const [cues, setCues] = useState(true);
  const [who, setWho] = useState<string | null>(null);
  const [buzzes, setBuzzes] = useState(false);

  useEffect(() => {
    setLight(document.documentElement.getAttribute("data-theme") !== "dark");
  }, []);

  // Read once on mount for the same reason the theme is: the stored value is
  // not available during the server render.
  useEffect(() => {
    setCues(feedbackEnabled());
    setBuzzes(canVibrate());
    // "Sign in" with no sign of whether you already are is the same screen
    // either way, which is why it was impossible to tell.
    try {
      const id = safeLocal.getItem("md_fan_id");
      if (!id) return;
      void fetch(`/api/fans/${id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setWho(d?.fan?.emailHint ?? null))
        .catch(() => {});
    } catch {
      // Storage refused; the menu just won't name the account.
    }
  }, [open]);

  function toggleCues() {
    const next = !cues;
    setCues(next);
    setFeedbackEnabled(next);
    // Play the thing being switched on, so the label is not the only way to
    // find out what it does.
    if (next) swipeFeedback("RIGHT");
  }

  function toggleTheme() {
    const next = !light;
    setLight(next);
    const root = document.documentElement;
    if (next) root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", "dark");
    try {
      safeLocal.setItem("motr_theme", next ? "light" : "dark");
    } catch {
      // A private window can refuse storage. The theme still applies for
      // this session; it just won't be remembered.
    }
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  async function signOut() {
    setSigningOut(true);
    // The session is an httpOnly cookie, so only the server can end it.
    // Clearing localStorage alone left it alive for whoever came next.
    await fetch("/api/fans/signout", { method: "POST" }).catch(() => {});
    safeLocal.removeItem("md_fan_id");
    safeLocal.removeItem("md_curator_id");
    // A full document load, and to a *different* URL than the one we may
    // already be on — assigning the current path can be a no-op, which made
    // signing out look like nothing happened. The flag tells the sign-in
    // screen to confirm it worked.
    window.location.href = "/?signedout=1";
  }

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden
        className={`fixed inset-0 z-40 bg-black/70 backdrop-blur-sm transition-opacity duration-200 ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        // Sized off the viewport so it can never overflow a narrow phone,
        // and capped so it doesn't stretch absurdly wide on desktop.
        className={`motr-menu-panel border-edge bg-surface fixed inset-y-0 left-0 z-50 flex w-[88vw] max-w-[20rem] flex-col overflow-x-hidden border-r transition-transform duration-300 ease-out ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Padded below the phone's status bar, which otherwise sat on top
            of the logo and the close button. */}
        <div
          className="border-edge flex shrink-0 items-center justify-between gap-3 border-b px-4 pb-3"
          style={{ paddingTop: "max(0.75rem, calc(env(safe-area-inset-top) + 0.5rem))" }}
        >
          <Image
            src="/motr-logo.png"
            alt="MOTR"
            width={1000}
            height={550}
            className="h-8 w-auto shrink-0"
          />
          <button
            onClick={onClose}
            aria-label="Close menu"
            className="border-edge text-ink hover:border-gold hover:text-gold flex h-9 w-9 items-center justify-center rounded-full border transition"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <nav className="motr-menu-nav flex-1 overflow-y-auto px-3 py-3">
          <ul className="space-y-0.5">
            {LINKS.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  onClick={onClose}
                  className="hover:bg-surface-2 group block rounded-xl px-3 py-2 transition"
                >
                  <span className="group-hover:text-gold flex items-center gap-2 text-sm font-semibold transition">
                    <l.Icon className="text-gold/60 group-hover:text-gold h-4 w-4 shrink-0 transition" />
                    {l.label}
                  </span>
                  <span className="text-muted block pl-6 text-[0.68rem] leading-snug">{l.note}</span>
                </Link>
              </li>
            ))}
          </ul>

          {/* In the menu rather than on the swipe screen: that screen has to
              fit a phone without scrolling, and a theme switch is something
              people set once and forget. */}
          <button
            type="button"
            onClick={toggleTheme}
            className="border-edge hover:border-gold mt-2 flex w-full items-center justify-between rounded-xl border px-3 py-2 transition"
          >
            <span className="flex flex-col items-start">
              {/* One fixed label with the switch on when dark is on, the way
                  every other switch reads. It used to rename itself and show
                  "off" while dark mode was on. */}
              <span className="text-sm font-semibold">Dark mode</span>
              <span className="text-muted text-[0.68rem] leading-snug">{light ? "Off" : "On"}</span>
            </span>
            <span
              aria-hidden
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                !light ? "bg-gold" : "bg-surface-2"
              }`}
            >
              <span
                className={`bg-bg absolute top-1 h-4 w-4 rounded-full shadow transition-all ${
                  !light ? "left-6" : "left-1"
                }`}
              />
            </span>
          </button>

          {/* The cue fires on every swipe, which is the most frequent thing
              anyone does here, so it needs a way off that is easy to find. */}
          <button
            type="button"
            onClick={toggleCues}
            className="border-edge hover:border-gold mt-3 flex w-full items-center justify-between rounded-xl border px-3 py-3 transition"
          >
            <span className="flex flex-col items-start">
              <span className="text-sm font-semibold">
                {buzzes ? "Swipe sound and vibration" : "Swipe sound"}
              </span>
              <span className="text-muted text-[0.68rem] leading-snug">
                {cues ? "On" : "Off"}
              </span>
            </span>
            <span
              aria-hidden
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                cues ? "bg-gold" : "bg-surface-2"
              }`}
            >
              <span
                className={`bg-bg absolute top-1 h-4 w-4 rounded-full shadow transition-all ${
                  cues ? "left-6" : "left-1"
                }`}
              />
            </span>
          </button>

          {/* Renders nothing once MOTR is already installed, so the menu
              doesn't offer something that's already done. */}
          <div className="mt-3">
            <InstallApp variant="inline" />
          </div>

          <div className="border-edge mt-3 border-t pt-3">
            <a
              href="https://musicontherox.com"
              target="_blank"
              rel="noreferrer"
              onClick={onClose}
              className="hover:bg-surface-2 flex items-center justify-between rounded-xl px-3 py-2 transition"
            >
              <span>
                <span className="text-gold block text-sm font-semibold">MusicOnTheRox.com</span>
                <span className="text-muted block text-[0.68rem] leading-snug">The mothership</span>
              </span>
              <ArrowOut className="text-muted h-4 w-4" />
            </a>
          </div>
        </nav>

        {/* Nothing sits in the very bottom corner — that's where the
            dev-tools indicator overlaps and swallows clicks. */}
        <div
          className="border-edge shrink-0 border-t px-3 pt-2.5"
          style={{ paddingBottom: "max(1rem, calc(env(safe-area-inset-bottom) + 0.5rem))" }}
        >
          {/* Which account, above the button that ends it. Without this the
              menu looked identical signed in and signed out. */}
          {who && (
            <p className="text-muted mb-2 px-1 text-xs">
              Signed in as <span className="text-ink font-medium">{who}</span>
            </p>
          )}
          <button
            onClick={signOut}
            disabled={signingOut}
            className="border-edge text-muted hover:border-nope/50 hover:text-nope w-full rounded-xl border px-3 py-2 text-sm font-semibold transition disabled:opacity-50"
          >
            {signingOut ? "Signing out..." : "Sign out"}
          </button>

          {/* Deliberately understated: this is a staff door in a menu fans
              and artists also use, so it shouldn't advertise what's behind
              it or compete with the real destinations above. */}
          <Link
            href="/admin"
            onClick={onClose}
            className="text-muted hover:text-gold block rounded-lg px-3 py-1.5 text-[0.68rem] font-medium transition"
          >
            Admin
          </Link>
        </div>
      </aside>
    </>
  );
}
