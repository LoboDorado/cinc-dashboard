// LDAP group accounts: which groups an account was in at its last sign-in,
// who a group's members were, and deleting a group. Creating one is
// lib/admin/accounts.ts's createLdapGroupDashboardAccount; signing in as a
// member, lib/dashboard/auth.ts.
import "server-only";
import { getPool } from "../db/client";
import { recordAudit } from "../db/audit";
import { isUuid } from "../db/uuid";
import { getAccountById } from "../dashboard/accounts";
import { AccessDeniedError, isPlatformAdminAccount } from "./access";

/** A group an account was in, or a member of a group, as of `checkedAt`: that account's last sign-in. */
export type GroupMembership = {
  accountId: string;
  username: string;
  displayName: string;
  checkedAt: string;
};

type MembershipRow = { id: string; username: string; display_name: string; checked_at: string };

function mapMembership(r: MembershipRow): GroupMembership {
  return { accountId: r.id, username: r.username, displayName: r.display_name, checkedAt: r.checked_at };
}

/** The LDAP groups holding grants that `accountId` was in at its last sign-in. */
export async function listGroupsForAccount(accountId: string): Promise<GroupMembership[]> {
  if (!isUuid(accountId)) return [];
  const { rows } = await getPool().query<MembershipRow>(
    `SELECT g.id, g.username, g.display_name, m.checked_at
     FROM dashboard_group_memberships m
     JOIN dashboard_accounts g ON g.id = m.group_account_id
     WHERE m.account_id = $1
     ORDER BY g.username`,
    [accountId],
  );
  return rows.map(mapMembership);
}

/** The accounts that were members of `groupId` at their last sign-in. */
export async function listGroupMembers(groupId: string): Promise<GroupMembership[]> {
  if (!isUuid(groupId)) return [];
  const { rows } = await getPool().query<MembershipRow>(
    `SELECT a.id, a.username, a.display_name, m.checked_at
     FROM dashboard_group_memberships m
     JOIN dashboard_accounts a ON a.id = m.account_id
     WHERE m.group_account_id = $1
     ORDER BY a.username`,
    [groupId],
  );
  return rows.map(mapMembership);
}

async function usernameOf(accountId: string): Promise<string> {
  return (await getAccountById(accountId))?.username ?? accountId;
}

/**
 * Deletes an LDAP group account, Platform Admins only. Its grants and its
 * membership records go with it, so its members lose its access at once,
 * even mid-session. Audited, since it can take access from many people.
 * Only a group: people's accounts aren't deleted here.
 */
export async function deleteGroupAccount(actorAccountId: string, groupId: string): Promise<void> {
  if (!(await isPlatformAdminAccount(actorAccountId))) {
    await recordAudit({
      actorAccountId,
      actorUsername: await usernameOf(actorAccountId),
      action: "dashboard_account.delete_group",
      outcome: "denied",
      resourcePath: groupId,
    });
    throw new AccessDeniedError();
  }
  if (!isUuid(groupId)) return;

  const { rows } = await getPool().query<{ username: string; ldap_dn: string }>(
    `DELETE FROM dashboard_accounts WHERE id = $1 AND auth_source = 'ldap_group'
     RETURNING username, ldap_dn`,
    [groupId],
  );
  const gone = rows[0];
  if (!gone) return;

  await recordAudit({
    actorAccountId,
    actorUsername: await usernameOf(actorAccountId),
    action: "dashboard_account.delete_group",
    outcome: "success",
    resourcePath: gone.ldap_dn,
  });
}
