"use client";

import { useCallback, useEffect, useState } from "react";
import { useRefreshOnReturn } from "@/lib/useRefreshOnReturn";
import AdminAudience from "./AdminAudience";
import AdminTraffic from "./AdminTraffic";
import AdminReferrals from "./AdminReferrals";
import AdminTracks from "./AdminTracks";
import AdminErrors from "./AdminErrors";
import AdminUnsubscribes from "./AdminUnsubscribes";
import AdminFeedHealth from "./AdminFeedHealth";
import AdminNudges from "./AdminNudges";
import AdminArtistUpdates from "./AdminArtistUpdates";
import AdminArtistNudges from "./AdminArtistNudges";
import AdminArtistShare from "./AdminArtistShare";
import AdminChartWinners from "./AdminChartWinners";
import AdminChartBlast from "./AdminChartBlast";
import AdminWinnerAnnounce from "./AdminWinnerAnnounce";
import AdminShareBlast from "./AdminShareBlast";
import AdminScouts from "./AdminScouts";
import AdminPromotion from "./AdminPromotion";
import AdminSpotlights from "./AdminSpotlights";
import AdminSpotlightReminder from "./AdminSpotlightReminder";
import AdminSpotlightCredits from "./AdminSpotlightCredits";
import AdminArtistEmail from "./AdminArtistEmail";
import AdminBulkSubmit, { bulkSubmitRunning } from "./AdminBulkSubmit";
import AdminBattles from "./AdminBattles";
import AdminCalendar from "./AdminCalendar";
import AdminListenerReports from "./AdminListenerReports";
import AdminBattleSearch from "./AdminBattleSearch";
import AdminBattleBoosts from "./AdminBattleBoosts";
import AdminBattleReports from "./AdminBattleReports";
import AdminBattleNotice from "./AdminBattleNotice";
import AdminReports from "./AdminReports";
import AdminRefused from "./AdminRefused";
import AdminSecurity from "./AdminSecurity";
import AdminSection, { ShowMore, useVisibleCount } from "./AdminSection";
import AdminAttention from "./AdminAttention";
import PullToRefresh from "./PullToRefresh";
import AdminAiTracks from "./AdminAiTracks";
import AdminTrackChanges from "./AdminTrackChanges";
import AdminEmailProblems from "./AdminEmailProblems";

type Stats = {
 counts: {
 fans: number;
 artists: number;
 fanSwipes: number;
 };
 tracksByStatus: Record<string, number>;
 revenue: { totalCents: number; paidCount: number };
 recentNotifications: {
 id: string;
 sentAt: string;
 track: { title: string; artistName: string };
 }[];
};


const TABS = ["tracks", "artists"] as const;

/**
 * The dashboard in five groups rather than fourteen stacked panels.
 *
 * Everything is still here; the difference is that finding one thing means
 * choosing between five labels instead of scrolling past fourteen headers,
 * and only the group you are looking at loads its data.
 */
const VIEWS = [
  { key: "music", label: "Music" },
  { key: "artists", label: "Artists" },
  { key: "listeners", label: "Listeners" },
  { key: "charts", label: "Charts" },
  // Their own tabs. Spotlights is money and Battles is a second verdict on
  // the music, and neither belongs under a heading about listeners.
  { key: "spotlights", label: "Spotlights" },
  { key: "battles", label: "Battles" },
  { key: "ai", label: "AI Vocals" },
 // The week at a glance: what goes out which day, and who sends it.
 { key: "calendar", label: "Calendar" },
 // Everything that sends mail, in one place. These were spread across the
 // Artists and Listeners tabs, so pressing a button meant first remembering
 // which screen it lived on.
 { key: "email", label: "Email" },
  { key: "system", label: "System" },
] as const;
type View = (typeof VIEWS)[number]["key"];
type Tab = (typeof TABS)[number];

