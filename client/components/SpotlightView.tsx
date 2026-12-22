"use client";

import { shortGenre } from "@/lib/genres";
import { useEffect, useState } from "react";
import { fetchUntil, pause } from "@/lib/quietFetch";
import Image from "next/image";
import MotrShell from "./MotrShell";
import { CAP_PLACES, SALE, SLOTS, saleOn } from "@/lib/spotlightBundles";
import ArtistSheet from "./ArtistSheet";
import SpotlightOffer from "./SpotlightOffer";

type Tile = {
  artistId: string;
  name: string;
  genre: string | null;
  image: string | null;
  monthlyListeners: number | null;
  spotifyUrl: string | null;
  appleUrl: string | null;
  paid: boolean;
};

/**
 * The Spotlight tab.
 *
 * A promo surface, not part of the feed. Every tile names the artist and
 * links out, so nothing here is a blind verdict and nothing can reach the
 * chart. That separation is the whole reason a Spotlight can be bought
 * without making the chart buyable.
 *
 * Ten tiles. On a laptop all of them sit on one screen, five by two, and
 * the page does not scroll: you are meant to see the whole shelf and pick.
 * On a phone ten cannot fit one screen at a size worth looking at, so the
 * shelf scrolls there, two across.
 */
export default function SpotlightView() {
  const [tiles, setTiles] = useState<Tile[] | null>(null);
  const [sheet, setSheet] = useState<Tile | null>(null);
  const [offer, setOffer] = useState(false);
  const [credits, setCredits] = useState(0);

  // Tried until it answers. The shelf keeps its loading look meanwhile,
  // never a failure message.
  useEffect(() => {
    let left = false;
    void (async () => {
      while (!left) {
        const res = await fetchUntil("/api/spotlight", undefined, { cancelled: () => left });
        if (!res) return;
        const d = await res.json().catch(() => null);
        if (d && Array.isArray(d.tiles)) {
          if (!left) setTiles(d.tiles);
          return;
        }
        await pause(3000);
      }
    })();
    return () => {
      left = true;
    };
  }, []);

  useEffect(() => {
    fetch("/api/spotlight/spend")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => typeof d?.credits === "number" && setCredits(d.credits))
      .catch(() => {});
  }, []);

  return (
    <MotrShell fill>
      <div className="flex min-h-0 w-full max-w-5xl flex-1 flex-col">
        <h1 className="font-display shrink-0 text-center text-xl uppercase tracking-wide md:text-2xl">
          Spotlight
        </h1>
        <p className="text-muted mx-auto mt-1 max-w-md shrink-0 text-center text-xs md:text-sm">
          Artists someone wanted you to hear. Tap one to see who they are.
          Each artist can hold {CAP_PLACES} at a time.
        </p>

        {/* The only place to get one used to be the moment you reached for a
            Spotlight you did not have, which left the tab named after them
            with no way to get any. */}
        <div className="mt-2 flex shrink-0 flex-col items-center gap-1">
          <button
            onClick={() => setOffer(true)}
            className="border-gold/50 text-gold hover:bg-gold/10 rounded-full border px-4 py-1.5 text-xs font-semibold transition"
          >
            {credits > 0
              ? `You have ${credits} Spotlight${credits === 1 ? "" : "s"}`
              : "Get Spotlights"}
          </button>
          {/* One line, so the grid of tiles below keeps its room. */}
          {saleOn() && (
            <button
              onClick={() => setOffer(true)}
              className="text-gold text-[0.7rem] font-semibold"
            >
              {SALE.name}: {SALE.offer} through {SALE.endsLabel}
            </button>
          )}
        </div>

        {/* Ten places. On a laptop they are five by two and the two rows
             divide whatever height is left, so the page does not scroll.
             On a phone ten will not fit one screen at a size worth
             looking at, so they run two across at a fixed height and the
             list scrolls inside the page. */}
        <div className="motr-spot-grid mt-3 grid min-h-0 flex-1 auto-rows-[11.5rem] grid-cols-2 gap-2.5 overflow-y-auto pb-1 md:auto-rows-auto md:grid-cols-5 md:grid-rows-2 md:gap-3 md:overflow-visible">
            {/* Placeholders rather than a spinner, so nothing moves when
                the real tiles arrive. */}
            {(tiles ?? Array.from({ length: SLOTS }, () => null)).map((t, i) =>
              t ? (
                <TileCard key={t.artistId} t={t} onOpen={() => setSheet(t)} />
              ) : (
                <Skeleton key={i} />
              )
            )}
        </div>
      </div>

      {sheet && (
        <ArtistSheet
          artistId={sheet.artistId}
          fallbackName={sheet.name}
          onClose={() => setSheet(null)}
        />
      )}

      {offer && <SpotlightOffer onClose={() => setOffer(false)} />}
    </MotrShell>
  );
}

