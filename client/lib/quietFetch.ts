/**
 * Fetching for listener pages, which never show a failure message.
 *
 * A short hosting blip used to put "Couldn't load" on screen. Instead the
 * page keeps its loading state and these keep trying in the background.
 */

export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One fetch, tried once more after 1.5s on a server error (5xx) or a
 * dropped connection. Anything under 500 is a real answer and returned.
 */
export async function fetchRetry(url: string, init?: RequestInit): Promise<Response> {
  try {
    const res = await fetch(url, init);
    if (res.status < 500) return res;
  } catch {
    // Dropped connection. Tried again below.
  }
  await pause(1500);
  return fetch(url, init);
}

/**
 * Keeps trying until the server gives a usable answer: 2xx, or a status in
 * `accept`. The gap grows 3s, 6s, 9s... up to 15s. Returns null once
 * `cancelled()` is true (the page was left or a newer request started).
 *
 * A 401 means the listener was signed out since the page opened, which no
 * retry can fix, so the page is reloaded to bring back the sign-in screen.
 */
export async function fetchUntil(
  url: string,
  init: RequestInit | undefined,
  opts: { cancelled: () => boolean; accept?: number[] }
): Promise<Response | null> {
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0) await pause(Math.min(3000 * attempt, 15000));
    if (opts.cancelled()) return null;
    try {
      const res = await fetchRetry(url, init);
      if (opts.cancelled()) return null;
      if (res.status === 401) {
        window.location.reload();
        return null;
      }
      if (res.ok || opts.accept?.includes(res.status)) return res;
    } catch {
      // Dropped twice in a row. The loop tries again.
    }
  }
}
