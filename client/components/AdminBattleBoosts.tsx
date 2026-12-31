"use client";

import { useCallback, useEffect, useState } from "react";
import AdminSection from "./AdminSection";

type Song = { id: string; title: string; artistName: string; genre: string | null; ai: boolean };
type Boost = {
  id: string;
  title: string;
  artistName: string;
  source: string;
  createdAt: string;
  matchedAt: string | null;
  battle: {
    url: string;
    opponent: string;
    opponentTitle: string;
    votesFor: number;
    votesAgainst: number;
    result: "open" | "won" | "lost" | "tied" | "off";
  } | null;
};

const RESULT = { open: "Live now", won: "Won", lost: "Lost", tied: "Tied", off: "Called off" } as const;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });

/**
 * Battle Boosts: give a song a free extra battle, and see every boost,
 * paid or given, that is waiting or was matched.
 */
export default function AdminBattleBoosts() {
  const [q, setQ] = useState("");
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [boosts, setBoosts] = useState<Boost[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Song | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(b: Boost) {
    if (!b.battle) return;
    await navigator.clipboard.writeText(b.battle.url);
    setCopied(b.id);
    setTimeout(() => setCopied(null), 2000);
  }

  const refresh = useCallback(async () => {
    const res = await fetch("/api/admin/battles/boosts", { cache: "no-store" });
    if (res.ok) setBoosts((await res.json()).boosts);
  }, []);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/battles/boosts", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d) setBoosts(d.boosts);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setNote(null);
    const res = await fetch(`/api/admin/battles/boosts?q=${encodeURIComponent(q.trim())}`);
    setSongs(res.ok ? (await res.json()).songs : []);
    setBusy(false);
  }

  async function give(s: Song) {
    setBusy(true);
    const res = await fetch("/api/admin/battles/boosts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trackId: s.id }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    setConfirm(null);
    setNote(
      res.ok
        ? d.matched
          ? `Boost given to ${s.title}. It's already in a battle.`
          : `Boost given to ${s.title}. It starts Sunday.`
        : (d.error ?? "Couldn't give the boost")
    );
    void refresh();
  }

  async function takeBack(id: string) {
    await fetch("/api/admin/battles/boosts", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    void refresh();
  }

  return (
    <AdminSection
      title="Battle Boosts"
      description="Give a song a free extra battle. Every boost, bought or given, is listed below with a link to its battle. Boosts bought Sunday to Wednesday are matched right away, in any genre, with AI against AI unless there is no AI artist left to face. Bought Thursday to Saturday, they start Sunday. Listeners get a boosted battle first, then boosted and regular take turns."
    >
      <form onSubmit={search} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Artist or song"
          className="border-edge bg-surface focus:border-gold min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={busy || q.trim().length < 2}
          className="bg-gold text-bg rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-40"
        >
          Search
        </button>
      </form>

      {note && <p className="text-gold mt-3 text-sm">{note}</p>}

      {songs && songs.length === 0 && <p className="text-muted mt-3 text-sm">No song in rotation matches that.</p>}
      {songs && songs.length > 0 && (
        <ul className="mt-3 space-y-2">
          {songs.map((s, i) => (
            <li key={`${i}-${s.id}`} className="border-edge bg-surface flex items-center justify-between gap-3 rounded-xl border p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{s.title}</p>
                <p className="text-muted truncate text-xs">
                  {s.artistName} · {s.genre}
                  {s.ai ? " · AI" : ""}
                </p>
              </div>
              {confirm?.id === s.id ? (
                <div className="flex shrink-0 gap-2">
                  <button
                    onClick={() => void give(s)}
                    disabled={busy}
                    className="bg-gold text-bg rounded-full px-3 py-1.5 text-xs font-bold"
                  >
                    Yes, give boost
                  </button>
                  <button onClick={() => setConfirm(null)} className="text-muted text-xs underline">
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirm(s)}
                  className="border-gold/60 text-gold shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold"
                >
                  Give boost
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="motr-label text-muted mt-5">Boosts</p>
      {boosts.length === 0 ? (
        <p className="text-muted mt-2 text-sm">None yet.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {boosts.map((b, i) => (
            <li key={`${i}-${b.id}`} className="border-edge flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-semibold">
                  {b.artistName} · {b.title}
                </p>
                <p className="text-muted text-xs">
                  {b.source === "admin" ? "Given" : "Bought"} {day(b.createdAt)} ·{" "}
                  {b.battle ? RESULT[b.battle.result] : "Starts Sunday"}
                </p>
                {b.battle && (
                  <>
                    <p className="mt-1 text-xs">
                      vs {b.battle.opponent} · {b.battle.opponentTitle}
                    </p>
                    <p className="text-muted text-xs">
                      Votes: {b.battle.votesFor} for this song, {b.battle.votesAgainst} against
                    </p>
                    <p className="mt-1.5 flex gap-4 text-xs">
                      <a href={b.battle.url} target="_blank" rel="noreferrer" className="text-gold underline underline-offset-4">
                        Open battle
                      </a>
                      <button onClick={() => void copy(b)} className="text-gold underline underline-offset-4">
                        {copied === b.id ? "Copied" : "Copy link"}
                      </button>
                    </p>
                  </>
                )}
              </div>
              {!b.matchedAt && b.source === "admin" && (
                <button onClick={() => void takeBack(b.id)} className="text-nope/80 hover:text-nope shrink-0 text-xs underline">
                  Take back
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </AdminSection>
  );
}
