"use client";

import { useEffect, useState } from "react";

type Item = {
  key: string;
  tab: string;
  label: string;
  count: number;
  tone: "warn" | "bad" | "info";
};

/**
 * What needs you, before you open anything.
 *
 * Every panel knows its own count, but only after it has loaded, and a
 * collapsed panel never loads. So a dashboard with three failed submissions
 * and an unresolved error looked exactly like one with nothing to do, and the
 * only way to find out was to open all fourteen.
 *
 * Tapping a chip goes to the tab that fixes it.
 */
export default function AdminAttention({ onGo, view }: { onGo: (tab: string) => void; view?: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/attention", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const body = await res.json();
        if (alive) setItems(body.items ?? []);
      } catch {
        // A strip that cannot load is not worth an error message; the panels
        // underneath still work.
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick, view]);

  /**
   * Counted again whenever something could have changed: after any change
   * made anywhere in the admin (a Clear, a dismiss, a save), and when the
   * window comes back into view. It used to be counted once when the page
   * opened, so a cleared item stayed on the strip until the app was closed.
   *
   * Watching the admin's own requests, rather than wiring a refresh into
   * each of the panels that can clear something, means a new panel is
   * covered without anyone remembering to do it.
   */
  useEffect(() => {
    const original = window.fetch;
    let timer: number | undefined;
    const recount = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTick((t) => t + 1), 400);
    };
    window.fetch = async (input, init) => {
      const res = await original(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (method !== "GET" && url.includes("/api/admin/") && !url.includes("/api/admin/attention")) recount();
      return res;
    };
    const onVisible = () => document.visibilityState === "visible" && recount();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.fetch = original;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!items) return null;

  if (items.length === 0) {
    return (
      <div className="border-edge bg-surface mt-6 flex items-center gap-2 rounded-xl border px-4 py-3">
        <span className="bg-hot h-2 w-2 shrink-0 rounded-full" />
        <p className="text-muted text-sm">Nothing needs you right now.</p>
      </div>
    );
  }

  return (
    <div className="mt-6 flex flex-wrap gap-2">
      {items.map((i) => (
        <button
          key={i.key}
          onClick={() => onGo(i.tab)}
          className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
            i.tone === "bad"
              ? "border-nope/40 bg-nope/10 text-nope hover:border-nope"
              : i.tone === "warn"
                ? "border-gold/40 bg-gold/10 text-gold hover:border-gold"
                : "border-edge text-muted hover:border-gold hover:text-gold"
          }`}
        >
          {i.count} {i.label}
          {i.count === 1 ? "" : "s"}
        </button>
      ))}
    </div>
  );
}
