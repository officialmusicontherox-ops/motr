/**
 * What a Spotlight costs.
 *
 * Priced to be an impulse rather than a decision. The single exists so the
 * first one is cheap enough to try without thinking; the bundles exist
 * because a Spotlight is spent mid-swipe, and stopping to pay in that moment
 * would ruin the moment it is for. Nobody buys one while a card is on screen
 * — they buy a few and then spend them the instant something lands.
 */
/** Tiles on the Spotlight tab. */
export const SLOTS = 10;

/**
 * How long a bought Spotlight runs.
 *
 * Three days, not seven. Six slots at seven days needs six sales a week
 * just to turn over, and the moment sales outpace that every buyer is
 * waiting over a week for a slot they already paid for. Three days gives
 * the queue more than twice the throughput for the same six tiles.
 */
export const SPOTLIGHT_DAYS = 3;

/**
 * Most tiles one artist can hold at once.
 *
 * One. At two, three artists filled all six tiles and there was no room
 * for anybody else to be seen. Every tile is now a different artist, and a
 * further Spotlight for the same artist waits its turn with its full time.
 */
export const PER_ARTIST = 1;

/** The cap in words, so the copy reads right whatever the number is. */
export const CAP_PLACES = PER_ARTIST === 1 ? "one place" : `${PER_ARTIST} places`;

/** The duration in words, so no screen can disagree with the constant. */
export const SPOTLIGHT_SPAN = `${SPOTLIGHT_DAYS} days`;

export const BUNDLES = [
  { id: "single", credits: 1, cents: 200, label: "1 Spotlight" },
  { id: "three", credits: 3, cents: 500, label: "3 Spotlights", note: "Most popular" },
  { id: "ten", credits: 10, cents: 1200, label: "10 Spotlights", note: "Best value" },
] as const;

export type BundleId = (typeof BUNDLES)[number]["id"];

export function bundle(id: string) {
  return BUNDLES.find((b) => b.id === id) ?? null;
}

export function price(cents: number) {
  return `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;
}

/**
 * The current Spotlight sale. Starts and ends by itself at the times below;
 * nothing needs switching on or off.
 *
 * Christmas Week 2026: double Spotlights on every bundle, the single too,
 * from midnight Central on Sunday 20 December to the end of Saturday 26
 * December. Prices stay the same; the buyer gets twice the credits. Earlier
 * sales used percentOff instead (Black Friday 2026: half price on the
 * bundles), which still works if a later sale wants it.
 */
export const SALE = {
  name: "Christmas Week Sale",
  /** Banner dismissal key. A new sale needs a new key so everyone sees it. */
  key: "motr_sale_dismissed_christmas2026",
  starts: new Date("2026-12-20T06:00:00Z"),
  ends: new Date("2026-12-27T06:00:00Z"),
  endsLabel: "Saturday, December 26",
  /** What the sale gives, in a few words, for the banner and offer sheet. */
  offer: "double Spotlights on every bundle",
  /** Percent off, by bundle. Anything not listed is full price. */
  percentOff: {} as Record<string, number>,
  /** Credits are multiplied by this while the sale is on. */
  creditMultiplier: 2,
};

/**
 * The strip across the top of the app when no sale is on: news about
 * Spotlights. Set to null to take it down. Changing `key` brings it back for
 * everyone who closed the last one, so each new message gets seen once.
 */
export const ANNOUNCEMENT: { key: string; lead: string } | null = {
  key: "motr_banner_newprices_dec2026",
  lead: "New Low Spotlight Pricing",
};

/** "1 for $2 · 3 for $5 · 10 for $12", from the bundles themselves. */
export function priceLine(): string {
  return BUNDLES.map((b) => `${b.credits} for ${price(b.cents)}`).join(" · ");
}

export function saleOn(at: Date = new Date()): boolean {
  return at.getTime() >= SALE.starts.getTime() && at.getTime() < SALE.ends.getTime();
}

/**
 * How many Spotlights a bundle gives right now. The checkout records exactly
 * this and the webhook credits it, so the sale is decided on the server.
 */
export function creditsNow(id: string, at: Date = new Date()): number {
  const b = BUNDLES.find((x) => x.id === id);
  if (!b) return 0;
  return b.credits * (saleOn(at) ? SALE.creditMultiplier : 1);
}

/** "2 Spotlights" / "1 Spotlight". */
export function spotlightsLabel(n: number): string {
  return `${n} Spotlight${n === 1 ? "" : "s"}`;
}

/** Percent off a bundle right now, or 0. */
export function percentOffFor(id: string, at: Date = new Date()): number {
  return saleOn(at) ? (SALE.percentOff[id] ?? 0) : 0;
}

/** What a bundle costs right now, in cents. The checkout charges exactly this. */
export function centsNow(id: string, at: Date = new Date()): number {
  const b = BUNDLES.find((x) => x.id === id);
  if (!b) return 0;
  return Math.round((b.cents * (100 - percentOffFor(id, at))) / 100);
}
