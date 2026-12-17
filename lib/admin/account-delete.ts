import "server-only";
import { getPool } from "../db/client";
import { recordAudit } from "../db/audit";
import { getAccountById } from "../dashboard/accounts";
import { isUuid } from "../db/uuid";
import { AccessDeniedError, isPlatformAdminAccount } from "./access";
import { AccountConflictError } from "./account-errors";

const ACTION = "dashboard_account.delete";

async function usernameOf(accountId: string): Promise<string> {
  return (await getAccountById(accountId))?.username ?? accountId;
}

/**
 * Deletes a person's account, local or LDAP, Platform Admins only. (LDAP
 * group accounts go through deleteGroupAccount in ./groups.ts.)
 *
 * Its role grants, Profile Publisher grants and group memberships are deleted
 * with it (ON DELETE CASCADE), so a session it still has loses all access at
 * once: every page and action checks grants per request. Its audit log rows
 * stay, with `actor_account_id` set to NULL and its username kept in
 * `actor_username`.
 *
 * Two refusals, so no one locks the dashboard out:
 * - no one can delete their own account;
 * - the last account holding Platform Admin can't be deleted. That guard is in
 *   the DELETE itself, so the check and the delete can't drift apart; another
 *   account or an LDAP group account holding Platform Admin both count. Two
 *   admins deleting each other at the same moment could still both succeed;
 *   `scripts/break-glass.mjs` recovers from that.
 *
 * An LDAP person who's in a group account holding a grant gets a new account
 * at their next sign-in, as any group member does.
 */
export async function deletePersonAccount(actorAccountId: string, accountId: string): Promise<void> {
  if (!(await isPlatformAdminAccount(actorAccountId))) {
    await recordAudit({
      actorAccountId,
      actorUsername: await usernameOf(actorAccountId),
      action: ACTION,
      outcome: "denied",
      resourcePath: accountId,
    });
    throw new AccessDeniedError();
  }
  if (accountId === actorAccountId) throw new AccountConflictError("You can't delete your own account.");
  if (!isUuid(accountId)) return;

  const { rows } = await getPool().query<{ username: string }>(
    `DELETE FROM dashboard_accounts a
      WHERE a.id = $1 AND a.auth_source IN ('local', 'ldap')
        AND (NOT EXISTS (SELECT 1 FROM role_grants g
                          WHERE g.dashboard_account_id = a.id AND g.role = 'platform_admin')
             OR EXISTS (SELECT 1 FROM role_grants g
                         WHERE g.role = 'platform_admin' AND g.dashboard_account_id <> a.id))
     RETURNING a.username`,
    [accountId],
  );
  const gone = rows[0];
  if (!gone) {
    // Nothing deleted: not a person's account (a group, or gone already), or
    // the last Platform Admin. Only the second deserves an explanation.
    const { rows: kept } = await getPool().query<{ last_admin: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM role_grants g
                       WHERE g.dashboard_account_id = a.id AND g.role = 'platform_admin') AS last_admin
         FROM dashboard_accounts a
        WHERE a.id = $1 AND a.auth_source IN ('local', 'ldap')`,
      [accountId],
    );
    if (kept[0]?.last_admin) {
      throw new AccountConflictError(
        "This is the last account with Platform Admin. Grant Platform Admin to another account first.",
      );
    }
    return;
  }

  await recordAudit({
    actorAccountId,
    actorUsername: await usernameOf(actorAccountId),
    action: ACTION,
    outcome: "success",
    resourcePath: gone.username,
  });
}
