"use client";

import { useCallback, useEffect, useState } from "react";
import AdminSection, { Pager, usePager } from "./AdminSection";

type Artist = {
  artistId: string | null;
  artistName: string;
  tracks: number;
  shareOpens: number;
  broughtIn: number;
  viaSong: number;
  viaBattle: number;
  savesFromThem: number;
  topTrack: string | null;
};

const WINDOWS = [7, 30, 90];

/**
 * Which artists can move an audience.
 *
 * A save rate says whether strangers liked a record not knowing whose it
 * was. This says whether the artist can bring people at all, which is the
 * harder thing to buy and the thing an A&R desk cannot read off a streaming
 * dashboard. Kept here beside A&R access because it is the same audience's
 * question, and it carries no addresses so it can go to a scout as it is.
 */
export default function AdminPromotion() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<Artist[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pager = usePager(10);

  const load = useCallback(async (d: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/promotion?days=${d}`);
      if (!res.ok) throw new Error("Could not load promotion.");
      const data = await res.json();
      setRows(data.artists);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }, []);

  // Started just after the first paint, not inside it, so the loading
  // state set at the top of the loader does not force an immediate re-render.
  useEffect(() => {
    queueMicrotask(() => void load(days));
  }, [days, load]);

  const active = (rows ?? []).filter((r) => r.broughtIn > 0 || r.shareOpens > 0);
  const totalIn = active.reduce((t, r) => t + r.broughtIn, 0);

  return (
    <AdminSection
      title="Who brings an audience"
      description="Artists ranked by listeners they bring in themselves, not by how their record tests. The two are different signals and an A&R desk wants both."
      defaultOpen={false}
    >
      <div className="flex flex-wrap gap-2">
        {WINDOWS.map((d) => (
          <button
            key={d}
            onClick={() => {
              setDays(d);
              pager.reset();
            }}
            className={`rounded-full px-4 py-1.5 text-sm ${
              days === d ? "bg-gold text-bg" : "border-edge text-muted hover:border-gold/50 border"
            }`}
          >
            {d} days
          </button>
        ))}
      </div>

      {error && <p className="text-nope mt-3 text-sm">{error}</p>}
      {busy && !rows && <p className="text-muted mt-3 text-sm">Loading...</p>}

      {rows && (
        <>
          <p className="text-muted mt-4 text-sm">
            {active.length} {active.length === 1 ? "artist has" : "artists have"} brought someone in
            or had a link opened, {totalIn} new listeners between them.
          </p>

          <div className="mt-3 space-y-2">
            {pager.slice(active).map((r, i) => {
              const q = encodeURIComponent(r.artistName);
              const rate =
                r.broughtIn > 0 ? Math.round((r.savesFromThem / r.broughtIn) * 100) : null;
              return (
                <div
                  key={`${pager.page * pager.pageSize + i}-${r.artistName}`}
                  className="border-edge bg-surface rounded-xl border px-3 py-2.5 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <strong>{r.artistName}</strong>
                    <span className="text-gold font-semibold tabular-nums">
                      {r.broughtIn} brought in
                    </span>
                  </div>
                  <div className="text-muted mt-1 text-xs">
                    {r.broughtIn > 0 && `${r.viaSong} by song link · ${r.viaBattle} by battle link · `}
                    {r.shareOpens} song link {r.shareOpens === 1 ? "open" : "opens"} (all time)
                    {r.topTrack && ` · best: ${r.topTrack}`}
                    {rate !== null && ` · ${rate}% saved or voted for it`}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                    <a
                      className="text-gold hover:underline"
                      href={`https://www.facebook.com/search/top?q=${q}`}
                      target="_blank"
                      rel="noopener"
                    >
                      Facebook
                    </a>
                    <a
                      className="text-gold hover:underline"
                      href={`https://www.instagram.com/explore/search/keyword/?q=${q}`}
                      target="_blank"
                      rel="noopener"
                    >
                      Instagram
                    </a>
                  </div>
                </div>
              );
            })}
          </div>

          <Pager page={pager.page} pageSize={pager.pageSize} total={active.length} onPage={pager.setPage} />

          <p className="text-muted mt-4 text-xs leading-relaxed">
            Brought in counts only brand-new listeners delivered by the artist&apos;s own link: a
            song share link, or their side of a battle link. Each person once, never a returning
            listener. Recorded from December 2, 2026, so earlier weeks show nothing. Link opens are
            all time. Nothing here contains an address, so it can go to a scout as it stands.
          </p>
        </>
      )}
    </AdminSection>
  );
}
