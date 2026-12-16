// A node's chef-client converge runs, as a registered Cinc Collector stores
// them: GET /api/v0/nodes/{name}/runs for the node page's Converge runs tab,
// and GET /api/v0/runs/{run_id} for one run's page. Modeled on compliance.ts
// end to end: the same access check, the same fan-out across every collector
// linked to the node's server, the same org/node check on a run fetched by
// id, and the same result states.
import "server-only";
import { requireObjectAccess } from "../admin/access";
import { getCollectorsForServer } from "../admin/collectors";
import { collectorRequest } from "./client";
import { isCollectorError } from "./errors";
import { toConnection } from "./node-fields";
import { cincPath } from "../cinc/path";
import { partitionScoped, type ScopedOutcome } from "../cinc/aggregate";
import { NODE_RUNS_LIMIT } from "./run-format";
import { toResourcesKept, type ResourcesKeptMode } from "./retention";

export { NODE_RUNS_LIMIT, RUN_STARTED } from "./run-format";

/** One section of Chef's error description: a heading and its text. */
export type ErrorSection = { heading: string; text: string };

/**
 * A run's (or, rarely, a resource's) exception. `description` is Chef's own
 * explanation of it (Chef::Formatters::ErrorDescription#for_json), which is
 * `{}` when no formatter described the error: then `title` is "" and
 * `sections` is empty.
 */
export type ConvergeRunError = {
  class: string;
  message: string;
  backtrace: string[];
  description: { title: string; sections: ErrorSection[] };
};

/** A run as the node page lists it: everything but its resources. */
export type ConvergeRunSummary = {
  runId: string;
  org: string;
  nodeName: string;
  /** "success", "failure", or RUN_STARTED (run-format.ts). Kept as sent, so anything else shows as itself. */
  status: string;
  startTime: string;
  endTime: string | null;
  totalResourceCount: number | null;
  updatedResourceCount: number | null;
  /**
   * Which resources the collector stored for this run (collector 0.2.0 and
   * later): "changed" means only updated and failed ones, while the counts
   * above stay as chef-client sent them. "all" from an older collector.
   */
  resourcesKept: ResourcesKeptMode;
  runList: string[];
  error: ConvergeRunError | null;
};

/** One resource from a run_converge message, in the order chef-client ran it. */
export type ConvergeResource = {
  type: string;
  name: string;
  id: string;
  /** The resource's state before and after the run, as Chef reported it ({} or null when it didn't). */
  before: unknown;
  after: unknown;
  /** Sent as a string of whole milliseconds, or "" for a resource that never ran. */
  durationMs: number | null;
  /** A diff, for resources that keep one (file, template) and changed or failed; else "". */
  delta: string;
  /** Chef allows true, false, :quiet and "quiet", and sends the value unchanged. */
  ignoreFailure: boolean | "quiet";
  /** The action, e.g. "create". */
  result: string;
  /** updated | up-to-date | skipped | failed | unprocessed, kept as sent. */
  status: string;
  cookbookName: string;
  cookbookVersion: string;
  recipeName: string;
  /** Why a skipped resource was skipped, e.g. "not_if { ... }". */
  conditional: string;
  errorMessage: string;
  error: ConvergeRunError | null;
};

export type ConvergeRunDetail = ConvergeRunSummary & { resources: ConvergeResource[] };

// The wire shape of cinc-collector's store.ConvergeRun: untagged Go struct
// fields, so raw PascalCase. RunList, Resources and Error are
// json.RawMessage on the Go side, so they arrive as nested JSON (or null).
// The list endpoint always sends Resources and RawMessage as null; the
// dashboard never reads RawMessage, which can hold the whole node object.
// ResourcesKept is new in collector 0.2.0, which sends it on both endpoints.
export type RawConvergeRun = {
  RunID: string;
  Org: string;
  NodeName: string;
  Status: string;
  StartTime: string;
  EndTime: string | null;
  TotalResourceCount: number | null;
  UpdatedResourceCount: number | null;
  ResourcesKept?: unknown;
  RunList: unknown;
  Resources: unknown;
  Error: unknown;
  RawMessage?: unknown;
};

