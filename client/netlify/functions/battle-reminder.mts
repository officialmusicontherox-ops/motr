import type { Config } from "@netlify/functions";

/**
 * Wednesday battle reminder. A thin caller: the rules live in the app.
 *
 * Every hour on Wednesday from 9 am to 5 pm Central, so a big week that does
 * not fit in one run is finished by the next. Minute 7 is shared with the
 * hourly artist-share job, so these runs wake the database no extra times.
 */
const run = async () => {
  const base = process.env.APP_URL ?? "https://app.musicontherox.com";
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.log("CRON_SECRET is not set; nothing to do.");
    return;
  }
  const res = await fetch(`${base}/api/cron/battle-reminder`, {
    method: "POST",
    headers: { "x-cron-secret": secret },
  });
  console.log(`battle reminder: ${res.status} ${await res.text()}`);
};

export default run;

// 15:07 to 23:07 UTC on Wednesday: 9 am to 5 pm Central in winter, 10 am to 6 pm in summer.
export const config: Config = { schedule: "7 15-23 * * 3" };
