"use client";

import { useEffect, useState } from "react";
import AdminSection from "./AdminSection";

type Reason = { reason: string; label: string; count: number };
type Base = { id: string; count: number; reasons: Reason[]; notes: string[]; latest: string };
type DiscoverReport = Base & { title: string; artistName: string; ai: boolean; genre: string | null };
type Side = { title: string; artistName: string; ai: boolean };
type BattleReport = Base & { genre: string; a: Side; b: Side; open: boolean };

/**
 * What listeners have flagged, split by where they flagged it: a song on
 * Discover, or a battle on Battles. Grouped per song or battle, most
 * reported first. Nothing here changes a song; Clear only empties the list
 * once you have dealt with it. To act on a battle, use Find an artist's
 * battle on the Battles tab.
 */
export default function AdminListenerReports() {
  const [data, setData] = useState<{ discover: DiscoverReport[]; battles: BattleReport[] } | null>(null);
  const [tab, setTab] = useState<"discover" | "battles">("discover");
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/listener-reports", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [version]);

  async function clear(source: "discover" | "battles", id: string) {
    await fetch("/api/admin/listener-reports", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source, id }),
    }).catch(() => {});
    setVersion((v) => v + 1);
  }

  const d = data?.discover.length ?? 0;
  const b = data?.battles.length ?? 0;

  return (
    <AdminSection
      title="Listener reports"
      description={
        failed
          ? "Couldn't load."
          : !data
            ? "Loading..."
            : d + b === 0
              ? "Nothing reported"
              : "Songs and battles listeners have flagged. Nothing changes until you act."
      }
      badge={
        d + b > 0 ? (
          <span className="bg-gold/15 text-gold rounded-full px-2 py-0.5 text-xs font-bold">{d + b}</span>
        ) : undefined
      }
    >
      <div className="mb-4 flex gap-2">
        {(
          [
            ["discover", `Discover (${d})`],
            ["battles", `Battles (${b})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
              tab === key ? "border-gold bg-gold/10 text-gold" : "border-edge text-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "discover" &&
        (d === 0 ? (
          <p className="text-muted text-sm">No songs reported on Discover.</p>
        ) : (
          <ul className="space-y-2">
            {data!.discover.map((r) => (
              <li key={r.id} className="border-edge rounded-xl border px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {r.title}
                      {r.ai && <AiTag />}
                    </p>
                    <p className="text-muted text-sm">
                      {r.artistName}
                      {r.genre ? ` · ${r.genre}` : ""}
                    </p>
                  </div>
                  <ClearButton onClick={() => void clear("discover", r.id)} />
                </div>
                <Reasons r={r} />
              </li>
            ))}
          </ul>
        ))}

      {tab === "battles" &&
        (b === 0 ? (
          <p className="text-muted text-sm">No battles reported.</p>
        ) : (
          <ul className="space-y-2">
            {data!.battles.map((r) => (
              <li key={r.id} className="border-edge rounded-xl border px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-muted text-xs">
                      {r.genre} · {r.open ? "open" : "decided"}
                    </p>
                    <p className="text-sm">
                      <span className="font-semibold">{r.a.artistName}</span> · {r.a.title}
                      {r.a.ai && <AiTag />}
                    </p>
                    <p className="text-muted text-xs">vs</p>
                    <p className="text-sm">
                      <span className="font-semibold">{r.b.artistName}</span> · {r.b.title}
                      {r.b.ai && <AiTag />}
                    </p>
                  </div>
                  <ClearButton onClick={() => void clear("battles", r.id)} />
                </div>
                <Reasons r={r} />
                {r.open && (
                  <p className="text-muted mt-1 text-xs">
                    To cancel or forfeit it, search either artist in Find an artist&apos;s battle on the Battles tab.
                  </p>
                )}
              </li>
            ))}
          </ul>
        ))}
    </AdminSection>
  );
}

function AiTag() {
  return <span className="border-edge text-muted ml-1.5 rounded-full border px-1.5 text-[0.6rem] font-bold">AI</span>;
}

function ClearButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="border-edge text-muted hover:border-gold hover:text-gold shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition"
    >
      Clear
    </button>
  );
}

function Reasons({ r }: { r: Base }) {
  return (
    <div className="mt-2">
      <p className="text-sm">
        <span className="text-nope font-bold">
          {r.count} {r.count === 1 ? "report" : "reports"}
        </span>
        <span className="text-muted">
          {" "}
          · latest {new Date(r.latest).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
        </span>
      </p>
      <ul className="text-muted mt-1 text-xs">
        {r.reasons.map((x) => (
          <li key={x.reason}>
            {x.label}: {x.count}
          </li>
        ))}
      </ul>
      {r.notes.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {r.notes.map((n, i) => (
            <li key={i} className="text-ink">
              &ldquo;{n}&rdquo;
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
