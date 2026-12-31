import { claimDay, releaseDay } from "./emailDay";
import crypto from "node:crypto";
import { Resend } from "resend";
import { prisma } from "./prisma";
import { CARD_VERSION } from "./shareCard";
import { APP_URL as CANONICAL_APP_URL } from "./appUrl";
import { isSuppressed } from "./suppression";
import { isUndeliverable, recordEmailProblem } from "./emailProblems";
import { BUNDLES, SPOTLIGHT_SPAN, price } from "./spotlightBundles";
import { isCompanyEmail } from "./companyAccounts";
import { isBlockedEmail } from "./blockedEmails";

/**
 * Transactional email. Two moments in the product depend on it: telling an
 * approved curator they're in, and telling an artist their track cleared the
 * fan vote. Both were silent no-ops before this existed.
 *
 * Sending never throws into the caller — an email failure must not roll back
 * an approval or a swipe that already succeeded.
 */

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.EMAIL_FROM ?? "MOTR <onboarding@resend.dev>";
const REPLY_TO = process.env.EMAIL_REPLY_TO;

/**
 * The sender for everything MOTR sends on its own: battle links and results,
 * chart emails, confirmations, nudges. No reply address, because replies to
 * those were filling the inbox (13 Dec 2026). The display name stays MOTR.
 * Only a send that asks for `replyable` comes from FROM with a reply-to.
 */
const NO_REPLY_FROM = "MOTR <noreply@musicontherox.com>";

/**
 * Every address this module sends from, or asks people to reply to, has to be
 * a mailbox that actually exists.
 *
 * `hello@musicontherox.com` sat in EMAIL_FROM for two months and sent
 * perfectly the whole time: Resend authenticates the domain, not the local
 * part, so an invented address never fails at send. The cost only appeared
 * when artists hit Reply and their replies bounced off a mailbox that was
 * never created. Nothing in the pipeline could notice, because every send
 * returned success.
 *
 * Refusing to send is the point. A configuration mistake here is silent and
 * unrecoverable once the mail is in someone's inbox, so it has to fail at the
 * first send rather than after a campaign.
 */
const REAL_MAILBOXES = new Set([
  "info@musicontherox.com",
  "officialmusicontherox@gmail.com",
  // Resend's sandbox sender, so a dev machine with no domain still works.
  "onboarding@resend.dev",
]);

/** Pulls the address out of either `a@b.com` or `Name <a@b.com>`. */
function mailbox(value: string): string {
  const angled = value.match(/<([^>]+)>/);
  return (angled ? angled[1] : value).trim().toLowerCase();
}

/** Describes what is misconfigured, or null when the addresses are real. */
export function senderProblem(): string | null {
  const from = mailbox(FROM);
  if (!REAL_MAILBOXES.has(from)) {
    return `EMAIL_FROM is "${from}", which is not a mailbox that exists`;
  }
  if (REPLY_TO && !REAL_MAILBOXES.has(mailbox(REPLY_TO))) {
    return `EMAIL_REPLY_TO is "${mailbox(REPLY_TO)}", which is not a mailbox that exists`;
  }
  return null;
}

/**
 * Where the links in these emails point.
 *
 * The localhost default is only correct on a dev machine, and an email is the
 * one place a wrong URL is unrecoverable — it's already in someone's inbox.
 * Vercel sets VERCEL_PROJECT_PRODUCTION_URL on every deployment, so a missing
 * APP_URL in the dashboard degrades to the real domain rather than to a link
 * that opens nothing on the recipient's machine.
 */
const APP_URL = CANONICAL_APP_URL;

export type SendResult = {
  ok: boolean;
  id?: string;
  error?: string;
  /** They already had an email today. Try again on another day. */
  later?: boolean;
};

/** A file to travel with the message, for when a link to it isn't enough. */
export type Attachment = { filename: string; content: Buffer };

/**
 * A readable plain-text version of an HTML email.
 *
 * Gmail treats HTML-only mail as a campaign, which is most of why these land
 * under Promotions. Every real transactional sender ships both parts, and the
 * text half is also what screen readers and watch notifications show.
 */
export function toPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
      const text = String(label).replace(/<[^>]+>/g, "").trim();
      return text && !href.startsWith("mailto:") ? `${text}: ${href}` : text || href;
    })
    .replace(/<\/(p|div|h1|h2|h3|li|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&rsquo;|&lsquo;|&#39;/g, "'")
    // Named dashes become real ones rather than nothing. Dropping them turned
    // "1&ndash;7 November" into "17 November", which is not a typo but a
    // different date.
    .replace(/&ndash;/g, "-")
    .replace(/&mdash;/g, " - ")
    .replace(/&hellip;/g, "...")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&[a-z]+;/gi, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter((l, i, a) => l || (a[i - 1] ?? "").length > 0)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function send(
  to: string,
  subject: string,
  html: string,
  attachments?: Attachment[],
  /**
   * ISO timestamp to hand to Resend, which holds the message and sends it
   * itself. The alternative is a job on this machine, and this machine is a
   * laptop that gets closed.
   */
  scheduledAt?: string,
  /** From the real inbox, with a reply-to. Off unless asked for. */
  replyable = false
): Promise<SendResult> {
  if (!resend) {
    console.log(`[email skipped — no RESEND_API_KEY] to=${to} subject="${subject}"`);
    return { ok: false, error: "RESEND_API_KEY not set" };
  }

  // Never from a copy running on the local test database. A local build
  // reads the same .env, key and all, and its test artists have made-up
  // addresses: on 22 Nov 2026 two battle results went out from one to
  // addresses that could only bounce.
  if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) {
    console.log(`[email skipped: local test database] to=${to} subject="${subject}"`);
    return { ok: false, error: "local test database" };
  }

  // Checked per send rather than at import: the value comes from the
  // environment, and a module that threw on load would take the whole app
  // down instead of the one feature that is misconfigured.
  const problem = senderProblem();
  if (problem) {
    console.error(`[email refused] ${problem}. to=${to} subject="${subject}"`);
    return { ok: false, error: problem };
  }

  try {
    // Resend allows about ten requests a second across the whole account.
    // When two senders run at once (the Sunday recap and battle emails did,
    // on 22 Nov 2026) the excess is refused as "too many requests", and 51
    // recaps were lost that way. A short wait and a retry gets them through.
    for (let attempt = 0; ; attempt++) {
    const { data, error } = await resend.emails.send({
      from: replyable ? FROM : NO_REPLY_FROM,
      to,
      subject,
      html,
      // Both parts, always. HTML on its own is the single strongest signal
      // that a message is a campaign rather than a reply someone is owed.
      text: toPlainText(html),
      ...(replyable && REPLY_TO ? { replyTo: REPLY_TO } : {}),
      // Attached as well as shown. Most clients block remote images until the
      // reader allows them, so an artist opening this on a phone would
      // otherwise be told about a card they cannot see — and a file they can
      // save is the thing they actually need to post it.
      ...(attachments?.length
        ? { attachments: attachments.map((a) => ({ filename: a.filename, content: a.content })) }
        : {}),
      ...(scheduledAt ? { scheduledAt } : {}),
    });

    if (error && /too many requests|rate limit/i.test(error.message) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1100 * (attempt + 1)));
      continue;
    }

    if (error) {
      console.error(`[email failed] to=${to}: ${error.message}`);
      // Kept, so the admin panel can show who could not be reached.
      await recordEmailProblem({ email: to, kind: "refused", reason: error.message, subject });
      return { ok: false, error: error.message };
    }
    return { ok: true, id: data?.id };
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error(`[email threw] to=${to}: ${message}`);
    return { ok: false, error: message };
  }
}

/**
 * A letter with the mark on it.
 *
 * Between the two extremes: the dark campaign shell reads as an advert and
 * sorts like one, while a bare letter carries no recognition at all. This is
 * a readable page with the logo at the top and nothing else decorative.
 *
 * One image, served from our own domain. Several images, a wide coloured
 * button, a tracking pixel and a multi-column layout are what filters count,
 * and each one here is avoided deliberately rather than by accident.
 */
function branded(title: string, body: string, cta?: { label: string; url: string }) {
  return `
<div style="background:#faf9f7;padding:28px 14px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <div style="max-width:560px;margin:0 auto">
    <div style="background:#09090a;border-radius:16px 16px 0 0;padding:22px 24px;text-align:center">
      <img src="${APP_URL}/motr-logo.png" alt="Music On The Rox" width="190" style="width:190px;max-width:62%;height:auto;display:inline-block" />
    </div>
    <div style="background:#ffffff;border:1px solid #e0ddd5;border-top:none;border-radius:0 0 16px 16px;padding:28px 26px;color:#16161a;font-size:15px;line-height:1.62">
      <h1 style="margin:0 0 16px;font-size:21px;line-height:1.25;color:#16161a">${title}</h1>
      ${body}
      ${
        cta
          ? `<p style="margin:22px 0 0"><a href="${cta.url}" style="color:#8a6d3a;font-weight:700">${cta.label}</a></p>`
          : ""
      }
      <!--artist-extras:light-->
    </div>
    <p style="margin:16px 0 0;text-align:center;color:#67655f;font-size:12px">
      Music On The Rox ·
      <a href="${APP_URL}" style="color:#67655f">app.musicontherox.com</a>
    </p>
  </div>
</div>`;
}

/** A numbered point in a branded letter, so the three things read as three. */
function point(n: number, heading: string, body: string) {
  return `
<p style="margin:0 0 6px"><strong style="color:#8a6d3a">${n}.</strong> <strong>${heading}</strong></p>
<p style="margin:0 0 20px">${body}</p>`;
}

/**
 * A plain letter, for mail that has to reach the inbox.
 *
 * Gmail sorts on how a message is built as much as on what it says: a dark
 * branded header, a wide coloured button and a marketing footer are the shape
 * of a campaign, and campaigns go to Promotions. A sign-in link or an
 * explanation of why a submission failed is not a campaign, and it is the
 * mail a person is actually waiting on, so it is written like a letter
 * somebody typed: left aligned, one link in the text, no artwork.
 *
 * Announcements and the weekly chart keep the designed shell. Those really
 * are promotional, and Promotions is the right tab for them.
 */
function letter(body: string, cta?: { label: string; url: string }) {
  return `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#222;max-width:560px;margin:0 auto;padding:8px 4px">
  ${body}
  ${cta ? `<p style="margin:18px 0 0"><a href="${cta.url}" style="color:#8a6d3a;font-weight:600">${cta.label}</a></p>` : ""}
  <!--artist-extras:letter-->
  <p style="margin:26px 0 0;color:#777;font-size:13px">
    Music On The Rox<br />
    <a href="https://app.musicontherox.com" style="color:#777">app.musicontherox.com</a>
  </p>
</div>`;
}

/** Dark shell matching the app, with inline styles since mail clients ignore <style>. */
/**
 * The weekly contest, stated once.
 *
 * Every artist email that asks someone to share needs a reason why sharing
 * matters this week rather than in general, and this is it. Defined here so
 * the prize can't end up described three different ways.
 */
const WEEKLY_PRIZE = `
  <p style="margin:16px 0 0;padding:14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
    <strong style="color:#dcb55f">Two weekly winners.</strong>
    Every week, the artist whose two best songs get saved the most on MOTR wins a full
    write-up on Music On The Rox: a real piece of editorial on a real site,
    not a playlist slot. There is one winner on Top Artists and one on AI Artists,
    for songs with AI vocals, so neither is ranked against the other. Your own fans swiping is what decides it, so the most
    useful thing you can do is send them over.
  </p>`;

function shell(
  heading: string,
  body: string,
  cta?: { label: string; url: string },
  opts: { logo?: boolean } = {}
) {
  return `
<div style="background:#09090a;padding:32px 16px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <div style="max-width:520px;margin:0 auto;background:#131312;border:1px solid #262625;border-radius:20px;overflow:hidden">
    <div style="padding:28px 28px 0;text-align:center">
      ${
        opts.logo
          ? `<img src="https://app.musicontherox.com/motr-logo.png" width="160" alt="MOTR" style="display:block;margin:0 auto;width:160px;height:auto;border:0">`
          : `<div style="color:#dcb55f;font-size:12px;letter-spacing:3px;font-weight:700">M O T R</div>
      <div style="color:#8b8b8b;font-size:11px;letter-spacing:1px;margin-top:4px">MUSICONTHEROX.COM</div>`
      }
    </div>
    <div style="padding:24px 28px 28px">
      <h1 style="color:#fff;font-size:22px;margin:0 0 12px">${heading}</h1>
      <div style="color:#c9c9c9;font-size:15px;line-height:1.6">${body}</div>
      ${
        cta
          ? `<div style="margin-top:24px"><a href="${cta.url}" style="display:inline-block;background:#dcb55f;color:#09090a;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;font-size:14px">${cta.label}</a></div>`
          : ""
      }
      <!--artist-extras:dark-->
    </div>
  </div>
  <p style="max-width:520px;margin:16px auto 0;color:#6b6b6b;font-size:12px;text-align:center">
    Sent by MOTR · <a href="https://musicontherox.com" style="color:#8b8b8b">musicontherox.com</a>
  </p>
</div>`;
}


/** To the admin: an artist asked to change a song's details. */
export function trackChangeRequestEmail(params: {
  artistName: string;
  title: string;
  changes: string[];
}) {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = `
      <p style="margin:0 0 14px"><strong style="color:#fff">${esc(params.artistName)}</strong> asked to change the details of <strong style="color:#fff">${esc(params.title)}</strong>:</p>
      ${params.changes.map((c) => `<p style="margin:0 0 6px">${esc(c)}</p>`).join("")}
      <p style="margin:14px 0 0;color:#8b8b8b">Nothing changes until you approve it in the admin panel, on the Artists tab.</p>
  `;
  return {
    subject: `Song change request: ${params.title}`,
    html: shell("Song change request", body, { label: "Open the dashboard", url: `${APP_URL}/admin` }),
  };
}

/**
 * The day's submissions, in one email to the operator.
 *
 * Replaced one email per submission and one per refusal (11 Dec 2026): the
 * operator wanted a single daily recap, not a message every time.
 */
