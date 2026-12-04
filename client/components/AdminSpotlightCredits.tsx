"use client";

import { useState } from "react";
import AdminSection from "./AdminSection";

type Row = { id: string; email: string | null; name: string; credits: number };

/** Search listener accounts and issue them Spotlights. */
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
    <AdminSection title="Issue Spotlights" description="Search listener accounts and give them Spotlights">
      <form onSubmit={search} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Email, username or name"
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
      {rows && rows.length === 0 && <p className="text-muted mt-3 text-sm">No listener accounts match that.</p>}

      {rows && rows.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2">
          {rows.map((r, i) => (
            <IssueRow key={`${i}-${r.id}`} row={r} />
          ))}
        </ul>
      )}
    </AdminSection>
  );
}

function IssueRow({ row }: { row: Row }) {
  const [credits, setCredits] = useState(row.credits);
  const [amount, setAmount] = useState("1");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const n = Number(amount);
  const valid = Number.isInteger(n) && n >= 1 && n <= 100;

  async function send(change: number) {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/spotlight-credits", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fanId: row.id, change }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save.");
      setCredits(data.credits);
      setNote(change > 0 ? `Issued ${change}.` : `Removed ${Math.min(-change, credits)}.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="border-edge bg-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{row.name}</p>
        <p className="text-muted truncate text-xs">{row.email}</p>
        <p className="mt-1 text-xs">
          Holding <span className="text-gold font-semibold tabular-nums">{credits}</span> Spotlight
          {credits === 1 ? "" : "s"}
          {note && <span className="text-muted"> · {note}</span>}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
          inputMode="numeric"
          aria-label="How many"
          className="border-edge bg-bg focus:border-gold w-14 rounded-lg border px-2 py-1.5 text-center text-sm tabular-nums outline-none"
        />
        <button
          onClick={() => void send(n)}
          disabled={busy || !valid}
          className="bg-gold text-bg rounded-full px-4 py-1.5 text-xs font-bold disabled:opacity-40"
        >
          Issue
        </button>
        <button
          onClick={() => void send(-n)}
          disabled={busy || !valid || credits === 0}
          className="text-muted hover:text-ink text-xs underline underline-offset-2 disabled:opacity-40"
        >
          Remove
        </button>
      </div>
    </li>
  );
}
