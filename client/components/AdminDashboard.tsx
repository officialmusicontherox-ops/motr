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
import AdminEarnings from "./AdminEarnings";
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
import { Bolt, Calendar, Dollar, More, Note, Refresh, Sliders, Users } from "./icons";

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
 * Five groups in a bar along the bottom, where a thumb already is on a phone,
 * with Today first: only what needs you, and a way straight to it. Ten tabs in
 * a sideways strip meant half of them were off screen and it was hard to tell
 * which one you were on. System lives behind the menu.
 *
 * On a laptop the same groups run down the left side, System included, and
 * the panels use the width beside them.
 */
const VIEWS = [
  { key: "today", label: "Today", Icon: Calendar },
  { key: "music", label: "Music", Icon: Note },
  { key: "people", label: "People", Icon: Users },
  { key: "battles", label: "Battles", Icon: Bolt },
  { key: "money", label: "Money & Email", short: "Money", Icon: Dollar },
  { key: "system", label: "System", Icon: Sliders },
] as const;
const BOTTOM = VIEWS.filter((v) => v.key !== "system");
type View = (typeof VIEWS)[number]["key"];
type Tab = (typeof TABS)[number];
type Today = { visitors: number; votes: number; earnedCents: number | null };

export default function AdminDashboard({
 admin,
 onLogout,
}: {
 admin: { id: string; email: string };
 onLogout: () => void;
}) {
 const [stats, setStats] = useState<Stats | null>(null);
 const [today, setToday] = useState<Today | null>(null);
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
 const [view, setViewState] = useState<View>(() => {
   if (typeof window === "undefined") return "today";
   const saved = window.localStorage.getItem("admin-view");
   return VIEWS.some((v) => v.key === saved) ? (saved as View) : "today";
 });
 const [menu, setMenu] = useState(false);
 const setView = useCallback((v: string) => {
   // Older links from panels still name the groups that came before.
   const map: Record<string, View> = { artists: "people", listeners: "people", charts: "battles", spotlights: "money", email: "money", calendar: "money", ai: "music" };
   const next = (map[v] ?? v) as View;
   if (!VIEWS.some((x) => x.key === next)) return;
   setViewState(next);
   setMenu(false);
   try {
     window.localStorage.setItem("admin-view", next);
   } catch {}
   window.scrollTo({ top: 0 });
 }, []);
 const [records, setRecords] = useState<Record<string, unknown>[] | null>(null);
 const [recordsError, setRecordsError] = useState<string | null>(null);
 const recordsPage = useVisibleCount(10);

 const loadStats = useCallback(async () => {
 const res = await fetch("/api/admin/stats").catch(() => null);
 if (res?.ok) setStats(await res.json());
 }, []);

 const loadToday = useCallback(async () => {
 const res = await fetch("/api/admin/today", { cache: "no-store" }).catch(() => null);
 if (res?.ok) setToday(await res.json());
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

 // Started just after paint, not inside it, so the loading state set by
 // the loader does not force an immediate re-render.
 useEffect(() => {
 queueMicrotask(() => loadStats());
 }, [loadStats, refreshKey]);

 // Only while Today is showing: it asks Stripe, so no other tab pays for it.
 useEffect(() => {
 if (view !== "today") return;
 queueMicrotask(() => loadToday());
 }, [view, loadToday, refreshKey]);

 // Reopening the app is the moment you expect current numbers.
 useRefreshOnReturn(() => {
   // Never mid-run: a reload would drop the bulk tool's progress.
   if (bulkSubmitRunning()) return;
   loadStats();
   setRefreshKey((k) => k + 1);
 });

 useEffect(() => {
 queueMicrotask(() => loadRecords(tab));
 }, [tab, loadRecords]);

 async function logout() {
 await fetch("/api/admin/logout", { method: "POST" });
 onLogout();
 }

 const current = VIEWS.find((v) => v.key === view)!;

 return (
 <PullToRefresh onRefresh={refreshAll}>
 {/* Clear of the phone's clock and battery when installed to the home screen. */}
 <header
 className="border-edge bg-bg/95 sticky top-0 z-20 border-b backdrop-blur lg:pl-56"
 style={{ paddingTop: "env(safe-area-inset-top)" }}
 >
 <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-4 lg:max-w-6xl lg:px-8">
 <h1 className="flex-1 truncate text-lg font-semibold">
 <span className="text-muted">Admin · </span>
 {current.label}
 </h1>
 <button
 onClick={refreshAll}
 disabled={refreshing}
 aria-label="Refresh"
 className="border-edge hover:border-gold hover:text-gold flex h-9 w-9 items-center justify-center rounded-full border transition disabled:opacity-40"
 >
 <Refresh className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
 </button>
 <div className="relative">
 <button
 onClick={() => setMenu((m) => !m)}
 aria-label="Menu"
 aria-expanded={menu}
 className="border-edge hover:border-gold hover:text-gold flex h-9 w-9 items-center justify-center rounded-full border transition"
 >
 <More className="h-4 w-4" />
 </button>
 {menu && (
 <div className="border-edge bg-surface absolute right-0 top-11 w-60 overflow-hidden rounded-2xl border shadow-xl">
 <p className="text-muted border-edge truncate border-b px-4 py-3 text-xs">{admin.email}</p>
 <button onClick={() => setView("system")} className="hover:bg-surface-2 block w-full px-4 py-3 text-left text-sm">
 System and errors
 </button>
 {/* The sizes the phone reports, for the gap under the tab bar. */}
 <button onClick={() => window.location.assign("/screen-check")} className="hover:bg-surface-2 block w-full px-4 py-3 text-left text-sm">
 Screen check
 </button>
 {/* A full page load, so any zoom or scroll left over from admin is reset on the way out. */}
 <button onClick={() => window.location.assign("/")} className="hover:bg-surface-2 block w-full px-4 py-3 text-left text-sm">
 Back to MOTR
 </button>
 <button onClick={logout} className="hover:bg-surface-2 text-nope block w-full px-4 py-3 text-left text-sm">
 Sign out
 </button>
 </div>
 )}
 </div>
 </div>
 </header>

 <main className="mx-auto min-h-screen max-w-3xl px-4 pb-28 pt-4 lg:max-w-none lg:pb-16 lg:pl-56">
 {/* Two panels side by side on a laptop. An open one takes the full row. */}
 <div
 key={`${view}-${refreshKey}`}
 className="lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-2 lg:items-start lg:gap-x-4 lg:px-8"
 >
 {view === "today" && (
 <>
 <div className="lg:col-span-2">
 <h2 className="text-sm font-semibold uppercase tracking-widest text-muted">Today so far</h2>
 <section className="mt-3 grid grid-cols-3 gap-2">
 <Big label="Visitors" value={today ? today.visitors.toLocaleString() : "…"} />
 <Big label="Battle votes" value={today ? today.votes.toLocaleString() : "…"} />
 <Big
 label="Earned"
 value={
 !today
 ? "…"
 : today.earnedCents === null
 ? "--"
 : (today.earnedCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })
 }
 />
 </section>
 <h2 className="mt-6 text-sm font-semibold uppercase tracking-widest text-muted">Needs you</h2>
 <AdminAttention view={view} onGo={setView} />
 <h2 className="mb-3 mt-6 text-sm font-semibold uppercase tracking-widest text-muted">On MOTR</h2>
 {stats ? (
 <section className="grid grid-cols-4 gap-2">
 <Stat label="Artists" value={stats.counts.artists} />
 <Stat label="Listeners" value={stats.counts.fans} />
 <Stat label="In feed" value={stats.tracksByStatus.DISCOVERY ?? 0} />
 <Stat label="Pulled" value={stats.tracksByStatus.REJECTED ?? 0} />
 </section>
 ) : (
 <p className="text-muted text-sm">Loading...</p>
 )}
 </div>
 </>
 )}

 {view === "music" && (
 <>
 <Group>Needs a look</Group>
 <AdminListenerReports />
 <AdminRefused onChanged={loadStats} />
 <Group>The catalogue</Group>
 <AdminTracks onChanged={loadStats} />
 <AdminBulkSubmit />
 <AdminAiTracks />
 <AdminFeedHealth />
 </>
 )}

 {view === "people" && (
 <>
 <Group>Artists</Group>
 <AdminTrackChanges />
 <AdminEmailProblems />
 <AdminArtistEmail />
 <AdminArtistShare />
 <AdminPromotion />
 <AdminUnsubscribes />
 <Group>Listeners and traffic</Group>
 <AdminReferrals />
 <AdminTraffic />
 <AdminAudience />
 <Group>Labels and scouts</Group>
 <AdminScouts />
 </>
 )}

 {view === "battles" && (
 <>
 <Group>Battles</Group>
 <AdminBattleSearch />
 <AdminBattleBoosts />
 <AdminBattleNotice />
 <AdminBattleReports />
 <AdminBattles />
 <Group>Charts</Group>
 <AdminChartWinners />
 <AdminReports />
 </>
 )}

 {view === "money" && (
 <>
 <AdminEarnings />
 <Group>Spotlights</Group>
 <AdminSpotlights />
 <AdminSpotlightCredits />
 <AdminSpotlightReminder />
 <Group>Email</Group>
 <AdminCalendar onGo={setView} />
 <AdminWinnerAnnounce />
 <AdminChartBlast variant="midweek" />
 <AdminShareBlast />
 <AdminChartBlast />
 <AdminArtistUpdates />
 <AdminArtistNudges />
 <AdminNudges />
 </>
 )}

 {view === "system" && (
 <>
 <AdminErrors />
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
 </main>

 <nav
 className="border-edge bg-bg/95 fixed inset-x-0 bottom-0 z-20 border-t backdrop-blur lg:hidden"
 style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
 >
 <div className="mx-auto grid max-w-3xl grid-cols-5">
 {BOTTOM.map((v) => (
 <button
 key={v.key}
 onClick={() => setView(v.key)}
 aria-current={view === v.key ? "page" : undefined}
 className={`flex flex-col items-center gap-0.5 px-1 py-2.5 text-[11px] font-semibold transition ${
 view === v.key ? "text-gold" : "text-muted hover:text-ink"
 }`}
 >
 <v.Icon className="h-5 w-5" />
 <span className="max-w-full truncate">{"short" in v ? v.short : v.label}</span>
 </button>
 ))}
 </div>
 </nav>

 <nav
 aria-label="Admin"
 className="border-edge bg-bg fixed inset-y-0 left-0 z-30 hidden w-56 flex-col gap-1 border-r px-3 py-4 lg:flex"
 >
 {/* eslint-disable-next-line @next/next/no-img-element */}
 <img src="/motr-logo-small.png" alt="MOTR" className="mb-4 ml-2 h-12 w-auto self-start" />
 {VIEWS.map((v) => (
 <button
 key={v.key}
 onClick={() => setView(v.key)}
 aria-current={view === v.key ? "page" : undefined}
 className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
 view === v.key ? "bg-surface-2 text-gold" : "text-muted hover:bg-surface hover:text-ink"
 }`}
 >
 <v.Icon className="h-5 w-5" />
 {v.label}
 </button>
 ))}
 </nav>
 </PullToRefresh>
 );
}

function Stat({ label, value }: { label: string; value: number }) {
 return (
 <div className="border-edge bg-surface rounded-xl border px-2 py-2.5 text-center">
 <p className="text-lg font-semibold leading-tight">{value.toLocaleString()}</p>
 <p className="text-muted text-[11px]">{label}</p>
 </div>
 );
}

/** One of today's three figures. */
function Big({ label, value }: { label: string; value: string }) {
 return (
 <div className="border-gold/30 bg-gold/5 rounded-2xl border px-2 py-4 text-center">
 <p className="text-gold text-2xl font-semibold leading-tight tabular-nums lg:text-3xl">{value}</p>
 <p className="text-muted mt-1 text-xs">{label}</p>
 </div>
 );
}

/** A quiet label between the panels of a group. */
function Group({ children }: { children: React.ReactNode }) {
 return <h2 className="text-muted mt-7 text-xs font-semibold uppercase tracking-widest first:mt-2 lg:col-span-2">{children}</h2>;
}
