"use client";

import { useState } from "react";
import AdminSection from "./AdminSection";

type Row = {
  key: string;
  fanId: string | null;
  email: string;
  username: string | null;
  artists: string[];
  credits: number;
};

/**
 * Find an artist or listener and set how many Spotlights they hold. For a
 * promo, or to put a mistake right.
 */
export default function AdminSpotlightCredits() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/spotlight-credits?q=${encodeURIComponent(q.trim())}`);
      if (!res.ok) throw new Error();
      setRows((await res.json()).rows);
    } catch {
      setError("Could not search.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <AdminSection
      title="Give or change Spotlights"
      description="Search an artist or listener, then set how many Spotlights they hold"
    >
      <form onSubmit={search} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Artist name, username or email"
          className="border-edge bg-surface focus:border-gold min-w-0 flex-1 rounded-xl border px-4 py-2.5 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={searching || q.trim().length < 2}
          className="bg-gold text-bg shrink-0 rounded-full px-5 py-2 text-sm font-bold disabled:opacity-40"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>

      {error && <p className="text-nope mt-3 text-sm">{error}</p>}

      {rows && rows.length === 0 && <p className="text-muted mt-3 text-sm">Nobody matches that.</p>}

      {rows && rows.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2">
          {rows.map((r, i) => (
            <CreditRow key={`${i}-${r.key}`} row={r} />
          ))}
        </ul>
      )}
    </AdminSection>
  );
}

function CreditRow({ row }: { row: Row }) {
  const [fanId, setFanId] = useState(row.fanId);
  const [saved, setSaved] = useState(row.credits);
  const [value, setValue] = useState(String(row.credits));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const n = Number(value);
  const valid = Number.isInteger(n) && n >= 0 && n <= 999;
  const changed = valid && n !== saved;

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/spotlight-credits", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fanId, email: row.email, credits: n }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save.");
      setFanId(data.fanId);
      setSaved(data.credits);
      setValue(String(data.credits));
      setNote("Saved.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  const step = (d: number) => setValue(String(Math.max(0, Math.min(999, (valid ? n : saved) + d))));

  return (
    <li className="border-edge bg-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">
          {row.artists.length > 0 ? row.artists.join(", ") : (row.username ?? row.email)}
        </p>
        <p className="text-muted truncate text-xs">
          {row.email}
          {row.artists.length > 0 && " · artist"}
          {!fanId && " · no listener account yet, saving makes one"}
        </p>
        {note && <p className="text-muted mt-1 text-xs">{note}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          onClick={() => step(-1)}
          disabled={busy}
          aria-label="One fewer"
          className="border-edge hover:text-ink text-muted h-8 w-8 rounded-full border text-sm"
        >
          −
        </button>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
          inputMode="numeric"
          aria-label="Spotlights held"
          className="border-edge bg-bg focus:border-gold w-14 rounded-lg border px-2 py-1.5 text-center text-sm tabular-nums outline-none"
        />
        <button
          onClick={() => step(1)}
          disabled={busy}
          aria-label="One more"
          className="border-edge hover:text-ink text-muted h-8 w-8 rounded-full border text-sm"
        >
          +
        </button>
        <button
          onClick={() => void save()}
          disabled={busy || !changed}
          className="bg-gold text-bg ml-1 rounded-full px-4 py-1.5 text-xs font-bold disabled:opacity-40"
        >
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
    </li>
  );
}
