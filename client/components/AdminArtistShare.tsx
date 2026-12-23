"use client";

import { useEffect, useState } from "react";
import AdminSection, { useVisibleCount, ShowMore } from "./AdminSection";

type Track = { id: string; title: string; opens: number; saves: number };
type Artist = {
  id: string;
  name: string;
  email: string;
  optedOut: boolean;
  told: string | null;
  opens: number;
  saves: number;
  tracks: Track[];
};
type Data = {
  artists: Artist[];
  totals: { opens: number; promoting: number; untold: number };
};

/**
 * Who is bringing their own listeners, and the two buttons that act on it.
 *
 * Opens are the only number on this page an artist controls: saves follow
 * from the song, but a link is only opened because somebody posted it. So
 * this is the view that says who is doing the work, which is worth knowing
 * before deciding who to put effort into.
 */
export default function AdminArtistShare() {
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const list = useVisibleCount(10);

  async function load() {
    setBusy("load");
    setError(null);
    try {
      const res = await fetch("/api/admin/artist-share");
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't load it");
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load it");
    } finally {
      setBusy(null);
    }
  }

  async function post(body: Record<string, unknown>, key: string, done: (d: PostReply) => string) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/admin/artist-share", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "That didn't work.");
      setNote(done(d));
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <AdminSection
      title="Artist sharing report"
      description="Which artists bring in their own listeners. This sends no email: each new song's share card goes out by itself."
      defaultOpen={false}
      badge={
        data && data.totals.untold > 0 ? (
          <span className="border-gold/40 bg-gold/10 text-gold rounded-full border px-2 py-0.5 text-xs">
            {data.totals.untold} not told yet
          </span>
        ) : undefined
      }
    >
      <p className="text-muted text-sm leading-relaxed">
        Every track has a link that opens the app on that song, and a card to post with a code
        people can scan. Opens count someone arriving from an artist&apos;s own link and getting
        their track.
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          onClick={load}
          disabled={busy === "load"}
          className="border-edge hover:border-gold hover:text-gold rounded-full border px-5 py-2.5 text-sm font-semibold transition disabled:opacity-40"
        >
          {busy === "load" ? "Checking..." : "Show who's promoting"}
        </button>

        {data && data.totals.untold > 0 && (
          <button
            onClick={() =>
              post({ action: "ANNOUNCE" }, "announce", (d) =>
                `Told ${d.sent ?? 0} artist${d.sent === 1 ? "" : "s"}${d.failed ? `, ${d.failed} failed` : ""}.`
              )
            }
            disabled={busy === "announce"}
            className="bg-gold text-bg rounded-full px-5 py-2.5 text-sm font-bold disabled:opacity-40"
          >
            {busy === "announce"
              ? "Sending..."
              : `Tell ${data.totals.untold} artist${data.totals.untold === 1 ? "" : "s"} about it`}
          </button>
        )}
      </div>

      {error && <p className="text-nope mt-3 text-sm">{error}</p>}
      {note && <p className="text-gold mt-3 text-sm">{note}</p>}

      {data && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="border-edge bg-surface rounded-xl border p-3">
              <div className="text-gold text-2xl font-bold leading-none">{data.totals.opens}</div>
              <div className="text-muted mt-1 text-xs">opens from artist links</div>
            </div>
            <div className="border-edge bg-surface rounded-xl border p-3">
              <div className="text-2xl font-bold leading-none">{data.totals.promoting}</div>
              <div className="text-muted mt-1 text-xs">
                of {data.artists.length} artists have sent at least one listener to their own song
              </div>
            </div>
          </div>

          <ul className="mt-4 space-y-2">
            {data.artists.slice(0, list.visible).map((a) => (
              <li key={a.id} className="border-edge bg-surface rounded-xl border p-3">
                <div className="flex items-start justify-between gap-3">
                  <button
                    onClick={() => setOpen(open === a.id ? null : a.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate font-medium">{a.name}</p>
                    <p className="text-muted truncate text-xs">{a.email}</p>
                    <p className="mt-1 text-xs">
                      <span className="text-gold font-semibold">{a.opens}</span>
                      <span className="text-muted"> opens · </span>
                      <span className="font-semibold">{a.saves}</span>
                      <span className="text-muted"> saves · </span>
                      <span className="text-muted">
                        {a.tracks.length} track{a.tracks.length === 1 ? "" : "s"}
                      </span>
                      {!a.told && !a.optedOut && (
                        <span className="text-muted/70"> · not told yet</span>
                      )}
                      {a.optedOut && <span className="text-muted/70"> · opted out</span>}
                    </p>
                  </button>

                  <button
                    onClick={() =>
                      post({ action: "SEND_LINK", artistId: a.id }, a.id, (d) => `Link sent to ${d.sentTo}.`)
                    }
                    disabled={busy === a.id}
                    className="border-edge hover:border-gold hover:text-gold shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40"
                  >
                    {busy === a.id ? "Sending..." : "Send link"}
                  </button>
                </div>

                {open === a.id && <ArtistDetail artistId={a.id} />}
              </li>
            ))}
          </ul>

          <ShowMore
            shown={list.visible}
            total={data.artists.length}
            onMore={list.more}
            onLess={() => {
              // An artist expanded below the fold would otherwise stay open
              // and invisible, and the next click would appear to do nothing.
              setOpen(null);
              list.reset();
            }}
          />
        </>
      )}
    </AdminSection>
  );
}

