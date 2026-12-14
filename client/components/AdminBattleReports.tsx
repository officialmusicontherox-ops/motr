"use client";

import { useEffect, useState } from "react";
import AdminSection, { Pager, usePager } from "./AdminSection";
import { Chart, Tile, bucketLabel } from "./AdminReports";

type Point = {
  bucket: string;
  votes: number;
  voters: number;
  viaLink: number;
  skips: number;
  countries: number;
  newListeners: number;
  battlesPaired: number;
  discoverSwipers: number;
};

type Report = {
  period: string;
  label: string;
  periodLabel: string;
  series: Point[];
  totals: Omit<Point, "bucket">;
};

const PERIODS = [
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly" },
] as const;

const n = (v: number) => v.toLocaleString();
const METRICS = [
  { key: "votes", label: "Votes" },
  { key: "voters", label: "People who voted" },
  { key: "viaLink", label: "Votes from artists' links" },
  { key: "newListeners", label: "New listeners from battles" },
  { key: "battlesPaired", label: "Battles paired" },
  { key: "countries", label: "Countries voting" },
  { key: "skips", label: "Skips" },
  { key: "discoverSwipers", label: "People who swiped in Discover" },
] as const;
type MetricKey = (typeof METRICS)[number]["key"];

/**
 * Battle statistics by day, week, month or year: the Reports tab's layout,
 * for battles. Tiles for the period you are in, a chart of any one measure,
 * and the table behind it, newest first.
 */
export default function AdminBattleReports() {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["key"]>("daily");
  const [metric, setMetric] = useState<MetricKey>("votes");
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const page = usePager(10);

  useEffect(() => {
    let live = true;
    fetch(`/api/admin/battle-activity?period=${period}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => {
        if (!live) return;
        setReport(d);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [period]);

  const chosen = METRICS.find((m) => m.key === metric)!;
  const values = report?.series.map((p) => p[metric]) ?? [];
  const max = Math.max(...values, 0);
  const newestFirst = report ? [...report.series].reverse() : [];

  return (
    <AdminSection title="Battle statistics" description="How battles are moving, by day, week, month or year.">
      <div className="flex flex-wrap items-center gap-2">
        {PERIODS.map((p) => (
          <button
            key={p.key}
            onClick={() => {
              setPeriod(p.key);
              page.reset();
            }}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
              period === p.key
                ? "bg-gold text-bg"
                : "border border-edge text-muted transition hover:border-gold/50 hover:text-ink"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {failed && !report ? (
        <p className="mt-4 text-sm text-muted">Couldn&apos;t load battle statistics.</p>
      ) : !report ? (
        <p className="mt-4 text-sm text-muted">Loading...</p>
      ) : (
        <div className="mt-4">
          <p className="text-xs uppercase tracking-widest text-muted">{report.periodLabel}</p>

          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Votes" value={n(report.totals.votes)} gold />
            <Tile label="People who voted" value={n(report.totals.voters)} gold />
            <Tile label="Votes from artists' links" value={n(report.totals.viaLink)} />
            <Tile label="New listeners from battles" value={n(report.totals.newListeners)} />
            <Tile label="Battles paired" value={n(report.totals.battlesPaired)} />
            <Tile label="Countries voting" value={n(report.totals.countries)} />
            <Tile label="Skips" value={n(report.totals.skips)} />
            <Tile label="Swiped in Discover" value={n(report.totals.discoverSwipers)} gold />
          </div>

          <p className="text-muted/70 mt-2 text-xs">
            Figures above are for {report.periodLabel}. The chart and table cover {report.label.toLowerCase()}.
            Countries are recorded on votes from 9 December 2026.
          </p>

          <div className="mt-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h3 className="text-sm font-semibold">{chosen.label} over time</h3>
              <select
                value={metric}
                onChange={(e) => setMetric(e.target.value as MetricKey)}
                aria-label="Choose what to chart"
                className="rounded-full border border-edge bg-surface px-3 py-1.5 text-xs outline-none focus:border-gold"
              >
                {METRICS.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <Chart
              series={report.series}
              values={values}
              max={max}
              peakIndex={values.indexOf(max)}
              period={report.period}
              format={n}
            />
          </div>

          <div className="mt-6 overflow-x-auto rounded-xl border border-edge">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-2 text-muted">
                <tr>
                  <th className="p-2.5">Period</th>
                  <th className="p-2.5">Votes</th>
                  <th className="p-2.5">Voted</th>
                  <th className="p-2.5">From links</th>
                  <th className="p-2.5">New listeners</th>
                  <th className="p-2.5">Paired</th>
                  <th className="p-2.5">Countries</th>
                  <th className="p-2.5">Swiped in Discover</th>
                </tr>
              </thead>
              <tbody>
                {page.slice(newestFirst).map((p) => (
                  <tr key={p.bucket} className="border-t border-edge">
                    <td className="whitespace-nowrap p-2.5">{bucketLabel(p.bucket, report.period)}</td>
                    <td className="p-2.5 tabular-nums">{n(p.votes)}</td>
                    <td className="p-2.5 tabular-nums">{n(p.voters)}</td>
                    <td className="p-2.5 tabular-nums">{n(p.viaLink)}</td>
                    <td className="p-2.5 tabular-nums">{n(p.newListeners)}</td>
                    <td className="p-2.5 tabular-nums">{n(p.battlesPaired)}</td>
                    <td className="p-2.5 tabular-nums">{p.countries ? n(p.countries) : "-"}</td>
                    <td className="p-2.5 tabular-nums">{n(p.discoverSwipers)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page.page} pageSize={page.pageSize} total={newestFirst.length} onPage={page.setPage} />
        </div>
      )}
    </AdminSection>
  );
}