// Resources and errors carry explicit snake_case json tags
// (internal/automate/messages.go's Resource and RunError), and several are
// omitempty, so every field is read defensively.

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function count(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function sectionText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return JSON.stringify(value, null, 2);
}

/** Chef sends sections as a list of one-key objects, `[{"Heading": "text"}, ...]`. */
function toSections(raw: unknown): ErrorSection[] {
  const out: ErrorSection[] = [];
  const add = (heading: string, value: unknown) => {
    const text = sectionText(value);
    if (heading !== "" || text !== "") out.push({ heading, text });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isRecord(item)) for (const [heading, value] of Object.entries(item)) add(heading, value);
      else add("", item);
    }
  } else if (isRecord(raw)) {
    for (const [heading, value] of Object.entries(raw)) add(heading, value);
  }
  return out;
}

/** A run's or resource's error, or null if there's none (or nothing in it). */
export function toRunError(raw: unknown): ConvergeRunError | null {
  if (!isRecord(raw)) return null;
  const description = isRecord(raw.description) ? raw.description : {};
  const error: ConvergeRunError = {
    class: str(raw.class),
    message: str(raw.message),
    backtrace: Array.isArray(raw.backtrace)
      ? raw.backtrace.filter((line): line is string => typeof line === "string")
      : [],
    description: { title: str(description.title), sections: toSections(description.sections) },
  };
  const empty =
    error.class === "" &&
    error.message === "" &&
    error.backtrace.length === 0 &&
    error.description.title === "" &&
    error.description.sections.length === 0;
  return empty ? null : error;
}

function toRunList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
}

