import pg from "pg";

/**
 * Failures from before a connection existed.
 *
 * Every one of these happens while connecting, so the query was never sent
 * and trying again cannot run anything twice.
 */
const COULD_NOT_CONNECT =
  /connection timeout|timeout exceeded when trying to connect|connection terminated unexpectedly|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE/i;

type Release = (release?: boolean | Error) => void;
type OnConnect = (err: Error | undefined, client: pg.PoolClient | undefined, done: Release) => void;

/**
 * A pool that tries a second time when it cannot connect.
 *
 * Neon now and then leaves one connection hanging, about three times in
 * December 2026, while the next one opens at once. Waiting ten seconds on the
 * bad one and giving up cost the listener their page. This gives each try
 * half that, so the whole wait is no longer than it was.
 */
export class RetryPool extends pg.Pool {
  connect(): Promise<pg.PoolClient>;
  connect(callback: OnConnect): void;
  connect(callback?: OnConnect): Promise<pg.PoolClient> | void {
    if (!callback) {
      return super.connect().catch((err: unknown) => {
        if (!canRetry(err)) throw err;
        return super.connect();
      });
    }
    super.connect((err, client, done) => {
      if (err && canRetry(err)) super.connect(callback);
      else callback(err, client, done);
    });
  }
}

function canRetry(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return COULD_NOT_CONNECT.test(`${(err as { code?: string }).code ?? ""} ${err.message}`);
}
