// A Cinc Collector's per-org retention settings (GET/PUT /api/v0/retention,
// collector 0.1.6 and later): how many converge runs and compliance reports
// it keeps for each node, for how long, whether it keeps each run's whole
// chef-client message, and (collector 0.2.0 and later) which of each run's
// resources it keeps. The types, limits and wording here are pure and
// client-safe (no "server-only"), like permissions.ts, so the form can use
// them; the API calls are in library.ts.

/**
 * What the collector keeps of each run's whole chef-client message (which
 * holds the node's full attributes, often hundreds of kilobytes): `all` keeps
 * it on every run, `latest` only on each node's newest run, `none` on none.
 */
export const RAW_MESSAGES_MODES = ["all", "latest", "none"] as const;

export type RawMessagesMode = (typeof RAW_MESSAGES_MODES)[number];

/**
 * Which of each run's resources the collector keeps (collector 0.2.0 and
 * later): `all` keeps every one chef-client reported, `changed` only those
 * whose status is updated or failed. The run's total and updated counts stay
 * as chef-client sent them either way. Each stored run says which applied
 * to it (its ResourcesKept, read by runs.ts).
 */
export const RESOURCES_KEPT_MODES = ["all", "changed"] as const;

export type ResourcesKeptMode = (typeof RESOURCES_KEPT_MODES)[number];

/** Read a collector's value: anything else, or nothing (a collector older than 0.2.0), is `all`, which drops nothing. */
export function toResourcesKept(v: unknown): ResourcesKeptMode {
  return (RESOURCES_KEPT_MODES as readonly unknown[]).includes(v) ? (v as ResourcesKeptMode) : "all";
}

/** The first collector version with the resources setting. */
export const RESOURCES_KEPT_SINCE = "0.2.0";

/** The collector's bounds on keep_per_node: 0 (no limit) to 10,000. */
export const MAX_KEEP_PER_NODE = 10_000;

/** The collector's bounds on max_age_days: 0 (no limit) to 3,650, ten years. */
export const MAX_AGE_DAYS = 3650;

export type ConvergeRunRetention = {
  /** Each node's newest N runs are kept; 0 is no limit. */
  keepPerNode: number;
  /** Runs older than this many days are deleted; 0 is no limit. */
  maxAgeDays: number;
  rawMessages: RawMessagesMode;
  /**
   * Absent when the collector is older than 0.2.0, which has no such setting
   * and refuses the field in a PUT; absent from a PUT keeps the saved value.
   */
  resources?: ResourcesKeptMode;
};

export type ComplianceReportRetention = {
  /** Each node's newest N reports are kept; 0 is no limit. */
  keepPerNode: number;
  /** Reports older than this many days are deleted; 0 is no limit. */
  maxAgeDays: number;
};

/** The settings a PUT replaces: all five at once, and the resources setting too when it's there. */
export type RetentionSettings = {
  convergeRuns: ConvergeRunRetention;
  complianceReports: ComplianceReportRetention;
};

/** The collector's most recent background pruning pass. */
export type RetentionPrune = {
  at: string;
  convergeRunsDeleted: number;
  complianceReportsDeleted: number;
  rawMessagesCleared: number;
  /** Converge runs trimmed to their changed and failed resources; null from a collector older than 0.2.0. */
  resourcesTrimmed: number | null;
  /** Why the pass failed, or "". */
  error: string;
};

/** The org's settings, as GET and PUT both return them. */
export type CollectorRetention = RetentionSettings & {
  org: string;
  /** Null until someone first saves settings: until then they're the collector's defaults. */
  updatedAt: string | null;
  updatedBy: string;
  lastPrune: RetentionPrune | null;
};

export const RAW_MESSAGES_LABELS: Record<RawMessagesMode, string> = {
  all: "Keep for every run",
  latest: "Keep for each node's newest run only",
  none: "Don't keep",
};

export const RAW_MESSAGES_DESCRIPTIONS: Record<RawMessagesMode, string> = {
  all: "Every run keeps the whole message chef-client sent, which holds the node's full attributes. This takes the most space.",
  latest:
    "Only each node's newest run keeps the whole message. Older runs keep their status, resources and error, but not the message.",
  none: "No run keeps the whole message. Runs still keep their status, resources and error.",
};

export const RESOURCES_KEPT_LABELS: Record<ResourcesKeptMode, string> = {
  all: "All resources",
  changed: "Only changed and failed resources",
};

export const RESOURCES_KEPT_DESCRIPTIONS: Record<ResourcesKeptMode, string> = {
  all: "Every run keeps every resource chef-client reported, including those that were up to date, skipped or never ran.",
  changed:
    "Each run keeps only the resources that were updated or failed. Up-to-date, skipped and unprocessed resources are dropped, but the run's total and updated counts stay as chef-client reported them. Runs already stored are trimmed at the next pass, and switching back to all resources doesn't restore what was dropped.",
};

/**
 * The whole message still lists every resource, so trimming them saves
 * little while every run keeps it.
 */
export const RESOURCES_KEPT_RAW_NOTE =
  "Each run's whole chef-client message lists every resource too, so this saves real space only when whole messages are kept for each node's newest run only, or not at all.";

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/**
 * What a pruning pass did, in one sentence, for the Retention tab.
 * resourcesTrimmed is null from a collector older than 0.2.0, which doesn't
 * trim resources, so the sentence leaves it out rather than say 0.
 */
export function pruneSummary(prune: RetentionPrune): string {
  const deleted =
    `deleted ${plural(prune.convergeRunsDeleted, "converge run", "converge runs")} and ` +
    plural(prune.complianceReportsDeleted, "compliance report", "compliance reports");
  const cleared = `cleared ${plural(prune.rawMessagesCleared, "raw message", "raw messages")}`;
  if (prune.resourcesTrimmed === null) return `${deleted}, and ${cleared}`;
  const its = prune.resourcesTrimmed === 1 ? "its" : "their";
  const trimmed = `trimmed ${plural(prune.resourcesTrimmed, "run", "runs")} to ${its} changed and failed resources`;
  return `${deleted}, ${cleared}, and ${trimmed}`;
}
