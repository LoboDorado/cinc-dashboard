// Typed wrappers for a registered Cinc Collector's profile library and key
// admin API (cinc-collector's docs/API.md): whoami, API keys, namespaces,
// profile versions, tarball upload and download, and the org's retention
// settings.
//
// These make the call and nothing more. The caller decides who may: the
// dashboard's key for the collector is an admin key, so viewing needs
// requirePlatformMember, changing keys, namespaces and retention
// requirePlatformAdmin, and publishing or deleting a profile requireProfilePublisher
// (lib/admin/profile-publishers.ts). Every call is audited by
// collectorRequest, and tells the collector who it's for (X-Cinc-Acting-User).
// Errors are CollectorErrors, which runAction (lib/cinc/action.ts) maps to
// the collector's own message for 400/403/404/409.
import "server-only";
import { getDecryptedCollector } from "../admin/collectors";
import { cincPath } from "../cinc/path";
import { collectorRequest, collectorRequestRaw, type CollectorAuditContext, type CollectorConnection } from "./client";
import { COLLECTOR_TIMEOUT_MS, toConnection } from "./node-fields";
import type { CollectorGrant, CollectorKeyPreset } from "./permissions";
import {
  RAW_MESSAGES_MODES,
  toResourcesKept,
  type CollectorRetention,
  type ConvergeRunRetention,
  type RawMessagesMode,
  type RetentionPrune,
  type RetentionSettings,
} from "./retention";

export type { CollectorGrant, CollectorKeyPreset, CollectorPermission } from "./permissions";

/** The connection for collector `collectorId`, its token decrypted, or null if there's no such collector. */
export async function getCollectorConnection(collectorId: string): Promise<CollectorConnection | null> {
  const collector = await getDecryptedCollector(collectorId);
  return collector ? toConnection(collector) : null;
}

/** A JSON call, attributed to the signed-in person, and abandoned after COLLECTOR_TIMEOUT_MS. */
function jsonCall<T>(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  opts: Omit<Parameters<typeof collectorRequest>[2], "actingUser" | "signal">,
): Promise<T> {
  return collectorRequest<T>(conn, audit, {
    ...opts,
    actingUser: audit.onBehalfOf,
    signal: AbortSignal.timeout(COLLECTOR_TIMEOUT_MS),
  });
}

// --- whoami and keys -------------------------------------------------------

/** The dashboard's own key, as GET /api/v0/whoami describes it. */
export type CollectorWhoami = {
  id: string;
  name: string;
  org: string;
  permissions: CollectorGrant[];
  /** ISO 8601, or null if the key never expires. */
  expiresAt: string | null;
};

type RawWhoami = { ID: string; Name: string; Org: string; Permissions: CollectorGrant[] | null; ExpiresAt: string | null };

export async function getCollectorWhoami(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
): Promise<CollectorWhoami> {
  const raw = await jsonCall<RawWhoami>(conn, audit, {
    method: "GET",
    path: cincPath`/api/v0/whoami`,
    auditAction: "collector_key.whoami",
  });
  return {
    id: raw.ID,
    name: raw.Name,
    org: raw.Org,
    permissions: raw.Permissions ?? [],
    expiresAt: raw.ExpiresAt ?? null,
  };
}

export type CollectorKeyStatus = "active" | "expired" | "revoked";

/** An API key in the collector's org, never with its value. */
export type CollectorKey = {
  id: string;
  name: string;
  org: string;
  permissions: CollectorGrant[];
  description: string;
  /** Who made it, as the collector records it: "key <name>[ for <person>]". */
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** Worked out when the key was fetched. */
  status: CollectorKeyStatus;
};

/** A key just created: its record, plus its value, which the collector shows this once and never again. */
export type CreatedCollectorKey = CollectorKey & { secret: string };

/**
 * POST /api/v0/keys's input: a preset (with `namespaces` for `publisher`),
 * or an explicit permission list, not both. Names are 1 to 100 letters,
 * digits, "_", ".", "@" or "-"; the collector checks it and every namespace.
 */
