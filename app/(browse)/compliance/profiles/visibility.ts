// Who may see a registered Cinc Collector's profile library: browse its
// namespaces, profiles and versions, and download tarballs. Shared by the
// Profiles page and its download route handlers, so the list a person sees
// and what they may download can't drift apart.
//
// A collector is visible to a Platform member, to a Profile Publisher on it,
// and to anyone who can reach (canAccessScope) a server it's linked to.
// Publishing and deleting are a separate, narrower check:
// requireProfilePublisher (lib/admin/profile-publishers.ts).
import "server-only";
import { AccessDeniedError, loadGrants } from "@/lib/admin/access";
import { getRegisteredCollector, listRegisteredCollectors } from "@/lib/admin/collectors";
import { canAccessScope, isPlatformMember, type RoleGrant } from "@/lib/admin/policy";
import { listPublishableCollectorIds } from "@/lib/admin/profile-publishers";
import { recordAudit } from "@/lib/db/audit";
import { isUuid } from "@/lib/db/uuid";

export type VisibleCollector = { id: string; name: string };

function reachesLinkedServer(grants: readonly RoleGrant[], linkedServerIds: readonly string[]): boolean {
  return linkedServerIds.some((serverId) => canAccessScope(grants, serverId));
}

/** Every registered collector `accountId` may browse, by name. */
export async function listVisibleCollectors(accountId: string): Promise<VisibleCollector[]> {
  const [collectors, grants, publishesTo] = await Promise.all([
    listRegisteredCollectors(),
    loadGrants(accountId),
    listPublishableCollectorIds(accountId),
  ]);
  const member = isPlatformMember(grants);
  return collectors
    .filter((c) => member || publishesTo.has(c.id) || reachesLinkedServer(grants, c.linkedServerIds))
    .map((c) => ({ id: c.id, name: c.name }));
}

/**
 * True if `accountId` may browse `collectorId`'s library. A Platform member
 * may for any id (so a missing collector is then a 404, not a 403); anyone
 * else, only for a collector that exists and that they publish to or reach a
 * linked server of.
 */
export async function canViewCollector(accountId: string, collectorId: string): Promise<boolean> {
  const grants = await loadGrants(accountId);
  if (isPlatformMember(grants)) return true;
  if (!isUuid(collectorId)) return false;
  const [collector, publishesTo] = await Promise.all([
    getRegisteredCollector(collectorId),
    listPublishableCollectorIds(accountId),
  ]);
  if (!collector) return false;
  return (
    publishesTo.has(collectorId) ||
    reachesLinkedServer(grants, collector.linkedServerIds)
  );
}

/**
 * Throws AccessDeniedError, after auditing the denial, unless `account` may
 * browse `collectorId` -- the same audit-then-throw shape as
 * lib/admin/access.ts's requirePlatformMember.
 */
export async function requireCollectorViewer(
  account: { id: string; username: string },
  collectorId: string,
): Promise<void> {
  if (await canViewCollector(account.id, collectorId)) return;
  await recordAudit({
    actorAccountId: account.id,
    actorUsername: account.username,
    action: "profile_library",
    outcome: "denied",
    resourcePath: `collector:${collectorId}`,
  });
  throw new AccessDeniedError();
}