/** The shape of a POST reply, which differs per action. */
type PostReply = { sent?: number; failed?: number; sentTo?: string };

type Detail = {
  artist: {
    name: string;
    email: string;
    optedOut: boolean;
    nudgeCount: number;
    lastNudgeAt: string | null;
    toldAboutPage: string | null;
    since: string;
    company: boolean;
    companyWelcomeAt: string | null;
  };
  tracks: {
    id: string;
    title: string;
    status: string;
    genre: string | null;
    ai: boolean | null;
    opens: number;
    saves: number;
    passes: number;
    verdict: string | null;
    addedAt: string;
  }[];
  refusals: { id: string; url: string; reason: string; status: string; attempts: number; at: string }[];
  emails: { id: string; type: string; track: string | null; at: string }[];
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "2-digit" });

/** One artist, everything: tracks, what was emailed, and what never got in. */
function ArtistDetail({ artistId }: { artistId: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/admin/artist-detail?artistId=${artistId}`);
        const body = await res.json();
        if (!alive) return;
        if (!res.ok) throw new Error(body.error ?? "Couldn't load it");
        setD(body);
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : "Couldn't load it");
      }
    })();
    return () => {
      alive = false;
    };
  }, [artistId]);

  const [saving, setSaving] = useState(false);

  async function setCompany(company: boolean) {
    if (!d) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/artist-detail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artistId, company }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't save it");
      setD({ ...d, artist: { ...d.artist, company } });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save it");
    } finally {
      setSaving(false);
    }
  }

  if (err) return <p className="text-nope mt-3 text-sm">{err}</p>;
  if (!d) return <p className="text-muted mt-3 text-sm">Loading...</p>;

  return (
    <div className="border-edge mt-3 space-y-4 border-t pt-3">
      <p className="text-muted text-xs">
        Submitting since {day(d.artist.since)}
        {d.artist.toldAboutPage ? ` · told about their page ${day(d.artist.toldAboutPage)}` : " · not told about their page"}
        {d.artist.nudgeCount > 0 ? ` · ${d.artist.nudgeCount} come-back email${d.artist.nudgeCount === 1 ? "" : "s"}` : ""}
        {d.artist.optedOut ? " · opted out of email" : ""}
      </p>

      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0">
          <span className="block">{d.artist.company ? "PR company or manager" : "Artist"}</span>
          <span className="text-muted text-xs">
            {d.artist.company
              ? d.artist.companyWelcomeAt
                ? `Welcomed ${day(d.artist.companyWelcomeAt)} · gets the Sunday roundup only`
                : "Welcome goes out an hour after their last song arrives · then the Sunday roundup only"
              : "Gets every artist email"}
          </span>
        </span>
        <button
          onClick={() => setCompany(!d.artist.company)}
          disabled={saving}
          className="border-edge text-gold shrink-0 rounded-full border px-3 py-1 text-xs disabled:opacity-50"
        >
          {saving ? "Saving..." : d.artist.company ? "Mark as artist" : "Mark as company"}
        </button>
      </div>

      <div>
        <div className="motr-label text-muted mb-1.5">In the feed</div>
        <ul className="space-y-1.5">
          {d.tracks.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{t.title}</span>
                <span className="text-muted text-xs">
                  {t.opens} opens · {t.saves} saves · {t.passes} passes
                  {t.genre ? ` · ${t.genre}` : ""}
                  {t.ai ? " · AI" : ""}
                  {t.status !== "DISCOVERY" ? ` · ${t.status.toLowerCase()}` : ""}
                  {t.verdict && t.verdict !== "MATCH" ? ` · ${t.verdict.toLowerCase()}` : ""}
                </span>
              </span>
              <a
                href={`/api/share-card/${t.id}?shape=post`}
                target="_blank"
                rel="noreferrer"
                className="text-gold shrink-0 text-xs underline underline-offset-4"
              >
                Card
              </a>
            </li>
          ))}
          {d.tracks.length === 0 && <li className="text-muted text-xs">Nothing in the feed.</li>}
        </ul>
      </div>

      {d.refusals.length > 0 && (
        <div>
          <div className="motr-label text-muted mb-1.5">Never got in</div>
          <ul className="space-y-1.5">
            {d.refusals.map((r) => (
              <li key={r.id} className="text-xs leading-relaxed">
                <span className="text-muted block truncate">{r.url}</span>
                <span className={r.status === "PENDING" ? "text-gold" : "text-muted/70"}>
                  {r.status.toLowerCase()}
                  {r.attempts > 1 ? ` · tried ${r.attempts} times` : ""} · {day(r.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {d.emails.length > 0 && (
        <div>
          <div className="motr-label text-muted mb-1.5">Emails sent</div>
          <ul className="space-y-1">
            {d.emails.slice(0, 6).map((e) => (
              <li key={e.id} className="text-muted text-xs">
                {day(e.at)} · {e.type.toLowerCase().replace(/_/g, " ")}
                {e.track ? ` · ${e.track}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