export function dailySubmissionsEmail(params: {
  dayLabel: string;
  added: { title: string; artistName: string; genre: string | null; aiGenerated: boolean | null; submitterEmail: string | null }[];
  refused: { url: string; artistEmail: string; reason: string }[];
  /** New listener reports that day, by where they came from. */
  reports?: { discover: number; battles: number };
}) {
  const { dayLabel, added, refused, reports } = params;
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Grouped by who submitted, so one artist's batch reads as one entry.
  const bySubmitter = new Map<string, typeof added>();
  for (const t of added) {
    const k = t.submitterEmail ?? "No email";
    bySubmitter.set(k, [...(bySubmitter.get(k) ?? []), t]);
  }

  const addedHtml = [...bySubmitter.entries()]
    .map(
      ([who, list]) => `
      <p style="margin:16px 0 4px;color:#dcb55f;font-size:13px;font-weight:700">${esc(who)}</p>
      <ul style="margin:0;padding-left:18px;color:#c9c9c9">${list
        .map(
          (t) =>
            `<li style="margin:0 0 4px"><strong style="color:#fff">${esc(t.title)}</strong> by ${esc(t.artistName)} <span style="color:#8b8b8b">(${esc(t.genre ?? "no genre")}${t.aiGenerated ? ", AI vocals" : ""})</span></li>`
        )
        .join("")}</ul>`
    )
    .join("");

  const refusedHtml = refused.length
    ? `<p style="margin:24px 0 4px;color:#fff;font-weight:700">Couldn't be added (${refused.length})</p>
       <p style="margin:0 0 8px;color:#8b8b8b;font-size:13px">If a link is right, add it from the dashboard: Tracks, then Replace audio.</p>
       <ul style="margin:0;padding-left:18px;color:#c9c9c9">${refused
         .map(
           (r) =>
             `<li style="margin:0 0 8px">${esc(r.artistEmail)}<br/><a href="${esc(r.url)}" style="color:#dcb55f;word-break:break-all">${esc(r.url)}</a><br/><span style="color:#8b8b8b">${esc(r.reason)}</span></li>`
         )
         .join("")}</ul>`
    : "";

  const songs = added.length === 1 ? "1 new song" : `${added.length} new songs`;
  const artists = bySubmitter.size === 1 ? "1 artist" : `${bySubmitter.size} artists`;

  return {
    subject: `Daily submissions, ${dayLabel}: ${songs}`,
    html: shell(
      `${songs} from ${artists}`,
      `<p style="margin:0;color:#a3a3a3">Everything submitted on ${esc(dayLabel)}, Central time.</p>
       ${added.length ? addedHtml : `<p style="margin:16px 0 0">No new songs went live.</p>`}
       ${refusedHtml}
       ${
         reports && reports.discover + reports.battles > 0
           ? `<p style="margin:24px 0 4px;color:#fff;font-weight:700">New listener reports</p>
              <p style="margin:0;color:#c9c9c9">${reports.discover} on Discover, ${reports.battles} on Battles. They're under Listener reports on the Music tab.</p>`
           : ""
       }`,
      { label: "Open the dashboard", url: `${APP_URL}/admin` }
    ),
  };
}

/**
 * Confirms a submission to the artist, and asks them to share it.
 *
 * They received nothing at all before — the only emails on submission went
 * to the operator. This is also the one moment they're most motivated to
 * tell people, and their own fans are the listeners most likely to swipe
 * right, so the ask belongs here rather than in a later nudge.
 */
export function submissionReceivedEmail(params: {
  /** The artist's account name, for the greeting. */
  name?: string | null;
  tracks: { id: string; title: string; artistName: string }[];
  /** A link that signs them straight into their artist page, or null. */
  pageUrl?: string | null;
  attachments?: Attachment[];
}) {
  const { name, tracks, pageUrl, attachments } = params;
  const many = tracks.length > 1;
  const first = tracks[0];
  const hasCard = (attachments?.length ?? 0) > 0;
  const label = (t: string) =>
    `<p style="margin:18px 0 6px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">${t}</p>`;

  // One email per batch, not one per track. Someone adding five songs in a
  // sitting shouldn't get five near-identical emails, and a single one can
  // carry every share link, which five separate ones can't.
  const list = tracks
    .map(
      (t) =>
        `<div style="margin:0 0 10px;padding:12px 14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
           <div style="color:#fff;font-weight:600">${t.title}</div>
           <div style="color:#8b8b8b;font-size:13px;margin-top:2px">${t.artistName}</div>
           <a href="${APP_URL}/?track=${t.id}" style="color:#dcb55f;font-size:13px;word-break:break-all">${APP_URL.replace(/^https?:\/\//, "")}/?track=${t.id}</a>
         </div>`
    )
    .join("");

  // Everything an artist needs to share, in the first minute. This used to
  // wait for a second email about their page, sent by an hourly job up to
  // eighty minutes later, by which time the moment had passed.
  return {
    attachments,
    subject: many
      ? `Your ${tracks.length} tracks are live on MOTR`
      : `"${first.title}" is live on MOTR`,
    html: shell(
      many ? "Your tracks are in the feed" : "Your track is in the feed",
      `<p style="margin:0 0 12px">Hi ${leadName(name ?? first.artistName)},</p>
       <p style="margin:0 0 12px">${
         many
           ? `All <strong style="color:#fff">${tracks.length}</strong> of your songs are now playing on MOTR`
           : `<strong style="color:#fff">${first.title}</strong> is now playing on MOTR`
       }, where listeners hear thirty seconds with no artist name attached and decide on the music alone.</p>
       ${
         hasCard
           ? `${label("POST YOUR STORY GRAPHIC")}
       <p style="margin:0 0 12px">Your story graphic is attached to this email. Save it and post it to your story now. It has a code on it that fans can scan to land straight on ${many ? "your first song" : "your song"}, so it works on a story where a link does not. Your own fans are the listeners most likely to swipe right.</p>`
           : ""
       }
       ${label(many ? "YOUR LINKS" : "YOUR LINK")}
       <p style="margin:0 0 10px;font-size:14px">${many ? "Each link opens straight on that song" : "This link opens straight on your song"} rather than a random one, so everyone you send lands on it.</p>
       ${list}
       <p style="margin:12px 0 0">Ask your fans to let the full thirty seconds play. A listener who hears it out counts double, so one patient fan is worth two who skip early.</p>
       ${label("YOUR ARTIST PAGE")}
       <p style="margin:0 0 12px">Your artist page shows where you stand on the charts, your battle for the week, and a story graphic for every song you've sent. ${
         pageUrl
           ? `The button below signs you straight in and works for the next 24 hours. After that, sign in any time at <a href="${APP_URL}/artist" style="color:#dcb55f">app.musicontherox.com/artist</a> with this email address.`
           : `Sign in any time at <a href="${APP_URL}/artist" style="color:#dcb55f">app.musicontherox.com/artist</a> with this email address.`
       }</p>
       ${WEEKLY_PRIZE}
       ${label("TWO WAYS TO GET HEARD MORE")}
       <p style="margin:0 0 12px">Both are optional. Submitting and listening stay free, and neither one counts toward the charts or the weekly winners.</p>
       <div style="margin:0 0 10px;padding:14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
         <strong style="color:#fff">Battle Boost: $5</strong>
         <p style="margin:6px 0 0;font-size:14px">An extra battle for a song you choose, on top of your one battle a week. You're matched with another artist, your battle moves toward the front for listeners, and it's the same blind vote as every other battle, so a win is earned. Boosts bought Sunday to Wednesday (Central) are matched right away; Thursday to Saturday, they start Sunday. Non-refundable.</p>
         <p style="margin:8px 0 0;font-size:14px"><strong style="color:#fff">How to get one:</strong> open your artist page, find Battle Boost, pick a song and pay.</p>
         <p style="margin:8px 0 0;font-size:14px"><a href="${pageUrl ?? `${APP_URL}/artist`}" style="color:#dcb55f;font-weight:600">Boost a song</a> &nbsp;·&nbsp; <a href="${APP_URL}/faq#battle-boost" style="color:#dcb55f">How Battle Boost works</a></p>
       </div>
       <div style="margin:0;padding:14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
         <strong style="color:#fff">Spotlight: from ${price(BUNDLES[0].cents)}</strong>
         <p style="margin:6px 0 0;font-size:14px">Puts you on the Spotlight tab for ${SPOTLIGHT_SPAN}, with your name, your photo and links to your music. It's promotion, never a vote. Non-refundable.</p>
         <p style="margin:8px 0 0;font-size:14px"><strong style="color:#fff">How to get one:</strong> buy Spotlights on the Spotlight tab (${BUNDLES.map((b) => `${b.credits} for ${price(b.cents)}`).join(", ").replace(/, ([^,]*)$/, ", or $1")}), then open your song's link above and swipe up on it.</p>
         <p style="margin:8px 0 0;font-size:14px"><a href="${APP_URL}/spotlight" style="color:#dcb55f;font-weight:600">Get a Spotlight</a></p>
       </div>`,
      { label: "Open your artist page", url: pageUrl ?? `${APP_URL}/artist` }
    // This email explains Boost and Spotlight in full above, so the short
    // version sendEmail adds to every artist email would only repeat it.
    ).replace("<!--artist-extras:dark-->", ""),
  };
}

/**
 * A curator's reasons for passing, sent to the artist.
 *
 * Named, because "a curator passed" is a verdict from nowhere while "Sarah
 * at Basement Tapes passed, and here's why" is a person's opinion — which is
 * what was actually paid for, and the only part of a no that's any use.
 */
export function curatorPassedEmail(params: {
  trackTitle: string;
  curatorName: string;
  reason: string;
}) {
  const { trackTitle, curatorName, reason } = params;
  return {
    subject: `${curatorName} passed on "${trackTitle}"`,
    html: shell(
      "A curator's decision",
      `<p style="margin:0 0 12px"><strong style="color:#fff">${curatorName}</strong> listened to <strong style="color:#fff">${trackTitle}</strong> and decided not to feature it.</p>
       <div style="margin:0 0 16px;padding:14px 16px;background:#0d0d0c;border-left:3px solid #dcb55f;border-radius:8px">
         <p style="margin:0;color:#e6e6e6;font-style:italic">${reason.replace(/</g, "&lt;")}</p>
       </div>
       <p style="margin:0 0 12px">That's one curator's take, not a verdict on the track. Others may hear it differently, and their decisions come separately.</p>
       <p style="margin:0;color:#8b8b8b;font-size:13px">Your fee bought their time and their honest opinion — including this one.</p>`
    ),
  };
}

/**
 * The come-back email, for a listener who swiped and then stopped.
 *
 * Built around what they already backed rather than "we miss you": the tracks
 * they saved, and how those are doing since. That's the one thing MOTR knows
 * about them that nowhere else does, and it's the reason they'd open it.
 *
 * The unsubscribe link isn't optional decoration — a recurring email has to
 * carry one, and it has to work.
 */
export function comeBackEmail(params: {
  username: string;
  saved: { title: string; artistName: string; votes: number }[];
  newTracks: number;
  unsubscribeUrl: string;
}) {
  const { username, saved, newTracks, unsubscribeUrl } = params;

  const list = saved
    .map(
      (t) =>
        `<div style="margin:0 0 8px;padding:10px 12px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
           <div style="color:#fff;font-weight:600;font-size:14px">${t.title}</div>
           <div style="color:#8b8b8b;font-size:12px;margin-top:2px">${t.artistName}${
             // No head counts in an email: a low number reads badly.
             ""
           }</div>
         </div>`
    )
    .join("");

  return {
    subject: newTracks > 0 ? `${newTracks} new tracks since you were last on MOTR` : "Still swiping?",
    html:
      shell(
        saved.length > 0 ? "The ones you backed" : "There's new music waiting",
        `<p style="margin:0 0 12px">Hi ${username}.${
          newTracks > 0
            ? ` <strong style="color:#fff">${newTracks}</strong> new track${newTracks === 1 ? " has" : "s have"} landed in the feed since you were last here.`
            : " there's new music in the feed since you were last here."
        }</p>
         ${
           saved.length > 0
             ? `<p style="margin:0 0 10px">You backed ${saved.length === 1 ? "this" : "these"} early:</p>${list}
                <p style="margin:12px 0 0">Tracks only climb if enough listeners push them there. Yours are still going.</p>`
             : `<p style="margin:0">Thirty seconds each, no artist names, and the ones you like are saved for you.</p>`
         }`,
        { label: "Pick up where you left off", url: APP_URL }
      ) +
      `<p style="max-width:520px;margin:8px auto 0;color:#6b6b6b;font-size:11px;text-align:center">
         Not interested? <a href="${unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a> and we won't email you again.
       </p>`,
  };
}

/**
 * The artist progress email, sent when a track crosses a round number.
 *
 * Every figure is a running total, never a change since last time. A weekly
 * "3 more than last week" invites the question of what happened the week it
 * was 0; "27 saves" is simply a good number, and the artist can be
 * pleased with it whenever it arrives.
 *
 * The ask is the point of the email as much as the news is. An artist who
 * has just been told strangers are saving their song is the likeliest person
 * in the world to send their own audience over — and their audience swiping
 * is what the vote pool actually needs.
 */
export function trackMilestoneEmail(params: {
  artistName: string;
  tracks: { title: string; rightSwipes: number; milestone: number }[];
  appUrl: string;
  unsubscribeUrl: string;
}) {
  const { artistName, tracks, appUrl, unsubscribeUrl } = params;
  const lead = tracks[0];
  const first = lead.milestone === 1;

  // A long list of small numbers reads as thinner than a short one. Six is
  // enough to show a catalogue is moving without turning the email into a
  // spreadsheet.
  const shown = tracks.slice(0, 6);
  const hidden = tracks.length - shown.length;

  const list =
    shown
      .map(
        (t) =>
          `<div style="margin:0 0 8px;padding:12px 14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
             <div style="color:#fff;font-weight:600;font-size:15px">${t.title}</div>
           </div>`
      )
      .join("") +
    (hidden > 0
      ? `<p style="margin:4px 0 0;color:#8b8b8b;font-size:13px">and ${hidden} more of yours in rotation.</p>`
      : "");

  return {
    subject: first
      ? `Someone saved "${lead.title}" on MOTR`
      : `More listeners saved "${lead.title}" on MOTR`,
    html:
      shell(
        first ? "Your music is landing" : "Your music keeps climbing",
        `<p style="margin:0 0 12px">Hi ${leadName(artistName)},</p>
         <p style="margin:0 0 14px">${
           first
             ? `Someone heard <strong style="color:#fff">${lead.title}</strong> with no artist name attached, no idea who made it, and swiped right. That is the whole point of MOTR, and it just happened to you.`
             : `${tracks.length === 1 ? "Your track has" : "Your tracks have"} picked up more support from listeners who had no idea who made ${tracks.length === 1 ? "it" : "them"}.`
         }</p>
         ${list}
         <p style="margin:14px 0 0">Every one of those is a stranger who heard thirty seconds blind and chose to keep it.</p>
         <p style="margin:16px 0 0;padding:14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
           <strong style="color:#fff">We're still in early access.</strong>
           The listener base is small and growing, which is exactly why this is a good moment to
           be on it. There is far less to compete with than there will be in six months, and the
           fans you bring now decide which tracks rise to the top of the charts.
         </p>
         <p style="margin:16px 0 0"><strong style="color:#fff">So here's the ask.</strong> Send your own fans to MOTR. Every one of them who swipes right pushes ${
           tracks.length === 1 ? "your track" : "your tracks"
         } further up, and it costs you nothing but a share.</p>
         <p style="margin:10px 0 0;color:#8b8b8b;font-size:14px">${appUrl.replace(/^https?:\/\//, "")}</p>
         ${WEEKLY_PRIZE}`,
        { label: "Share MOTR with your fans", url: appUrl }
      ) +
      `<p style="max-width:520px;margin:8px auto 0;color:#6b6b6b;font-size:11px;text-align:center">
         Don't want these updates? <a href="${unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a>. Email is the only way we can reach an artist, so that also takes your music off the platform. We will ask you to confirm first.
       </p>`,
  };
}

/**
 * Sign-in link for the A&R portal.
 *
 * Says who it is for and how long it lasts, because a login email that
 * explains itself is one people click rather than report.
 */
export function scoutLoginLinkEmail(params: { name: string; url: string; minutes: number }) {
  const { name, url, minutes } = params;
  return {
    subject: "Your MOTR A&R sign-in link",
    html: shell(
      "Sign in to MOTR",
      `<p style="margin:0 0 12px">Hi ${leadName(name)},</p>
       <p style="margin:0 0 12px">Here's your link into the MOTR A&amp;R portal. It works once and expires in ${minutes} minutes.</p>
       <p style="margin:0;color:#8b8b8b;font-size:13px">If you didn't ask for it, ignore this email. Nothing happens until the link is opened.</p>`,
      { label: "Open the portal", url }
    ),
  };
}

/**
 * The name to greet someone by.
 *
 * Artist names arrive as full credits, so "NOR.BE, Vinnie Colaiuta, John
 * Patitucci, Fawzi Chekili" is one artist as far as the database is
 * concerned. Greeting them with all of it reads like a mail merge that went
 * wrong, which is exactly what the reader will assume it is.
 */
function leadName(name: string): string {
  const lead = name.split(/[,&]| and /i)[0].trim();
  return lead || name;
}

export function artistLoginLinkEmail(params: { name: string; url: string; minutes: number }) {
  const { name, url, minutes } = params;
  return {
    subject: "Your MOTR sign-in link",
    html: letter(
      `<p style="margin:0 0 14px">Hi ${leadName(name)},</p>
       <p style="margin:0 0 14px">Here's your way in. It works once and expires in ${minutes} minutes. Once you're in, you'll stay signed in on that device.</p>
       <p style="margin:0 0 14px"><a href="${url}" style="color:#8a6d3a;font-weight:600">Open your page</a></p>
       <p style="margin:0;color:#777;font-size:13px">If you didn't ask for this, ignore it. Nothing happens until the link is opened.</p>`
    ),
  };
}

/** A listener's sign-in link, for anyone signing in without Google. */
export function fanLoginLinkEmail(params: { url: string; minutes: number }) {
  const { url, minutes } = params;
  return {
    subject: "Your MOTR sign-in link",
    html: letter(
      `<p style="margin:0 0 14px">Hey,</p>
       <p style="margin:0 0 14px">Here's your link to sign in to MOTR. It works once and expires in ${minutes} minutes. Once you're in, you'll stay signed in on that device.</p>
       <p style="margin:0 0 14px"><a href="${url}" style="color:#8a6d3a;font-weight:600">Sign in to MOTR</a></p>
       <p style="margin:0;color:#777;font-size:13px">If you didn't ask for this, ignore it. Nothing happens until the link is opened.</p>`
    ),
  };
}

/**
 * Tells an artist their page exists, and shows them the card rather than
 * describing it.
 *
 * The image is the whole argument: an artist who can see what they would be
 * posting decides in a second, where a paragraph about a share card gets
 * skimmed and closed.
 */
/**
 * Why a submission did not go in, sent a few minutes after it failed.
 *
 * Batched on purpose. One artist sent six album links in a sitting, and six
 * separate emails explaining the same mistake is worse than none. The wait
 * also means someone fixing it themselves in the next minute is never told
 * off for a problem they already solved.
 */
export function submissionFailedEmail(params: {
  name?: string | null;
  items: { url: string; reason: string }[];
  albums: number;
  appUrl?: string;
}) {
  const { name, items, albums, appUrl = APP_URL } = params;
  const many = items.length > 1;

  const list = items
    .map(
      (i) =>
        `<p style="margin:0 0 14px">
           <span style="color:#777;font-size:13px;word-break:break-all">${i.url}</span><br />
           ${i.reason}
         </p>`
    )
    .join("");

  return {
    subject: many ? `${items.length} of your songs didn't go through` : "Your song didn't go through",
    html: letter(
      `${name ? `<p style="margin:0 0 14px">Hi ${leadName(name)},</p>` : ""}
       <p style="margin:0 0 16px">${
         many ? "A few things you sent" : "Something you sent"
       } didn't make it into the feed. Here's what happened, so you can fix it rather than wonder.</p>
       ${list}
       ${
         albums > 0
           ? `<p style="margin:0 0 14px"><strong>If it was an album link:</strong> open the song itself in Spotify rather than the album, tap the three dots next to it, then Share and Copy Song Link.</p>
              <p style="margin:0 0 14px;color:#777;font-size:13px">Album links look like open.spotify.com/album/... and track links look like open.spotify.com/track/...</p>`
           : ""
       }
       <p style="margin:0 0 14px">Send it again whenever you like. It's free, and there's no limit on how many songs you put in.</p>
       <p style="margin:0"><a href="${appUrl}/submit" style="color:#8a6d3a;font-weight:600">Try again</a></p>`
    ),
  };
}

/**
 * Tells an artist their link pointed at an album, and how to fix it.
 *
 * These people submitted and heard nothing useful back. Dismissing a refusal
 * clears the dashboard, not the artist's inbox, so twenty-one of these sat
 * unexplained while the artists assumed they had been passed over.
 */
export function albumLinkFixEmail(params: { name?: string | null; count: number; appUrl?: string }) {
  const { name, count, appUrl = APP_URL } = params;
  const many = count > 1;

  return {
    subject: many ? `${count} of your links pointed at an album` : "Your link pointed at an album",
    html: shell(
      "One small fix and they're in",
      `${name ? `<p style="margin:0 0 12px">Hi ${leadName(name)},</p>` : ""}
       <p style="margin:0 0 18px">You sent ${
         many ? `${count} links` : "a link"
       } to MOTR that ${many ? "pointed" : "pointed"} at an album or EP rather than at one song. The feed plays a single track at a time, so we couldn't tell which one you meant, and ${
         many ? "they" : "it"
       } never made it in. That's on our side for not explaining it at the time.</p>
       <p style="margin:0 0 10px"><strong style="color:#fff">How to get the right link</strong></p>
       <p style="margin:0 0 10px">In Spotify, open the <strong style="color:#fff">song itself</strong> rather than the album, tap the three dots next to it, then Share and Copy Song Link.</p>
       <p style="margin:0 0 18px;color:#8b8b8b;font-size:14px">An album link looks like <span style="color:#c9c9c9">open.spotify.com/album/...</span><br />A track link looks like <span style="color:#dcb55f">open.spotify.com/track/...</span></p>
       <p style="margin:0 0 18px">Send it again and it goes straight in. It's free, it stays free, and you can send as many songs as you like.</p>
       <p style="margin:0;color:#8b8b8b;font-size:13px">Listeners hear thirty seconds with no artist name attached, so what comes back is a verdict on the song.</p>`,
      { label: "Submit your song", url: `${appUrl}/submit` }
    ),
  };
}

/**
 * What an artist's week came to.
 *
 * Two quite different messages. Someone who placed is told where, in the
 * subject line, because that is the part they will screenshot. Someone who
 * did not is told their own number instead, which is still good news and
 * still true. Nobody is told they failed to chart.
 */
/**
 * What changed, for people who swipe.
 *
 * Three things they can do, not three things that were built. Nobody outside
 * the people who made it cares what was shipped; they care what is different
 * next time they open it.
 */
export function whatsNewListenerEmail(params: { appUrl?: string } = {}) {
  const { appUrl = APP_URL } = params;
  return {
    subject: "Three things changed on MOTR",
    html: branded(
      "Three things changed",
      `<p style="margin:0 0 20px">A few things are different since you were last in. All three are worth a minute.</p>
       ${point(
         1,
         "You can share what you save",
         `Found something good? Every track in Saved has a share button now, and the link opens MOTR <strong>on that exact song</strong> &mdash; so whoever you send it to hears the thing you were talking about, not something random.`
       )}
       ${point(
         2,
         "You don't see who made it any more",
         `The artist's name is gone from the card while you're deciding. You get the artwork, the title and thirty seconds. Keep it and the name appears in Saved, one tap from Spotify or Apple Music. The whole point is that you decide on the song before you know whose it is.`
       )}
       ${point(
         3,
         "There's a chart",
         `Top Artists and AI Artists for the week, Sunday to Saturday, closing Saturday at midnight. Position is earned by one thing: how many people kept the song. Nothing can be bought and nothing is promoted.`
       )}
       <p style="margin:0;color:#67655f;font-size:14px">A full listen still counts double, so the patient ones carry more weight than the fast ones.</p>`,
      { label: "Open MOTR", url: appUrl }
    ),
  };
}

/**
 * What changed, for artists.
 *
 * Led by the only time-sensitive item. An artist who knows the chart email
 * starts on 1 November has a reason to promote during the week that counts;
 * told afterwards, the news is a week late and worth nothing.
 */
export function whatsNewArtistEmail(params: { name?: string | null; appUrl?: string } = {}) {
  const { name, appUrl = APP_URL } = params;
  return {
    // Says what the email contains and nothing more.
    //
    // This read "Sundays are about to mean something", which was reaching for
    // intrigue and landed as a slight: a good share of these artists are
    // country, Americana and gospel, and Sunday already means a great deal to
    // them. A subject line is not the place to be clever at the reader's
    // expense.
    subject: "From November, you'll know where you placed",
    html: branded(
      "From November, you'll know where you placed",
      `${name ? `<p style="margin:0 0 16px">Hi ${leadName(name)},</p>` : ""}
       <p style="margin:0 0 20px">A few things have landed since you last sent us music.</p>
       ${point(
         1,
         "A Sunday email with your position, starting 1 November",
         `Every Sunday morning you'll be told where you finished that week. Land in the top ten and the email says so and brings a graphic saying so, ready to post. Below that, you'll be told how many people kept your music. <strong>The first one covers 1&ndash;7 November</strong>, so the week worth pushing is the one starting that Sunday.`
       )}
       ${point(
         2,
         "You have your own page",
         `Every track you've sent, how many people opened your link, and how many kept the song. Sign in with the address you submitted with. There's no password.`
       )}
       ${point(
         3,
         "Every track has a graphic",
         `Downloadable from that page, with a code people can scan to go straight to your song. That matters because a link in an Instagram post isn't clickable for most accounts, but a code on screen always works.`
       )}
       ${point(
         4,
         "The weekly winner gets written up",
         `Top artist each week gets a piece on Music On The Rox. <strong>That starts after the first full week of November</strong>, so the first winner is decided by the week of 1&ndash;7 November.`
       )}
       ${point(
         5,
         "If something doesn't go through, you'll be told why",
         `Automatically, a few minutes later, with the fix. It used to just go quiet, which helped nobody.`
       )}
       <p style="margin:0;color:#67655f;font-size:14px">Listeners hear thirty seconds with no artist name attached, so what comes back is a verdict on the song.</p>`,
      { label: "Open your page", url: `${appUrl}/artist` }
    ),
  };
}

export function weeklyRecapEmail(params: {
  name: string;
  week: string;
  position: number | null;
  /** Which chart the position is on. */
  chart?: "regular" | "ai";
  saves: number;
  fullListens: number;
  trackTitle: string | null;
  attachments?: Attachment[];
  appUrl?: string;
}) {
  // Where they finished and nothing else. No head counts and no
  // percentages: a small number reads as a small audience (13 Dec 2026).
  const { name, week, position, trackTitle, attachments, appUrl = APP_URL } = params;
  const chartName = params.chart === "ai" ? "the AI Artists chart" : "the Top Artists chart";

  if (position) {
    return {
      subject: `You finished #${position} this week`,
      attachments,
      html: shell(
        `#${position} this week`,
        `<p style="margin:0 0 12px">Hi ${leadName(name)},</p>
         <p style="margin:0 0 18px">You finished <strong style="color:#dcb55f">number ${position}</strong> on ${chartName} for ${week}${
           trackTitle ? `, led by <strong style="color:#fff">${trackTitle}</strong>` : ""
         }.</p>
         <p style="margin:0 0 18px">There's a graphic attached saying so. Put it on your story and send your people over, and next week's position partly depends on who turns up.</p>
         <p style="margin:0;color:#8b8b8b;font-size:13px">Every place on that chart was earned by listeners keeping the song. There is no way to buy a place on it.</p>`,
        { label: "See the full chart", url: `${appUrl}/charts` }
      ),
    };
  }

  return {
    subject: "Your week on MOTR",
    attachments,
    html: shell(
      "Your week on MOTR",
      `<p style="margin:0 0 12px">Hi ${leadName(name)},</p>
       <p style="margin:0 0 18px">Listeners kept your music during ${week}${
         trackTitle ? `, mostly <strong style="color:#fff">${trackTitle}</strong>` : ""
       }. Each one had never heard of you, heard thirty seconds, and chose to keep it.</p>
       <p style="margin:0 0 18px">Nothing else feeds the chart, so the quickest way up it is more people hearing you. Your page has a graphic for every track, ready to post.</p>`,
      { label: "Open your page", url: `${appUrl}/artist` }
    ),
  };
}

