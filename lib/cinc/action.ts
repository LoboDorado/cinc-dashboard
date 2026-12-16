import "server-only";
import { revalidatePath } from "next/cache";
import { AccessDeniedError } from "../admin/access";
import { AccountConflictError, InvalidDnError } from "../admin/account-errors";
import { DelegationDeniedError } from "../admin/grants";
import { ProfilePublisherGrantError } from "../admin/profile-publishers";
import { collectorErrorMessage, isCollectorError } from "../collector/errors";
import { isCincError } from "./errors";
import { isUnsafePathError } from "./path";
import { NameTakenError } from "../db/unique";

export type ActionResult = { ok: true } | { error: string };

/**
 * Run a cinc mutation and translate server errors into a UI-friendly result.
 * 403 (the server's ACL gate) becomes "forbidden" so the UI can explain it
 * rather than crashing. A Cinc Collector's 400/403/404/409 carry their own
 * message through (a bad tarball, a missing namespace, a taken name); any
 * other collector failure is just "collector error" (lib/collector/errors.ts).
 *
 * On success, `revalidate` invalidates that route subtree (as a layout, so both
 * the list and its detail pages refresh) — without it a deleted object lingers
 * in a cached list and `router.refresh()` alone races the navigation. Takes an
 * array since the aggregated list and a per-scope detail page now live in
 * different route subtrees and both need invalidating.
 */
export async function runAction(
  fn: () => Promise<unknown>,
  opts: { revalidate?: string | string[] } = {},
): Promise<ActionResult> {
  try {
    await fn();
    for (const p of [opts.revalidate ?? []].flat()) revalidatePath(p, "layout");
    return { ok: true };
  } catch (e) {
    // A role-grant denial (lib/admin/access.ts) or a delegation-cap denial
    // (lib/admin/grants.ts) both read to the user exactly like the server's
    // own 403 — all three just mean "no permission."
    if (e instanceof AccessDeniedError || e instanceof DelegationDeniedError) {
      return { error: "forbidden" };
    }
    if (isCincError(e)) {
      if (e.forbidden) return { error: "forbidden" };
      if (e.notFound) return { error: "not found" };
      if (e.conflict) return { error: "already exists" };
      return { error: `server error (${e.status})` };
    }
    if (isCollectorError(e)) return { error: collectorErrorMessage(e) };
    // An invalid namespace, or an account or collector that doesn't exist.
    if (e instanceof ProfilePublisherGrantError) return { error: e.message };
    // A registered server's or collector's name that's already in use.
    if (e instanceof NameTakenError) return { error: e.message };
    // An account name or DN that's already in use, or a group DN that isn't one.
    if (e instanceof AccountConflictError || e instanceof InvalidDnError) return { error: e.message };
    // A name that can't be addressed safely (see path.ts) is user input, not a
    // crash: report it like any other rejected mutation.
    if (isUnsafePathError(e)) return { error: "invalid name" };
    throw e;
  }
}

export function parseJsonObject(
  json: string,
): { ok: true; value: Record<string, unknown> } | { ok: false } {
  try {
    const value = JSON.parse(json);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return { ok: true, value };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}
