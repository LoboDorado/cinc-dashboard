// Server-only LDAP client: search-then-bind credential verification.
//
// Never imported into a Client Component — a compromised bundle leaking the
// service-account bind password would be as bad as leaking the webui key.
import "server-only";
import { createClient, EqualityFilter, ExtensibleFilter, type Client, type SearchEntry } from "ldapjs";
import { log } from "../log";
import { getConfig } from "../config";

export type LdapBindResult = {
  dn: string;
  /** The entry's displayName, else its cn, if the directory returned either. */
  displayName: string | null;
  /** Those of the group DNs passed to ldapBind() that the entry is a member of. */
  groups: string[];
};

/** Active Directory's LDAP_MATCHING_RULE_IN_CHAIN: membership through nested groups too. */
export const AD_IN_CHAIN_RULE = "1.2.840.113556.1.4.1941";

export type LdapAuthErrorReason =
  | "invalid_credentials"
  | "user_not_found"
  | "ambiguous_user"
  | "connection_error";

/**
 * Thrown by ldapBind() for every failure mode. `.reason` lets callers (see
 * lib/cinc/auth.ts) log a bad password, an unprovisioned username, and a
 * broken/misconfigured directory as three distinct, greppable events instead
 * of collapsing them all into "login failed".
 */
export class LdapAuthError extends Error {
  constructor(
    public reason: LdapAuthErrorReason,
    message?: string,
  ) {
    super(message ?? reason);
    this.name = "LdapAuthError";
  }
}

/**
 * RFC 4515 filter-value escaping: the five bytes that are special inside an
 * LDAP search filter (`\`, `*`, `(`, `)`, NUL) become `\<hex>`. Apply this to
 * untrusted input (the submitted username) before it's substituted into the
 * configured filter template — never to the template itself — so a value
 * like `*)(uid=*` can't break out of the intended clause and turn into an
 * always-matching filter (classic LDAP injection).
 */
export function escapeLdapFilterValue(value: string): string {
  return value.replace(/[\\*()\u0000]/g, (c) => {
    switch (c) {
      case "\\":
        return "\\5c";
      case "*":
        return "\\2a";
      case "(":
        return "\\28";
      case ")":
        return "\\29";
      default:
        return "\\00"; // NUL
    }
  });
}

function bindPromise(client: Client, dn: string, password: string): Promise<void> {
  return new Promise((resolve, reject) => {
    client.bind(dn, password, (err) => (err ? reject(err) : resolve()));
  });
}

type FoundEntry = { dn: string; displayName: string | null };