export function artistSharePageEmail(params: {
  name: string;
  tracks: { id: string; title: string }[];
  attachments?: Attachment[];
}) {
  const { name, tracks, attachments } = params;
  const first = tracks[0];
  const attached = attachments?.length ?? 0;

  // Named after their own song, and after the thing they are getting.
  //
  // "Card" read as a payment card, which filters weigh and which tells an
  // artist nothing. Their own title is the one phrase guaranteed to stop them
  // scrolling, and "ready to post" says the work is already done.
  const subject = first
    ? `"${first.title}" is ready to post`
    : "Your MOTR graphics are ready";

  /**
   * Every song they have submitted, each with its own graphic.
   *
   * One email per artist rather than one per song, so an artist with five
   * tracks gets five graphics in one place instead of five emails. The
   * images are loaded from the app rather than attached, which costs the
   * email nothing in size: a card drawn over real cover art runs well over
   * a megabyte, and the artist with seventeen tracks would otherwise get a
   * mail no provider would accept.
   */
  const gallery = tracks
    .map(
      (t) => `<div style="margin:0 0 20px;text-align:center">
                <img src="${APP_URL}/api/share-card/${t.id}?shape=post&v=${CARD_VERSION}" width="464" alt="Your MOTR graphic for ${t.title}" style="width:100%;max-width:464px;border-radius:14px;display:block;margin:0 auto" />
                <p style="margin:6px 0 0;color:#8b8b8b;font-size:12px">${t.title}</p>
              </div>`
    )
    .join("");

  return {
    subject,
    attachments,
    html: shell(
      "Post these to your story",
      `<p style="margin:0 0 12px">Hi ${leadName(name)},</p>
       <p style="margin:0 0 18px">${
         tracks.length > 1
           ? `Here is a graphic for all ${tracks.length} of your songs.`
           : "Your graphic is ready."
       } Put one on your story and anyone who follows you can scan it and hear the track.</p>
       ${gallery}
       ${
         attached > 0
           ? `<p style="margin:0 0 12px;color:#8b8b8b;font-size:13px">${
               attached === 1
                 ? "The first one is attached as a file, ready to save."
                 : `The first ${attached} are attached as files, ready to save.`
             }${
               tracks.length > attached
                 ? " Every one of them can be downloaded from your page."
                 : ""
             }</p>`
           : ""
       }
       <p style="margin:0 0 12px">On MOTR nobody sees your name while they listen. They get thirty seconds and decide on the song, then find out it was you once they have kept it.</p>

       <p style="margin:0 0 12px">Your page has ${
         tracks.length > 1 ? `all ${tracks.length} of your tracks` : "your track"
       }, a graphic for each one, and how many people opened your link and kept the song.</p>

       <p style="margin:0;color:#8b8b8b;font-size:13px;line-height:1.6">Feel free to share your link anywhere you like. Some artists have done really well with TikTok, YouTube Shorts, and Facebook and Instagram Reels, usually just talking to camera about what MOTR is and how the swiping works, with their link in the caption.</p>`,
      { label: "Open your page", url: `${APP_URL}/artist` }
    ),
  };
}


