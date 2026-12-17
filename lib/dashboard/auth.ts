// Verifies dashboard account login credentials. Replaces lib/cinc/auth.ts
// (deleted): accounts are now dashboard-owned, not a given Cinc Server's own
// user objects, so there is no longer a server to ask.
import "server-only";
import { getConfig } from "../config";
import { getPool } from "../db/client";
import { ldapBind, LdapAuthError } from "../ldap/client";
import { canonicalDn, dnKey, sameDn } from "../ldap/dn";
import { log } from "../log";
import { verifyPassword } from "./password";

export type AuthResult = { id: string; username: string; displayName: string };

type AccountRow = {
  id: string;
  username: string;
  display_name: string;
  auth_source: "local" | "ldap";
  password_hash: string | null;
  ldap_dn: string | null;
};

const ACCOUNT_COLUMNS = "id, username, display_name, auth_source, password_hash, ldap_dn";

/**
 * A person's account, by username or by DN (however spelled: lib/ldap/dn.ts).
 * Group accounts (auth_source 'ldap_group') never sign in.
 */
async function findAccount(by: "username" | "ldap_dn", value: string): Promise<AccountRow | null> {
  const [where, param] = by === "username" ? ["username = $1", value] : ["lower(ldap_dn) = $1", dnKey(value)];
  const { rows } = await getPool().query<AccountRow>(
    `SELECT ${ACCOUNT_COLUMNS} FROM dashboard_accounts
     WHERE ${where} AND auth_source IN ('local', 'ldap')`,
    [param],
  );
  return rows[0] ?? null;
}

function toResult(account: AccountRow): AuthResult {
  return { id: account.id, username: account.username, displayName: account.display_name };
}

// "Has a grant" means a role grant or a Profile Publisher grant: either one
// is access to something in the dashboard.
const HAS_GRANT = (accountColumn: string) => `(
  EXISTS (SELECT 1 FROM role_grants r WHERE r.dashboard_account_id = ${accountColumn})
  OR EXISTS (SELECT 1 FROM profile_publisher_grants p WHERE p.dashboard_account_id = ${accountColumn})
)`;

type AccessGroup = { id: string; username: string; dn: string };

/** Every LDAP group account holding a grant: the groups whose members may sign in. */
async function listAccessGroups(): Promise<AccessGroup[]> {
  const { rows } = await getPool().query<{ id: string; username: string; ldap_dn: string }>(
    `SELECT a.id, a.username, a.ldap_dn FROM dashboard_accounts a
     WHERE a.auth_source = 'ldap_group' AND ${HAS_GRANT("a.id")}
     ORDER BY a.username`,
  );
  return rows.map((r) => ({ id: r.id, username: r.username, dn: r.ldap_dn }));
}

async function hasOwnGrant(accountId: string): Promise<boolean> {
  const { rows } = await getPool().query<{ granted: boolean }>(
    `SELECT ${HAS_GRANT("$1::uuid")} AS granted`,
    [accountId],
  );
  return rows[0]?.granted === true;
}

/**
 * Creates the account of a group member signing in for the first time. If
 * another sign-in created it meanwhile, returns that one; if another account
 * (a group, say) already has the username, returns null.
 */
async function provisionLdapAccount(username: string, dn: string, displayName: string): Promise<AccountRow | null> {
  try {
    const { rows } = await getPool().query<AccountRow>(
      `INSERT INTO dashboard_accounts (username, display_name, auth_source, ldap_dn)
       VALUES ($1, $2, 'ldap', $3)
       RETURNING ${ACCOUNT_COLUMNS}`,
      [username, displayName, canonicalDn(dn)],
    );
    return rows[0];
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e;
    const existing = await findAccount("ldap_dn", dn);
    if (!existing) log.error("auth.ldap_username_taken", { user: username });
    return existing;
  }
}

/** Replaces the record of which groups `accountId` is in with `groupIds`. */
async function recordGroupMemberships(accountId: string, groupIds: string[]): Promise<void> {
  await getPool().query(
    `WITH gone AS (
       DELETE FROM dashboard_group_memberships
       WHERE account_id = $1 AND NOT (group_account_id = ANY ($2::uuid[]))
     )
     INSERT INTO dashboard_group_memberships (account_id, group_account_id, checked_at)
     SELECT $1, g, now() FROM unnest($2::uuid[]) AS g
     ON CONFLICT (account_id, group_account_id) DO UPDATE SET checked_at = now()`,
    [accountId, groupIds],
  );
}

/**
 * Verify credentials and return the identity to put in the session, or null
 * on any authentication failure. Branches per-account on `auth_source` (not a
 * single global AUTH_MODE): a local account's password is checked against its
 * own stored hash; an ldap account's password is proven by binding against
 * the configured directory, then matched by the bound DN -- a successful
 * bind for an account linked to another DN fails the login rather than
 * silently re-linking it.
 *
 * With LDAP, a person may sign in if they're a member of an LDAP group
 * account that holds a grant, or if their own account holds one. A group
 * member with no account yet gets one, named as they signed in. Each LDAP
 * sign-in records which of those groups the person is in, and
 * lib/admin/access.ts adds those groups' grants to theirs until the next
 * sign-in rewrites the list.
 */
export async function authenticate(username: string, password: string): Promise<AuthResult | null> {
  const account = await findAccount("username", username);

  if (account?.auth_source === "local") {
    if (!account.password_hash) return null; // defensive; schema CHECK already enforces this
    const ok = await verifyPassword(password, account.password_hash);
    return ok ? toResult(account) : null;
  }

  const { authMode } = getConfig();
  if (authMode !== "ldap") {
    if (account) log.error("auth.ldap_account_but_auth_mode_local", { user: username });
    return null;
  }

  const groups = await listAccessGroups();
  // Nobody could be let in: skip the directory.
  if (!account && groups.length === 0) return null;

  let bound;
  try {
    bound = await ldapBind(username, password, groups.map((g) => g.dn));
  } catch (e) {
    if (!(e instanceof LdapAuthError)) throw e;
    if (e.reason === "connection_error") {
      log.error("auth.ldap_unavailable", { user: username, reason: e.message });
    } else {
      log.warn("auth.ldap_failed", { user: username, reason: e.reason });
    }
    return null;
  }

  let person = account;
  if (person && !sameDn(bound.dn, person.ldap_dn ?? "")) {
    log.error("auth.ldap_dn_mismatch", { user: username });
    return null; // fail closed — bound identity doesn't match the linked account
  }
  // The same person under another spelling of their username (AD's are
  // case-insensitive) already has an account: that's the one.
  person ??= await findAccount("ldap_dn", bound.dn);

  const memberOf = groups.filter((g) => bound.groups.includes(g.dn));
  if (memberOf.length === 0 && !(person && (await hasOwnGrant(person.id)))) {
    log.warn("auth.ldap_no_access", { user: username });
    return null;
  }

  if (!person) {
    person = await provisionLdapAccount(username, bound.dn, bound.displayName ?? username);
    if (!person) return null;
    log.info("auth.ldap_account_created", { user: person.username });
  }
  await recordGroupMemberships(
    person.id,
    memberOf.map((g) => g.id),
  );
  if (memberOf.length > 0) {
    log.info("auth.ldap_groups", { user: person.username, groups: memberOf.map((g) => g.username).join(",") });
  }
  return toResult(person);
}
