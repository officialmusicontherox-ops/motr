"use client";

import { useState } from "react";
import AdminSection from "./AdminSection";

type Side = {
  side: "A" | "B";
  artistName: string;
  title: string;
  ai: boolean;
  votes: number;
  pct: number | null;
  searched: boolean;
};

type Result = {
  key: string;
  name: string;
  battle: {
    id: string;
    genre: string;
    status: "open" | "forfeit" | "settled";
    winner: "A" | "B" | null;
    a: Side;
    b: Side;
  } | null;
  waiting: { genre: string; ai: boolean } | null;
  noSongs: boolean;
};

/**
 * Look an artist up and see their battle this week: both songs, the score,
 * and buttons to cancel it or declare a forfeit. An artist not in a battle
 * is shown as waiting on an artist in their genre.
 *
 * Forfeit is two steps on purpose. The first asks who forfeits, naming both
 * artists; the second spells out who loses and who wins before anything is
 * saved, so the wrong side can't be forfeited by a slip.
 */
export default function AdminBattleSearch() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [weekLabel, setWeekLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/battles/search?q=${encodeURIComponent(q.trim())}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Search failed");
      setResults(d.results);
      setWeekLabel(d.weekLabel);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminSection title="Find an artist's battle" description="See, cancel or forfeit one battle. Search by artist name to see their battle this week and the score.">
      <form onSubmit={search} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Artist name"
          className="border-edge bg-surface focus:border-gold min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={busy || q.trim().length < 2}
          className="bg-gold text-bg rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-40"
        >
          {busy ? "Searching..." : "Search"}
        </button>
      </form>

      {error && <p className="text-nope mt-3 text-sm">{error}</p>}

      {results && results.length === 0 && (
        <p className="text-muted mt-4 text-sm">No artist by that name.</p>
      )}

      {results && results.length > 0 && (
        <ul className="mt-4 space-y-3">
          {results.map((r, i) => (
            <ResultCard key={`${i}-${r.battle?.id ?? r.key}`} r={r} weekLabel={weekLabel} onChanged={() => void search()} />
          ))}
        </ul>
      )}
    </AdminSection>
  );
}

