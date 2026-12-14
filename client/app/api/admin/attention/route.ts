import { NextResponse } from "next/server";
import { CHART_START } from "@/lib/weekWindow";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/adminAuth";
import { openReportCount } from "@/lib/listenerReports";

/**
 * What is waiting for you, in one request.
 *
 * Each panel works out its own badge, but only once it has loaded, and a
 * collapsed panel never loads. So the dashboard could be sitting on three
 * failed submissions and an unresolved error and look identical to one with
 * nothing to do. These are the same numbers, fetched once, up front.
 *
 * Counts only. Anything that needs detail has a panel to open.
 */
// Never served from a cache: a count that lags behind a Clear is the bug.
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [refusals, errors, untold, writeUps, unverified, reports] = await Promise.all([
    prisma.refusedSubmission.count({ where: { status: "PENDING" } }),
    prisma.errorLog.count({ where: { resolved: false } }),
    prisma.artist.count({
      where: {
        emailOptOut: false,
        sharePageEmailAt: null,
        tracks: { some: { status: { not: "REJECTED" } } },
      },
    }),
    // Only weeks the chart actually covers. Counting every row meant a winner
    // locked in before the chart began kept asking for an article about a week
    // that never ran.
    prisma.chartWinner.count({ where: { writeUpUrl: null, weekStart: { gte: CHART_START } } }),
    prisma.track.count({
      where: { status: { in: ["DISCOVERY", "VETTING", "GRADUATED"] }, audioVerdict: "MISMATCH" },
    }),
    // Songs and battles listeners have flagged, counted once each.
    openReportCount(),
  ]);

  return NextResponse.json({
    items: [
      { key: "reports", tab: "music", label: "listener report", count: reports, tone: "warn" },
      { key: "refusals", tab: "music", label: "failed submission", count: refusals, tone: "warn" },
      { key: "unverified", tab: "music", label: "wrong audio", count: unverified, tone: "bad" },
      { key: "untold", tab: "artists", label: "artist not told about their page", count: untold, tone: "info" },
      { key: "writeUps", tab: "charts", label: "write-up to do", count: writeUps, tone: "info" },
      { key: "errors", tab: "system", label: "unresolved error", count: errors, tone: "bad" },
    ].filter((i) => i.count > 0),
  });
}
