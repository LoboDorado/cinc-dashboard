// Profile Publisher: a dashboard account allowed to upload and delete InSpec
// profiles in one namespace (or every namespace, "*") of one registered Cinc
// Collector. Kept out of role_grants on purpose (migration 0010): that
// table's scope is encoded by which of server_id/org are null, and a
// collector-scoped row would read as platform-wide there.
//
// The dashboard talks to the collector with its own one admin key, so --
// as with a registered Cinc Server's shared identity -- these grants, not
// the collector, are the boundary on who may publish through the dashboard.
// Granting and revoking are Platform-Admin-only, checked here rather than
// left to each caller, and audited like role grants (lib/admin/grants.ts).
import "server-only";
import { getPool } from "../db/client";
import { recordAudit } from "../db/audit";
import { isUuid } from "../db/uuid";
import { getAccountById } from "../dashboard/accounts";
import { ALL_NAMESPACES, isValidNamespaceName } from "../collector/permissions";
import { AccessDeniedError, GRANT_HOLDERS, isPlatformAdminAccount } from "./access";

/** A grant refused for its input: a bad namespace, or no such account or collector. */
export class ProfilePublisherGrantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfilePublisherGrantError";
  }
}

export type ProfilePublisherGrant = {
  id: string;
  accountId: string;
  accountUsername: string;
  collectorId: string;
  collectorName: string;
  /** A namespace name, or `ALL_NAMESPACES` ("*") for every namespace on the collector. */
  namespace: string;
  /** The granting account's id; null once that account is deleted. */
  grantedBy: string | null;
  grantedByUsername: string | null;
  /** ISO 8601. */
  grantedAt: string;
};

async function usernameOf(accountId: string): Promise<string> {
  const account = await getAccountById(accountId);
  return account?.username ?? accountId;
}

function grantResource(collectorId: string, namespace: string, accountId: string): string {
  return `collector:${collectorId}:${namespace}:${accountId}`;
}

function pgErrorCode(e: unknown): string | undefined {
  return typeof e === "object" && e !== null ? (e as { code?: string }).code : undefined;
}

/**
 * Grant `targetAccountId` Profile Publisher on `namespace` (or `"*"`) of
 * `collectorId`. Throws AccessDeniedError, after auditing the denial, unless
 * `granterAccountId` is a Platform Admin; ProfilePublisherGrantError for a
 * malformed namespace or an account or collector that doesn't exist.
 * Granting one the account already holds changes nothing and isn't audited.
 *
 * The namespace isn't checked against the collector: a grant may name a
 * namespace before it's created there, and outlives its deletion.
 */
export async function grantProfilePublisher(
  granterAccountId: string,
  targetAccountId: string,
  collectorId: string,
  namespace: string,
): Promise<void> {
  const resourcePath = grantResource(collectorId, namespace, targetAccountId);
  if (!(await isPlatformAdminAccount(granterAccountId))) {
    await recordAudit({
      actorAccountId: granterAccountId,
      actorUsername: await usernameOf(granterAccountId),
      action: "profile_publisher_grant.create",
      outcome: "denied",
      resourcePath,
    });
    throw new AccessDeniedError();
  }
  if (namespace !== ALL_NAMESPACES && !isValidNamespaceName(namespace)) {
    throw new ProfilePublisherGrantError(
      "invalid namespace: use * or 1 to 63 lowercase letters, digits, '_', '.' or '-', starting with a letter or digit",
    );
  }
  if (!isUuid(targetAccountId) || !isUuid(collectorId)) {
    throw new ProfilePublisherGrantError("no such account or collector");
  }

  let inserted: boolean;
  try {
    const { rows } = await getPool().query<{ id: string }>(
      `INSERT INTO profile_publisher_grants (dashboard_account_id, collector_id, namespace, granted_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (dashboard_account_id, collector_id, namespace) DO NOTHING
       RETURNING id`,
      [targetAccountId, collectorId, namespace, granterAccountId],
    );
    inserted = rows.length > 0;
  } catch (e) {
    if (pgErrorCode(e) === "23503") throw new ProfilePublisherGrantError("no such account or collector");
    throw e;
  }
  if (!inserted) return;

  await recordAudit({
    actorAccountId: granterAccountId,
    actorUsername: await usernameOf(granterAccountId),
    action: "profile_publisher_grant.create",
    outcome: "success",
    resourcePath,
  });
}

/**
 * Revoke a Profile Publisher grant by id. Throws AccessDeniedError, after
 * auditing the denial, unless `granterAccountId` is a Platform Admin.
 * Revoking a grant that's already gone (or a malformed id) is a no-op.
 */
export async function revokeProfilePublisher(granterAccountId: string, grantId: string): Promise<void> {
  if (!(await isPlatformAdminAccount(granterAccountId))) {
    await recordAudit({
      actorAccountId: granterAccountId,
      actorUsername: await usernameOf(granterAccountId),
      action: "profile_publisher_grant.revoke",
      outcome: "denied",
      resourcePath: grantId,
    });
    throw new AccessDeniedError();
  }
  if (!isUuid(grantId)) return;

  const { rows } = await getPool().query<{
    dashboard_account_id: string;
    collector_id: string;
    namespace: string;
  }>(
    `DELETE FROM profile_publisher_grants WHERE id = $1
     RETURNING dashboard_account_id, collector_id, namespace`,
    [grantId],
  );
  const gone = rows[0];
  if (!gone) return;

  await recordAudit({
    actorAccountId: granterAccountId,
    actorUsername: await usernameOf(granterAccountId),
    action: "profile_publisher_grant.revoke",
    outcome: "success",
    resourcePath: grantResource(gone.collector_id, gone.namespace, gone.dashboard_account_id),
  });
}

