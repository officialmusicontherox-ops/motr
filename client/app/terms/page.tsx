import PageNav from "@/components/PageNav";
import { CAP_PLACES, SLOTS, SPOTLIGHT_SPAN } from "@/lib/spotlightBundles";
import Link from "next/link";

export const metadata = {
  title: "Terms of Service — MOTR",
  description: "The rules for the listeners and artists using MOTR."
};

const EMAIL = "officialmusicontherox@gmail.com";
const UPDATED = "December 14, 2026";

/**
 * Written against what the product actually does.
 *
 * MOTR is free to use. No artist is ever required to pay and listening
 * costs nothing. The curator programme, the submission fee and the payouts that
 * went with them were retired, and the sections covering them were removed
 * rather than left standing as terms for something that no longer exists.
 *
 * Two things are sold. A Spotlight, which promotes an artist on its own
 * tab, and a Battle Boost, which buys an artist's song an extra blind
 * battle with no promised result. Neither can touch the chart, which is why
 * these terms can still promise the vote is unbuyable.
 */
const SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: "The short version",
    body: (
      <ul>
        <li>MOTR is free to use. No artist is ever required to pay anything.</li>
        <li>Artists submit music for free, and it stays in the feed for free.</li>
        <li>
          Two things can be bought. A <strong className="text-ink">Spotlight</strong> puts an
          artist on the Spotlight tab, and a <strong className="text-ink">Battle Boost</strong>{" "}
          lets an artist give one of their songs an extra battle. Both are{" "}
          <strong className="text-ink">non-refundable</strong>, and neither can affect the charts.
        </li>
        <li>
          Every track is heard with{" "}
          <strong className="text-ink">no artist name attached</strong>, so what comes back is a
          verdict on the song.
        </li>
        <li>
          Nobody can buy their way onto the charts. A Spotlight buys a place on its own tab, and a
          Battle Boost buys an extra blind battle with no promised result.
        </li>
      </ul>
    ),
  },
  {
    title: "Who can use MOTR",
    body: (
      <p>
        You need to be 13 or older to swipe, and 18 or older to submit music, because submitting
        means telling us you hold the rights to it. MOTR is open worldwide and free everywhere.
      </p>
    ),
  },
  {
    title: "For artists",
    body: (
      <>
        <p>
          Submitting is free, and no artist is ever required to pay for anything.
        </p>
        <ul>
          <li>
            <span className="text-ink">What you get:</span> your track goes into the feed and is
            played with no artist name attached, so the response is to
            the music itself.
          </li>
          <li>
            <span className="text-ink">What we don&apos;t promise:</span> a particular number of
            plays, a good reception, or any outcome at all. Listeners may pass on it. That is a
            legitimate result, not a failure of the service.
          </li>
          <li>
            You must have the right to submit the track. Don&apos;t submit music you don&apos;t
            control.
          </li>
          <li>
            <span className="text-ink">Tell us honestly whether the vocals are AI-generated.</span>{" "}
            A song declared as having AI vocals shows a small AI mark on its artwork wherever it
            appears on MOTR, listeners can choose to hide those songs, and in Battles they are
            paired only with each other. We may correct the label if we find it is wrong. A song
            found to be labelled wrongly, either way, forfeits any battle it is in.
          </li>
          <li>
            <span className="text-ink">Your email has to work.</span> It is the only way we
            reach you, and everything about your music goes to it: when a track goes live, when
            it is refused and why, your weekly results, and anything we have to tell you. Give
            us an address you actually read, with a real ending such as .com or .co.uk. If mail
            to it bounces and we cannot reach you another way, we may take your music out of the
            feed until you give us one that works.
          </li>
          <li>
            We may decline or remove a submission. If we do, we&apos;ll tell you why.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "For fans",
    body: (
      <>
        <p>
          Swipe honestly. Automated swiping, multiple accounts, or any attempt to push a
          particular track through the vote undermines the one part of MOTR that money
          can&apos;t touch. We remove accounts that do it and discount their votes.
        </p>
        <p className="mt-3">
          Votes are weighted by attention. If you listen to a clip all the way through before
          deciding, your verdict counts double, and that applies whether you swipe left or
          right, so it rewards listening rather than approving. Everyone else&apos;s vote still
          counts in full.
        </p>
        <p className="mt-3">
          There are two artist charts, each with its own top ten and its own weekly winner: Top
          Artists, and AI Artists for songs declared as having AI vocals. A song counts toward
          one chart only, by that declaration, and a song not declared either way counts toward
          Top Artists. An artist appears on only one chart a week: their two best songs of
          each kind are added together, and they appear on whichever chart that total is higher,
          with a tie going to Top Artists. Songs of the other kind count toward neither chart
          that week. Artists can submit as many songs as they like, and every song
          stays in the feed, but only the best two count. The two-song rule applies from the
          week that began on November 15, 2026, and the two charts from the week that began on
          November 22, 2026. Earlier weeks keep the results they were announced with.
        </p>
        <p className="mt-3">
          <span className="text-ink">You need to sign in to use MOTR as a listener,</span> with
          Google or with a one-time link we email you. Artists submitting music and checking their
          artist page do not need a listener account.
        </p>
        <p className="mt-3">
          <span className="text-ink">Once you sign in, we may email you.</span> That means things
          like a reminder when you haven&apos;t swiped in a while, or news about tracks you
          saved, not adverts for anyone else. Every one carries an unsubscribe link that ends them
          permanently. For a listener that changes nothing else: your account and your saves stay
          as they are. For an artist it does more, because email is the only way we can reach you
          about the charts, the weekly contest or your own release, so unsubscribing also takes
          your music off the platform. We ask you to confirm that before it happens, nothing is
          deleted, and submitting again puts you back on with your music.
        </p>
      </>
    ),
  },
  {
    title: "Music and content",
    body: (
      <p>
        Clips are 30-second previews supplied by third-party catalog services. Artists and rights
        holders keep everything they own; we claim no rights in your music beyond showing the
        preview inside MOTR. Previews come from third-party catalogs, so a track can stop
        playing or disappear if that catalog changes or withdraws it, which is outside our
        control.
      </p>
    ),
  },
  {
    title: "Copyright complaints and takedowns",
    body: (
      <>
        <p>
          If you hold rights to something on MOTR and want it removed, email{" "}
          <a href={`mailto:${EMAIL}`} className="text-gold underline underline-offset-4">
            {EMAIL}
          </a>{" "}
          with the subject line <span className="text-ink">Copyright notice</span>. We act on
          these quickly and we do not require a lawyer to be involved.
        </p>
        <p className="mt-3">Please include:</p>
        <ul>
          <li>What the work is, and a link to it on MOTR.</li>
          <li>Proof you own it or act for the owner.</li>
          <li>Your name, address and a contact email.</li>
          <li>
            A statement that you believe in good faith the use is not authorised, and that the
            information in your notice is accurate.
          </li>
        </ul>
        <p className="mt-3">
          If we remove something of yours and you believe that was wrong, reply to us and say
          why. We will put it back if the claim does not hold up. Repeatedly submitting music
          you have no rights to will end your access.
        </p>

        {/* Section 512(c)(2) requires substantially this information to be
            public on the site, not only in the Copyright Office directory.
            If any of it changes, amend the registration too: the two
            disagreeing is the first thing a rightsholder's lawyer points at. */}
        <p className="mt-6 font-semibold text-ink">Designated copyright agent</p>
        <p className="mt-2">
          Registered with the United States Copyright Office, registration{" "}
          <span className="text-ink">DMCA-1082285</span>.
        </p>
        <address className="mt-2 not-italic leading-relaxed">
          Copyright Agent
          <br />
          Music On The Rox
          <br />
          6339 Charlotte Pike, Unit #D456
          <br />
          Nashville, TN 37209
          <br />
          <a href="tel:+17205206252" className="text-gold underline underline-offset-4">
            (720) 520-6252
          </a>
          <br />
          <a href={`mailto:${EMAIL}`} className="text-gold underline underline-offset-4">
            {EMAIL}
          </a>
        </address>
      </>
    ),
  },
  {
    title: "Battles",
    body: (
      <>
        <p>
          A <strong className="text-ink">Battle</strong> puts two songs, usually from the same genre, in
          front of listeners with no names attached. A listener chooses one, and only then are
          both artists shown. Battles are free to take part in, for listeners and for artists. An
          artist may also buy extra battles with a Battle Boost, described below.
        </p>
        <ul>
          <li>
            <strong className="text-ink">Any song in the feed can be drawn into a battle.</strong>{" "}
            By submitting music you agree it may be. Songs are normally paired at random within a genre,
            each artist is given one battle a week, and an artist is never matched against their
            own song. Songs declared as having AI vocals are normally paired with each other.
          </li>
          <li>
            <strong className="text-ink">Some pairings may differ.</strong> Occasionally, when
            there are not enough artists available to make a match, a song may be paired with one
            from another genre, or a song with human vocals with one that has AI vocals.
          </li>
          <li>
            <strong className="text-ink">A wrong AI label forfeits the battle.</strong> If a song
            marked as human turns out to have AI-generated vocals, or a song marked as AI turns
            out not to, its open battle is forfeited and the other song takes the win. This
            applies to every battle, including a Battle Boost.
          </li>
          <li>
            <strong className="text-ink">A battle runs for the chart week.</strong> Battles open
            on Sunday and close on Saturday at midnight Central, whenever in the week they were
            paired. Every listener is given the same battles and may vote once in each. The song
            with the larger share of the vote when it closes takes the win. A tie, or a battle
            nobody voted in, gives nobody a win. If a song is removed from MOTR while its battle
            is open, the other song wins that battle at that moment, and that is the other
            artist&apos;s battle for the week. Each artist is emailed their result when their
            battle is decided.
          </li>
          <li>
            <strong className="text-ink">A win is a Battle Win and nothing else.</strong> Battle
            Wins are counted on their own board. They have no effect on Top Artists, AI
            Artists, the weekly winners, or any write-up, feature or prize that goes with the
            weekly winners. Those are decided by saves alone.
          </li>
          <li>
            <strong className="text-ink">Battles can be shared.</strong> Anyone who has voted in
            a battle may share it, and the link and image name both songs and both artists. An
            artist may ask their own listeners to vote.
          </li>
          <li>
            <strong className="text-ink">Totals are kept.</strong> The board shows a week or a
            month, but an artist&apos;s full count of Battle Wins is kept and does not reset.
          </li>
          <li>
            <strong className="text-ink">Battle Wins have no cash value</strong> and promise no
            outcome. Losing a battle, or not being drawn into one, is not a failure of the
            service.
          </li>
          <li>
            <strong className="text-ink">We may remove votes that were not honest.</strong>{" "}
            Votes made by automated means, from duplicate accounts, or arranged to inflate a
            total may be discounted, and the wins they produced taken off.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "Battle Boosts",
    body: (
      <>
        <p>
          A <strong className="text-ink">Battle Boost</strong> is an extra battle for one song,
          bought by its artist for $5 from their artist page. The artist chooses which of their
          songs it is for before paying.
        </p>
        <ul>
          <li>
            <strong className="text-ink">Who it is matched with.</strong> Another artist, in any
            genre: one still waiting for a battle that week, or if there is none, one who already
            has a battle. Songs declared as having AI vocals are matched with each other, except
            when no such match is available, and then a song with human vocals may face one with
            AI vocals. An artist is never matched against their own song.
            For the other artist, it is their battle for the week, or an extra one.
          </li>
          <li>
            <strong className="text-ink">When it is matched.</strong> A boost bought Sunday to
            Wednesday, Central time, is matched right away. A boost bought Thursday to Saturday is
            matched when the next week opens on Sunday. If there is no other artist in the
            feed to match it with, it waits until there is.
          </li>
          <li>
            <strong className="text-ink">It is an ordinary battle.</strong> The same blind vote,
            the same Saturday close and the same rules as every other battle. Boosted battles are
            moved toward the front for listeners, taking turns with regular battles. A win is a Battle
            Win like any other. A Battle Boost promises no outcome.
          </li>
          <li>
            <strong className="text-ink">There is no limit</strong> on how many Battle Boosts an
            artist buys.
          </li>
          <li>
            <strong className="text-ink">Purchases are non-refundable.</strong> That includes a
            boost that waits more than one week to be matched, and a boost battle that is
            forfeited because the song was removed from MOTR or its AI label was wrong. This does
            not affect rights you have under the law where you live.
          </li>
          <li>
            <strong className="text-ink">We may give Battle Boosts</strong> to artists at our
            discretion.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "Spotlights",
    body: (
      <>
        <p>
          A <strong className="text-ink">Spotlight</strong> is one of two things MOTR sells. A
          listener buys one and spends it on an artist they like, and that artist appears on the
          Spotlight tab, named, with their photo and links to Spotify and Apple Music.
        </p>
        <ul>
          <li>
            <strong className="text-ink">It runs for {SPOTLIGHT_SPAN}.</strong> There are{" "}
            {SLOTS} places on the tab. If all of them are taken when you buy, yours waits in line
            and its {SPOTLIGHT_SPAN} start when a place frees, so you never lose time you paid
            for.
          </li>
          <li>
            <strong className="text-ink">An artist can hold {CAP_PLACES} at a time.</strong>{" "}
            A further Spotlight for the same artist is not refused and nothing is lost: it waits,
            and starts its own {SPOTLIGHT_SPAN} when that artist&apos;s current one ends. The
            same time is served over more days rather than stacked on top of itself.
          </li>
          <li>
            <strong className="text-ink">It is promotion, not a vote.</strong> A Spotlight has no
            effect on the charts, on the weekly winner, or on any figure an artist is judged by.
            Those come only from blind listening, where nobody knows whose song is playing. This
            is deliberate and it is the reason a Spotlight can be sold at all.
          </li>
          <li>
            <strong className="text-ink">Purchases are non-refundable.</strong> Spotlights are
            delivered immediately as credit on your account and are consumed the moment you spend
            one, so we do not offer refunds, exchanges or transfers, and unspent Spotlights have
            no cash value. This does not affect rights you have under the law where you live.
          </li>
          <li>
            <strong className="text-ink">No artist is ever required to pay.</strong> Submitting
            music and staying in the feed are free and always will be. A Spotlight buys
            attention on one tab and nothing else.
          </li>
          <li>
            <strong className="text-ink">We may remove one without warning.</strong> If an
            artist&apos;s music is taken down, if they ask us to, or if a Spotlight was bought
            through a fraudulent or disputed payment, we will pull it from the tab. Where we
            remove a Spotlight for a reason that is our fault rather than yours, we will put the
            credit back.
          </li>
        </ul>
        <p>
          Payments are handled by Stripe. We never see or store your card details. Your card
          statement will show Music On The Rox.
        </p>
      </>
    ),
  },
  {
    title: "Ending things",
    body: (
      <p>
        You can stop using MOTR whenever you like and ask us to delete your account. See the{" "}
        <Link href="/privacy" className="text-gold underline underline-offset-4">
          Privacy Policy
        </Link>.
        We may suspend an account for the abuses described above, or where the law requires it.
      </p>
    ),
  },
  {
    title: "The legal bit",
    body: (
      <p>
        MOTR is provided as-is. We don&apos;t promise it will be uninterrupted or error-free, and
        we&apos;re not liable for indirect losses, including career outcomes that did or
        didn&apos;t follow from using it. Nothing here limits liability we can&apos;t limit by law,
        including for fraud. These terms are governed by the laws of the State of Tennessee and
        the United States. If we change them materially, we&apos;ll tell you before the change
        takes effect.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <main className="bg-bg min-h-screen pb-20">
      <PageNav />

      <header className="border-edge border-b px-6 py-10 text-center">
        <h1 className="font-display text-4xl uppercase tracking-wide">Terms of Service</h1>
        <p className="text-muted mt-2 text-xs uppercase tracking-widest">Last updated {UPDATED}</p>
      </header>

      <div className="mx-auto mt-10 max-w-2xl px-6">
        <div className="space-y-8">
          {SECTIONS.map((s) => (
            <section key={s.title} className="border-edge bg-surface rounded-2xl border p-6">
              <h2 className="font-display text-gold text-xl uppercase tracking-wide">{s.title}</h2>
              <div className="text-muted mt-3 space-y-2 text-sm leading-relaxed [&_li]:ml-4 [&_li]:list-disc [&_ul]:mt-2 [&_ul]:space-y-1.5">
                {s.body}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link
            href="/discover"
            className="bg-gold text-bg rounded-full px-6 py-3 text-sm font-bold uppercase tracking-wide"
          >
            Back to the feed
          </Link>
          <Link
            href="/privacy"
            className="border-edge hover:border-gold rounded-full border px-6 py-3 text-sm font-semibold transition"
          >
            Privacy Policy
          </Link>
        </div>
      </div>
    </main>
  );
}