/**
 * The week's winner, and the article about them.
 *
 * Sent to the week's winners only, once their write-ups are published. The
 * article link is the point of the email, so it is the button.
 *
 * No save counts.
 */
export function chartWinnerEmail(params: {
  /**
   * Top Artists first, then AI Artists. One entry for a week with a single
   * winner (every week before 22 November 2026, or a week where nobody saved
   * an AI song), two otherwise.
   */
  winners: { chart: "regular" | "ai"; artistName: string; writeUpUrl: string }[];
  /** "November 1 - November 7" */
  weekLabel: string;
  unsubscribeUrl: string;
}) {
  const { winners, weekLabel, unsubscribeUrl } = params;
  const chartName = (c: "regular" | "ai") => (c === "ai" ? "AI Artists" : "Top Artists");
  const one = winners.length === 1;

  const block = (w: (typeof winners)[number]) =>
    `<div style="margin:0 0 14px;padding:14px;background:#0d0d0c;border:1px solid #262625;border-radius:10px">
       <p style="margin:0 0 4px;color:#8b8b8b;font-size:12px;font-weight:700;letter-spacing:1px">${chartName(w.chart).toUpperCase()}</p>
       <p style="margin:0 0 10px"><strong style="color:#fff;font-size:18px">${w.artistName}</strong></p>
       <a href="${w.writeUpUrl}" style="display:inline-block;background:#dcb55f;color:#09090a;font-weight:700;font-size:14px;text-decoration:none;padding:9px 18px;border-radius:999px">Read the write-up</a>
     </div>`;

  return {
    subject: `${winners.map((w) => w.artistName).join(" and ")} won this week on MOTR`,
    html:
      shell(
        one ? "This week's winner" : "This week's winners",
        `<p style="margin:0 0 4px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">${weekLabel.toUpperCase()}</p>
         ${
           one
             ? `<p style="margin:0 0 16px"><strong style="color:#fff;font-size:18px">${winners[0].artistName}</strong> finished first on ${chartName(winners[0].chart)}, which means a full write-up on Music On The Rox. It is published now and the link is below.</p>`
             : `<p style="margin:0 0 16px">There are two charts each week: Top Artists, and AI Artists for songs with AI vocals, so neither is ranked against the other. Each winner gets a full write-up on Music On The Rox, and both are published now.</p>
                ${winners.map(block).join("")}`
         }
         <p style="margin:0 0 16px">Nobody paid to be there. Every save came from someone who heard thirty seconds with no artist name attached and decided to keep the song, finding out who it was afterwards.</p>
         <p style="margin:0">A new week has already started. Whoever finishes first next gets the same, and the way to move it is to play a track and swipe right.</p>`,
        one ? { label: "Read the write-up", url: winners[0].writeUpUrl } : undefined
      ) +
      `<p style="max-width:520px;margin:14px auto 0;text-align:center">
         <a href="${APP_URL}" style="color:#dcb55f;font-weight:700;text-decoration:none">app.musicontherox.com</a>
       </p>` +
      `<p style="max-width:520px;margin:8px auto 0;color:#6b6b6b;font-size:11px;text-align:center">
         <a href="${unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a> from these chart emails.
       </p>`,
  };
}

/**
 * A one-off note to everyone who has signed in, describing what MOTR is.
 *
 * Written forward-looking on purpose. Nobody outside the building needs an
 * account of what changed, and an email explaining a feature someone never
 * used is an email that raises a question they didn't have. This says what
 * the app is now and gives both audiences a reason to open it.
 */
export function whatMotrIsEmail(params: { unsubscribeUrl: string }) {
  const { unsubscribeUrl } = params;
  return {
    subject: "What MOTR is, and what's new",
    html:
      shell(
        "Music before anyone tells you who made it",
        `<p style="margin:0 0 14px">A quick note on what MOTR is, because the app has grown a lot since you signed in.</p>
         <p style="margin:0 0 14px">Every track plays as a <strong style="color:#fff">thirty-second clip with no artist name attached</strong>. You decide on the music, then find out who it was once you have kept it. Swipe right to keep it, left to move on. Nothing in the feed was paid to be there, and there is no way to buy a place in it.</p>
         <p style="margin:0 0 6px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">NEW: CHARTS</p>
         <p style="margin:0 0 14px">There's now a Charts tab showing the tracks listeners backed hardest this week and this month. Every position on it was earned by people keeping the song, which makes it a genuinely different chart from the ones you already see.</p>
         <p style="margin:0 0 14px">At the end of every week we'll email you the week's Top Artists and AI Artists. If you want your favorite to make the cut, the way to do it is to play their track and swipe right.</p>
         <p style="margin:0 0 6px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">IF YOU MAKE MUSIC</p>
         <p style="margin:0 0 14px">Submitting is free and always will be. Paste a Spotify or Apple Music link and your song goes into the same blind rotation as everyone else's, judged on how it sounds rather than on how many followers you have.</p>
         <p style="margin:0 0 14px">One thing worth knowing either way: a listener who hears the full thirty seconds before deciding counts double. Patience is the most useful thing anyone can bring to it.</p>
         <p style="margin:0;color:#8b8b8b;font-size:13px">Thanks for being here early.</p>`,
        { label: "Open MOTR", url: APP_URL }
      ) +
      `<p style="max-width:520px;margin:8px auto 0;color:#6b6b6b;font-size:11px;text-align:center">
         Not interested? <a href="${unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a> and we won't email you again.
       </p>`,
  };
}

/**
 * The weekly chart, sent to listeners and artists alike.
 *
 * Ranks only, matching the Charts tab. The counts behind them are small at
 * this stage and printing them undercuts the thing the chart is for, which is
 * giving an artist something worth showing people.
 *
 * The ask is built into the format rather than bolted on the end: someone who
 * wants their favourite higher next week already knows what to do about it.
 */
export function weeklyChartEmail(params: {
  artists: { name: string }[];
  /** The AI Artists chart. Empty for a week before 22 November 2026. */
  aiArtists: { name: string }[];
  /** "October 18 - October 24", so a forwarded copy still says which week. */
  weekLabel: string;
  unsubscribeUrl: string;
  /**
   * "midweek" is the same two charts sent while the week is still open, so
   * the standing can still be changed. Same lists, same shape, different
   * opening line and subject: one template rather than two that drift.
   */
  variant?: "weekly" | "midweek";
  /**
   * Midweek only. An artist's own open battles, with their links, in place of
   * the general nudge to vote.
   */
  battles?: { title: string; artistName: string; url: string }[];
}) {
  const { artists, aiArtists, weekLabel, unsubscribeUrl, variant = "weekly", battles } = params;
  const midweek = variant === "midweek";
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const box = (inner: string) =>
    `<div style="margin:18px 0 0;padding:14px 16px;border:1px solid #262625;border-radius:12px;background:#0d0d0c">
           <p style="margin:0 0 6px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">BATTLES</p>
           ${inner}
         </div>`;
  const button = (url: string, label: string) =>
    `<a href="${url}" style="display:inline-block;padding:9px 16px;border-radius:999px;background:#dcb55f;color:#0d0d0c;font-weight:700;text-decoration:none">${label}</a>`;
  const own = battles && battles.length > 0 ? battles : null;
  const battleBox = own
        ? box(
            `<p style="margin:0 0 12px">${own.length === 1 ? "Your battle is" : "Your battles are"} still open. Voting closes <strong style="color:#fff">Saturday at midnight Central</strong>. ${own.length === 1 ? "This is the link" : "These are the links"} to send to your listeners.</p>
           ${own
             .map(
               (b) =>
                 `<p style="margin:0 0 14px"><strong style="color:#fff">${esc(b.title)}</strong><br/><span style="color:#8b8b8b">${esc(b.artistName)}</span><br/><a href="${b.url}" style="color:#dcb55f;font-weight:600">${b.url}</a></p>`
             )
             .join("")}
           ${button(own.length === 1 ? own[0].url : `${APP_URL}/battles`, own.length === 1 ? "Open your battle" : "Open Battles")}`
          )
        : box(
            `<p style="margin:0 0 10px">This week's battles close Saturday. Have you voted?</p>
           ${button(`${APP_URL}/battles`, "Vote in Battles")}`
          );

  const rows = (items: string[]) =>
    items
      .map(
        (label, i) =>
          `<div style="display:flex;gap:12px;padding:9px 12px;margin:0 0 6px;background:#0d0d0c;border:1px solid #262625;border-radius:8px">
             <span style="color:${i < 3 ? "#dcb55f" : "#8b8b8b"};font-weight:700;width:18px">${i + 1}</span>
             <span style="color:#fff">${label}</span>
           </div>`
      )
      .join("");

  return {
    // Plain, and the same every week. Says what is inside and nothing else.
    subject: midweek ? "Midweek Charts and Battles" : "This Week's Charts",
    html:
      shell(
        midweek ? "Where we stand midweek" : "This week's charts",
        `<p style="margin:0 0 4px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">${weekLabel.toUpperCase()}</p>
         <p style="margin:0 0 16px">${
           midweek
             ? `This is where we stand midweek. Nothing is settled: the week runs through Saturday at 11:59 pm, so there is still time to move it. Head to <a href="${APP_URL}" style="color:#dcb55f;font-weight:700;text-decoration:none">app.musicontherox.com</a> and make sure your favorite gets heard.`
             : "Here's where we are at for the week so far. The week runs through Saturday at 11:59 pm, so these positions can still move. Every one of them was earned by listeners who heard thirty seconds with no artist name attached and chose to keep the song."
         }</p>
         ${
           artists.length > 0
             ? `<p style="margin:0 0 8px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">TOP ARTISTS</p>${rows(artists.map((a) => a.name))}`
             : ""
         }
         ${
           aiArtists.length > 0
             ? `<p style="margin:16px 0 8px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">AI ARTISTS</p><p style="margin:0 0 8px;color:#8b8b8b;font-size:12px">Songs with AI vocals have a chart of their own, so neither kind is ranked against the other.</p>${rows(aiArtists.map((a) => a.name))}`
             : ""
         }
         ${battleBox}
         <p style="margin:18px 0 0"><strong style="color:#fff">Want your favorite higher before Saturday?</strong> Play their track and swipe right. That is the only thing that moves this list, and a listener who hears the full thirty seconds counts double.</p>`,
        { label: "Open the charts", url: `${APP_URL}/charts` }
      ) +
      `<p style="max-width:520px;margin:14px auto 0;text-align:center">
         <a href="${APP_URL}" style="color:#dcb55f;font-weight:700;text-decoration:none">app.musicontherox.com</a>
       </p>` +
      `<p style="max-width:520px;margin:8px auto 0;color:#6b6b6b;font-size:11px;text-align:center">
         <a href="${unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a> from these chart emails.
       </p>`,
  };
}

/**
 * The come-back email for artists: send us more music.
 *
 * Leads with what their existing tracks did, not with the ask. "Your music
 * picked up 40 saves, got anything else?" is a different email from "got
 * anything else?", and only one of them is worth opening.
 */
export function submitMoreMusicEmail(params: {
  name: string;
  tracks: number;
  saves: number;
  appUrl: string;
  unsubscribeUrl: string;
}) {
  const { name, tracks, saves, appUrl, unsubscribeUrl } = params;
  const plural = tracks === 1 ? "is" : "are";

  return {
    subject:
      saves > 0
        ? "Listeners are saving your music on MOTR"
        : "Got anything new for MOTR?",
    html:
      shell(
        saves > 0 ? "Your music is still working" : "Room for more",
        `<p style="margin:0 0 12px">Hi ${leadName(name)},</p>
         <p style="margin:0 0 14px">${
           saves > 0
             ? `Your ${tracks === 1 ? "track" : `${tracks} tracks`} on MOTR ${plural} still in rotation, and listeners have saved ${tracks === 1 ? "it" : "them"} after hearing thirty seconds with no name attached.`
             : `Your ${tracks === 1 ? "track is" : `${tracks} tracks are`} in rotation on MOTR, playing to listeners who hear thirty seconds with no idea who made ${tracks === 1 ? "it" : "them"}.`
         }</p>
         <p style="margin:0 0 14px"><strong style="color:#fff">If you've released anything since, send it over.</strong> It's free, it always will be, and a second track doubles the chances one of them catches. Paste a Spotify or Apple Music link and it's in the feed the same day.</p>
         ${WEEKLY_PRIZE}
         <p style="margin:16px 0 0;color:#8b8b8b;font-size:13px">Nothing to pay, no queue to jump, and no limit on how often you come back.</p>`,
        { label: "Submit another song", url: `${appUrl}/submit` }
      ) +
      `<p style="max-width:520px;margin:8px auto 0;color:#6b6b6b;font-size:11px;text-align:center">
         <a href="${unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a>. Email is the only way we can reach an artist, so that also takes your music off the platform. We will ask you to confirm first.
       </p>`,
  };
}

/**
 * Tells the operator something broke, while it is breaking.
 *
 * Plain and short on purpose. This arrives on a phone, possibly at night,
 * and the only questions that matter are what failed, where, and whether it
 * is still happening. Everything else is a link away.
 */