export type CreateCollectorKeyInput = {
  name: string;
  description?: string;
  /** ISO 8601, in the future; omitted or null for a key that never expires. See expiryAfterDays. */
  expiresAt?: string | null;
} & (
  | { preset: CollectorKeyPreset; namespaces?: string[]; permissions?: never }
  | { permissions: CollectorGrant[]; preset?: never; namespaces?: never }
);

type RawKey = {
  ID: string;
  Name: string;
  Org: string;
  Permissions: CollectorGrant[] | null;
  Description: string;
  CreatedBy: string;
  CreatedAt: string;
  ExpiresAt: string | null;
  LastUsedAt: string | null;
  RevokedAt: string | null;
};

function keyStatus(k: RawKey, now: number): CollectorKeyStatus {
  if (k.RevokedAt) return "revoked";
  if (k.ExpiresAt && Date.parse(k.ExpiresAt) <= now) return "expired";
  return "active";
}

function toKey(k: RawKey, now = Date.now()): CollectorKey {
  return {
    id: k.ID,
    name: k.Name,
    org: k.Org,
    permissions: k.Permissions ?? [],
    description: k.Description ?? "",
    createdBy: k.CreatedBy ?? "",
    createdAt: k.CreatedAt,
    expiresAt: k.ExpiresAt ?? null,
    lastUsedAt: k.LastUsedAt ?? null,
    revokedAt: k.RevokedAt ?? null,
    status: keyStatus(k, now),
  };
}

/** Every key in the org, revoked and expired ones included. Needs keys:admin. */
export async function listCollectorKeys(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
): Promise<CollectorKey[]> {
  const raw = await jsonCall<RawKey[]>(conn, audit, {
    method: "GET",
    path: cincPath`/api/v0/keys`,
    auditAction: "collector_key.list",
  });
  const now = Date.now();
  return raw.map((k) => toKey(k, now));
}

/** Creates a key in the org. Needs keys:admin. 400 for bad input; 409 if the name is taken. */
export async function createCollectorKey(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  input: CreateCollectorKeyInput,
): Promise<CreatedCollectorKey> {
  // Field by field: a Server Action's argument is untyped at runtime, and the
  // collector refuses unknown fields anyway.
  const body: Record<string, unknown> = { name: input.name };
  if (input.description) body.description = input.description;
  if (input.preset !== undefined) body.preset = input.preset;
  if (input.namespaces !== undefined) body.namespaces = input.namespaces;
  if (input.permissions !== undefined) body.permissions = input.permissions;
  if (input.expiresAt) body.expires_at = input.expiresAt;

  const raw = await jsonCall<RawKey & { Key: string }>(conn, audit, {
    method: "POST",
    path: cincPath`/api/v0/keys`,
    body: { json: body },
    auditAction: "collector_key.create",
    auditDetail: input.name,
  });
  return { ...toKey(raw), secret: raw.Key };
}

/** Revokes a key by id. Needs keys:admin. 404 if the org has no such key. */
export async function revokeCollectorKey(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  keyId: string,
): Promise<void> {
  await jsonCall(conn, audit, {
    method: "DELETE",
    path: cincPath`/api/v0/keys/${keyId}`,
    auditAction: "collector_key.revoke",
  });
}

// --- namespaces -------------------------------------------------------------

export type CollectorNamespace = {
  id: string;
  org: string;
  name: string;
  description: string;
  createdBy: string;
  createdAt: string;
};

type RawNamespace = { ID: string; Org: string; Name: string; Description: string; CreatedBy: string; CreatedAt: string };

function toNamespace(n: RawNamespace): CollectorNamespace {
  return {
    id: n.ID,
    org: n.Org,
    name: n.Name,
    description: n.Description ?? "",
    createdBy: n.CreatedBy ?? "",
    createdAt: n.CreatedAt,
  };
}

