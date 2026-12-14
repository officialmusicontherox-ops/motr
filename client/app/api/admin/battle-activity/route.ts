import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";
import { prisma } from "@/lib/prisma";
import { CHART_TZ, periodWindow } from "@/lib/weekWindow";

export const dynamic = "force-dynamic";

/**
 * Battle statistics over time, built exactly like the Reports tab: the same
 * day, week, month and year buckets, cut in Central time with weeks starting
 * Sunday, so the two never disagree about what a day or a week is.
 */
const PERIODS = {
  daily: { unit: "day", buckets: 30, label: "Last 30 days" },
  weekly: { unit: "week", buckets: 12, label: "Last 12 weeks" },
  monthly: { unit: "month", buckets: 12, label: "Last 12 months" },
  yearly: { unit: "year", buckets: 5, label: "Last 5 years" },
} as const;
type PeriodKey = keyof typeof PERIODS;

export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = (req.nextUrl.searchParams.get("period") ?? "daily") as PeriodKey;
  const period = PERIODS[key] ?? PERIODS.daily;
  const { unit, buckets } = period;

  const local = (col: string) => `((${col} AT TIME ZONE 'UTC') AT TIME ZONE '${CHART_TZ}')`;
  const bucketOf = (col: string) =>
    unit === "week"
      ? `(date_trunc('week', ${local(col)} + interval '1 day') - interval '1 day')`
      : `date_trunc('${unit}', ${local(col)})`;
  const nowBucket = bucketOf("now() AT TIME ZONE 'UTC'");
  const first = `(${nowBucket} - interval '${buckets - 1} ${unit}')`;
  const b = bucketOf(`"createdAt"`);

  type Row = Record<string, unknown>;
  const q = (sql: string) => prisma.$queryRawUnsafe<Row[]>(sql);

  const [labels, votes, newFans, battles, swipers] = await Promise.all([
    q(`SELECT to_char(g, 'YYYY-MM-DD') AS bucket FROM generate_series(${first}, ${nowBucket}, interval '1 ${unit}') g ORDER BY g`),
    q(`SELECT to_char(${b}, 'YYYY-MM-DD') AS bucket,
              COUNT(*) FILTER (WHERE pick <> 'SKIP') AS votes,
              COUNT(DISTINCT "fanId") FILTER (WHERE pick <> 'SKIP') AS voters,
              COUNT(*) FILTER (WHERE pick <> 'SKIP' AND "viaShare") AS "viaLink",
              COUNT(*) FILTER (WHERE pick = 'SKIP') AS skips,
              COUNT(DISTINCT "countryName") AS countries
       FROM "BattleVote" WHERE ${b} >= ${first} GROUP BY 1`),
    q(`SELECT to_char(${b}, 'YYYY-MM-DD') AS bucket, COUNT(*) AS n
       FROM "Fan" WHERE "arrivedVia" = 'battle' AND ${b} >= ${first} GROUP BY 1`),
    q(`SELECT to_char(${b}, 'YYYY-MM-DD') AS bucket, COUNT(*) AS n
       FROM "Battle" WHERE "cancelledAt" IS NULL AND ${b} >= ${first} GROUP BY 1`),
    q(`SELECT to_char(${b}, 'YYYY-MM-DD') AS bucket, COUNT(DISTINCT "fanId") AS n
       FROM "FanSwipe" WHERE ${b} >= ${first} GROUP BY 1`),
  ]);

  const find = (rows: Row[], bucket: string) => rows.find((r) => r.bucket === bucket);
  const num = (v: unknown) => Number(v ?? 0);

  const series = labels.map((l) => {
    const bucket = String(l.bucket);
    const v = find(votes, bucket);
    return {
      bucket,
      votes: num(v?.votes),
      voters: num(v?.voters),
      viaLink: num(v?.viaLink),
      skips: num(v?.skips),
      countries: num(v?.countries),
      newListeners: num(find(newFans, bucket)?.n),
      battlesPaired: num(find(battles, bucket)?.n),
      discoverSwipers: num(find(swipers, bucket)?.n),
    };
  });

  // The tiles show the period you are in now, like Reports.
  const { bucket: _b, ...totals } = series[series.length - 1];
  void _b;

  return NextResponse.json({
    period: key,
    label: period.label,
    periodLabel: periodWindow(unit, new Date()).label,
    series,
    totals,
  });
}