function TileCard({ t, onOpen }: { t: Tile; onOpen: () => void }) {
  return (
    <div className="border-edge bg-surface hover:border-gold/50 flex min-h-0 flex-col overflow-hidden rounded-2xl border transition">
      {/* The photo opens the artist rather than going straight out to a
          service, so there is somewhere to read who they are and to put
          them in the Spotlight yourself. The two marks below stay links of
          their own, which is why this cannot wrap the whole tile. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`About ${t.name}`}
        className="bg-surface-2 relative min-h-0 flex-1 cursor-pointer"
      >
        {t.image ? (
          <Image
            src={t.image}
            alt=""
            fill
            sizes="(max-width: 768px) 50vw, 200px"
            // Same as the charts and the swipe card: these come from Spotify
            // and Apple, which are not in the image allowlist, and optimising
            // someone else's CDN buys nothing.
            unoptimized
            className="object-cover"
          />
        ) : (
          <div className="text-muted flex h-full items-center justify-center text-xs">
            No photo
          </div>
        )}
      </button>

      <div className="shrink-0 px-2.5 py-2 md:px-3 md:py-2.5">
        {/* Under the photo rather than over it: on the mockup the badge
            landed on the artwork and fought with it. */}
        {t.paid && (
          <span className="bg-gold text-bg mb-1 inline-block rounded-full px-2 py-px text-[0.58rem] font-bold uppercase tracking-widest">
            Spotlight
          </span>
        )}

        <button
          type="button"
          onClick={onOpen}
          className="block max-w-full truncate text-left text-[0.82rem] font-semibold md:text-sm"
        >
          {t.name}
        </button>

        <div className="mt-0.5 flex items-center gap-1">
          <p className="text-muted min-w-0 flex-1 truncate text-[0.68rem] md:text-xs">
            {/* Genre only. The listener count was cut off on a phone, and a
                number beside one artist and not the next invites comparing. */}
            {shortGenre(t.genre) || "Music"}
          </p>

          {/* Two marks rather than two buttons. Buttons cost a row of artwork
              each, and the logos say where the tap goes without a word on
              them. Each one goes to that artist's own page on that service,
              so nobody is sent to whichever one we picked for them. */}
          {t.spotifyUrl && (
            <a
              href={t.spotifyUrl}
              target="_blank"
              rel="noopener"
              aria-label={`${t.name} on Spotify`}
              title="Open on Spotify"
              className="-my-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-white/5"
            >
              <SpotifyMark className="h-[18px] w-[18px] text-[#1DB954]" />
            </a>
          )}
          {t.appleUrl && (
            <a
              href={t.appleUrl}
              target="_blank"
              rel="noopener"
              aria-label={`${t.name} on Apple Music`}
              title="Open on Apple Music"
              className="-my-1 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-white/5"
            >
              <AppleMusicMark className="h-[18px] w-[18px] text-[#FA243C]" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="border-edge bg-surface flex min-h-0 flex-col overflow-hidden rounded-2xl border">
      <div className="bg-surface-2 min-h-0 flex-1 animate-pulse" />
      <div className="shrink-0 px-2.5 py-2 md:px-3 md:py-2.5">
        <div className="bg-surface-2 h-3 w-3/4 animate-pulse rounded" />
        <div className="bg-surface-2 mt-1.5 h-2.5 w-1/2 animate-pulse rounded" />
      </div>
    </div>
  );
}

function SpotifyMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.6 14.4a.8.8 0 0 1-1.1.3c-3-1.9-6.8-2.3-11.3-1.3a.8.8 0 1 1-.3-1.5c4.9-1.1 9.1-.6 12.4 1.4.4.2.5.7.3 1.1Zm1.2-2.8a1 1 0 0 1-1.3.3c-3.4-2.1-8.6-2.7-12.6-1.5a1 1 0 0 1-.6-1.9c4.6-1.4 10.3-.7 14.2 1.7.5.3.6.9.3 1.4Zm.1-2.9C14 8.4 7.7 8.2 4.2 9.2a1.2 1.2 0 1 1-.7-2.3C7.6 5.7 14.5 6 19 8.6a1.2 1.2 0 0 1-1.2 2.1Z" />
    </svg>
  );
}

function AppleMusicMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M17.6 2H6.4A4.4 4.4 0 0 0 2 6.4v11.2A4.4 4.4 0 0 0 6.4 22h11.2a4.4 4.4 0 0 0 4.4-4.4V6.4A4.4 4.4 0 0 0 17.6 2Zm-1.1 3.9v8.6a2.4 2.4 0 0 1-1.9 2.4c-1.2.2-2.1-.5-2.1-1.5s.7-1.7 1.8-1.9l.7-.1c.4-.1.5-.2.5-.6V8.6c0-.3-.1-.4-.4-.3l-4 .8c-.3.1-.4.2-.4.5v6.9a2.4 2.4 0 0 1-1.9 2.4c-1.2.2-2.1-.5-2.1-1.5s.7-1.7 1.8-1.9l.7-.1c.4-.1.5-.2.5-.6V7.4c0-.6.3-.9.9-1l5.9-1.2c.6-.1 1 .2 1 .8v-.1Z" />
    </svg>
  );
}
