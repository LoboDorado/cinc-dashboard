/** Error thrown for any non-2xx response from a registered Collector. */
export class CollectorError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    message?: string,
  ) {
    super(message ?? `collector returned ${status}`);
    this.name = "CollectorError";
  }

  get notFound() {
    return this.status === 404;
  }

  get unauthorized() {
    return this.status === 401;
  }

  /**
   * The collector's own messages: every error it sends is
   * `{"error": ["message", ...]}` (cinc-collector's docs/API.md). Empty for a
   * body of any other shape, e.g. a proxy's HTML error page.
   */
  get messages(): string[] {
    const list = (this.body as { error?: unknown } | null)?.error;
    if (!Array.isArray(list)) return [];
    return list.filter((m): m is string => typeof m === "string" && m !== "");
  }
}

export function isCollectorError(e: unknown): e is CollectorError {
  return e instanceof CollectorError;
}

/**
 * Statuses whose collector message is about the caller's own input (a bad
 * profile tarball, a missing namespace, a name already taken, a key lacking
 * a permission), so it's safe and useful to show. Anything else (401: the
 * dashboard's own key is bad; 5xx) is an operator problem, and its message
 * may describe the collector's internals.
 */
const PASS_THROUGH: Record<number, string> = {
  400: "bad request",
  403: "forbidden",
  404: "not found",
  409: "already exists",
};

/** A user-facing message for `e`: the collector's own for 400/403/404/409, else "collector error". */
export function collectorErrorMessage(e: CollectorError): string {
  const fallback = PASS_THROUGH[e.status];
  if (!fallback) return "collector error";
  const messages = e.messages;
  return messages.length > 0 ? messages.join("; ") : fallback;
}

/**
 * A message for a collector request that got no answer (undici's "fetch
 * failed", or a timeout), else null. Such a failure isn't a CollectorError,
 * so runAction rethrows it; a caller that wants a Server Action to report it
 * rather than throw checks this first.
 */
export function unansweredMessage(e: unknown): string | null {
  if (typeof e !== "object" || e === null) return null;
  const err = e as { name?: unknown; message?: unknown };
  if (err.name === "TimeoutError") return "the collector didn't answer in time";
  if (e instanceof TypeError && err.message === "fetch failed") return "couldn't reach the collector";
  return null;
}