function toDurationMs(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const ms = Number(v);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function toIgnoreFailure(v: unknown): boolean | "quiet" {
  if (v === true) return true;
  if (v === "quiet" || v === ":quiet") return "quiet";
  return false;
}

export function toResource(raw: unknown): ConvergeResource {
  const r = isRecord(raw) ? raw : {};
  return {
    type: str(r.type),
    name: str(r.name),
    id: str(r.id),
    before: r.before ?? null,
    after: r.after ?? null,
    durationMs: toDurationMs(r.duration),
    delta: str(r.delta),
    ignoreFailure: toIgnoreFailure(r.ignore_failure),
    result: str(r.result),
    status: str(r.status),
    cookbookName: str(r.cookbook_name),
    cookbookVersion: str(r.cookbook_version),
    recipeName: str(r.recipe_name),
    conditional: str(r.conditional),
    errorMessage: str(r.error_message),
    error: toRunError(r.error),
  };
}

export function toRunSummary(r: RawConvergeRun): ConvergeRunSummary {
  return {
    runId: r.RunID,
    org: r.Org,
    nodeName: r.NodeName,
    status: r.Status,
    startTime: r.StartTime,
    endTime: r.EndTime ?? null,
    totalResourceCount: count(r.TotalResourceCount),
    updatedResourceCount: count(r.UpdatedResourceCount),
    resourcesKept: toResourcesKept(r.ResourcesKept),
    runList: toRunList(r.RunList),
    error: toRunError(r.Error),
  };
}

export function toRunDetail(r: RawConvergeRun): ConvergeRunDetail {
  return {
    ...toRunSummary(r),
    resources: Array.isArray(r.Resources) ? r.Resources.map(toResource) : [],
  };
}

function startMs(run: ConvergeRunSummary): number {
  const ms = Date.parse(run.startTime);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * The ONLY function that may turn a raw /runs/{id} response into a typed run.
 * The collector already answers 404 for another org's run, but its key's org
 * isn't necessarily the org this page is for, and it never checks the node,
 * so this check is what keeps one node's page from showing another's run. A
 * mismatch returns null, meaning "not this one," not an error.
 */
function parseVerifiedRun(raw: RawConvergeRun, expect: { org: string; nodeName: string }): ConvergeRunDetail | null {
  if (raw.Org !== expect.org || raw.NodeName !== expect.nodeName) return null;
  return toRunDetail(raw);
}

function explainCollectorError(e: unknown): string {
  return isCollectorError(e) ? `collector error (${e.status})` : "collector unreachable";
}

export type NodeRunsResult =
  | { state: "no_collector" }
  | { state: "empty" }
  | { state: "runs"; runs: ConvergeRunSummary[] }
  | { state: "error"; reason: string };

/**
 * One node's newest converge runs, merged across every collector linked to
 * its server and capped at `limit`. Throws AccessDeniedError, as
 * requireObjectAccess does, for the caller (a route handler) to translate;
 * the result only covers "given access, what did the collectors say."
 */
export async function loadNodeRuns(
  accountId: string,
  serverId: string,
  org: string,
  nodeName: string,
  limit = NODE_RUNS_LIMIT,
): Promise<NodeRunsResult> {
  const ctx = await requireObjectAccess(accountId, serverId, org, "nodes", "read");
  const collectors = await getCollectorsForServer(serverId);
  if (collectors.length === 0) return { state: "no_collector" };

  // Reuses partitionScoped across collectors within one scope, as
  // loadNodeCompliance does: serverId/serverName hold the collector's.
  const outcomes: ScopedOutcome<RawConvergeRun[]>[] = await Promise.all(
    collectors.map(async (c): Promise<ScopedOutcome<RawConvergeRun[]>> => {
      try {
        const data = await collectorRequest<RawConvergeRun[]>(
          toConnection(c),
          { accountId: ctx.accountId, onBehalfOf: ctx.onBehalfOf, serverId, org },
          {
            method: "GET",
            path: cincPath`/api/v0/nodes/${nodeName}/runs`,
            query: { limit },
            auditAction: "collector_run.list",
          },
        );
        return { serverId: c.id, serverName: c.name, org, ok: true, data };
      } catch (e) {
        return { serverId: c.id, serverName: c.name, org, ok: false, error: explainCollectorError(e) };
      }
    }),
  );
  const { succeeded, failed } = partitionScoped(outcomes);

  const runs = succeeded
    .flatMap((o) => (Array.isArray(o.data) ? o.data : []))
    .filter((r) => r.Org === org && r.NodeName === nodeName)
    .map(toRunSummary)
    .sort((a, b) => startMs(b) - startMs(a))
    .slice(0, limit);

  if (runs.length > 0) return { state: "runs", runs };
  // Every collector failed (not just empty): an outage isn't "no runs".
  if (succeeded.length === 0 && failed.length > 0) {
    return { state: "error", reason: failed[0].error };
  }
  return { state: "empty" };
}

export type ConvergeRunLookup =
  | { state: "found"; run: ConvergeRunDetail }
  | { state: "not_found" }
  | { state: "no_collector" }
  | { state: "error"; reason: string };

/**
 * One run by id, scoped to the (server, org, node) the caller says it belongs
 * to. Tries each linked collector in turn, stopping at the first match: a 404
 * means "try the next collector," any other failure is an outage.
 */
export async function loadConvergeRunById(
  accountId: string,
  serverId: string,
  org: string,
  nodeName: string,
  runId: string,
): Promise<ConvergeRunLookup> {
  const ctx = await requireObjectAccess(accountId, serverId, org, "nodes", "read");
  const collectors = await getCollectorsForServer(serverId);
  if (collectors.length === 0) return { state: "no_collector" };
  // Built before any request, so a run id from the URL that would change the
  // path's shape throws UnsafePathError to the page (safeGet: "invalid
  // name") instead of reading as an unreachable collector.
  const path = cincPath`/api/v0/runs/${runId}`;

  for (const c of collectors) {
    let raw: RawConvergeRun;
    try {
      raw = await collectorRequest<RawConvergeRun>(
        toConnection(c),
        { accountId: ctx.accountId, onBehalfOf: ctx.onBehalfOf, serverId, org },
        { method: "GET", path, auditAction: "collector_run.get" },
      );
    } catch (e) {
      if (isCollectorError(e) && e.notFound) continue;
      return { state: "error", reason: explainCollectorError(e) };
    }
    const verified = parseVerifiedRun(raw, { org, nodeName });
    if (verified) return { state: "found", run: verified };
  }
  return { state: "not_found" };
}