/** The org's namespaces. Needs profiles:read. */
export async function listCollectorNamespaces(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
): Promise<CollectorNamespace[]> {
  const raw = await jsonCall<RawNamespace[]>(conn, audit, {
    method: "GET",
    path: cincPath`/api/v0/namespaces`,
    auditAction: "collector_namespace.list",
  });
  return raw.map(toNamespace);
}

/**
 * Creates a namespace. Needs namespaces:admin. 400 for a bad name (see
 * isValidNamespaceName) or a description over 500 characters; 409 if it exists.
 */
export async function createCollectorNamespace(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  input: { name: string; description?: string },
): Promise<CollectorNamespace> {
  const raw = await jsonCall<RawNamespace>(conn, audit, {
    method: "POST",
    path: cincPath`/api/v0/namespaces`,
    body: { json: { name: input.name, description: input.description ?? "" } },
    auditAction: "collector_namespace.create",
    auditDetail: input.name,
  });
  return toNamespace(raw);
}

/** Deletes an empty namespace. Needs namespaces:admin. 404 if missing; 409 while it holds any profile version. */
export async function deleteCollectorNamespace(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  name: string,
): Promise<void> {
  await jsonCall(conn, audit, {
    method: "DELETE",
    path: cincPath`/api/v0/namespaces/${name}`,
    auditAction: "collector_namespace.delete",
  });
}

// --- profiles ---------------------------------------------------------------

/** One published version of `<namespace>/<name>`. */
export type CollectorProfileVersion = {
  id: string;
  org: string;
  namespace: string;
  name: string;
  version: string;
  title: string;
  summary: string;
  maintainer: string;
  sha256: string;
  sizeBytes: number;
  /** The profile's whole inspec.yml, as JSON. */
  metadata: Record<string, unknown>;
  /** The id of the key that uploaded it. */
  uploadedBy: string;
  /** The person that key uploaded for, if its caller said (the dashboard always does). */
  uploadedByUser: string;
  uploadedAt: string;
};

type RawProfileVersion = {
  ID: string;
  Org: string;
  Namespace: string;
  Name: string;
  Version: string;
  Title: string;
  Summary: string;
  Maintainer: string;
  SHA256: string;
  SizeBytes: number;
  Metadata: Record<string, unknown> | null;
  UploadedBy: string;
  UploadedByUser: string;
  UploadedAt: string;
};

function toProfileVersion(p: RawProfileVersion): CollectorProfileVersion {
  return {
    id: p.ID,
    org: p.Org,
    namespace: p.Namespace,
    name: p.Name,
    version: p.Version,
    title: p.Title ?? "",
    summary: p.Summary ?? "",
    maintainer: p.Maintainer ?? "",
    sha256: p.SHA256,
    sizeBytes: p.SizeBytes,
    metadata: p.Metadata ?? {},
    uploadedBy: p.UploadedBy ?? "",
    uploadedByUser: p.UploadedByUser ?? "",
    uploadedAt: p.UploadedAt,
  };
}

/** The org's profile versions, newest upload first, optionally one namespace's or one profile's. Needs profiles:read. */
export async function listCollectorProfiles(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  filter: { namespace?: string; name?: string } = {},
): Promise<CollectorProfileVersion[]> {
  const query: Record<string, string> = {};
  if (filter.namespace) query.namespace = filter.namespace;
  if (filter.name) query.name = filter.name;
  const raw = await jsonCall<RawProfileVersion[]>(conn, audit, {
    method: "GET",
    path: cincPath`/api/v0/profiles`,
    query: Object.keys(query).length > 0 ? query : undefined,
    auditAction: "profile.list",
  });
  return raw.map(toProfileVersion);
}

/** Deletes one version and its tarball. Needs profiles:delete on the namespace. 404 if there's no such version. */
export async function deleteCollectorProfile(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  target: { namespace: string; name: string; version: string },
): Promise<void> {
  await jsonCall(conn, audit, {
    method: "DELETE",
    path: cincPath`/api/v0/profiles/${target.namespace}/${target.name}/${target.version}`,
    auditAction: "profile.delete",
  });
}

