"use client";

import { useEffect, useState } from "react";
import { Pager, usePager } from "./AdminSection";
import type { ScoutBattleStats } from "@/lib/scoutBattles";

/**
 * Battles, for scouts: two blind songs from one genre, head to head, the
 * same pair for every listener. The admin Battles tab's figures, with each
 * result as a percentage split.
 */
export default function ScoutBattles() {
  const [data, setData] = useState<ScoutBattleStats | null>(null);
  const [failed, setFailed] = useState(false);
  const weekPage = usePager(10);
  const leadPage = usePager(10);
  const totalPage = usePager(15);

  useEffect(() => {
    fetch("/api/scout/battles")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  return (
    <section className="mb-8">
      <h2 className="font-display border-edge mb-2 border-t pt-6 text-xl uppercase tracking-wide">Battles</h2>
      <p className="text-muted mb-4 max-w-2xl text-sm leading-relaxed">
        Two songs, usually from the same genre, played to every listener as the same pair with no names attached. The
        listener picks the one they would play again. A week of battles closes Saturday at midnight Central.
      </p>

      {failed ? (
        <p className="text-muted text-sm">Couldn&apos;t load battles. Try again in a moment.</p>
      ) : !data ? (
        <p className="text-muted text-sm">Loading...</p>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Votes cast" value={data.counts.votes.toLocaleString()} />
            <Tile label="Listeners who voted" value={data.counts.voters.toLocaleString()} />
            <Tile label="Battles this week" value={data.counts.open.toLocaleString()} />
            <Tile label="Battles finished" value={data.counts.closed.toLocaleString()} />
          </div>

          <Panel title="This week's battles" note={data.weekLabel}>
            {data.thisWeek.length === 0 ? (
              <p className="text-muted text-sm">No battles paired yet this week.</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-muted motr-label">
                      <tr>
                        <th className="pb-2 pr-3">Genre</th>
                        <th className="pb-2 pr-3">Song A</th>
                        <th className="pb-2 pr-3">Song B</th>
                        <th className="pb-2">Split</th>
                      </tr>
                    </thead>
                    <tbody>
                      {weekPage.slice(data.thisWeek).map((b) => {
                        const aAhead = b.pctA !== null && b.pctA > 50;
                        const bAhead = b.pctA !== null && b.pctA < 50;
                        return (
                          <tr key={b.id} className="border-edge border-t align-top">
                            <td className="text-muted py-2 pr-3">{b.genre}</td>
                            <td className={`py-2 pr-3 ${aAhead ? "text-gold font-semibold" : ""}`}>
                              {b.a.artist}
                              <span className="text-muted block text-xs font-normal">{b.a.title}</span>
                            </td>
                            <td className={`py-2 pr-3 ${bAhead ? "text-gold font-semibold" : ""}`}>
                              {b.b.artist}
                              <span className="text-muted block text-xs font-normal">{b.b.title}</span>
                            </td>
                            <td className="text-muted whitespace-nowrap py-2 tabular-nums">
                              {b.pctA === null ? "No votes yet" : `${b.pctA}% / ${100 - b.pctA}%`}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pager page={weekPage.page} pageSize={weekPage.pageSize} total={data.thisWeek.length} onPage={weekPage.setPage} />
              </>
            )}
          </Panel>

          <div className="grid gap-4 md:grid-cols-2">
            <Panel title="Leading this week" note="Ahead in their battle right now">
              {data.leaders.length === 0 ? (
                <p className="text-muted text-sm">Nobody is ahead yet.</p>
              ) : (
                <>
                  <ol className="space-y-1.5">
                    {leadPage.slice(data.leaders).map((l, i) => (
                      <li key={l.key} className="flex gap-3 text-sm">
                        <span className="text-muted w-6 shrink-0 text-right tabular-nums">
                          {leadPage.page * leadPage.pageSize + i + 1}
                        </span>
                        <span className="font-semibold">{l.name}</span>
                      </li>
                    ))}
                  </ol>
                  <Pager page={leadPage.page} pageSize={leadPage.pageSize} total={data.leaders.length} onPage={leadPage.setPage} />
                </>
              )}
            </Panel>

            <Panel title="All-time record" note="From finished weeks. Never resets.">
              {data.totals.length === 0 ? (
                <p className="text-muted text-sm">No week has finished yet.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted motr-label">
                        <tr>
                          <th className="pb-2 pr-3">#</th>
                          <th className="pb-2 pr-3">Artist</th>
                          <th className="pb-2 pr-3">Wins</th>
                          <th className="pb-2 pr-3">Battles</th>
                          <th className="pb-2">Win rate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {totalPage.slice(data.totals).map((t, i) => (
                          <tr key={t.key} className="border-edge border-t">
                            <td className="text-muted py-2 pr-3 tabular-nums">
                              {totalPage.page * totalPage.pageSize + i + 1}
                            </td>
                            <td className="py-2 pr-3 font-semibold">{t.name}</td>
                            <td className="text-muted py-2 pr-3 tabular-nums">{t.wins}</td>
                            <td className="text-muted py-2 pr-3 tabular-nums">{t.battles}</td>
                            <td className="text-muted py-2 tabular-nums">
                              {t.battles ? `${Math.round((t.wins / t.battles) * 100)}%` : "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pager page={totalPage.page} pageSize={totalPage.pageSize} total={data.totals.length} onPage={totalPage.setPage} />
                </>
              )}
            </Panel>
          </div>
        </>
      )}
    </section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-edge bg-surface rounded-xl border p-3">
      <p className="motr-label text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="border-edge bg-surface mb-4 rounded-xl border p-4">
      <p className="motr-label text-gold">{title}</p>
      {note && <p className="text-muted mb-3 mt-0.5 text-xs">{note}</p>}
      {children}
    </div>
  );
}
