// What to tell a Platform member when a call to a registered collector fails.
//
// runAction (lib/cinc/action.ts) already turns a CollectorError into a short
// message for a mutation, hiding a 401's or 5xx's text. The admin tabs say
// more: their readers administer the collector, and "key expired at ..." is
// exactly what they need to see. A request that never got an answer (the
// collector is down, or slow) isn't a CollectorError at all, and runAction
// would rethrow it, so it's explained here too.
import { isCollectorError, unansweredMessage } from "@/lib/collector/errors";

/**
 * The collector's own message (any status) with its status, or why there
 * was no answer. Null for anything else -- a failed audit write, a bug --
 * which the caller should let propagate.
 */
export function collectorFailureMessage(e: unknown): string | null {
  if (isCollectorError(e)) {
    const messages = e.messages;
    return messages.length > 0
      ? `${messages.join("; ")} (HTTP ${e.status})`
      : `the collector answered HTTP ${e.status}`;
  }
  return unansweredMessage(e);
}

/**
 * Why a retention call (GET or PUT /api/v0/retention) failed: the collector
 * predates the route (404: it's older than 0.1.6), the dashboard's key lacks
 * retention:admin (403), or any other failure collectorFailureMessage
 * explains. Null for anything else, which the caller should let propagate.
 */
export type RetentionFailure =
  | { kind: "unsupported" }
  | { kind: "key_forbidden"; message: string }
  | { kind: "error"; message: string };

export function retentionFailure(e: unknown): RetentionFailure | null {
  if (isCollectorError(e) && e.status === 404) return { kind: "unsupported" };
  const message = collectorFailureMessage(e);
  if (message === null) return null;
  if (isCollectorError(e) && e.status === 403) return { kind: "key_forbidden", message };
  return { kind: "error", message };
}

/** What a collector without the retention route is told. */
export const RETENTION_UNSUPPORTED =
  "This collector is older than 0.1.6, which added retention settings. Upgrade it to set retention here.";

/**
 * True for a collector older than 0.2.0 refusing a PUT's
 * converge_runs.resources: it decodes the body strictly, so the field is a
 * 400 `invalid JSON body: json: unknown field "resources"`. The form leaves
 * the field out for a collector whose GET lacked it, so this only happens
 * if the collector was downgraded after the page loaded.
 */
export function refusedResourcesField(e: unknown): boolean {
  return isCollectorError(e) && e.status === 400 && e.messages.some((m) => m.includes('unknown field "resources"'));
}

/** What the action says when that happens. */
export const RESOURCES_REFUSED =
  "This collector is older than 0.2.0, so it refused the resources setting. Reload the page to see what it supports.";

/** The collector CLI command that gives the dashboard's key retention:admin (with every other admin permission). */
export function retentionKeyFix(keyName: string): string {
  return `cinc-collector token update -name ${keyName} -preset admin`;
}
