"use client";

import { useCallback, useEffect, useState } from "react";
import AdminSection from "./AdminSection";

type Preview = { holders: number; credits: number };
type Progress = {
  after: string | null;
  remaining: number;
  sent: number;
  failed: number;
  skipped: number;
  done: boolean;
};

/**
 * Remind listeners holding Spotlights to use them. Each one is told how many
 * they have left. Can be sent as often as wanted; each press writes to every
 * holder once.
 */
export default function AdminSpotlightReminder() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [totals, setTotals] = useState<{ sent: number; failed: number; skipped: number } | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/spotlight-reminder");
      if (!res.ok) throw new Error();
      setPreview(await res.json());
    } catch {
      setError("Could not load.");
    }
  }, []);

  // The first load, with state set only once the request answers.
  useEffect(() => {
    let live = true;
    fetch("/api/admin/spotlight-reminder")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((p: Preview) => live && setPreview(p))
      .catch(() => live && setError("Could not load."));
    return () => {
      live = false;
    };
  }, []);

  async function send() {
    setConfirming(false);
    setSending(true);
    setError(null);
    const sum = { sent: 0, failed: 0, skipped: 0 };
    let after: string | null = null;
    try {
      // One batch per request. Capped so a fault cannot loop for ever.
      for (let i = 0; i < 100; i++) {
        const res = await fetch("/api/admin/spotlight-reminder", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ after }),
        });
        if (!res.ok) throw new Error();
        const p: Progress = await res.json();
        sum.sent += p.sent;
        sum.failed += p.failed;
        sum.skipped += p.skipped;
        setTotals({ ...sum });
        setLeft(p.remaining);
        after = p.after;
        if (p.done) break;
      }
    } catch {
      setError("The send stopped part way. Some holders were not reminded.");
    } finally {
      setSending(false);
      void load();
    }
  }

  return (
    <AdminSection
      title="As needed: Spotlights left email"
      description="To listeners holding Spotlights, saying how many they have left."
    >
      {error && <p className="text-nope mb-3 text-sm">{error}</p>}

      {!preview ? (
        <p className="text-muted text-sm">Loading...</p>
      ) : (
        <>
          <p className="text-sm leading-relaxed">
            <span className="text-ink font-semibold">{preview.holders}</span> listener
            {preview.holders === 1 ? " is" : "s are"} holding{" "}
            <span className="text-ink font-semibold">{preview.credits}</span> unused Spotlight
            {preview.credits === 1 ? "" : "s"}.
          </p>
          <p className="text-muted mt-1 text-xs leading-relaxed">
            Each one gets a reminder with their own count, how to use them, and a link to the app.
            Opted-out listeners are left out.
          </p>

          <div className="mt-4">
            {confirming ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <span>
                  Email {preview.holders} listener{preview.holders === 1 ? "" : "s"} now?
                </span>
                <button
                  onClick={() => void send()}
                  className="bg-gold text-bg rounded-full px-4 py-1.5 text-sm font-bold"
                >
                  Yes, send
                </button>
                <button
                  onClick={() => setConfirming(false)}
                  className="border-edge text-muted hover:text-ink rounded-full border px-4 py-1.5 text-sm"
                >
                  Not yet
                </button>
              </span>
            ) : (
              <button
                onClick={() => setConfirming(true)}
                disabled={sending || preview.holders === 0}
                className="bg-gold text-bg rounded-full px-5 py-2 text-sm font-bold disabled:opacity-40"
              >
                {sending ? "Sending..." : "Send Spotlight reminders"}
              </button>
            )}
          </div>

          {totals && (
            <p className="text-muted mt-3 text-sm tabular-nums">
              {sending ? "Sending. " : "Finished. "}
              {totals.sent} sent
              {totals.failed > 0 && `, ${totals.failed} not sent`}
              {totals.skipped > 0 && `, ${totals.skipped} passed over`}
              {sending && left !== null && `, ${left} to go`}
            </p>
          )}
        </>
      )}
    </AdminSection>
  );
}