type GrantListRow = {
  id: string;
  dashboard_account_id: string;
  account_username: string;
  collector_id: string;
  collector_name: string;
  namespace: string;
  granted_by: string | null;
  granted_by_username: string | null;
  /** node-postgres reads a timestamptz as a Date. */
  granted_at: Date | string;
};

const SELECT_GRANTS = `
  SELECT g.id, g.dashboard_account_id, a.username AS account_username,
         g.collector_id, c.name AS collector_name, g.namespace,
         g.granted_by, gb.username AS granted_by_username, g.granted_at
  FROM profile_publisher_grants g
  JOIN dashboard_accounts a ON a.id = g.dashboard_account_id
  JOIN registered_collectors c ON c.id = g.collector_id
  LEFT JOIN dashboard_accounts gb ON gb.id = g.granted_by
`;

function mapGrantRow(r: GrantListRow): ProfilePublisherGrant {
  return {
    id: r.id,
    accountId: r.dashboard_account_id,
    accountUsername: r.account_username,
    collectorId: r.collector_id,
    collectorName: r.collector_name,
    namespace: r.namespace,
    grantedBy: r.granted_by,
    grantedByUsername: r.granted_by_username,
    grantedAt: new Date(r.granted_at).toISOString(),
  };
}

/**
 * Every Profile Publisher grant on one collector, by namespace then
 * username -- for its admin tab. A storage read with no access check, like
 * lib/admin/grants.ts's listings: the caller gates it (the /admin layout
 * already requires a Platform member).
 */
export async function listForCollector(collectorId: string): Promise<ProfilePublisherGrant[]> {
  if (!isUuid(collectorId)) return [];
  const { rows } = await getPool().query<GrantListRow>(
    `${SELECT_GRANTS} WHERE g.collector_id = $1 ORDER BY g.namespace, a.username`,
    [collectorId],
  );
  return rows.map(mapGrantRow);
}

/**
 * Every Profile Publisher grant one account holds, across collectors -- for
 * its account page, and for finding which collectors a publisher may reach.
 * No access check (see listForCollector).
 */
export async function listForAccount(accountId: string): Promise<ProfilePublisherGrant[]> {
  if (!isUuid(accountId)) return [];
  const { rows } = await getPool().query<GrantListRow>(
    `${SELECT_GRANTS} WHERE g.dashboard_account_id = $1 ORDER BY c.name, g.namespace`,
    [accountId],
  );
  return rows.map(mapGrantRow);
}

/**
 * The collectors `accountId`, or one of its groups, holds a Profile Publisher
 * grant on -- what it may publish to, for deciding what it may see.
 * listForAccount lists only the account's own grants, for its admin page.
 */
export async function listPublishableCollectorIds(accountId: string): Promise<Set<string>> {
  if (!isUuid(accountId)) return new Set();
  const { rows } = await getPool().query<{ collector_id: string }>(
    `SELECT DISTINCT collector_id FROM profile_publisher_grants
     WHERE dashboard_account_id IN ${GRANT_HOLDERS}`,
    [accountId],
  );
  return new Set(rows.map((r) => r.collector_id));
}

/** The namespaces (possibly "*") `accountId` or one of its groups holds grants on in `collectorId`. */
async function grantedNamespaces(accountId: string, collectorId: string): Promise<string[]> {
  if (!isUuid(accountId) || !isUuid(collectorId)) return [];
  const { rows } = await getPool().query<{ namespace: string }>(
    `SELECT namespace FROM profile_publisher_grants
     WHERE dashboard_account_id IN ${GRANT_HOLDERS} AND collector_id = $2`,
    [accountId, collectorId],
  );
  return rows.map((r) => r.namespace);
}

/**
 * True if `accountId` may upload to and delete from `namespace` on
 * `collectorId`: a Platform Admin always may; anyone else needs a grant on
 * that namespace or on "*". False for a name no namespace can have ("*"
 * included), whoever asks.
 */
export async function canPublish(accountId: string, collectorId: string, namespace: string): Promise<boolean> {
  if (!isValidNamespaceName(namespace)) return false;
  if (await isPlatformAdminAccount(accountId)) return true;
  const granted = await grantedNamespaces(accountId, collectorId);
  return granted.includes(ALL_NAMESPACES) || granted.includes(namespace);
}

/**
 * Throws AccessDeniedError (and audits the denial) unless `canPublish`.
 * The gate for a profile upload or delete, in the same audit-then-throw
 * shape as lib/admin/access.ts's requirePlatformAdmin.
 */
export async function requireProfilePublisher(
  accountId: string,
  collectorId: string,
  namespace: string,
): Promise<void> {
  if (await canPublish(accountId, collectorId, namespace)) return;
  await recordAudit({
    actorAccountId: accountId,
    actorUsername: await usernameOf(accountId),
    action: "profile_publish",
    outcome: "denied",
    resourcePath: `collector:${collectorId}:${namespace}`,
  });
  throw new AccessDeniedError();
}

/**
 * The subset of `namespaces` (as listed by the collector) that `accountId`
 * may publish to on `collectorId`, in their given order -- for an upload
 * form's namespace picker. One grant lookup, not one per namespace.
 */
export async function filterPublishable(
  accountId: string,
  collectorId: string,
  namespaces: readonly string[],
): Promise<string[]> {
  const valid = namespaces.filter(isValidNamespaceName);
  if (await isPlatformAdminAccount(accountId)) return valid;
  const granted = await grantedNamespaces(accountId, collectorId);
  if (granted.includes(ALL_NAMESPACES)) return valid;
  return valid.filter((ns) => granted.includes(ns));
}
