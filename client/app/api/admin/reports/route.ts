import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/adminAuth";
import { CHART_TZ, periodWindow } from "@/lib/weekWindow";

/**
 * Time-bucketed statistics for the dashboard.
 *
 * Bucketing happens in Postgres via date_trunc rather than by pulling rows
 * and grouping in JS — the row counts only go one way, and a report that
 * gets slower every week isn't one anyone keeps opening.
 */

const PERIODS = {
  daily: { unit: "day", buckets: 30, label: "Last 30 days" },
  weekly: { unit: "week", buckets: 12, label: "Last 12 weeks" },
  monthly: { unit: "month", buckets: 12, label: "Last 12 months" },
  yearly: { unit: "year", buckets: 5, label: "Last 5 years" },
} as const;

type PeriodKey = keyof typeof PERIODS;


export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const key = (req.nextUrl.searchParams.get("period") ?? "daily") as PeriodKey;
  const period = PERIODS[key] ?? PERIODS.daily;
  const unit = period.unit;

  /**
   * Buckets are cut in SQL, in Central time, and so are their labels, so the
   * two cannot disagree. They used to be cut by date_trunc in UTC (weeks from
   * Monday, months from the 1st) and labelled by counting back from today in
   * JavaScript (weeks from today's weekday, months from today's date). Only
   * Daily ever lined up; Weekly, Monthly and Yearly charted nothing at all.
   * Weeks start on Sunday, like every chart week on MOTR.
   */
  const local = (col: string) => `((${col} AT TIME ZONE 'UTC') AT TIME ZONE '${CHART_TZ}')`;
  const bucketOf = (col: string) =>
    unit === "week"
      ? `(date_trunc('week', ${local(col)} + interval '1 day') - interval '1 day')`
      : `date_trunc('${unit}', ${local(col)})`;
  const nowBucket = bucketOf("now() AT TIME ZONE 'UTC'");
  const first = `(${nowBucket} - interval '${period.buckets - 1} ${unit}')`;

  type Row = { bucket: string; n: bigint };
  const counted = (table: string, extra = "", col = '"createdAt"') =>
    prisma.$queryRawUnsafe<Row[]>(
      `SELECT to_char(${bucketOf(col)}, 'YYYY-MM-DD') AS bucket, COUNT(*)::bigint AS n
       FROM ${table} WHERE ${bucketOf(col)} >= ${first} ${extra} GROUP BY 1`
    );

  const [labelRows, fans, activeFans, swipes, rightSwipes, listens, tracks, submissions, traffic] =
    await Promise.all([
      prisma.$queryRawUnsafe<Array<{ bucket: string }>>(
        `SELECT to_char(g, 'YYYY-MM-DD') AS bucket
         FROM generate_series(${first}, ${nowBucket}, interval '1 ${unit}') g ORDER BY g`
      ),
      counted(`"Fan"`),
      // Listeners who actually swiped, bucketed by when they joined.
      counted(`"Fan" f`, `AND EXISTS (SELECT 1 FROM "FanSwipe" s WHERE s."fanId" = f."id")`, `f."createdAt"`),
      counted(`"FanSwipe"`),
      counted(`"FanSwipe"`, `AND "direction" = 'RIGHT'`),
      prisma.$queryRawUnsafe<Array<{ bucket: string; avg: number | null }>>(
        `SELECT to_char(${bucketOf('"createdAt"')}, 'YYYY-MM-DD') AS bucket, AVG("listenMs")::float AS avg
         FROM "FanSwipe" WHERE ${bucketOf('"createdAt"')} >= ${first} AND "listenMs" IS NOT NULL GROUP BY 1`
      ),
      counted(`"Track"`),
      counted(`"Track"`, `AND "artistId" IS NOT NULL`),
      // The same Visit rows the Traffic panel reads, so the two agree.
      prisma.$queryRawUnsafe<Array<{ bucket: string; views: bigint; people: bigint }>>(
        `SELECT to_char(${bucketOf('"createdAt"')}, 'YYYY-MM-DD') AS bucket,
                COUNT(*)::bigint AS views, COUNT(DISTINCT "visitorId")::bigint AS people
         FROM "Visit" WHERE ${bucketOf('"createdAt"')} >= ${first} GROUP BY 1`
      ),
    ]);

  const at = <T extends { bucket: string }>(rows: T[], iso: string): T | undefined =>
    rows.find((r) => r.bucket === iso);
  const labels = labelRows.map((r) => r.bucket);
  const since = labels[0];

  const series = labels.map((iso) => {
    const total = Number(at(swipes, iso)?.n ?? 0);
    const right = Number(at(rightSwipes, iso)?.n ?? 0);
    const vis = at(traffic, iso);
    return {
      bucket: iso,
      newFans: Number(at(fans, iso)?.n ?? 0),
      activeFans: Number(at(activeFans, iso)?.n ?? 0),
      swipes: total,
      rightSwipes: right,
      // Null rather than zero when nothing happened: a bucket with no swipes
      // has no approval rate, and plotting it as 0% would invent a bad day.
      approvalRate: total > 0 ? right / total : null,
      avgListenMs: Math.round(at(listens, iso)?.avg ?? 0) || null,
      tracksAdded: Number(at(tracks, iso)?.n ?? 0),
      submissions: Number(at(submissions, iso)?.n ?? 0),
      visitors: Number(vis?.people ?? 0),
      pageViews: Number(vis?.views ?? 0),
    };
  });

  /**
   * The figures above the chart are for the period the tab names, not for the
   * whole series behind it.
   *
   * "Weekly" used to total twelve weeks, so the dashboard reported 2,221
   * swipes under a heading that said Weekly. The chart still shows the run of
   * periods, because that is what a chart is for; the tiles answer "how is
   * this week going".
   */
  const current = periodWindow(unit, new Date());
  const inWindow = { gte: current.start, lt: current.end };

  const [nowFans, nowActive, nowSwipes, nowRight, nowListen, nowTracks, nowSubs, nowTraffic] =
    await Promise.all([
      prisma.fan.count({ where: { createdAt: inWindow } }),
      prisma.fan.count({
        where: { createdAt: inWindow, swipes: { some: {} } },
      }),
      prisma.fanSwipe.count({ where: { createdAt: inWindow } }),
      prisma.fanSwipe.count({ where: { createdAt: inWindow, direction: "RIGHT" } }),
      prisma.fanSwipe.aggregate({
        where: { createdAt: inWindow, listenMs: { not: null } },
        _avg: { listenMs: true },
      }),
      prisma.track.count({ where: { createdAt: inWindow } }),
      prisma.track.count({ where: { createdAt: inWindow, artistId: { not: null } } }),
      prisma.$queryRaw<Array<{ views: bigint; people: bigint }>>`
        SELECT COUNT(*)::bigint AS views, COUNT(DISTINCT "visitorId")::bigint AS people
        FROM "Visit" WHERE "createdAt" >= ${inWindow.gte} AND "createdAt" < ${inWindow.lt}`,
    ]);

  return NextResponse.json({
    period: key,
    label: period.label,
    since,
    series,
    // What the tiles show, and what to call it.
    periodLabel: current.label,
    totals: {
      newFans: nowFans,
      activeFans: nowActive,
      swipes: nowSwipes,
      rightSwipes: nowRight,
      approvalRate: nowSwipes > 0 ? nowRight / nowSwipes : null,
      avgListenMs: nowListen._avg.listenMs !== null ? Math.round(nowListen._avg.listenMs) : null,
      tracksAdded: nowTracks,
      submissions: nowSubs,
      visitors: Number(nowTraffic[0]?.people ?? 0),
      pageViews: Number(nowTraffic[0]?.views ?? 0),
    },
    generatedAt: new Date().toISOString(),
  });
}