/** A profile tarball, ready to stream on to the browser. */
export type CollectorProfileDownload = {
  body: ReadableStream<Uint8Array>;
  /** The version served: the one asked for, or for "latest" the collector's X-Profile-Version. */
  version: string | null;
  /** `<name>-<version>.tar.gz`, for Content-Disposition. */
  filename: string;
  contentType: string;
};

/**
 * Streams one version's tarball, or the highest version's if `version` is
 * omitted. Needs profiles:read. 404 for no such profile or version.
 *
 * No timeout of its own, since one would cut off a slow download partway:
 * pass the route handler's `request.signal` so a browser that goes away
 * stops the transfer.
 */
export async function downloadCollectorProfile(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  target: { namespace: string; name: string; version?: string },
  opts: { signal?: AbortSignal } = {},
): Promise<CollectorProfileDownload> {
  const path = target.version
    ? cincPath`/api/v0/profiles/${target.namespace}/${target.name}/${target.version}/tar`
    : cincPath`/api/v0/profiles/${target.namespace}/${target.name}/tar`;
  const res = await collectorRequestRaw(conn, audit, {
    method: "GET",
    path,
    auditAction: "profile.download",
    actingUser: audit.onBehalfOf,
    signal: opts.signal,
  });
  const version = res.headers.get("x-profile-version") ?? target.version ?? null;
  return {
    body: res.body,
    version,
    filename: version ? `${target.name}-${version}.tar.gz` : `${target.name}.tar.gz`,
    contentType: res.headers.get("content-type") ?? "application/gzip",
  };
}

/**
 * Publishes a profile version into `namespace`, streaming `tarball` (a
 * .tar.gz, as `inspec archive` writes it) to the collector without buffering
 * it; the name and version come from its inspec.yml. Needs profiles:write on
 * the namespace. 400 for a bad tarball, 404 for an unknown namespace, 409 if
 * that version exists. The collector refuses bodies over its --body-limit
 * (64 MiB by default).
 *
 * No timeout of its own (see downloadCollectorProfile): pass `request.signal`.
 */
export async function uploadCollectorProfile(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  namespace: string,
  tarball: ReadableStream<Uint8Array>,
  opts: { signal?: AbortSignal } = {},
): Promise<CollectorProfileVersion> {
  const raw = await collectorRequest<RawProfileVersion>(conn, audit, {
    method: "POST",
    path: cincPath`/api/v0/profiles/${namespace}`,
    body: { stream: tarball },
    contentType: "application/gzip",
    auditAction: "profile.upload",
    actingUser: audit.onBehalfOf,
    signal: opts.signal,
  });
  return toProfileVersion(raw);
}

// --- retention ----------------------------------------------------------------

// GET/PUT /api/v0/retention's body. Unlike the PascalCase store records
// above, it has explicit snake_case json tags. converge_runs.resources and
// last_prune.resources_trimmed are new in collector 0.2.0: an older one
// leaves both out.
type RawRetention = {
  org: string;
  converge_runs: { keep_per_node: number; max_age_days: number; raw_messages: string; resources?: unknown } | null;
  compliance_reports: { keep_per_node: number; max_age_days: number } | null;
  updated_at: string | null;
  updated_by: string;
  last_prune: {
    at: string;
    converge_runs_deleted: number;
    compliance_reports_deleted: number;
    raw_messages_cleared: number;
    resources_trimmed?: unknown;
    error: string;
  } | null;
};

