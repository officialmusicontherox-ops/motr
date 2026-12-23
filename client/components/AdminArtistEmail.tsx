"use client";

import { useState } from "react";
import AdminSection from "./AdminSection";

type Row = { id: string; name: string; email: string; optedOut: boolean; songs: number; bounced: boolean };

/** Find an artist and correct their email address. */
export default function AdminArtistEmail() {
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
      const res = await fetch(`/api/admin/artist-email?q=${encodeURIComponent(q.trim())}`);
      if (!res.ok) throw new Error();
      setRows((await res.json()).rows);
    } catch {
      setError("Could not search.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <AdminSection title="Change an artist's email address" description="Correct the address on file. Search for the artist, then type the new one. This sends no email.">
      <form onSubmit={search} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Artist name or email"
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
      {rows && rows.length === 0 && <p className="text-muted mt-3 text-sm">No artists match that.</p>}

      {rows && rows.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2">
          {rows.map((r, i) => (
            <EmailRow key={`${i}-${r.id}`} row={r} />
          ))}
        </ul>
      )}
    </AdminSection>
  );
}

function EmailRow({ row }: { row: Row }) {
  const [current, setCurrent] = useState(row.email);
  const [bounced, setBounced] = useState(row.bounced);
  const [value, setValue] = useState(row.email);
  const [resend, setResend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const changed = value.trim().toLowerCase() !== current.toLowerCase() && value.includes("@");

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/artist-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ artistId: row.id, email: value, resend }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save.");
      setCurrent(data.email);
      setValue(data.email);
      setBounced(false);
      setNote(
        resend
          ? data.resent
            ? "Saved, and their song email was resent."
            : "Saved, but the resend didn't go through."
          : "Saved."
      );
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="border-edge bg-surface rounded-xl border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">{row.name}</p>
        <p className="text-muted text-xs">
          {row.songs} {row.songs === 1 ? "song" : "songs"}
          {row.optedOut && " · opted out"}
          {bounced && <span className="text-nope"> · this address bounced</span>}
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          type="email"
          aria-label={`Email for ${row.name}`}
          className="border-edge bg-bg focus:border-gold min-w-0 flex-1 rounded-lg border px-3 py-1.5 text-sm outline-none"
        />
        <button
          onClick={() => void save()}
          disabled={busy || !changed}
          className="bg-gold text-bg rounded-full px-4 py-1.5 text-xs font-bold disabled:opacity-40"
        >
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
      {changed && (
        <label className="text-muted mt-2 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={resend} onChange={(e) => setResend(e.target.checked)} />
          Resend their &quot;your song is live&quot; email to the new address
        </label>
      )}
      {note && <p className="text-muted mt-2 text-xs">{note}</p>}
    </li>
  );
}
