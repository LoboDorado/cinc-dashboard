// A Cinc Collector's per-org retention settings (GET/PUT /api/v0/retention,
// collector 0.1.6 and later): how many converge runs and compliance reports
// it keeps for each node, for how long, and whether it keeps each run's whole
// chef-client message. The types, limits and wording here are pure and
// client-safe (no "server-only"), like permissions.ts, so the form can use
// them; the API calls are in library.ts.

/**
 * What the collector keeps of each run's whole chef-client message (which
 * holds the node's full attributes, often hundreds of kilobytes): `all` keeps
 * it on every run, `latest` only on each node's newest run, `none` on none.
 */
export const RAW_MESSAGES_MODES = ["all", "latest", "none"] as const;

export type RawMessagesMode = (typeof RAW_MESSAGES_MODES)[number];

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
};

export type ComplianceReportRetention = {
  /** Each node's newest N reports are kept; 0 is no limit. */
  keepPerNode: number;
  /** Reports older than this many days are deleted; 0 is no limit. */
  maxAgeDays: number;
};

/** The settings a PUT replaces, all five at once. */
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