function ResultCard({ r, weekLabel, onChanged }: { r: Result; weekLabel: string; onChanged: () => void }) {
  /** null: no action open. "pick": choosing who forfeits. A/B: confirming that side forfeits. */
  const [forfeit, setForfeit] = useState<null | "pick" | "A" | "B">(null);
  const [cancelling, setCancelling] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function act(body: object, done: string) {
    setWorking(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/battles/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) throw new Error(d.error ?? "That didn't work");
      setMessage(done);
      setForfeit(null);
      setCancelling(false);
      onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "That didn't work");
    } finally {
      setWorking(false);
    }
  }

  if (!r.battle) {
    return (
      <li className="border-edge rounded-xl border px-4 py-3">
        <p className="font-semibold">{r.name}</p>
        <p className="text-muted mt-0.5 text-sm">
          {r.noSongs
            ? "No songs in rotation, so not in battles."
            : `Waiting on ${r.waiting!.ai ? "an AI " : "a "}${r.waiting!.genre} artist.`}
        </p>
      </li>
    );
  }

  const b = r.battle;
  const sides = [b.a, b.b];
  const open = b.status === "open";
  const loser = forfeit === "A" ? b.a : forfeit === "B" ? b.b : null;
  const winner = forfeit === "A" ? b.b : forfeit === "B" ? b.a : null;

  return (
    <li className="border-edge rounded-xl border px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">{r.name}</p>
        <span className="text-muted text-xs">
          {b.genre} · {weekLabel} ·{" "}
          {open ? (
            <span className="text-gold font-semibold">Open, closes Saturday at midnight</span>
          ) : b.status === "forfeit" ? (
            <span className="font-semibold">Decided by forfeit</span>
          ) : (
            <span className="font-semibold">Decided</span>
          )}
        </span>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {sides.map((s) => {
          const won = !open && b.winner === s.side;
          return (
            <div
              key={s.side}
              className={`rounded-lg border px-3 py-2 ${
                s.searched ? "border-gold/60 bg-gold/5" : "border-edge"
              }`}
            >
              <div className="flex items-center gap-2">
                <p className="truncate text-sm font-semibold">{s.artistName}</p>
                {s.ai && <span className="border-edge text-muted rounded-full border px-1.5 text-[0.6rem] font-bold">AI</span>}
                {won && <span className="bg-gold text-bg rounded-full px-1.5 text-[0.6rem] font-bold uppercase">Winner</span>}
              </div>
              <p className="text-muted truncate text-xs">{s.title}</p>
              <p className="mt-1 text-sm tabular-nums">
                <span className="font-bold">{s.votes}</span> {s.votes === 1 ? "vote" : "votes"}
                {s.pct !== null && <span className="text-muted"> · {s.pct}%</span>}
              </p>
            </div>
          );
        })}
      </div>

      {/* Mixing AI and human songs is the usual reason to step in: pairing
          keeps them apart, so a mix means a song was marked after pairing. */}
      {b.a.ai !== b.b.ai && open && (
        <p className="text-nope mt-2 text-xs font-semibold">
          AI song against a human artist. Pairing keeps these apart, so this one was likely marked AI after it was paired.
        </p>
      )}

      {open && !forfeit && !cancelling && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => setCancelling(true)}
            className="border-edge hover:border-gold rounded-full border px-3 py-1.5 text-xs font-semibold transition"
          >
            Cancel battle
          </button>
          <button
            onClick={() => setForfeit("pick")}
            className="border-edge hover:border-nope hover:text-nope rounded-full border px-3 py-1.5 text-xs font-semibold transition"
          >
            Forfeit...
          </button>
        </div>
      )}

      {cancelling && (
        <div className="border-edge bg-surface-2 mt-3 rounded-lg border p-3 text-sm">
          <p>
            <strong>Cancel this battle?</strong> It counts for nobody. Both songs go back into pairing and can get a new
            opponent this week, with a new battle-link email.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              disabled={working}
              onClick={() => void act({ battleId: b.id, action: "cancel" }, "Cancelled. Both songs went back into pairing.")}
              className="bg-gold text-bg rounded-full px-3 py-1.5 text-xs font-bold disabled:opacity-40"
            >
              {working ? "Cancelling..." : "Yes, cancel it"}
            </button>
            <button onClick={() => setCancelling(false)} className="text-muted px-2 text-xs font-semibold">
              Back
            </button>
          </div>
        </div>
      )}

      {forfeit === "pick" && (
        <div className="border-edge bg-surface-2 mt-3 rounded-lg border p-3 text-sm">
          <p className="font-semibold">Who forfeits?</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {sides.map((s) => (
              <button
                key={s.side}
                onClick={() => setForfeit(s.side)}
                className="border-nope/50 text-nope hover:bg-nope/10 rounded-full border px-3 py-1.5 text-xs font-semibold"
              >
                {s.artistName} forfeits
              </button>
            ))}
            <button onClick={() => setForfeit(null)} className="text-muted px-2 text-xs font-semibold">
              Back
            </button>
          </div>
        </div>
      )}

      {loser && winner && (
        <div className="border-nope/50 bg-nope/5 mt-3 rounded-lg border p-3 text-sm">
          <p>
            <span className="text-nope font-bold">{loser.artistName}</span> forfeits and loses.
          </p>
          <p className="mt-0.5">
            <span className="text-gold font-bold">{winner.artistName}</span> wins this battle.
          </p>
          <p className="text-muted mt-1 text-xs">Both artists get their result email. This can&apos;t be undone.</p>
          <div className="mt-2 flex gap-2">
            <button
              disabled={working}
              onClick={() =>
                void act(
                  { battleId: b.id, action: "forfeit", winner: winner.side },
                  `Done. ${winner.artistName} wins by forfeit.`
                )
              }
              className="bg-nope rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
            >
              {working ? "Saving..." : `Confirm: ${winner.artistName} wins`}
            </button>
            <button onClick={() => setForfeit("pick")} className="text-muted px-2 text-xs font-semibold">
              Back
            </button>
          </div>
        </div>
      )}

      {message && <p className="text-muted mt-2 text-xs">{message}</p>}
    </li>
  );
}
