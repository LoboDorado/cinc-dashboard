// Labels, ordering and counts for converge runs and their resources, shared
// by the node page's Converge runs tab and the run page. Pure and client-safe
// (no "server-only"), like permissions.ts.
import type { ConvergeResource } from "./runs";

/**
 * The status the collector stores for a run it has only a run_start message
 * for: chef-client said the run began, but its run_converge message (the
 * run's end, with "success" or "failure") never arrived. The run may still be
 * going, or it may have died, or the collector may have refused its end.
 */
export const RUN_STARTED = "started";

/** How many runs the node page lists, newest first: the collector's own default (it allows up to 200). */
export const NODE_RUNS_LIMIT = 50;

/** A run's status as a person reads it. */
export function runStatusLabel(status: string): string {
  if (status === "success") return "Success";
  if (status === "failure") return "Failed";
  if (status === RUN_STARTED) return "No end reported";
  return status || "Unknown";
}

/** Every resource status chef-client sends, in the order the run page lists them. */
export const RESOURCE_STATUSES = ["failed", "updated", "up-to-date", "skipped", "unprocessed"] as const;

const RESOURCE_STATUS_LABELS: Record<(typeof RESOURCE_STATUSES)[number], string> = {
  failed: "Failed",
  updated: "Updated",
  "up-to-date": "Up to date",
  skipped: "Skipped",
  unprocessed: "Unprocessed",
};

/** A resource's status as a person reads it; one chef-client doesn't send today shows as itself. */
export function resourceStatusLabel(status: string): string {
  return (RESOURCE_STATUS_LABELS as Record<string, string>)[status] ?? (status || "Unknown");
}

/** How many resources have each status: the known ones in RESOURCE_STATUSES order, then any others as first seen. */
export function countByStatus(resources: readonly Pick<ConvergeResource, "status">[]): { status: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of resources) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const known: string[] = RESOURCE_STATUSES.filter((s) => counts.has(s));
  const others = [...counts.keys()].filter((s) => !known.includes(s));
  return [...known, ...others].map((status) => ({ status, count: counts.get(status)! }));
}

/**
 * The run page's note for a run stored with only its changed and failed
 * resources: how many it kept (the stored list) of how many chef-client
 * reported (the run's total, when it sent one).
 */
export function keptResourcesNote(kept: number, total: number | null): string {
  const lead = "Only changed and failed resources were kept for this run";
  return total === null ? `${lead}: ${kept.toLocaleString()}.` : `${lead}: ${kept.toLocaleString()} of ${total.toLocaleString()}.`;
}

/** Chef's own way of naming a resource: `type[name]`. */
export function resourceLabel(r: Pick<ConvergeResource, "type" | "name">): string {
  return `${r.type}[${r.name}]`;
}

/** `cookbook::recipe`, just the cookbook if there's no recipe, or "" if neither was sent. */
export function recipeLabel(r: Pick<ConvergeResource, "cookbookName" | "recipeName">): string {
  if (!r.cookbookName) return r.recipeName;
  return r.recipeName ? `${r.cookbookName}::${r.recipeName}` : r.cookbookName;
}

/** An error message's first non-blank line, cut to `max` characters with an ellipsis. */
export function summarizeMessage(message: string, max = 140): string {
  const line = message
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l !== "");
  if (!line) return "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** True for a value worth showing as JSON: not null, and not an empty object or list. */
export function hasState(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}
