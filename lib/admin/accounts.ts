// Dashboard account management for admin surfaces: listing every account and
// creating new ones is Platform-Admin-only, but looking a single account up
// by username is also used by the delegated server/org role-grant surfaces
// (lib/admin/grants.ts's callers), which may only grant to an account they
// can name -- not browse the full roster. Self-service profile/password
// updates for an account's own login live in lib/dashboard/accounts.ts instead.
import "server-only";
import { getPool } from "../db/client";
import { hashPassword } from "../dashboard/password";
import { AccountConflictError, InvalidDnError } from "./account-errors";
import { canonicalDn } from "../ldap/dn";

/** "ldap_group" is an LDAP group: it holds grants for its members, and never signs in. */
export type AuthSource = "local" | "ldap" | "ldap_group";

export type DashboardAccountSummary = {
  id: string;
  username: string;
  displayName: string;
  authSource: AuthSource;
  createdAt: string;
};

type AccountRow = {
  id: string;
  username: string;
  display_name: string;
  auth_source: AuthSource;
  created_at: string;
};

function mapAccountRow(r: AccountRow): DashboardAccountSummary {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    authSource: r.auth_source,
    createdAt: r.created_at,
  };
}

export async function listDashboardAccounts(): Promise<DashboardAccountSummary[]> {
  const { rows } = await getPool().query<AccountRow>(
    "SELECT id, username, display_name, auth_source, created_at FROM dashboard_accounts ORDER BY username",
  );
  return rows.map(mapAccountRow);
}

export async function getAccountByUsername(username: string): Promise<DashboardAccountSummary | null> {
  const { rows } = await getPool().query<AccountRow>(
    "SELECT id, username, display_name, auth_source, created_at FROM dashboard_accounts WHERE username = $1",
    [username],
  );
  return rows[0] ? mapAccountRow(rows[0]) : null;
}

export { AccountConflictError, InvalidDnError } from "./account-errors";

/** Postgres unique_violation. `username` and `ldap_dn` both have UNIQUE constraints (migration 0001). */
function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "23505";
}

async function insertAccount(
  username: string,
  displayName: string,
  authSource: AuthSource,
  passwordHash: string | null,
  ldapDn: string | null,
): Promise<string> {
  try {
    const { rows } = await getPool().query<{ id: string }>(
      `INSERT INTO dashboard_accounts (username, display_name, auth_source, password_hash, ldap_dn)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [username, displayName, authSource, passwordHash, ldapDn],
    );
    return rows[0].id;
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new AccountConflictError(
        `an account named "${username}"${ldapDn ? " or linked to that directory entry" : ""} already exists`,
      );
    }
    throw e;
  }
}

/** Creates a local account with an admin-chosen initial password. No role grant -- that's a separate step. */
export async function createLocalDashboardAccount(
  username: string,
  password: string,
  displayName: string,
): Promise<string> {
  const passwordHash = await hashPassword(password);
  return insertAccount(username, displayName, "local", passwordHash, null);
}

/** `dn` in its one stored spelling (lib/ldap/dn.ts), or InvalidDnError. */
function storedDn(dn: string, example: string): string {
  let canonical = "";
  try {
    canonical = canonicalDn(dn);
  } catch {
    // reported below
  }
  // ldapjs parses an empty string as the (valid, empty) root DN.
  if (!canonical) {
    throw new InvalidDnError(
      dn.trim() ? `"${dn.trim()}" isn't a DN: enter the full DN, such as ${example}` : `enter the full DN, such as ${example}`,
    );
  }
  return canonical;
}

/**
 * Links a dashboard account to an existing LDAP directory entry by DN.
 * A successful bind proves identity, but only against the DN linked here.
 * (A member of an LDAP group account holding a grant needs no such account:
 * lib/dashboard/auth.ts creates one at their first sign-in.)
 */
export async function createLdapDashboardAccount(
  username: string,
  ldapDn: string,
  displayName: string,
): Promise<string> {
  const dn = storedDn(ldapDn, "CN=jdoe,OU=Users,DC=example,DC=com");
  return insertAccount(username, displayName, "ldap", null, dn);
}

/**
 * The value of a DN's first component, unescaped: "Chef_Admins" for
 * "CN=Chef_Admins,OU=Groups,DC=example,DC=com". Null if `dn` doesn't
 * start with "attribute=value".
 */
export function firstRdnValue(dn: string): string | null {
  const eq = dn.indexOf("=");
  if (eq <= 0) return null;
  let value = "";
  for (let i = eq + 1; i < dn.length; i++) {
    const c = dn[i];
    if (c === "\\" && i + 1 < dn.length) {
      const hex = dn.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        value += String.fromCharCode(parseInt(hex, 16));
        i += 2;
      } else {
        value += dn[++i];
      }
    } else if (c === "," || c === "+") {
      break;
    } else {
      value += c;
    }
  }
  return value.trim() || null;
}

/**
 * Links a group account to an LDAP group by DN. Its members may sign in once
 * it holds a role or Profile Publisher grant, and get its grants
 * (lib/dashboard/auth.ts). `name` defaults to the DN's first component, the
 * group's CN; with Active Directory that's usually its sAMAccountName, which
 * no person's username can share.
 */
export async function createLdapGroupDashboardAccount(
  groupDn: string,
  name: string,
  displayName: string,
): Promise<string> {
  const example = "CN=Dashboard_Users,OU=Groups,DC=example,DC=com";
  const dn = storedDn(groupDn, example);
  const groupName = name.trim() || firstRdnValue(dn);
  if (!groupName) throw new InvalidDnError(`enter the group's full DN, such as ${example}`);
  return insertAccount(groupName, displayName.trim() || groupName, "ldap_group", null, dn);
}
