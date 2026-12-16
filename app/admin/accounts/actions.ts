"use server";

import { currentAccountId } from "@/lib/guard";
import { requirePlatformAdmin, listReachableOrgs } from "@/lib/admin/access";
import {
  createLocalDashboardAccount,
  createLdapDashboardAccount,
  createLdapGroupDashboardAccount,
} from "@/lib/admin/accounts";
import { deleteGroupAccount } from "@/lib/admin/groups";
import { deletePersonAccount } from "@/lib/admin/account-delete";
import { createRoleGrant, revokeRoleGrant } from "@/lib/admin/grants";
import type { GrantScope, ObjectType, Role } from "@/lib/admin/policy";
import { runAction, type ActionResult } from "@/lib/cinc/action";

export async function createLocalAccountAction(
  username: string,
  password: string,
  displayName: string,
): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await requirePlatformAdmin(accountId);
      await createLocalDashboardAccount(username, password, displayName || username);
    },
    { revalidate: "/admin/accounts" },
  );
}

export async function createLdapAccountAction(
  username: string,
  ldapDn: string,
  displayName: string,
): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await requirePlatformAdmin(accountId);
      await createLdapDashboardAccount(username, ldapDn, displayName || username);
    },
    { revalidate: "/admin/accounts" },
  );
}

/**
 * Creates an LDAP group account. `name` may be empty: it then defaults to
 * the group's CN, from `groupDn`.
 */
export async function createLdapGroupAccountAction(
  groupDn: string,
  name: string,
  displayName: string,
): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await requirePlatformAdmin(accountId);
      await createLdapGroupDashboardAccount(String(groupDn ?? ""), String(name ?? ""), String(displayName ?? ""));
    },
    { revalidate: "/admin/accounts" },
  );
}

/** Deletes an LDAP group account (never a person's). deleteGroupAccount checks Platform Admin and audits. */
export async function deleteGroupAccountAction(groupId: string): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await deleteGroupAccount(accountId, groupId);
    },
    { revalidate: "/admin/accounts" },
  );
}

/**
 * Deletes a person's account, local or LDAP. deletePersonAccount checks
 * Platform Admin, refuses your own account and the last Platform Admin, and
 * audits. `targetId` comes from a .bind() on the account page, and is checked
 * as a UUID there anyway.
 */
export async function deleteAccountAction(targetId: string): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await deletePersonAccount(accountId, String(targetId));
    },
    { revalidate: "/admin/accounts" },
  );
}

/**
 * Creates a role grant for an account at any scope (platform/server/org) --
 * this surface is Platform-Admin-only, so the full delegation table in
 * lib/admin/policy.ts's grantableRoles always applies, not just the
 * platform-scope slice of it. lib/admin/grants.ts re-checks the delegation
 * cap itself against the real scope, so a stale/forged scope from the client
 * can't grant more than the signed-in account is actually allowed to.
 *
 * Takes its target-account-dependent args pre-bound (`.bind(null,
 * targetAccountId)`) rather than closing over them in an inline arrow
 * function at the call site: a Server Component can only pass a Client
 * Component a server action's own reference or a `.bind()` of one -- a plain
 * closure wrapping a call to it isn't serializable across that boundary.
 */
export async function grantRoleAction(
  targetAccountId: string,
  input: { role: Role; scope: GrantScope; objectTypes: ObjectType[] },
): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await createRoleGrant(accountId, targetAccountId, input.role, input.scope, input.objectTypes);
    },
    { revalidate: `/admin/accounts/${targetAccountId}` },
  );
}

export async function revokeRoleGrantAction(
  targetAccountId: string,
  grantId: string,
): Promise<ActionResult> {
  const accountId = await currentAccountId();
  return runAction(
    async () => {
      await revokeRoleGrant(accountId, grantId);
    },
    { revalidate: `/admin/accounts/${targetAccountId}` },
  );
}

/** Orgs the *signed-in* account can see on `serverId` -- populates the org picker's autocomplete when granting an org-scoped role. */
export async function listOrgsForServerAction(serverId: string): Promise<string[]> {
  const accountId = await currentAccountId();
  const orgs = await listReachableOrgs(accountId, serverId);
  return orgs.map((o) => o.name);
}

// Re-exported so the shared role-grant form (used here and later by the
// delegated server/org admin surfaces) has a single place to import the
// types it binds its scope/role/object-type pickers to.
export type { GrantScope, ObjectType, Role };
