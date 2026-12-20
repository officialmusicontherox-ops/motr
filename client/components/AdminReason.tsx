"use client";

import { useState } from "react";

/**
 * A refusal or bounce as a short tag, with the full message a tap away.
 * Apple's refusal and Resend's bounce text run to a paragraph each, which in
 * a phone-width column made one row fill the screen.
 */
export function shortReason(text: string): string {
  const t = text.toLowerCase();
  if (t.includes("matching preview from apple")) return "No Apple preview";
  if (t.includes("apple limits how often")) return "Apple busy, try again";
  if (t.includes("already in the feed")) return "Already on MOTR";
  if (t.includes("inbox was full")) return "Inbox full";
  if (t.includes("hard bounce")) return "Hard bounce";
  if (t.includes("general bounce")) return "Temporary bounce";
  if (t.includes("spam") || t.includes("complain")) return "Marked as spam";
  if (t.includes("suppress")) return "On Resend's block list";
  const first = text.trim().split(/(?<=[.!?])\s/)[0];
  return first.length > 60 ? `${first.slice(0, 57)}...` : first;
}

export default function AdminReason({ text, prefix }: { text: string; prefix?: string }) {
  const [open, setOpen] = useState(false);
  const tag = shortReason(text);
  const more = tag !== text.trim();
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => more && setOpen((o) => !o)}
        className="border-edge text-muted inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs"
      >
        {prefix && <span className="text-ink">{prefix}</span>}
        {tag}
        {more && <span aria-hidden>{open ? "▴" : "▾"}</span>}
      </button>
      {open && <p className="text-muted mt-1.5 text-xs leading-relaxed">{text}</p>}
    </div>
  );
}
