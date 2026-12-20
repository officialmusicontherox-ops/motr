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

  const [refusals, errors, untold, writeUps, unverified, reports, bounced, changes] = await Promise.all([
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
    // The bounced report lists one row per address; clearing empties it.
    prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(DISTINCT "email") n FROM "EmailProblem"`.then((r) => Number(r[0]?.n ?? 0)),
    prisma.trackChangeRequest.count({ where: { status: "PENDING" } }),
  ]);

  return NextResponse.json({
    items: [
      { key: "unverified", section: "Feed health", tab: "music", label: "Songs playing the wrong audio", count: unverified, tone: "bad" },
      { key: "errors", section: "Errors", tab: "system", label: "Unresolved errors", count: errors, tone: "bad" },
      { key: "reports", section: "Listener reports", tab: "music", label: "Listener reports", count: reports, tone: "warn" },
      { key: "refusals", section: "Failed submissions", tab: "music", label: "Failed submissions", count: refusals, tone: "warn" },
      { key: "bounced", section: "Bounced emails report", tab: "people", label: "Bounced emails", count: bounced, tone: "warn" },
      { key: "changes", section: "Song change requests", tab: "people", label: "Song change requests", count: changes, tone: "warn" },
      { key: "writeUps", section: "Sunday: weekly winners and article links", tab: "battles", label: "Write-ups to do", count: writeUps, tone: "info" },
      { key: "untold", section: "Artist sharing report", tab: "people", label: "Artists not yet told about their page", count: untold, tone: "info" },
    ].filter((i) => i.count > 0),
  });
}
