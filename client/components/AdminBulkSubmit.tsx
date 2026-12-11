"use client";

import { useState } from "react";
import AdminSection from "./AdminSection";
import { GENRES } from "@/lib/genres";
import { isEmailAddress } from "@/lib/emailAddress";

type Row = { email: string; url: string; genre: string; ai: "" | "yes" | "no" };
type Outcome = { kind: "added" | "skipped" | "failed"; text: string };

const blank = (): Row => ({ email: "", url: "", genre: "", ai: "" });
const START_ROWS = 5;

/**
 * The submit page, for adding many artists at once.
 *
 * Every song goes through the same route the public form uses, so links,
 * lookups and the artist's confirmation email all behave the same. The
 * differences: no hourly limit, songs already on MOTR are skipped, and
 * anyone who unsubscribed is skipped rather than signed back up.
 *
 * A blank email uses the one from the row above, so one artist's songs can
 * be listed under a single address.
 */
export default function AdminBulkSubmit() {
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: START_ROWS }, blank));
  const [outcomes, setOutcomes] = useState<(Outcome | null)[]>([]);
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  function setRow(i: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  }

  // Each filled row with the email it will actually be sent under.
  function resolved() {
    let last = "";
    return rows.map((r) => {
      const email = (r.email.trim() || last).toLowerCase();
      if (r.email.trim()) last = r.email.trim();
      return { ...r, email };
    });
  }

  async function submit() {
    setProblem(null);
    const all = resolved();
    const todo = all
      .map((r, i) => ({ ...r, i }))
      .filter((r) => r.url.trim());

    const incomplete = todo.find((r) => !isEmailAddress(r.email) || !r.genre || !r.ai);
    if (todo.length === 0) return setProblem("Paste at least one song link.");
    if (incomplete) {
      return setProblem(
        `Row ${incomplete.i + 1} needs ${
          !isEmailAddress(incomplete.email) ? "a full email address" : !incomplete.genre ? "a genre" : "an AI vocals answer"
        }.`
      );
    }

    const out: (Outcome | null)[] = rows.map(() => null);
    setOutcomes(out);
    const addedByEmail = new Map<string, string[]>();

    // One at a time, like the public form: each lookup takes a few seconds,
    // and running them in parallel could create the same artist twice.
    for (let n = 0; n < todo.length; n++) {
      const r = todo[n];
      setProgress({ at: n + 1, of: todo.length });
      let result: Outcome;
      try {
        const res = await fetch("/api/tracks/ingest", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            source: "SPOTIFY",
            spotifyUrl: r.url.trim(),
            artistEmail: r.email,
            genre: r.genre,
            aiGenerated: r.ai === "yes",
            deferEmail: true,
            adminBulk: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (data.unsubscribed) result = { kind: "skipped", text: "Unsubscribed, skipped" };
        else if (data.alreadyExisted) result = { kind: "skipped", text: "Already on MOTR, skipped" };
        else if (!res.ok) result = { kind: "failed", text: data.error ?? "Couldn't add that one." };
        else {
          result = { kind: "added", text: `Added: ${data.track.title} by ${data.track.artistName}` };
          addedByEmail.set(r.email, [...(addedByEmail.get(r.email) ?? []), data.track.id]);
        }
      } catch {
        result = { kind: "failed", text: "Network problem. Try that one again." };
      }
      out[r.i] = result;
      setOutcomes([...out]);
    }

    // One confirmation email per artist, covering everything added for them.
    for (const [artistEmail, trackIds] of addedByEmail) {
      await fetch("/api/tracks/submission-summary", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ artistEmail, trackIds }),
      }).catch(() => {});
    }

    setProgress(null);
  }

  function clearAdded() {
    // Keep only the rows that still need attention.
    const keep = rows.filter((_, i) => outcomes[i]?.kind === "failed");
    const keptOutcomes = outcomes.filter((o) => o?.kind === "failed");
    const pad = Math.max(0, START_ROWS - keep.length);
    setRows([...keep, ...Array.from({ length: pad }, blank)]);
    setOutcomes([...keptOutcomes, ...Array.from({ length: pad }, () => null)]);
  }

  const busy = progress !== null;
  const counts = {
    added: outcomes.filter((o) => o?.kind === "added").length,
    skipped: outcomes.filter((o) => o?.kind === "skipped").length,
    failed: outcomes.filter((o) => o?.kind === "failed").length,
  };
  const field =
    "border-edge bg-surface focus:border-gold min-w-0 rounded-lg border px-2.5 py-2 text-xs outline-none";

  return (
    <AdminSection
      title="Add songs in bulk"
      description="Works like the submit page, with no hourly limit. Songs already on MOTR and anyone who unsubscribed are skipped. Leave an email blank to use the one above."
    >
      <div className="space-y-2">
        {rows.map((r, i) => {
          const o = outcomes[i];
          return (
            <div key={i} className="border-edge rounded-xl border p-2">
              <div className="grid gap-2 sm:grid-cols-[1.2fr_1.6fr_1fr_0.7fr]">
                <input
                  value={r.email}
                  onChange={(e) => setRow(i, { email: e.target.value })}
                  placeholder={i === 0 ? "Artist email" : "Same as above"}
                  className={field}
                  disabled={busy}
                />
                <input
                  value={r.url}
                  onChange={(e) => setRow(i, { url: e.target.value })}
                  placeholder="Spotify or Apple Music song link"
                  className={field}
                  disabled={busy}
                />
                <select
                  value={r.genre}
                  onChange={(e) => setRow(i, { genre: e.target.value })}
                  className={field}
                  disabled={busy}
                >
                  <option value="">Genre</option>
                  {GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
                <select
                  value={r.ai}
                  onChange={(e) => setRow(i, { ai: e.target.value as Row["ai"] })}
                  className={field}
                  disabled={busy}
                >
                  <option value="">AI vocals?</option>
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>
              {o && (
                <p
                  className={`mt-1.5 text-xs ${
                    o.kind === "added" ? "text-emerald-400" : o.kind === "skipped" ? "text-muted" : "text-red-400"
                  }`}
                >
                  {o.text}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setRows((prev) => [...prev, ...Array.from({ length: 5 }, blank)])}
          disabled={busy}
          className="border-edge text-muted hover:text-ink rounded-xl border px-4 py-2 text-sm font-semibold"
        >
          Add 5 rows
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="bg-gold text-bg rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50"
        >
          {busy ? `Adding ${progress.at} of ${progress.of}…` : "Add all"}
        </button>
        {!busy && outcomes.some(Boolean) && (
          <button
            type="button"
            onClick={clearAdded}
            className="border-edge text-muted hover:text-ink rounded-xl border px-4 py-2 text-sm font-semibold"
          >
            Clear finished rows
          </button>
        )}
      </div>

      {problem && <p className="mt-2 text-xs text-red-400">{problem}</p>}
      {!busy && outcomes.some(Boolean) && (
        <p className="text-muted mt-2 text-xs">
          {counts.added} added, {counts.skipped} skipped, {counts.failed} need another look.
        </p>
      )}
    </AdminSection>
  );
}