export function errorAlertEmail(params: {
  message: string;
  source: string;
  path?: string | null;
  method?: string | null;
  stack?: string | null;
  count: number;
  returning: boolean;
}) {
  const { message, source, path, method, count, returning } = params;
  const where = path ? `${method ? `${method} ` : ""}${path}` : source;
  const subject = returning
    ? `MOTR error returned: ${message.slice(0, 80)}`
    : `MOTR error: ${message.slice(0, 90)}`;

  const stack = params.stack
    ? `<pre style="margin:0;padding:12px;background:#f4f4f5;border-radius:8px;font-size:11px;line-height:1.5;white-space:pre-wrap;word-break:break-word;color:#333">${params.stack
        .split("\n")
        .slice(0, 6)
        .join("\n")
        .replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c] as string)}</pre>`
    : "";

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f1f1f;max-width:560px">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#b8860b">${
    returning ? "Returned after being resolved" : "New error"
  }</p>
<p style="margin:0 0 16px;font-size:17px;font-weight:700">${message.slice(0, 300)}</p>
<p style="margin:0 0 6px"><strong>Where:</strong> ${where}</p>
<p style="margin:0 0 16px"><strong>Seen:</strong> ${count} ${count === 1 ? "time" : "times"}</p>
${stack}
<p style="margin:18px 0 0"><a href="${APP_URL}/admin" style="color:#b8860b;font-weight:700">Open the admin error log</a></p>
<p style="margin:22px 0 0;font-size:12px;color:#777">One email per distinct fault. Repeats of something already reported do not send again.</p>
</div>`;

  const text = `${returning ? "RETURNED AFTER BEING RESOLVED" : "NEW ERROR"}

${message.slice(0, 300)}

Where: ${where}
Seen:  ${count} ${count === 1 ? "time" : "times"}
${params.stack ? `\n${params.stack.split("\n").slice(0, 6).join("\n")}\n` : ""}
${APP_URL}/admin

One email per distinct fault. Repeats of something already reported do not send again.`;

  return { subject, html, text };
}

/**
 * Send one email, unless the address has opted out.
 *
 * `transactional` is the only way past the check and is for mail the person
 * has just asked for: a sign-in link, a receipt for a submission they made
 * moments ago. Everything else is refused for an opted-out address, whatever
 * the sender believed.
 */

/**
 * Announces the Spotlight tab, to artists and to listeners who have an email.
 *
 * One email for both, because the thing itself is the same: a place on a tab
 * that names the artist. An artist reads it as a way to be found, a listener
 * as a way to back somebody.
 *
 * Opens with "Hi" for everybody. No names, no usernames.
 */
export function spotlightLaunchEmail(params: {
  listens: number;
  unsubscribeUrl: string;
}) {
  const { listens, unsubscribeUrl } = params;
  const app = "https://app.musicontherox.com";

  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">Something new on MOTR, and we are genuinely excited about this one. It is called <strong style="color:#fff">Spotlight</strong>, and it is a tab of its own.</p>

      <p style="margin:0 0 14px">Six places. An artist in one of them is shown <strong style="color:#fff">by name</strong>, with their photo, next to links straight to their Spotify and Apple Music pages. Nothing hidden, nothing blind, no thirty second clip. Just the artist, in front of people who opened a music app looking for something new. We have passed <strong style="color:#fff">${listens.toLocaleString()} listens</strong> on MOTR, and this puts a name to one of them.</p>

      <p style="margin:0 0 14px"><strong style="color:#fff">It has nothing to do with the charts.</strong> Not the weekly winner, not the save rate, not one number an artist is judged by. Those come from people listening without knowing whose song it is, and they are staying that way. A Spotlight buys attention on one tab, and that is the whole of it.</p>

      <p style="margin:0 0 6px"><strong style="color:#fff">Three ways to use one</strong></p>
      <ul style="margin:0 0 14px;padding-left:18px">
        <li style="margin:0 0 6px">Swipe <strong style="color:#fff">up</strong> on a song you love. It saves the track like a right swipe and puts that artist up at the same time.</li>
        <li style="margin:0 0 6px">Tap the gold button between <em>Nope</em> and <em>Like</em>.</li>
        <li style="margin:0 0 6px">Tap an artist's name in <strong style="color:#fff">Saved</strong>, then "Put them in the Spotlight".</li>
      </ul>

      <p style="margin:0 0 6px"><strong style="color:#fff">What they cost</strong></p>
      <ul style="margin:0 0 14px;padding-left:18px">
        <li style="margin:0 0 6px">$3 for one</li>
        <li style="margin:0 0 6px">$7 for three</li>
        <li style="margin:0 0 6px">$18 for ten</li>
      </ul>

      <p style="margin:0 0 14px">Each one runs for three days. If all six places are full, yours joins the queue and starts its full three days the moment one frees, so no time is lost. Buy a few and spend them whenever something lands. Purchases are non-refundable.</p>

      <p style="margin:0 0 14px">MOTR itself is still free and always will be. Submitting is free, listening is free, and nothing about a Spotlight changes how a song is judged.</p>

      <p style="margin:0 0 14px">The app lives at <a href="${app}" style="color:#dcb55f;font-weight:600">app.musicontherox.com</a>. Open it on your phone and the Spotlight tab is along the bottom.</p>
  `;

  return {
    subject: "Spotlight is live on MOTR: your name and your links, out front",
    html:
      shell("Spotlight is here", body, {
        label: "See the Spotlight tab",
        url: `${app}/spotlight`,
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}


/**
 * Tells a buyer their Spotlights were rearranged by the new cap.
 *
 * Sent because the change happened to music they had already paid for.
 * Leads with what they get rather than with the rule, because from their
 * side the outcome is genuinely better: the same hours spread over more
 * days instead of four tiles competing with each other on one screen.
 */
export function spotlightCapEmail(params: {
  artist: string;
  live: number;
  queued: number;
  unsubscribeUrl: string;
}) {
  const { artist, live, queued, unsubscribeUrl } = params;
  const app = "https://app.musicontherox.com";

  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">A quick note about your Spotlights, and it is good news.</p>

      <p style="margin:0 0 14px">From today an artist can hold <strong style="color:#fff">two</strong> of the six places on the Spotlight tab at a time. You had four up at once for ${artist}, which meant your own tiles were sitting next to each other competing for the same eyes.</p>

      <p style="margin:0 0 14px">So ${live} are running now, and the other ${queued} are in the queue. <strong style="color:#fff">You keep every minute you paid for.</strong> The queued ones carry the exact time that was left on them and start again the moment one of yours finishes. Nothing was taken off and nothing was added.</p>

      <p style="margin:0 0 14px">What it actually means for you: instead of everything finishing at once, ${artist} now stays on that tab for roughly <strong style="color:#fff">a day longer</strong>, in front of people arriving on different days rather than all on the same one. Same money, more days of it.</p>

      <p style="margin:0 0 14px">The reason for the cap is the same reason the tab is worth being on. Six places showing one or two names is not somewhere anyone keeps coming back to, and a tab nobody opens is worth nothing to the artists on it.</p>

      <p style="margin:0 0 14px">Thanks for being one of the first to back this. It genuinely matters.</p>
  `;

  return {
    subject: "Your Spotlights: same time, spread over more days",
    html:
      shell("A change to your Spotlights", body, {
        label: "See the Spotlight tab",
        url: `${app}/spotlight`,
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}


/**
 * Tells an artist their song is in a battle this week, with the link.
 *
 * One email per account per week, listing every song of theirs that is in
 * a battle, so a manager who submits for several artists gets one message
 * and not one per song. It says what a battle is in two sentences, gives
 * the link, and stops: no statistics, no other artist's results, and no
 * script for what to post.
 */
export function battleOpenEmail(params: {
  songs: { title: string; artistName: string; url: string }[];
  unsubscribeUrl: string;
}) {
  const { songs, unsubscribeUrl } = params;
  const one = songs.length === 1;
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const list = songs
    .map(
      (s) => `
      <p style="margin:0 0 12px;padding:14px 16px;border:1px solid #262625;border-radius:14px">
        <strong style="color:#fff">${esc(s.title)}</strong><br/>
        <span style="color:#8b8b8b">${esc(s.artistName)}</span><br/>
        <a href="${s.url}" style="color:#dcb55f;font-weight:600">${s.url}</a>
      </p>`
    )
    .join("");

  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">${
        one
          ? `Your song <strong style="color:#fff">${esc(songs[0].title)}</strong> is in a Battle on MOTR this week.`
          : `${songs.length} of your songs are in Battles on MOTR this week.`
      }</p>

      <p style="margin:0 0 14px">A Battle plays two songs to listeners with no names on them, and they choose the one they would play again. Everyone votes on the same pair, and the song with the bigger share of the vote when voting closes on <strong style="color:#fff">Saturday at midnight Central</strong> takes the win.</p>

      <p style="margin:0 0 8px"><strong style="color:#fff">${one ? "Your battle" : "Your battles"}</strong></p>
      ${list}

      <p style="margin:0 0 14px">${
        one ? "That link opens" : "Each link opens"
      } straight on the battle, so it is the one to send to your listeners if you want them to vote. There is a Copy link button on the battle too, and the link shows a picture of the battle wherever you paste it.</p>

      <p style="margin:0 0 14px">Battles are separate from the charts. A win is counted as a Battle Win on its own board and has no effect on chart position or the weekly winner.</p>

      <p style="margin:0">Good luck this week.</p>
  `;

  return {
    subject: one
      ? `Your song is in a MOTR Battle this week`
      : `Your songs are in MOTR Battles this week`,
    html:
      shell(one ? "Your song is in a Battle" : "Your songs are in Battles", body, {
        label: one ? "Open your battle" : "Open Battles",
        url: one ? songs[0].url : "https://app.musicontherox.com/battles",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}


/**
 * Sent by hand when a Battle Win is added to an artist's record after the
 * fact: their opponent that week turned out to have AI vocals that were
 * marked as human, and AI songs battle separately. Names nobody else, and
 * says nothing about the other artist's result.
 */
export function battleWinAddedEmail(params: { name: string; title: string; week: string }) {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = `
      <p style="margin:0 0 14px">Hi ${esc(params.name)},</p>

      <p style="margin:0 0 14px">We've added a Battle Win to your MOTR record for <strong style="color:#fff">${esc(params.title)}</strong>, from your battle the week of ${esc(params.week)}.</p>

      <p style="margin:0 0 14px">The artist you were paired with that week had marked their song as having human vocals. We have since learned the vocals were AI. Songs with AI vocals compete in their own battles, separate from human artists, so that matchup should not have happened, and we've credited the win to you.</p>

      <p style="margin:0 0 14px">You don't need to do anything. The win is already on your record and shows in your Battle Wins on your artist page.</p>

      <p style="margin:0 0 14px">We appreciate your understanding, and we're keeping a closer eye on how songs are marked so every battle is a fair one.</p>

      <p style="margin:0">Thanks for sharing your music on MOTR.</p>
  `;
  return {
    subject: "A Battle Win has been added to your MOTR record",
    html: shell("A Battle Win for you", body, {
      label: "Open your artist page",
      url: "https://app.musicontherox.com/artist",
    }),
  };
}

/**
 * Sent the moment a battle is decided, to the artist whose song won.
 *
 * Says only that they won. A battle can be won on the votes at the end of
 * the week or because the other song was taken off MOTR, and the reason is
 * left out on purpose: a win is a win, and explaining a forfeit invites
 * questions about someone else's account.
 */
export function battleWonEmail(params: { title: string; unsubscribeUrl: string }) {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">Congratulations. Your song <strong style="color:#fff">${esc(params.title)}</strong> won its battle on MOTR this week.</p>

      <p style="margin:0 0 14px">The win has been added to your Battle Wins, and you can see where you stand on the Battle Wins board in the Charts tab.</p>

      <p style="margin:0 0 14px">A new week of battles starts every Sunday, with new matchups. If your song is paired this week, you will get a separate email with the link to your battle.</p>

      <p style="margin:0">Well done.</p>
  `;
  return {
    subject: "You won your MOTR battle",
    html:
      shell("You won your battle", body, {
        label: "See the Battle Wins board",
        url: "https://app.musicontherox.com/charts",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/**
 * Introducing the artist page to every artist on MOTR: what is on it, how to
 * get there, what they can do with it. Sign-in is by email link, so there is
 * no password to explain.
 */
export function artistPageIntroEmail(params: { unsubscribeUrl: string }) {
  const li = (t: string) => `<li style="margin:0 0 8px">${t}</li>`;
  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">You now have your own <strong style="color:#fff">artist page</strong> on MOTR. It is private to you, and it puts everything about your music in one place.</p>

      <p style="margin:0 0 8px"><strong style="color:#fff">What is on it</strong></p>
      <ul style="margin:0 0 16px;padding-left:20px">
        ${li("<strong style=\"color:#fff\">This week</strong>: where you are on Top Artists or AI Artists, which of your songs are counting toward the charts, and your battle with a link to share.")}
        ${li("<strong style=\"color:#fff\">Every song</strong>: how many listeners saved it, how many heard all 30 seconds, and how many opened your share link.")}
        ${li("<strong style=\"color:#fff\">Battle Wins</strong>: your all-time total.")}
        ${li("<strong style=\"color:#fff\">Spotlight</strong>: a note whenever a listener puts you in the Spotlight.")}
        ${li("<strong style=\"color:#fff\">Share cards</strong>: a story card, a post card and a ready-made caption for each song.")}
      </ul>

      <p style="margin:0 0 8px"><strong style="color:#fff">What you can do with it</strong></p>
      <ul style="margin:0 0 16px;padding-left:20px">
        ${li("Share your battle link and your songs while they are moving.")}
        ${li("Update a song's genre, or whether its vocals are AI, with <strong style=\"color:#fff\">Edit details</strong>. We check each change before it goes live.")}
      </ul>

      <p style="margin:0 0 8px"><strong style="color:#fff">How to get there</strong></p>
      <p style="margin:0 0 14px">Open the menu in the MOTR app and tap <strong style="color:#fff">Your artist page</strong>, or go to <a href="https://app.musicontherox.com/artist" style="color:#dcb55f">app.musicontherox.com/artist</a>. Enter the email you submitted your music with and we will send you a sign-in link. No password needed.</p>

      <p style="margin:0">See you there.</p>
  `;
  return {
    subject: "Your MOTR artist page: your stats, battle and songs in one place",
    html:
      shell("Your artist page is here", body, {
        label: "Open your artist page",
        url: "https://app.musicontherox.com/artist",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/**
 * The Thanksgiving week Spotlight sale, to artists and to listeners with an
 * address. Artists open with "Hi,", listeners with "Hey,".
 */
export function thanksgivingSaleEmail(params: { listener: boolean; unsubscribeUrl: string }) {
  const body = `
      <p style="margin:0 0 14px">${params.listener ? "Hey," : "Hi,"}</p>

      <p style="margin:0 0 14px">It is Thanksgiving week on MOTR, and through <strong style="color:#fff">Monday, November 30</strong> every Spotlight bundle comes with free ones:</p>

      <p style="margin:0 0 6px"><strong style="color:#fff">10 Spotlights for $18, plus 3 free</strong></p>
      <p style="margin:0 0 14px"><strong style="color:#fff">3 Spotlights for $7, plus 1 free</strong></p>

      <p style="margin:0 0 14px">A Spotlight puts an artist on the Spotlight tab for three days, named, with their photo and links to their music. ${
        params.listener
          ? "Swipe up on a song you love and that artist goes in the Spotlight."
          : "You can Spotlight yourself or any artist you want listeners to find."
      } Spotlights you buy this week keep until you use them.</p>

      <p style="margin:0">Tap <strong style="color:#fff">Get Spotlights</strong> on the Spotlight tab, or the banner at the top of the app.</p>
  `;
  return {
    subject: "Thanksgiving week on MOTR: free bonus Spotlights through November 30",
    html:
      shell("Free bonus Spotlights this week", body, {
        label: "Get Spotlights",
        url: "https://app.musicontherox.com/spotlight",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/**
 * Thanksgiving 2026: the two artist charts, the Spotlight sale, and for
 * artists their song details and share cards. One template, two versions.
 */
export function thanksgivingChangesEmail(params: { listener: boolean; unsubscribeUrl: string }) {
  const L = params.listener;
  const h = (t: string) =>
    `<p style="margin:22px 0 8px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">${t}</p>`;
  const body = `
      <p style="margin:0 0 14px">${L ? "Hey," : "Hi,"}</p>

      <p style="margin:0 0 14px">Happy Thanksgiving from all of us at MOTR. ${
        L
          ? "Thank you for listening, swiping and backing the music you love. You're the reason any of this works."
          : "Thank you for trusting us with your music this year. Every song you've sent in has been heard by someone who didn't know who made it, and that's exactly how it should be."
      }</p>

      ${h("TWO CHARTS, BOTH WITH A WINNER")}
      <p style="margin:0 0 14px">Starting this week, the Charts tab has two artist charts: <strong style="color:#fff">Top Artists</strong>, and <strong style="color:#fff">AI Artists</strong> for songs with AI vocals. Each one is its own top ten.</p>
      <p style="margin:0 0 14px">We've always been upfront about what ${L ? "you're" : "listeners are"} hearing, and Battles already work this way: AI songs face AI songs, and everyone else faces each other. Now the charts match. Every artist is measured against artists making music the same way, which keeps it fair for everyone.</p>
      <p style="margin:0 0 14px">Both charts crown a winner every week, and both winners get a full write-up on Music On The Rox, just like always.${
        L ? "" : " Songs you've marked as AI vocals count toward AI Artists, and every other song counts toward Top Artists."
      }</p>
      ${
        L
          ? ""
          : `${h("CHECK YOUR SONG DETAILS")}
      <p style="margin:0 0 14px">You can now change the details of your songs yourself, including the genre and whether a song has AI vocals. Sign in to your artist page in the app, tap <strong style="color:#fff">Edit details</strong> on any song, and we'll review the change.</p>
      <p style="margin:0 0 14px">If any of your songs include AI vocals, please sign in to your artist page and mark them now. That's what puts each song on the right chart and in the right battles. Songs found to have unmarked AI vocals may be removed from MOTR, to keep things transparent and fair for every artist and listener.</p>`
      }

      ${h("SPOTLIGHT SALE, THROUGH MONDAY")}
      <p style="margin:0 0 10px">Through <strong style="color:#fff">Monday, November 30</strong>, every Spotlight bundle comes with free ones:</p>
      <p style="margin:0 0 6px"><strong style="color:#fff">10 Spotlights for $18, plus 3 free</strong></p>
      <p style="margin:0 0 14px"><strong style="color:#fff">3 Spotlights for $7, plus 1 free</strong></p>
      <p style="margin:0 0 14px">A Spotlight puts an artist on the Spotlight tab for three days, named, with their photo and links to their music. ${
        L
          ? "Swipe up on a song you love and that artist goes in the Spotlight."
          : "You can Spotlight yourself or any artist you want listeners to find."
      }</p>
      ${
        L
          ? ""
          : `${h("YOUR SHARE CARDS")}
      <p style="margin:0 0 14px">Every song you have on MOTR has a share card on your artist page, ready to post. Put it on your posts and stories so your fans can find you and start swiping. Every save counts toward your chart, and a fan who hears the full thirty seconds counts double.</p>`
      }

      <p style="margin:18px 0 0">Happy Thanksgiving, and thank you for being part of MOTR.</p>
  `;
  return {
    subject: "Thanksgiving Changes on MOTR",
    html:
      shell(
        "Happy Thanksgiving from MOTR",
        body,
        L
          ? { label: "See the Charts", url: "https://app.musicontherox.com/charts" }
          : { label: "Open your artist page", url: "https://app.musicontherox.com/artist" }
      ) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/** Black Friday weekend 2026: half price on Spotlight bundles. One template, two versions. */
/** The permanent Spotlight price drop, December 2026. One for artists, one for listeners. */
export function spotlightPriceEmail(params: { listener: boolean; unsubscribeUrl: string }) {
  const L = params.listener;
  const row = (label: string, now: string, was: string) =>
    `<tr><td style="padding:6px 0;color:#fff;font-weight:700">${label}</td><td style="padding:6px 0;text-align:right"><strong style="color:#dcb55f">${now}</strong> <span style="color:#6b6b6b;text-decoration:line-through;font-size:13px">${was}</span></td></tr>`;
  const body = `
      <p style="margin:0 0 14px">${L ? "Hey," : "Hi,"}</p>

      <p style="margin:0 0 14px">We've lowered the price of Spotlights on MOTR, and this is permanent. ${
        L
          ? "We want backing the artists you discover to be simple and good value, so every Spotlight now costs less."
          : "We built MOTR so independent artists get heard, and we want getting your music in front of more listeners to be the best value it can be. So every Spotlight now costs less."
      }</p>

      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-top:1px solid #262625;border-bottom:1px solid #262625">
        ${row("1 Spotlight", "$2", "$3")}
        ${row("3 Spotlights", "$5", "$7")}
        ${row("10 Spotlights", "$12", "$18")}
      </table>

      <p style="margin:0 0 14px">A Spotlight puts an artist on the Spotlight tab for three days, named, with their photo and links to their music, in front of everyone who opens it. ${
        L
          ? "When you find an artist you love, it's the best way to help them get heard."
          : "Any artist on MOTR can be put in the Spotlight, including the one you know best."
      } Spotlights keep until you use them.</p>

      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr>
        <td style="padding-right:14px;vertical-align:middle"><img src="https://app.musicontherox.com/email-spotlight-icon.png" width="48" height="48" alt="Spotlight icon" style="display:block;width:48px;height:48px;border:0"></td>
        <td style="vertical-align:middle;color:#c9c9c9;font-size:15px;line-height:1.5">Look for this icon in the app. It's the <strong style="color:#fff">Spotlight</strong> tab.</td>
      </tr></table>

      <p style="margin:0 0 8px;color:#fff;font-weight:700">Where to get them</p>
      <p style="margin:0 0 6px"><strong style="color:#fff">The Spotlight tab:</strong> tap <strong style="color:#fff">Get Spotlights</strong> at the top.</p>
      <p style="margin:0 0 6px"><strong style="color:#fff">While you swipe:</strong> swipe up on a song you love. If you're out of Spotlights, the offer opens right there.</p>
      <p style="margin:0">${
        L ? "<strong style=\"color:#fff\">Your Saved list:</strong> tap any artist's name" : "<strong style=\"color:#fff\">Saved:</strong> tap any artist's name"
      } and choose <strong style="color:#fff">Put them in the Spotlight</strong>.</p>
  `;
  return {
    subject: "Spotlights now cost less on MOTR",
    html:
      shell(
        "Lower prices on Spotlights, for good",
        body,
        { label: "Get Spotlights", url: "https://app.musicontherox.com/spotlight" },
        { logo: true }
      ) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

export function blackFridaySaleEmail(params: { listener: boolean; unsubscribeUrl: string }) {
  const L = params.listener;
  const body = `
      <p style="margin:0 0 14px">${L ? "Hey," : "Hi,"}</p>

      <p style="margin:0 0 14px">Our Black Friday sale on Spotlights starts now. Through <strong style="color:#fff">Sunday, November 29</strong>, every Spotlight bundle is half price:</p>

      <p style="margin:0 0 6px"><strong style="color:#fff">10 Spotlights for $9</strong> <span style="color:#8b8b8b;text-decoration:line-through">$18</span></p>
      <p style="margin:0 0 14px"><strong style="color:#fff">3 Spotlights for $3.50</strong> <span style="color:#8b8b8b;text-decoration:line-through">$7</span></p>

      <p style="margin:0 0 14px">A Spotlight puts an artist on the Spotlight tab for three days, named, with their photo and links to their music. ${
        L
          ? "Swipe up on a song you love and that artist goes in the Spotlight."
          : "You can Spotlight yourself or any artist you want listeners to find."
      } Spotlights you buy keep until you use them.</p>

      <p style="margin:0 0 14px">You can also support any artist you've saved: open <strong style="color:#fff">Saved</strong>, tap the artist's name, and put them in the Spotlight.</p>

      <p style="margin:0">Tap <strong style="color:#fff">Get Spotlights</strong> on the Spotlight tab, or the banner at the top of the app.</p>
  `;
  return {
    subject: "Black Friday Sale on Spotlights Start Now",
    html:
      shell("Black Friday: half price Spotlights", body, {
        label: "Get Spotlights",
        url: "https://app.musicontherox.com/spotlight",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/**
 * Christmas Week Sale 2026: double Spotlights on every bundle, and Battle
 * Boost, which most artists have not been told about yet. One template, two
 * versions. The artist version explains both in full, so the short Boost and
 * Spotlight footer that sendEmail adds to artist mail is left off here.
 */
export function christmasSaleEmail(params: { listener: boolean; unsubscribeUrl: string }) {
  const L = params.listener;
  const h = (t: string) =>
    `<p style="margin:22px 0 8px;color:#dcb55f;font-size:13px;font-weight:700;letter-spacing:1px">${t}</p>`;
  const w = (t: string) => `<strong style="color:#fff">${t}</strong>`;
  const row = (was: string, now: string, cost: string) =>
    `<tr><td style="padding:6px 0;color:#fff;font-weight:700">${now} <span style="color:#6b6b6b;text-decoration:line-through;font-size:13px;font-weight:400">${was}</span></td><td style="padding:6px 0;text-align:right"><strong style="color:#dcb55f">${cost}</strong></td></tr>`;
  const n = (c: number) => `${c} Spotlight${c === 1 ? "" : "s"}`;
  const body = `
      <p style="margin:0 0 14px">${L ? "Hey," : "Hi,"}</p>

      <p style="margin:0 0 14px">Merry Christmas from all of us at MOTR. Our ${w("Christmas Week Sale")} starts now: through ${w("Saturday, December 26")}, every Spotlight bundle comes with double the Spotlights, for the same price.</p>

      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-top:1px solid #262625;border-bottom:1px solid #262625">
        ${BUNDLES.map((b) => row(n(b.credits), n(b.credits * 2), price(b.cents))).join("")}
      </table>

      <p style="margin:0 0 14px">A Spotlight puts an artist on the Spotlight tab for ${SPOTLIGHT_SPAN}, named, with their photo and links to their music, in front of everyone who opens it. ${
        L
          ? "When you find an artist you love, it's the best way to help them get heard."
          : "You can Spotlight yourself or any artist you want listeners to find."
      } Spotlights keep until you use them, so the extras are yours long after the sale ends.</p>

      <p style="margin:0 0 8px">${w("How to get them")}</p>
      <p style="margin:0 0 6px">${w("The banner:")} tap the sale banner at the top of the app.</p>
      <p style="margin:0 0 6px">${w("The Spotlight tab:")} tap ${w("Get Spotlights")} at the top.</p>
      <p style="margin:0 0 14px">${w("While you swipe:")} swipe up on a song you love${
        L ? "" : ", including your own"
      }. If you're out of Spotlights, the offer opens right there.</p>

      ${
        L
          ? `${h("NEW: BATTLE BOOST")}
      <p style="margin:0 0 14px">Artists can now give one of their songs an extra battle for $5. It's the same blind vote as every other battle: you still won't know whose song is whose until you've picked, so every battle you vote in stays fair. More battles means more new music for you to judge.</p>`
          : `${h("NEW: BATTLE BOOST")}
      <p style="margin:0 0 14px">Every week you get one free battle. A ${w("Battle Boost")} gives one of your songs another one, for $5.</p>
      <p style="margin:0 0 8px">${w("How to get one")}</p>
      <ol style="margin:0 0 14px;padding-left:20px">
        <li style="margin:0 0 8px">Open your artist page: tap Menu, then Your artist page. If it asks for your email, enter the one you submitted your music with and we'll send you a sign-in link.</li>
        <li style="margin:0 0 8px">Find ${w("Battle Boost")} under Battles.</li>
        <li style="margin:0 0 8px">Pick the song you want to boost, tap ${w("Boost for $5")}, and check out.</li>
      </ol>
      <p style="margin:0 0 8px">${w("How it works")}</p>
      <ul style="margin:0 0 14px;padding-left:20px">
        <li style="margin:0 0 8px">Your song is matched with an artist still waiting for a battle that week, in any genre. Songs with AI vocals are only matched with other AI songs.</li>
        <li style="margin:0 0 8px">Boosts are matched Sunday to Wednesday, Central time. Buy one Thursday to Saturday and it's matched the next week, so your battle always gets several days of voting. If nobody is waiting by Wednesday, it rolls over to the next week.</li>
        <li style="margin:0 0 8px">It's a normal blind battle, so a win isn't guaranteed. If you win, it's a real Battle Win on your record.</li>
        <li style="margin:0 0 8px">Battle Boosts are non-refundable. If a boosted song is taken off MOTR, or its AI label turns out to be wrong, the battle is forfeited.</li>
      </ul>
      <p style="margin:0 0 14px">Submitting your music and your weekly battle are still completely free, and always will be.</p>`
      }

      <p style="margin:18px 0 0">Merry Christmas, and thank you for being part of MOTR.</p>
  `;
  return {
    subject: "Christmas Week Sale: Double Spotlights, plus Battle Boost",
    html:
      shell(
        "Christmas Week Sale",
        body,
        L
          ? { label: "Get Spotlights", url: "https://app.musicontherox.com/spotlight" }
          : { label: "Open your artist page", url: "https://app.musicontherox.com/artist" },
        { logo: true }
      ).replace("<!--artist-extras:dark-->", "") +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/** A reminder to a listener holding Spotlights they have not spent yet. */
export function spotlightReminderEmail(params: { credits: number; unsubscribeUrl: string }) {
  const n = params.credits;
  const word = n === 1 ? "Spotlight" : "Spotlights";
  const body = `
      <p style="margin:0 0 14px">Hey,</p>

      <p style="margin:0 0 14px">Just a reminder that you have <strong style="color:#fff">${n} ${word}</strong> waiting to be used on MOTR.</p>

      <p style="margin:0 0 14px">A Spotlight puts an artist on the Spotlight tab for three days, named, with their photo and links to their music. Swipe up on a song you love and that artist goes in the Spotlight. You can also open <strong style="color:#fff">Saved</strong>, tap an artist's name, and Spotlight them from there.</p>

      <p style="margin:0">They keep until you use them, so pick an artist you want more people to hear.</p>
  `;
  return {
    subject: `You have ${n} ${word} left on MOTR`,
    html:
      shell(`You have ${n} ${word} left`, body, {
        label: "Open MOTR",
        url: "https://app.musicontherox.com",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/** Sent when a battle closes level, to both artists. */
export function battleTieEmail(params: { title: string; unsubscribeUrl: string }) {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">Your song <strong style="color:#fff">${esc(params.title)}</strong> finished its battle on MOTR this week in a tie, with neither song ahead when voting closed.</p>

      <p style="margin:0 0 14px">A new week of battles starts every Sunday, with new matchups and a clean slate. If your song is paired this week, you will get a separate email with the link to your battle. Send it to your listeners: one vote can be the difference.</p>

      <p style="margin:0">Good luck next week.</p>
  `;
  return {
    subject: "Your MOTR battle ended in a tie",
    html:
      shell("Your battle ended in a tie", body, {
        label: "Open Battles",
        url: "https://app.musicontherox.com/battles",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/** The same news for an account with several songs in battles, in one email. */
export function battleResultsEmail(params: {
  songs: { title: string; artistName: string; outcome: "won" | "lost" | "tie" }[];
  unsubscribeUrl: string;
}) {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const said = { won: "Won its battle", lost: "Didn't take the win", tie: "Ended in a tie" };
  const list = params.songs
    .map(
      (s) => `
      <p style="margin:0 0 12px;padding:14px 16px;border:1px solid #262625;border-radius:14px">
        <strong style="color:#fff">${esc(s.title)}</strong><br/>
        <span style="color:#8b8b8b">${esc(s.artistName)}</span><br/>
        <span style="color:#dcb55f;font-weight:600">${said[s.outcome]}</span>
      </p>`
    )
    .join("");
  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">Here is how your songs did in their battles on MOTR.</p>

      ${list}

      <p style="margin:0">A new week of battles starts every Sunday, with new matchups. If your songs are paired this week, you will get a separate email with the links to your battles.</p>
  `;
  return {
    subject: "Your MOTR battle results",
    html:
      shell("Your battle results", body, {
        label: "Open Battles",
        url: "https://app.musicontherox.com/battles",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/** Sent the moment a battle is decided, to the artist whose song lost. */
export function battleLostEmail(params: { title: string; unsubscribeUrl: string }) {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">Your song <strong style="color:#fff">${esc(params.title)}</strong> didn't take the win in its battle on MOTR this week. Every vote in a battle came from someone hearing your music with no name attached, judging it on the song alone, and that is exactly the kind of listener MOTR is here to find you.</p>

      <p style="margin:0 0 14px">A new week of battles starts every Sunday, with new matchups and a clean slate. If your song is paired this week, you will get a separate email with the link to your battle. Send it to your listeners: every vote they cast counts.</p>

      <p style="margin:0 0 14px">Battles have no effect on the charts, so your saves this week count exactly the same as before.</p>

      <p style="margin:0">Good luck next week.</p>
  `;
  return {
    subject: "Your MOTR battle result",
    html:
      shell("Your battle result", body, {
        label: "Open Battles",
        url: "https://app.musicontherox.com/battles",
      }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${params.unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/**
 * What was added to MOTR in the week of 8 November 2026: Spotlights and
 * Battles, with the winner announcement trailed at the foot.
 *
 * One email for artists and listeners alike. Each section says what the
 * thing is, how to use it, and gives one link. Opens with "Hi," for
 * everybody.
 */
export function spotlightsAndBattlesEmail(params: { unsubscribeUrl: string }) {
  const { unsubscribeUrl } = params;
  const app = "https://app.musicontherox.com";
  const h = (t: string) =>
    `<p style="margin:22px 0 8px;color:#dcb55f;font-size:13px;letter-spacing:2px;font-weight:700;text-transform:uppercase">${t}</p>`;
  const link = (url: string, label: string) =>
    `<a href="${url}" style="color:#dcb55f;font-weight:600">${label}</a>`;

  const body = `
      <p style="margin:0 0 14px">Hi,</p>

      <p style="margin:0 0 14px">It has been a big week on MOTR. Two new things went live, and both are ready for you to try right now.</p>

      ${h("Spotlights")}

      <p style="margin:0 0 14px">The <strong style="color:#fff">Spotlight</strong> tab puts an artist front and center. Anyone in a Spotlight is shown by name, with their photo, next to links straight to their Spotify and Apple Music pages.</p>

      <p style="margin:0 0 6px"><strong style="color:#fff">How to use one</strong></p>
      <ul style="margin:0 0 14px;padding-left:18px">
        <li style="margin:0 0 6px">Swipe <strong style="color:#fff">up</strong> on a song you love, or tap the gold button between <em>Nope</em> and <em>Like</em>.</li>
        <li style="margin:0 0 6px">Tap an artist's name in <strong style="color:#fff">Saved</strong>, then "Put them in the Spotlight".</li>
      </ul>

      <p style="margin:0 0 6px"><strong style="color:#fff">How to get them</strong></p>
      <p style="margin:0 0 14px">Open the Spotlight tab and tap <strong style="color:#fff">Get Spotlights</strong>. They are $3 for one, $7 for three, or $18 for ten. Each Spotlight runs for three days, and an artist can hold two of the six places at a time. If the places are full, yours waits in line and starts its full three days when one opens. Purchases are non-refundable.</p>

      <p style="margin:0 0 14px">A Spotlight is promotion only. It has no effect on the charts.</p>

      <p style="margin:0 0 14px">${link(`${app}/spotlight`, "See the Spotlight tab")}</p>

      ${h("Battles")}

      <p style="margin:0 0 14px"><strong style="color:#fff">Battles</strong> put two songs from the same genre head to head. You see each song's title and cover, play them as often as you like, and vote for the one you would play again. The artists are revealed after you vote, and the song you picked goes into your Saved list.</p>

      <p style="margin:0 0 6px"><strong style="color:#fff">What to expect</strong></p>
      <ul style="margin:0 0 14px;padding-left:18px">
        <li style="margin:0 0 6px">Everyone votes on the same battles.</li>
        <li style="margin:0 0 6px">New battles open every Sunday and close Saturday at midnight Central.</li>
        <li style="margin:0 0 6px">The song with the bigger share of the vote takes a <strong style="color:#fff">Battle Win</strong>, shown on its own board in the Charts tab.</li>
        <li style="margin:0 0 6px">Every battle has a share button, with a link and an image for a story or a post.</li>
      </ul>

      <p style="margin:0 0 14px">If you are an artist, each of you is in one battle a week, and you will get an email with the link to yours. Battles are free, and like Spotlights they have no effect on the charts or the weekly winner.</p>

      <p style="margin:0 0 14px">${link(`${app}/battles`, "Vote in this week's battles")}</p>

      ${h("A brand new week")}

      <p style="margin:0 0 14px">The charts reset on Sunday, so everything is wide open again. Keep an eye on your inbox: we will be sending an email with last week's winners on Top Artists and AI Artists, along with the article written about each.</p>

      <p style="margin:0">Thanks for being part of this. See you on the app.</p>
  `;

  return {
    subject: "New on MOTR: Spotlights and Battles are live",
    html:
      shell("Spotlights and Battles are live", body, { label: "Open MOTR", url: app }) +
      `<p style="max-width:520px;margin:10px auto 0;color:#6b6b6b;font-size:12px;text-align:center"><a href="${unsubscribeUrl}" style="color:#6b6b6b">Unsubscribe</a></p>`,
  };
}

/**
 * The Battle Boost launch, with how Spotlight works for artists, to every
 * artist. Sent once, 14 December 2026. Opens with a plain "Hi,".
 */
export function battleBoostLaunchEmail(params: { unsubscribeUrl: string }) {
  const h = (t: string) => `<p style="margin:22px 0 10px;color:#dcb55f;font-weight:700;font-size:16px">${t}</p>`;
  const li = (t: string) => `<li style="margin:0 0 8px">${t}</li>`;
  const ul = (items: string[]) => `<ul style="margin:0 0 14px;padding-left:20px">${items.map(li).join("")}</ul>`;
  const ol = (items: string[]) => `<ol style="margin:0 0 14px;padding-left:20px">${items.map(li).join("")}</ol>`;
  const w = (t: string) => `<strong style="color:#fff">${t}</strong>`;
  const body = `
      <p style="margin:0 0 14px">Hi,</p>
      <p style="margin:0 0 14px">We've been working on something for you, and I'm really excited to finally share it. Starting today, there are two ways to get your music in front of more listeners on MOTR: ${w("Battle Boost")}, which is brand new, and ${w("Spotlight")}, which you can now use on your own music.</p>

      ${h("Battle Boost: an extra battle for your song")}
      <p style="margin:0 0 14px">Every week you get one free battle. A Battle Boost gives one of your songs another one.</p>
      <p style="margin:0 0 8px">${w("How to get one")}</p>
      ${ol([
        `Tap Menu, then Your artist page. If you're signed in to MOTR with the email you submitted your music with, it opens right up. If it asks for your email, enter it and we'll send you a one-time sign-in link.`,
        `Find the Battle Boost box under Battles.`,
        `Pick the song you want to boost, tap Boost for $5, and check out.`,
      ])}
      <p style="margin:0 0 8px">${w("How it works")}</p>
      ${ul([
        `Your song is matched with an artist who is still waiting for a battle that week, in any genre. If your song has AI vocals, it's only matched with other AI songs.`,
        `Boosts are matched Sunday to Wednesday, Central time. If you buy one Thursday to Saturday, it's matched the next week, so your battle always gets several days of voting.`,
        `If nobody is waiting by Wednesday, your boost rolls over to the next week.`,
        `It's a normal blind battle. Listeners don't know whose song is whose, so a win isn't guaranteed. But if you win, it's a real Battle Win on your record, earned like any other.`,
        `There's no limit. Boost as many songs, as many times, as you like.`,
        `Battle Boosts are non-refundable. If a boosted song is taken off MOTR, or turns out to have AI vocals but is marked as human (or the other way around), the battle is forfeited and the boost isn't refunded.`,
      ])}

      ${h("Spotlight: put your music where everyone sees it")}
      <p style="margin:0 0 14px">A Spotlight puts you on the Spotlight tab for ${SPOTLIGHT_SPAN}, with your name, your photo and links to your music. Listeners have been using them to back artists they love, and you can use them on yourself too.</p>
      <p style="margin:0 0 8px">${w("How to get one")}</p>
      ${ol([
        `Open the Spotlight tab in the app and buy Spotlights: ${BUNDLES.map((b) => `${b.credits} for ${price(b.cents)}`).join(", ").replace(/, ([^,]*)$/, ", or $1")}.`,
        `Open your song's link from your artist page, then swipe up on your song. That puts you in the Spotlight.`,
      ])}
      <p style="margin:0 0 8px">${w("How it works")}</p>
      ${ul([
        `There are 10 places on the tab. If they're all full, yours waits and starts the moment one opens, so you never lose time you paid for.`,
        `An artist can hold one place at a time. Another Spotlight for you waits and starts when your current one ends.`,
        `A Spotlight is promotion, never a vote. It doesn't count toward the charts, the weekly winners or Battles.`,
        `Spotlights are non-refundable, and unused ones have no cash value.`,
      ])}

      <p style="margin:22px 0 14px">${w("One reminder that applies to every battle:")} please mark your songs honestly as AI or human. A song with the wrong label forfeits any battle it's in.</p>
      <p style="margin:0 0 14px">Submitting your music and your weekly battle are still completely free, and they always will be. These are just extra ways to give a song a push when you want to.</p>
      <p style="margin:0 0 14px">Thank you for being part of MOTR. We can't wait to see what you do with these.</p>
      <p style="margin:0">Jerrett<br/>Music On The Rox</p>
      <p style="margin:22px 0 0;font-size:12px;color:#8b8b8b"><a href="${params.unsubscribeUrl}" style="color:#8b8b8b">Unsubscribe</a></p>`;
  return {
    subject: "New on MOTR: Battle Boost, and how to Spotlight your own music",
    html: shell("Battle Boost is here", body, { label: "Open your artist page", url: `${APP_URL}/artist` }, { logo: true }),
  };
}

/**
 * Battle Boost and Spotlight, at the foot of every email an artist gets.
 *
 * Added at send time rather than written into each template, so a new
 * artist email (a milestone, a one-off announcement) carries it without
 * anyone remembering to. Each layout leaves a marker where it goes; see
 * sendEmail for how an email is known to be going to an artist.
 */
const escHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * To a PR company, label or manager, once every artist they sent is in.
 *
 * The first of only two kinds of email a company gets. It names every artist
 * and song so they can check nothing is missing, and says plainly that from
 * here on there is one email a week, not one per artist.
 */
export function companyWelcomeEmail(params: {
  roster: { name: string; songs: string[] }[];
  pageUrl: string | null;
  unsubscribeUrl: string;
  appUrl?: string;
}) {
  const app = params.appUrl ?? APP_URL;
  const artists = params.roster
    .map(
      (a) =>
        `<li style="margin:0 0 8px"><strong>${escHtml(a.name)}</strong>: ${a.songs.map((t) => escHtml(t)).join(", ")}</li>`
    )
    .join("");
  const body = `
      <p style="margin:0 0 14px">Hi,</p>
      <p style="margin:0 0 14px">Every artist you sent us is now on MOTR, the app where listeners swipe through 30-second clips without seeing who made them. Here is who is on, with their songs:</p>
      <ul style="margin:0 0 20px;padding-left:20px">${artists}</ul>
      ${point(1, "Blind battles", "Each week, songs are paired head to head in their genre and listeners vote without knowing who either artist is.")}
      ${point(2, "Weekly charts", "Top Artists and AI Artists are ranked every week on what listeners save. Each week's winner on both charts gets a full write-up on Music On The Rox.")}
      ${point(3, "One email a week", "Because you look after several artists, we will not email you about each one. Every Sunday you will get one roundup covering all of them: chart places, battle results and new songs. The only other email you will get from us is if a link you send fails to go in.")}
      <p style="margin:0">All of your artists' songs are on your artist page${params.pageUrl ? ". The link below signs you straight in and works for 24 hours" : ""}.</p>
  `;
  return {
    subject: "Your artists are on MOTR",
    html:
      branded("Your artists are on MOTR", body, {
        label: "Open your artist page",
        url: params.pageUrl ?? `${app}/artist`,
      }) +
      `<p style="max-width:560px;margin:10px auto 0;color:#67655f;font-size:12px;text-align:center;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif"><a href="${params.unsubscribeUrl}" style="color:#67655f">Unsubscribe</a></p>`,
  };
}

/**
 * To a PR company, label or manager every Sunday: what happened to each of
 * their artists that week, in one email.
 *
 * Places and results only, never counts. Only artists something happened to
 * are listed, and a week where nothing happened to any of them sends nothing.
 */
export function companyRoundupEmail(params: {
  week: string;
  artists: { name: string; lines: string[] }[];
  unsubscribeUrl: string;
  appUrl?: string;
}) {
  const app = params.appUrl ?? APP_URL;
  const sections = params.artists
    .map(
      (a) => `
      <p style="margin:0 0 6px"><strong>${escHtml(a.name)}</strong></p>
      <ul style="margin:0 0 18px;padding-left:20px">${a.lines.map((l) => `<li style="margin:0 0 6px">${l}</li>`).join("")}</ul>`
    )
    .join("");
  const body = `
      <p style="margin:0 0 14px">Hi,</p>
      <p style="margin:0 0 18px">Here is what happened for your artists on MOTR in the week of ${escHtml(params.week)}.</p>
      ${sections}
      <p style="margin:0">A new week of battles started this morning. Everything about each song is on your artist page.</p>
  `;
  return {
    subject: `Your artists on MOTR, week of ${params.week}`,
    html:
      branded("Your artists this week", body, { label: "Open your artist page", url: `${app}/artist` }) +
      `<p style="max-width:560px;margin:10px auto 0;color:#67655f;font-size:12px;text-align:center;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif"><a href="${params.unsubscribeUrl}" style="color:#67655f">Unsubscribe</a></p>`,
  };
}

/**
 * One-off, 20 Dec 2026: to the PR companies, labels and managers on the
 * company list, before their artists are imported. Never names the site
 * they sent music through (Jerrett). Reintroduces Music On
 * The Rox, says it is free and needs nothing from them, and promises the
 * inbox stays quiet. Replyable, because the way out is to tell us: most of
 * them have no account yet for an unsubscribe link to point at.
 */
export function companyIntroEmail() {
  const body = `
      <p style="margin:0 0 14px">Hi,</p>
      <p style="margin:0 0 14px">This is Jerrett from Music On The Rox. You may remember us: you have sent us music before, and we wrote articles on musicontherox.com for artists you work with. Thank you for that. It has been a joy hearing what you bring us.</p>
      <p style="margin:0 0 20px">We have just expanded the way people discover new music. MOTR is our app, where listeners swipe through 30-second clips of new songs without seeing who made them, so every song is heard on its own merit. It has really taken off, and this week we are bringing the artists you represent onto it, <strong>completely free</strong>.</p>
      ${point(1, "More exposure for your artists", "Their songs go into the MOTR feed, into weekly head-to-head battles in their genre, and onto our weekly charts. The top artist on each chart every week gets a full write-up on Music On The Rox.")}
      ${point(2, "Nothing to do on your end", "We add everything ourselves. There is nothing to sign up for and nothing to fill in.")}
      ${point(3, "Share links, if you want them", "Once your artists are on, you will get a link to your artist page with a share link for every song. Pass them on to your artists if you would like to. It is entirely up to you.")}
      ${point(4, "We will not fill up your inbox", "You will get one welcome email once your artists are added, and then one recap each Sunday covering every artist you look after, starting Sunday, January 3. That is all.")}
      <p style="margin:0 0 14px">If you ever decide you would rather not be on MOTR, just reply to this email and let us know. We will take you off our list and remove your artists' music as well, so nothing is left behind.</p>
      <p style="margin:0 0 14px">We truly appreciate the music you share with us, and we are excited to give your artists a brand new place to be discovered.</p>
      <p style="margin:0 0 14px">Happy holidays from all of us at Music On The Rox!</p>
      <p style="margin:0">Jerrett<br />Music On The Rox</p>
  `;
  return {
    subject: "Music On The Rox: your artists are joining the MOTR app, free",
    html: branded("Your artists are joining MOTR", body, { label: "See the MOTR app", url: APP_URL }),
  };
}

/**
 * To the companies sent a "submission failed" email in error on 20 Dec 2026.
 * Counts as their welcome: it carries the link to their artist page.
 */
export function companyCorrectionEmail(pageUrl: string) {
  const body = `
      <p style="margin:0 0 14px">Hi,</p>
      <p style="margin:0 0 14px">Earlier today you may have received an email from MOTR saying one of your artists' songs couldn't be added. That email was sent to you in error, and there's nothing you need to do.</p>
      <p style="margin:0 0 14px">Your artists are live on MOTR. Your artist page lists all of them: tap a name to see that artist's songs and this week's battles.</p>
      <p style="margin:0 0 14px">Sorry for the confusion, and happy holidays.</p>
      <p style="margin:0">Jerrett<br />Music On The Rox</p>
  `;
  return {
    subject: "Please ignore our earlier email about a song that couldn't be added",
    html: branded("Your artists are on MOTR", body, { label: "See your artists", url: pageUrl }),
  };
}

/** A personal reply from Jerrett to one artist. Send with { replyable: true, artist: false }: no Battle Boost or Spotlight section in a reply to someone's question. */
export function personalReplyEmail(subject: string, heading: string, bodyHtml: string) {
  return { subject, html: branded(heading, bodyHtml, { label: "Open your artist page", url: `${APP_URL}/artist` }) };
}

/** Escaped for use inside a roundup line. */
export const roundupText = escHtml;

function artistExtras(style: "dark" | "light" | "letter") {
  const c =
    style === "dark"
      ? { box: "border:1px solid #262625;background:#0d0d0c", text: "#c9c9c9", strong: "#fff", link: "#dcb55f" }
      : style === "light"
        ? { box: "border:1px solid #e0ddd5;background:#faf9f7", text: "#3a3935", strong: "#16161a", link: "#8a6d3a" }
        : { box: "border-top:1px solid #dddddd", text: "#444444", strong: "#222222", link: "#8a6d3a" };
  const pad = style === "letter" ? "padding:14px 0 0" : "padding:14px 16px;border-radius:12px";
  const from = price(BUNDLES[0].cents);
  return `
<div style="margin-top:24px;${pad};${c.box};color:${c.text};font-size:13px;line-height:1.55">
  <p style="margin:0 0 8px"><strong style="color:${c.strong}">Battle Boost.</strong> Put one of your songs into an extra battle for $5. It's still a blind vote. Non-refundable. <a href="${APP_URL}/artist" style="color:${c.link};font-weight:600">Boost a song</a></p>
  <p style="margin:0"><strong style="color:${c.strong}">Spotlight.</strong> Put your music on the Spotlight tab for ${SPOTLIGHT_SPAN}, named, with your links. From ${from}. Non-refundable. <a href="${APP_URL}/spotlight" style="color:${c.link};font-weight:600">See Spotlight</a></p>
</div>`;
}

export async function sendEmail(
  to: string,
  template: { subject: string; html: string; attachments?: Attachment[] },
  opts: {
    transactional?: boolean;
    scheduledAt?: string;
    /** Let people reply (to EMAIL_REPLY_TO). Everything else is no-reply. */
    replyable?: boolean;
    /**
     * Going to an artist: adds the Battle Boost and Spotlight section. Also
     * assumed for any email carrying an artist unsubscribe link, so the
     * mixed lists (charts) add it for their artists only. Pass
     * false to leave it off, as for sign-in links.
     */
    artist?: boolean;
    /**
     * One of the two emails a PR company, label or manager gets: the welcome
     * and the Sunday roundup. Every other artist email to a company address
     * is held, because the roundup already covers it.
     */
    company?: boolean;
    /**
     * A sign-in link somebody just asked for. Holding it would lock them out,
     * so it goes, and it uses up their day: nothing else follows it.
     */
    signIn?: boolean;
    /** To the person running MOTR, about MOTR: errors and the daily recap. */
    operator?: boolean;
  } = {}
): Promise<SendResult & { suppressed?: true; held?: true }> {
  // Before everything, transactional included: a blocked address gets nothing.
  if (isBlockedEmail(to)) {
    console.log(`[email blocked] ${to} is blocked from MOTR. subject="${template.subject}"`);
    return { ok: false as const, error: "blocked", suppressed: true as const };
  }
  if (!opts.transactional && (await isSuppressed(to))) {
    console.log(`[email suppressed] ${to} has opted out. subject="${template.subject}"`);
    return { ok: false as const, error: "suppressed", suppressed: true as const };
  }
  // An address Resend has already told us is dead is not tried again: it
  // would only be refused and recorded once more.
  if (!opts.transactional && (await isUndeliverable(to))) {
    console.log(`[email skipped] ${to} is known to be undeliverable. subject="${template.subject}"`);
    return { ok: false as const, error: "undeliverable", suppressed: true as const };
  }
  const toArtist = opts.artist ?? template.html.includes("/unsubscribe?artist=");
  // Reported as done, not failed: the event is in the company's roundup, and
  // a caller that saw a failure would try again every hour.
  if (toArtist && !opts.company && (await isCompanyEmail(to))) {
    console.log(`[email held] ${to} is a company; it is in their Sunday roundup. subject="${template.subject}"`);
    return { ok: true as const, held: true as const };
  }
  const html = template.html.replace(/<!--artist-extras:(dark|light|letter)-->/g, (_, style) =>
    toArtist ? artistExtras(style) : ""
  );
  const go = () => send(to, template.subject, html, template.attachments, opts.scheduledAt, opts.replyable === true);
  if (opts.operator) return go();

  // One email per address per day, taken before it is sent.
  const day = opts.scheduledAt ? new Date(opts.scheduledAt) : new Date();
  if (opts.signIn) {
    await claimDay([to], template.subject, day).catch(() => {});
    return go();
  }
  if (!(await claimDay([to], template.subject, day)).size) {
    console.log(`[email later] ${to} already had one today. subject="${template.subject}"`);
    return { ok: false, error: "already had an email today", later: true };
  }
  const result = await go();
  // Kept when nobody can say whether it went: better none than two.
  if (!result.ok && !/fetch|internal|timeout|socket|network/i.test(result.error ?? "")) {
    await releaseDay([to], day).catch(() => {});
  }
  return result;
}

/**
 * What became of one email in a group. "retry" was certainly not sent, and
 * "later" was not either: that address has had its one email today.
 */
export type GroupOutcome = "sent" | "skipped" | "failed" | "retry" | "later";

/** The most Resend takes in one request. */
export const EMAIL_GROUP_MAX = 100;

/**
 * Up to 100 different artist emails in one request.
 *
 * One at a time, with a pause and five lookups each, a scheduled run got
 * through about eleven before its time was up: a battle mailing of 23 Dec
 * 2026 reached 100 of 1,688 songs. The checks are the same ones
 * sendEmail makes, asked once for the whole group.
 */
export async function sendArtistGroup(
  items: { to: string; template: { subject: string; html: string } }[]
): Promise<GroupOutcome[]> {
  if (items.length > EMAIL_GROUP_MAX) throw new Error(`At most ${EMAIL_GROUP_MAX} emails in a group`);
  const out: GroupOutcome[] = items.map(() => "retry");
  if (items.length === 0) return out;
  // Nothing real goes out from the local test database: see send().
  if (!resend || /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) return out;
  const problem = senderProblem();
  if (problem) {
    console.error(`[email refused] ${problem}. group of ${items.length}`);
    return out;
  }

  const low = (v: string | null) => (v ?? "").trim().toLowerCase();
  const email = { in: [...new Set(items.map((i) => i.to.trim()))], mode: "insensitive" as const };
  const lists = await Promise.all([
    prisma.artist.findMany({ where: { email, emailOptOut: true }, select: { email: true } }),
    prisma.fan.findMany({ where: { email, emailOptOut: true }, select: { email: true } }),
    prisma.suppressedEmail.findMany({ where: { email }, select: { email: true } }),
    prisma.emailProblem.findMany({
      where: { email, kind: { in: ["bounced", "complained", "suppressed"] } },
      select: { email: true },
    }),
    // Companies get their Sunday roundup instead.
    prisma.companyEmail.findMany({ where: { email }, select: { email: true } }),
  ]);
  const held = new Set(lists.flat().map((r) => low(r.email)));

  const able: number[] = [];
  items.forEach((item, i) => {
    if (isBlockedEmail(item.to) || held.has(low(item.to))) out[i] = "skipped";
    else able.push(i);
  });
  // One email per address per day. Each address won is used once, so the same
  // one twice in a group still gets a single email.
  const free = able.length ? await claimDay(able.map((i) => items[i].to), items[able[0]].template.subject) : new Set<string>();
  const going = able.filter((i) => {
    if (free.delete(low(items[i].to))) return true;
    out[i] = "later";
    return false;
  });
  if (going.length === 0) return out;

  const payload = going.map((i) => {
    const html = items[i].template.html.replace(/<!--artist-extras:(dark|light|letter)-->/g, (_, style) => artistExtras(style));
    return { from: NO_REPLY_FROM, to: items[i].to, subject: items[i].template.subject, html, text: toPlainText(html) };
  });
  // The same group asked for twice is sent once, so a dropped connection can
  // be tried again without anybody getting two.
  const idempotencyKey = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");

  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000));
    try {
      const { data, error } = await resend.batch.send(payload, { idempotencyKey, batchValidation: "permissive" });
      if (error) {
        console.error(`[email group refused] ${going.length}: ${error.message}`);
        if (/too many requests|rate limit/i.test(error.message)) continue;
        // The SDK reports a lost connection as an error too, and then nobody
        // knows whether it went. Asked again under the same key.
        if (/unable to fetch|internal/i.test(error.message)) {
          for (const i of going) out[i] = "failed";
          continue;
        }
        for (const i of going) out[i] = "retry";
        await releaseDay(going.map((i) => items[i].to));
        return out;
      }
      for (const i of going) out[i] = "sent";
      for (const bad of data?.errors ?? []) {
        const i = going[bad.index];
        if (i === undefined) continue;
        out[i] = "failed";
        await recordEmailProblem({ email: items[i].to, kind: "refused", reason: bad.message, subject: items[i].template.subject });
      }
      return out;
    } catch (e) {
      console.error(`[email group threw] ${going.length}: ${e instanceof Error ? e.message : "unknown error"}`);
      for (const i of going) out[i] = "failed";
    }
  }
  // Asked three times and turned away each time: not sent, so not their one.
  await releaseDay(going.filter((i) => out[i] === "retry").map((i) => items[i].to));
  return out;
}