function whole(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function rawMessagesMode(v: unknown): RawMessagesMode {
  // An unknown value reads as "all", the collector's default and the one
  // that deletes nothing, rather than misreporting a stricter mode.
  return (RAW_MESSAGES_MODES as readonly unknown[]).includes(v) ? (v as RawMessagesMode) : "all";
}

function toPrune(p: RawRetention["last_prune"]): RetentionPrune | null {
  if (!p || typeof p.at !== "string" || p.at === "") return null;
  return {
    at: p.at,
    convergeRunsDeleted: whole(p.converge_runs_deleted),
    complianceReportsDeleted: whole(p.compliance_reports_deleted),
    rawMessagesCleared: whole(p.raw_messages_cleared),
    resourcesTrimmed: typeof p.resources_trimmed === "number" ? whole(p.resources_trimmed) : null,
    error: typeof p.error === "string" ? p.error : "",
  };
}

function toRetention(r: RawRetention): CollectorRetention {
  const runs = r.converge_runs ?? { keep_per_node: 0, max_age_days: 0, raw_messages: "all" };
  const reports = r.compliance_reports ?? { keep_per_node: 0, max_age_days: 0 };
  const convergeRuns: ConvergeRunRetention = {
    keepPerNode: whole(runs.keep_per_node),
    maxAgeDays: whole(runs.max_age_days),
    rawMessages: rawMessagesMode(runs.raw_messages),
  };
  // Left out, not defaulted, when the collector didn't send it: that's how
  // the form knows it's older than 0.2.0, and the PUT must leave it out too.
  // A value it doesn't know reads as "all", like raw_messages above.
  if (typeof runs.resources === "string") convergeRuns.resources = toResourcesKept(runs.resources);
  return {
    org: r.org ?? "",
    convergeRuns,
    complianceReports: {
      keepPerNode: whole(reports.keep_per_node),
      maxAgeDays: whole(reports.max_age_days),
    },
    updatedAt: r.updated_at || null,
    updatedBy: r.updated_by ?? "",
    lastPrune: toPrune(r.last_prune),
  };
}

/**
 * The new settings, recorded on the audit entry's resource path: they
 * decide what the collector deletes, so who chose what has to be on record.
 */
function retentionAuditDetail(s: RetentionSettings): string {
  const runs = s.convergeRuns;
  const reports = s.complianceReports;
  const resources = runs.resources === undefined ? "" : `,resources=${runs.resources}`;
  return (
    `converge_runs(keep_per_node=${runs.keepPerNode},max_age_days=${runs.maxAgeDays},raw_messages=${runs.rawMessages}${resources}),` +
    `compliance_reports(keep_per_node=${reports.keepPerNode},max_age_days=${reports.maxAgeDays})`
  );
}

/** The org's retention settings and last pruning pass. Needs retention:admin; 404 from a collector older than 0.1.6. */
export async function getCollectorRetention(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
): Promise<CollectorRetention> {
  const raw = await jsonCall<RawRetention>(conn, audit, {
    method: "GET",
    path: cincPath`/api/v0/retention`,
    auditAction: "collector_retention.get",
  });
  return toRetention(raw);
}

/**
 * Replaces the org's retention settings, all five at once, and returns them
 * as saved. Needs retention:admin. 400 with a message for a value out of
 * bounds; 404 from a collector older than 0.1.6. The collector deletes what
 * the new settings no longer keep in the background (hourly by default).
 * `convergeRuns.resources` is sent only when it's set: a collector older
 * than 0.2.0 refuses the field with 400, and 0.2.0 keeps the saved value
 * when it's absent.
 */
export async function updateCollectorRetention(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  settings: RetentionSettings,
): Promise<CollectorRetention> {
  // Field by field, never spread: the collector wants exactly these five,
  // and the sixth only when it's set.
  const resources = settings.convergeRuns.resources;
  const body = {
    converge_runs: {
      keep_per_node: settings.convergeRuns.keepPerNode,
      max_age_days: settings.convergeRuns.maxAgeDays,
      raw_messages: settings.convergeRuns.rawMessages,
      ...(resources === undefined ? {} : { resources }),
    },
    compliance_reports: {
      keep_per_node: settings.complianceReports.keepPerNode,
      max_age_days: settings.complianceReports.maxAgeDays,
    },
  };
  const raw = await jsonCall<RawRetention>(conn, audit, {
    method: "PUT",
    path: cincPath`/api/v0/retention`,
    body: { json: body },
    auditAction: "collector_retention.update",
    auditDetail: retentionAuditDetail(settings),
  });
  return toRetention(raw);
}
