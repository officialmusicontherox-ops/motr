"use client";

import { useEffect, useRef, useState } from "react";
import { Chevron } from "./icons";

/**
 * One panel of the admin dashboard.
 *
 * The page was a single unbroken column, so Tracks ran straight into Records
 * with nothing marking where one ended. Each section is now a card with its
 * own heading, and collapsing is available because the dashboard is read
 * top-to-bottom far more often than it's acted on — being able to fold away
 * the parts you're not using is what makes it scannable.
 */
export default function AdminSection({
  title,
  description,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  description?: string;
  /** Short status shown next to the title, e.g. a pending count. */
  badge?: React.ReactNode;
  /** Folded by default, so a group reads as a short list of headings. */
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  // Remembered per section, so a panel you keep open stays open after a
  // refresh or a trip to another group.
  const key = `admin-open:${title}`;
  const [open, setOpenState] = useState(() => {
    if (typeof window === "undefined") return defaultOpen;
    const saved = window.localStorage.getItem(key);
    return saved === null ? defaultOpen : saved === "1";
  });
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      window.localStorage.setItem(key, v ? "1" : "0");
    } catch {}
  };
  const [why, setWhy] = useState(false);
  const box = useRef<HTMLElement>(null);

  // The Today list opens a section by name and brings it into view.
  useEffect(() => {
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== title) return;
      setOpenState(true);
      window.setTimeout(() => box.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    };
    window.addEventListener("admin-open-section", onOpen);
    return () => window.removeEventListener("admin-open-section", onOpen);
  }, [title]);

  // One line under the title; the full explanation is behind the "?".
  const short = description ? firstSentence(description) : "";
  const hasMore = Boolean(description && short !== description.trim());

  return (
    <section ref={box} className={`border-edge bg-surface/40 mt-4 min-w-0 scroll-mt-[calc(4rem+env(safe-area-inset-top))] rounded-2xl border ${
        open ? "lg:col-span-2" : ""
      }`}>
      <div
        className={`bg-bg/95 sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 flex items-start gap-2 rounded-t-2xl px-4 py-3.5 backdrop-blur ${
          open ? "border-edge border-b" : "rounded-b-2xl"
        }`}
      >
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left"
        >
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold">{title}</span>
              {badge}
            </span>
            {short && <span className="text-muted mt-0.5 block text-sm leading-snug">{short}</span>}
          </span>
          <Chevron className={`text-muted mt-1 h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {hasMore && (
          <button
            onClick={() => setWhy((w) => !w)}
            aria-label={`What is ${title}?`}
            className={`mt-0.5 h-6 w-6 shrink-0 rounded-full border text-xs font-bold transition ${
              why ? "border-gold text-gold" : "border-edge text-muted hover:border-gold hover:text-gold"
            }`}
          >
            ?
          </button>
        )}
      </div>
      {why && description && (
        <p className="text-muted border-edge border-b px-4 py-3 text-sm leading-relaxed">{description}</p>
      )}

      {open && <div className="px-4 py-4">{children}</div>}
    </section>
  );
}

function firstSentence(text: string): string {
  const t = text.trim();
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  return m ? m[1] : t;
}

/**
 * "Show more" for long lists. Loading 200 rows into the page and expecting
 * someone to scroll is the problem this exists to avoid.
 */
export function useVisibleCount(step = 10) {
  const [visible, setVisible] = useState(step);
  return {
    visible,
    more: () => setVisible((v) => v + step),
    reset: () => setVisible(step),
    step,
  };
}

export function ShowMore({
  shown,
  total,
  onMore,
  onLess,
}: {
  shown: number;
  total: number;
  onMore: () => void;
  onLess: () => void;
}) {
  if (total <= shown && shown <= 10) return null;

  return (
    <div className="mt-4 flex items-center justify-center gap-3 text-sm">
      <span className="text-muted">
        Showing {Math.min(shown, total)} of {total}
      </span>
      {shown < total && (
        <button
          onClick={onMore}
          className="rounded-full border border-edge px-4 py-1.5 font-semibold transition hover:border-gold hover:text-gold"
        >
          Show more
        </button>
      )}
      {shown > 10 && (
        <button onClick={onLess} className="text-muted underline underline-offset-2 hover:text-ink">
          Collapse
        </button>
      )}
    </div>
  );
}

/**
 * Page-at-a-time navigation, for lists whose rows are tall.
 *
 * "Show more" suits a list of short rows: you glance down it and press the
 * button if you want another ten. It suits a failed submission badly, because
 * each one carries a URL, a reason and three controls, so ten of them is a
 * long scroll on a phone and the button is somewhere past the end of it.
 */
export function usePager(pageSize: number) {
  const [page, setPage] = useState(0);
  return {
    page,
    pageSize,
    setPage,
    reset: () => setPage(0),
    slice<T>(items: T[]): T[] {
      return items.slice(page * pageSize, page * pageSize + pageSize);
    },
  };
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.ceil(total / pageSize);
  if (pages <= 1) return null;

  const first = page * pageSize + 1;
  const last = Math.min((page + 1) * pageSize, total);

  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-sm">
      <button
        onClick={() => onPage(page - 1)}
        disabled={page === 0}
        className="border-edge hover:border-gold hover:text-gold rounded-full border px-4 py-2 font-semibold transition disabled:cursor-not-allowed disabled:opacity-30"
      >
        Back
      </button>

      <span className="text-muted text-center text-xs">
        {first}&ndash;{last} of {total}
        <span className="block">
          Page {page + 1} of {pages}
        </span>
      </span>

      <button
        onClick={() => onPage(page + 1)}
        disabled={page >= pages - 1}
        className="border-edge hover:border-gold hover:text-gold rounded-full border px-4 py-2 font-semibold transition disabled:cursor-not-allowed disabled:opacity-30"
      >
        Next
      </button>
    </div>
  );
}
