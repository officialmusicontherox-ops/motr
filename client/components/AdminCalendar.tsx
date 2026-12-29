"use client";

import AdminSection from "./AdminSection";

/**
 * The week at a glance: every email and write-up, on the day it goes out,
 * and whether it needs a button pressed. The headings match the section
 * titles on the Email tab, so the calendar and the button read the same.
 */

type Who = "you" | "auto" | "claude";

type Item = {
  title: string;
  who: Who;
  to: string;
  /** Tab the button lives on, when there is one to press. */
  tab?: string;
  note?: string;
};

const DAYS: { day: string; items: Item[] }[] = [
  {
    day: "Sunday",
    items: [
      { title: "Battle results and new battles", who: "auto", to: "Artists in last week's and this week's battles", note: "Results go out as battles settle; the open-battle email goes out as soon as new pairs form." },
      { title: "Weekly chart placing email", who: "auto", to: "Artists who placed", note: "10 am Central." },
      { title: "Winner write-ups on Music On The Rox", who: "claude", to: "WordPress drafts, both winners", note: "Drafted with the Yoast keyphrase and meta description. You review and publish." },
      { title: "Sunday: weekly winners and article links", who: "you", to: "Paste both published article links", tab: "charts" },
      { title: "Sunday: winner announcement email", who: "you", to: "The week's two winners only", tab: "email", note: "Opens once both article links are in." },
    ],
  },
  { day: "Monday", items: [] },
  { day: "Tuesday", items: [] },
  {
    day: "Wednesday",
    items: [
      { title: "Wednesday: midweek charts email", who: "you", to: "All listeners and artists", tab: "email", note: "Includes the Battles section asking people to vote." },
      { title: "Battle reminder", who: "auto", to: "Artists in an open battle", note: "Their link again, voting closes Saturday. Goes out during the day, no button." },
    ],
  },
  {
    day: "Thursday",
    items: [
      { title: "Every few weeks: share cards email", who: "you", to: "All artists", tab: "email", note: "Optional. Last few went out on Thursdays." },
    ],
  },
  { day: "Friday", items: [] },
  {
    day: "Saturday",
    items: [
      { title: "Saturday: weekly charts email", who: "you", to: "All listeners and artists", tab: "email", note: "Last look before the week closes at midnight." },
    ],
  },
];

const EVERY_DAY: Item[] = [
  { title: "Daily submissions recap", who: "auto", to: "You", note: "Yesterday's added and refused songs, around 8 am Central." },
  { title: "Share card for each new song", who: "auto", to: "The artist", note: "Within the hour." },
];


const WHO: Record<Who, { label: string; cls: string }> = {
  you: { label: "You press send", cls: "bg-gold/15 text-gold border-gold/40" },
  auto: { label: "Automatic", cls: "bg-surface-2 text-muted border-edge" },
  claude: { label: "Claude", cls: "bg-surface-2 text-ink border-edge" },
};

// Only links that leave this page: the calendar sits on Money & Email, beside
// the email and Spotlight panels it would otherwise point at.
const TAB_LABEL: Record<string, string> = {
  charts: "Battles & Charts",
  battles: "Battles & Charts",
};

function Row({ item, onGo }: { item: Item; onGo: (tab: string) => void }) {
  const w = WHO[item.who];
  return (
    <li className="border-edge flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{item.title}</span>
          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${w.cls}`}>{w.label}</span>
        </div>
        <p className="text-muted mt-0.5 text-sm">To: {item.to}</p>
        {item.note && <p className="text-muted mt-0.5 text-sm">{item.note}</p>}
      </div>
      {item.tab && TAB_LABEL[item.tab] && (
        <button
          onClick={() => onGo(item.tab!)}
          className="border-edge hover:border-gold hover:text-gold shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold transition"
        >
          Go to {TAB_LABEL[item.tab]} →
        </button>
      )}
    </li>
  );
}

export default function AdminCalendar({ onGo }: { onGo: (tab: string) => void }) {
  const today = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long" }).format(new Date());

  return (
    <AdminSection
      title="Email calendar"
      description="What goes out each day, Central time. Covers every email and write-up. Gold means you press send. The rest happens on its own."
    >
    <div className="space-y-4">

      {DAYS.map(({ day, items }) => {
        const isToday = day === today;
        return (
          <section
            key={day}
            className={`rounded-2xl border px-5 py-4 ${isToday ? "border-gold bg-gold/5" : "border-edge bg-surface/40"}`}
          >
            <h3 className="flex items-center gap-2 text-lg font-semibold">
              {day}
              {isToday && <span className="bg-gold text-bg rounded-full px-2 py-0.5 text-xs font-bold">Today</span>}
            </h3>
            {items.length === 0 ? (
              <p className="text-muted mt-1 text-sm">Nothing to send.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {items.map((it) => (
                  <Row key={it.title} item={it} onGo={onGo} />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      <section className="border-edge bg-surface/40 rounded-2xl border px-5 py-4">
        <h3 className="text-lg font-semibold">Every day, on its own</h3>
        <ul className="mt-3 space-y-2">
          {EVERY_DAY.map((it) => (
            <Row key={it.title} item={it} onGo={onGo} />
          ))}
        </ul>
      </section>

    </div>
    </AdminSection>
  );
}