export default function AdminDashboard({
 admin,
 onLogout,
}: {
 admin: { id: string; email: string };
 onLogout: () => void;
}) {
 const [stats, setStats] = useState<Stats | null>(null);
 /**
  * Bumped to refetch everything.
  *
  * Each section loads its own data once when it mounts, so the only way to
  * make all of them fetch again is to remount them — which changing this key
  * does. Installed to a home screen there's no address bar and no reload
  * button, so without this the numbers were whatever they were when the app
  * was last opened.
  */
 const [refreshKey, setRefreshKey] = useState(0);
 const [refreshing, setRefreshing] = useState(false);

 const refreshAll = useCallback(() => {
   setRefreshing(true);
   setRefreshKey((k) => k + 1);
   window.setTimeout(() => setRefreshing(false), 600);
 }, []);
 const [tab, setTab] = useState<Tab>("tracks");
 const [view, setView] = useState<View>("music");
 const [records, setRecords] = useState<Record<string, unknown>[] | null>(null);
 const [recordsError, setRecordsError] = useState<string | null>(null);
 const recordsPage = useVisibleCount(10);

 const loadStats = useCallback(async () => {
 const res = await fetch("/api/admin/stats");
 if (res.ok) setStats(await res.json());
 }, []);

 const loadRecords = useCallback(async (kind: Tab) => {
 setRecords(null);
 setRecordsError(null);
 try {
 const res = await fetch(`/api/admin/records?kind=${kind}`);
 if (!res.ok) throw new Error(`Request failed (${res.status})`);
 const data = await res.json();
 setRecords(data[kind] ?? []);
 } catch (e) {
 // Surface the failure — silently rendering "none yet" makes a broken
 // fetch look like genuinely empty data.
 setRecordsError(e instanceof Error ? e.message : "Could not load records");
 }
 }, []);

 useEffect(() => {
 loadStats();
 }, [loadStats, refreshKey]);

 // Reopening the app is the moment you expect current numbers.
 useRefreshOnReturn(() => {
   // Never mid-run: a reload would drop the bulk tool's progress.
   if (bulkSubmitRunning()) return;
   loadStats();
   setRefreshKey((k) => k + 1);
 });

 useEffect(() => {
 loadRecords(tab);
 }, [tab, loadRecords]);

 async function logout() {
 await fetch("/api/admin/logout", { method: "POST" });
 onLogout();
 }

 return (
 <PullToRefresh onRefresh={refreshAll}>
 <main className="mx-auto min-h-screen max-w-6xl p-8">
 <header className="flex flex-wrap items-center justify-between gap-4 border-b border-edge pb-6 ">
 <div>
 <h1 className="text-2xl font-semibold">Admin</h1>
 <p className="text-sm text-muted">{admin.email}</p>
 </div>
 <div className="flex flex-wrap items-center gap-2">
 <button
 onClick={refreshAll}
 disabled={refreshing}
 className="rounded-full border border-edge px-4 py-2 text-sm transition hover:border-gold hover:text-gold disabled:opacity-40"
 >
 {refreshing ? "Refreshing..." : "↻ Refresh"}
 </button>
 {/* Getting back to the app required editing the URL by hand.
     A full page load rather than an in-app move, so any zoom or scroll
     left over from admin is reset on the way out. */}
 <button
 type="button"
 onClick={() => window.location.assign("/")}
 className="rounded-full border border-edge px-4 py-2 text-sm transition hover:border-gold hover:text-gold"
 >
 ← Back to MOTR
 </button>
 <button
 onClick={logout}
 className="rounded-full border border-edge px-4 py-2 text-sm transition hover:border-gold hover:text-gold"
 >
 Sign out
 </button>
 </div>
 </header>

 {!stats ? (
 <p className="mt-8 text-muted">Loading stats...</p>
 ) : (
 <>
 <section className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-4">
 <Stat label="Artists" value={String(stats.counts.artists)} />
 <Stat
 label="Listeners"
 value={String(stats.counts.fans)}
 sub={`${stats.counts.fanSwipes} swipes`}
 />
 <Stat label="In the feed" value={String(stats.tracksByStatus.DISCOVERY ?? 0)} />
 <Stat label="Pulled" value={String(stats.tracksByStatus.REJECTED ?? 0)} />
 </section>

 {/* What needs you, before anything is opened. Tapping one goes to the
 group that deals with it. */}
 <AdminAttention view={view} onGo={(t) => setView(t as View)} />

 <nav className="border-edge mt-6 flex gap-1 overflow-x-auto border-b pb-px">
 {VIEWS.map((v) => (
 <button
 key={v.key}
 onClick={() => setView(v.key)}
 className={`shrink-0 rounded-t-lg border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
 view === v.key
 ? "border-gold text-gold"
 : "text-muted hover:text-ink border-transparent"
 }`}
 >
 {v.label}
 </button>
 ))}
 </nav>

 <div key={`${view}-${refreshKey}`}>
 {view === "music" && (
 <>
 <AdminListenerReports />
 <AdminBulkSubmit />
 <AdminTracks onChanged={loadStats} />
 <AdminRefused onChanged={loadStats} />
 <AdminFeedHealth />
 </>
 )}

 {view === "artists" && (
 <>
 <AdminTrackChanges />
 <AdminArtistEmail />
 <AdminArtistShare />
 <AdminPromotion />
 </>
 )}

 {view === "spotlights" && (
 <>
 <AdminSpotlights />
 <AdminSpotlightCredits />
 <AdminSpotlightReminder />
 </>
 )}

 {view === "ai" && <AdminAiTracks />}

 {view === "battles" && (
 <>
 <AdminBattleSearch />
 <AdminBattleBoosts />
 <AdminBattleNotice />
 <AdminBattleReports />
 <AdminBattles />
 </>
 )}

 {view === "listeners" && (
 <>
 <AdminReferrals />
 <AdminTraffic />
 <AdminAudience />
 </>
 )}

 {view === "calendar" && <AdminCalendar onGo={(t) => setView(t as View)} />}

 {view === "email" && (
 <>
 <AdminEmailProblems />
 <AdminWinnerAnnounce />
 <AdminChartBlast variant="midweek" />
 <AdminShareBlast />
 <AdminChartBlast />
 <AdminArtistUpdates />
 <AdminArtistNudges />
 <AdminNudges />
 </>
 )}

 {view === "charts" && (
 <>
 <AdminChartWinners />
 <AdminReports />
 <AdminScouts />
 </>
 )}

 {view === "system" && (
 <>
 <AdminErrors />
 <AdminUnsubscribes />
 <AdminSecurity />
 </>
 )}


 {view === "system" && (
 <AdminSection
 title="Records"
 description="Raw rows behind the app: artists, tracks and listeners."
 defaultOpen={false}
 >
 <div className="flex gap-2">
 {TABS.map((t) => (
 <button
 key={t}
 onClick={() => {
 setTab(t);
 recordsPage.reset();
 }}
 className={`rounded-full px-4 py-1.5 text-sm capitalize ${
 tab === t
 ? "bg-gold text-bg"
 : "border border-edge text-muted transition hover:border-gold/50 hover:text-ink"
 }`}
 >
 {t}
 </button>
 ))}
 </div>

 {recordsError ? (
 <p className="mt-3 text-sm text-nope">
 Couldn&apos;t load {tab}: {recordsError}
 </p>
 ) : records === null ? (
 <p className="mt-3 text-sm text-muted">Loading {tab}...</p>
 ) : records.length === 0 ? (
 <p className="mt-3 text-sm text-muted">No {tab} yet.</p>
 ) : (
 <div className="mt-3 overflow-x-auto rounded-xl border border-edge">
 <table className="w-full text-left text-sm">
 <thead className="bg-surface-2 text-muted ">
 <tr>
 {Object.keys(records[0])
 .filter((k) => typeof records[0][k] !== "object")
 .slice(0, 7)
 .map((k) => (
 <th key={k} className="p-3">
 {k}
 </th>
 ))}
 </tr>
 </thead>
 <tbody>
 {records.slice(0, recordsPage.visible).map((r, i) => (
 <tr key={i} className="border-t border-edge">
 {Object.keys(records[0])
 .filter((k) => typeof records[0][k] !== "object")
 .slice(0, 7)
 .map((k) => (
 <td key={k} className="max-w-[16rem] truncate p-3">
 {String(r[k] ?? "—")}
 </td>
 ))}
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 )}
 {records && records.length > 0 && (
 <ShowMore
 shown={recordsPage.visible}
 total={records.length}
 onMore={recordsPage.more}
 onLess={recordsPage.reset}
 />
 )}
 </AdminSection>
 )}
 </div>
 </>
 )}
 </main>
 </PullToRefresh>
 );
}

function Alert({
 tone,
 children,
}: {
 tone: "amber" | "sky" | "violet" | "emerald" | "rose";
 children: React.ReactNode;
}) {
 const tones = {
 amber: "border-amber-500/30 bg-amber-500/10 text-amber-300",
 sky: "border-sky-500/30 bg-sky-500/10 text-sky-300",
 violet: "border-violet-500/30 bg-violet-500/10 text-violet-300",
 emerald: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
 rose: "border-rose-500/30 bg-rose-500/10 text-rose-300",
 };
 return <p className={`rounded-lg border px-4 py-3 text-sm ${tones[tone]}`}>{children}</p>;
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
 return (
 <div className="rounded-xl border border-edge bg-surface p-4">
 <p className="text-sm text-muted">{label}</p>
 <p className="mt-1 text-2xl font-semibold">{value}</p>
 {sub && <p className="text-xs text-muted">{sub}</p>}
 </div>
 );
}
