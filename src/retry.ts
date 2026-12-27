/**
 * Retry policy for the Commons API.
 *
 * Commons search is often briefly overloaded: it answers HTTP 200 with a
 * `cirrussearch-too-busy-error` envelope, or HTTP 429/503. The same request
 * usually succeeds seconds later, so these — and only these — are retried.
 */

/** A failure worth retrying. `retryAfterMs` is the server's own request, if any. */
export class TransientError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "TransientError";
  }
}

export type Sleep = (ms: number) => Promise<void>;

export const MAX_RETRIES = 3;
const BASE_DELAY_MS = 750;
/** Longest wait worth holding a tool call open for. */
const MAX_DELAY_MS = 10_000;

const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Parse `Retry-After`: delta-seconds or an HTTP date. */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(date - now, 0);
}

/**
 * Run `attempt`, retrying up to MAX_RETRIES times on TransientError with
 * exponential backoff plus jitter. Never retries sooner than the server
 * asked; when it asks for more than MAX_DELAY_MS, gives up instead.
 */
export async function withRetry<T>(
  attempt: () => Promise<T>,
  sleep: Sleep = defaultSleep,
): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof TransientError) || retry >= MAX_RETRIES) throw err;
      const backoff = BASE_DELAY_MS * 2 ** retry + Math.random() * 250;
      const delay = Math.max(backoff, err.retryAfterMs ?? 0);
      if (delay > MAX_DELAY_MS) throw err;
      await sleep(delay);
    }
  }
}
