"use client";

import { useState } from "react";
import { createPortal } from "react-dom";

/**
 * The report sheet, for a song on Discover or a battle on Battles.
 *
 * Rendered into the page body, because the swipe card is transformed while
 * it moves and a fixed overlay inside a transformed box is pinned to the box
 * rather than the screen.
 *
 * Nothing happens to the song when it is sent. It goes to the admin list,
 * where a person decides.
 */

type Target = { source: "discover"; trackId: string } | { source: "battles"; ticket?: string; battleId?: string };

const REASONS: { id: string; label: string }[] = [
  { id: "ai", label: "Sounds AI but isn't marked" },
  { id: "genre", label: "Wrong genre" },
  { id: "playback", label: "Won't play or wrong song" },
  { id: "other", label: "Something else" },
];

export default function ReportSheet({
  target,
  heading,
  onClose,
}: {
  target: Target;
  heading: string;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  async function send() {
    if (!reason) return;
    setState("sending");
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...target, reason, note }),
      });
      if (!res.ok) throw new Error();
      setState("sent");
      window.setTimeout(onClose, 1400);
    } catch {
      setState("failed");
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
      // React carries events out of a portal to the component that opened
      // it. Stopped here so a tap in the sheet never starts a card drag.
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        onClick={(e) => e.stopPropagation()}
        className="border-edge bg-surface w-full max-w-sm rounded-2xl border p-5 shadow-2xl"
      >
        {state === "sent" ? (
          <p className="py-4 text-center text-sm">
            <span className="text-gold font-semibold">Thanks.</span> We&apos;ll take a look.
          </p>
        ) : (
          <>
            <p className="font-semibold">{heading}</p>
            <p className="text-muted mt-0.5 text-xs">What&apos;s wrong? We check every report.</p>

            <div className="mt-3 space-y-2">
              {REASONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setReason(r.id)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                    reason === r.id ? "border-gold bg-gold/10 text-gold" : "border-edge hover:border-gold/50"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {reason === "other" && (
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 300))}
                placeholder="Tell us a little more (optional)"
                rows={2}
                className="border-edge bg-bg focus:border-gold mt-2 w-full resize-none rounded-xl border px-3 py-2 text-sm outline-none"
              />
            )}

            {state === "failed" && <p className="text-nope mt-2 text-xs">That didn&apos;t send. Try again.</p>}

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="border-edge text-muted flex-1 rounded-full border py-2.5 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={!reason || state === "sending"}
                className="bg-nope flex-1 rounded-full py-2.5 text-sm font-bold text-white disabled:opacity-40"
              >
                {state === "sending" ? "Sending..." : "Send report"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
