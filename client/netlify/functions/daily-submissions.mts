import type { Config } from "@netlify/functions";

/**
 * Once a day, the morning email listing yesterday's submissions. A thin
 * caller: the rules live in the app.
 */
const run = async () => {
  const base = process.env.APP_URL ?? "https://app.musicontherox.com";
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.log("CRON_SECRET is not set; nothing to do.");
    return;
  }
  const res = await fetch(`${base}/api/cron/daily-submissions`, {
    method: "POST",
    headers: { "x-cron-secret": secret },
  });
  console.log(`daily submissions: ${res.status} ${await res.text()}`);
};

export default run;

// 14:07 UTC: 8:07 am Central in winter, 9:07 am in summer. Minute 7 is the
// one the hourly artist-share job already uses, so this wakes the database
// in a run that was happening anyway: no extra wake-ups.
export const config: Config = { schedule: "7 14 * * *" };