/** The first value of `name` (case-insensitive) among an entry's attributes. */
function firstValue(entry: SearchEntry, name: string): string | null {
  const attrs = (entry as unknown as { attributes?: Array<{ type?: string; values?: unknown[] }> }).attributes;
  const attr = attrs?.find((a) => a.type?.toLowerCase() === name.toLowerCase());
  const v = attr?.values?.[0];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function searchOneEntry(client: Client, baseDn: string, filter: string, timeLimitSec: number): Promise<FoundEntry> {
  return new Promise((resolve, reject) => {
    client.search(
      baseDn,
      // sizeLimit: 2 is a cheap way to detect "more than one match" without
      // pulling back an unbounded result set — we only ever need to know
      // whether there's exactly one.
      { filter, scope: "sub", attributes: ["displayName", "cn"], sizeLimit: 2, timeLimit: timeLimitSec },
      (err, res) => {
        if (err) return reject(err);
        const found: FoundEntry[] = [];
        res.on("searchEntry", (entry: SearchEntry) => {
          // @types/ldapjs declares objectName as `string | null`, but the
          // real @ldapjs/messages implementation always returns a DN
          // instance (its setter runs DN.fromString() on any string it's
          // given). Coerce explicitly — passing that object straight into a
          // later client.bind(dn, ...) throws deep inside the BER encoder
          // ("stringToWrite must be a string") instead of failing here.
          if (entry.objectName) {
            found.push({
              dn: String(entry.objectName),
              displayName: firstValue(entry, "displayName") ?? firstValue(entry, "cn"),
            });
          }
        });
        res.on("error", reject);
        res.on("end", () => {
          if (found.length === 0) {
            reject(new LdapAuthError("user_not_found", `no LDAP entry matches filter ${filter}`));
          } else if (found.length > 1) {
            reject(new LdapAuthError("ambiguous_user", `${found.length} LDAP entries match filter ${filter}`));
          } else {
            resolve(found[0]);
          }
        });
      },
    );
  });
}

/**
 * Whether `memberDn` is a member of the group at `groupDn`: a base-scope
 * search of the group entry itself, which returns it only if its filter
 * matches. The filter is built as an object, not parsed from a string:
 * ldapjs 3's string parser sends RFC 4515 escapes (\5c) literally, which
 * would mangle a DN such as "CN=Doe\, Jane,...". Built this way, the DN goes
 * on the wire exactly as the directory returned it.
 */
function isMember(
  client: Client,
  groupDn: string,
  memberDn: string,
  membership: "direct" | "nested",
  timeLimitSec: number,
): Promise<boolean> {
  const filter =
    membership === "nested"
      ? new ExtensibleFilter({ matchType: "member", rule: AD_IN_CHAIN_RULE, value: memberDn })
      : new EqualityFilter({ attribute: "member", value: memberDn });
  return new Promise((resolve, reject) => {
    client.search(
      groupDn,
      { filter, scope: "base", attributes: ["1.1"], sizeLimit: 1, timeLimit: timeLimitSec },
      (err, res) => {
        if (err) return reject(err);
        let matched = false;
        res.on("searchEntry", () => {
          matched = true;
        });
        res.on("error", reject);
        res.on("end", () => resolve(matched));
      },
    );
  });
}

/**
 * The groups among `groupDns` that `memberDn` belongs to. A group that can't
 * be checked (it doesn't exist, or the search fails) counts as not
 * containing the member, and is logged: one bad group DN must not lock out
 * the members of every other group.
 */
async function memberGroups(
  client: Client,
  memberDn: string,
  groupDns: readonly string[],
  membership: "direct" | "nested",
  timeLimitSec: number,
): Promise<string[]> {
  const groups: string[] = [];
  for (const groupDn of groupDns) {
    try {
      if (await isMember(client, groupDn, memberDn, membership, timeLimitSec)) groups.push(groupDn);
    } catch (e) {
      const err = e as { name?: string; code?: number; message?: string };
      if (err.name === "NoSuchObjectError" || err.code === 32) {
        log.warn("auth.ldap_group_missing", { group: groupDn });
      } else {
        log.error("auth.ldap_group_check_failed", { group: groupDn, reason: err.message ?? String(e) });
      }
    }
  }
  return groups;
}

/**
 * Search-then-bind: bind as the configured service account (or anonymously,
 * if none is configured), search for exactly one entry matching the escaped
 * filter, then rebind as that entry's DN with the submitted password.
 *
 * Then, only once the password is proven, checks which of `groupDns` the
 * entry belongs to, as the service account again if one is configured (as
 * the user otherwise), per the configured `groupMembership`.
 *
 * Returns the bound DN on success. Throws LdapAuthError on every failure —
 * the caller decides how to log/branch on `.reason`. Never returns null so a
 * caller can't accidentally treat "directory unreachable" the same as "bad
 * password" by pattern-matching a falsy return.
 */
export async function ldapBind(
  username: string,
  password: string,
  groupDns: readonly string[] = [],
): Promise<LdapBindResult> {
  const { ldap: cfg } = getConfig();
  if (!cfg) {
    throw new Error("ldapBind() called without AUTH_MODE=ldap configured");
  }

  const client = createClient({
    url: cfg.url,
    timeout: cfg.searchTimeoutMs,
    connectTimeout: cfg.searchTimeoutMs,
    tlsOptions: { rejectUnauthorized: !cfg.tlsNoVerify, ca: cfg.caCert },
  });

  // ldapjs emits async connection/socket errors as 'error' events on the
  // client itself, separate from operation callbacks. An EventEmitter with
  // no 'error' listener throws (and crashes the process) on such an event,
  // so we always attach one — the actual failure still surfaces through the
  // bind/search callbacks below, this just prevents an unhandled crash.
  client.on("error", () => {});

  try {
    try {
      await bindPromise(client, cfg.bindDn ?? "", cfg.bindPassword ?? "");
    } catch (e) {
      // A failure to bind the service account is always a configuration
      // problem, never the end user's fault.
      throw new LdapAuthError("connection_error", `service bind failed: ${(e as Error).message}`);
    }

    const filter = cfg.userFilter.replace("{{username}}", escapeLdapFilterValue(username));
    const timeLimitSec = Math.max(1, Math.ceil(cfg.searchTimeoutMs / 1000));
    let entry: FoundEntry;
    try {
      entry = await searchOneEntry(client, cfg.baseDn, filter, timeLimitSec);
    } catch (e) {
      if (e instanceof LdapAuthError) throw e;
      throw new LdapAuthError("connection_error", `LDAP search failed: ${(e as Error).message}`);
    }

    const { dn, displayName } = entry;
    try {
      await bindPromise(client, dn, password);
    } catch (e) {
      const err = e as { name?: string; code?: number; message?: string };
      if (err.name === "InvalidCredentialsError" || err.code === 49) {
        throw new LdapAuthError("invalid_credentials", "bad LDAP password");
      }
      throw new LdapAuthError("connection_error", `rebind as ${dn} failed: ${err.message}`);
    }

    if (groupDns.length === 0) return { dn, displayName, groups: [] };
    if (cfg.bindDn) {
      try {
        await bindPromise(client, cfg.bindDn, cfg.bindPassword ?? "");
      } catch (e) {
        throw new LdapAuthError("connection_error", `service rebind failed: ${(e as Error).message}`);
      }
    }
    const groups = await memberGroups(client, dn, groupDns, cfg.groupMembership, timeLimitSec);
    return { dn, displayName, groups };
  } finally {
    // Never let a failed unbind mask the real result/error above.
    await new Promise<void>((resolve) => client.unbind(() => resolve())).catch(() => {});
  }
}
