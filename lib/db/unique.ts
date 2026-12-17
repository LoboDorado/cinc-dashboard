import "server-only";

/**
 * A name a UNIQUE constraint already holds. runAction (lib/cinc/action.ts)
 * reports it with its message instead of rethrowing, which would crash the
 * page with a generic error.
 */
export class NameTakenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NameTakenError";
  }
}

/**
 * Rethrows `e` as NameTakenError(message) if it's Postgres's unique_violation
 * (23505) on `constraint`, and unchanged otherwise. Matching the constraint,
 * not just the code, keeps another table's violation from being reported as
 * a taken name.
 */
export function rethrowNameTaken(e: unknown, constraint: string, message: string): never {
  const pg = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; constraint?: unknown };
  if (pg.code === "23505" && pg.constraint === constraint) throw new NameTakenError(message);
  throw e;
}
