"use client";

import { useEffect, useState } from "react";

type Item = {
  key: string;
  tab: string;
  /** The panel that deals with it, opened by name on arrival. */
  section?: string;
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

  if (!items) return <p className="text-muted mt-4 text-sm">Checking what needs you...</p>;

  if (items.length === 0) {
    return (
      <div className="border-edge bg-surface/40 mt-4 rounded-2xl border px-5 py-8 text-center">
        <p className="text-lg font-semibold">Nothing needs you today.</p>
        <p className="text-muted mt-1 text-sm">Everything else runs on its own.</p>
      </div>
    );
  }

  return (
    <ul className="mt-4 space-y-2">
      {items.map((i) => (
        <li key={i.key}>
          <button
            onClick={() => {
              onGo(i.tab);
              // After the group has rendered, open its panel and scroll to it.
              if (i.section) window.setTimeout(() => window.dispatchEvent(new CustomEvent("admin-open-section", { detail: i.section })), 120);
            }}
            className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-left transition ${
              i.tone === "bad"
                ? "border-nope/40 bg-nope/5 hover:border-nope"
                : i.tone === "warn"
                  ? "border-gold/40 bg-gold/5 hover:border-gold"
                  : "border-edge bg-surface/40 hover:border-gold/50"
            }`}
          >
            <span
              className={`min-w-10 rounded-full px-2.5 py-1 text-center text-sm font-bold ${
                i.tone === "bad" ? "bg-nope text-bg" : i.tone === "warn" ? "bg-gold text-bg" : "bg-surface-2 text-ink"
              }`}
            >
              {i.count}
            </span>
            <span className="flex-1 text-sm font-semibold">{i.label}</span>
            <span aria-hidden className="text-muted">
              →
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
