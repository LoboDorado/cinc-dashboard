import { readFileSync } from "node:fs";
import { z } from "zod";

const schema = z.object({
  // Optional pair: if both are set, first boot against an empty database
  // registers that one server as "default" (lib/db/bootstrap.ts). Nothing
  // else reads them -- every request signs with the registered server's own
  // stored key -- so a fresh install can leave both unset and register
  // servers from the admin UI instead.
  CINC_SERVER_URL: z.string().url().optional(),
  // Provide the webui key inline OR via a file path (CINC_WEBUI_KEY_FILE).
  CINC_WEBUI_KEY: z.string().min(1).optional(),
  CINC_WEBUI_KEY_FILE: z.string().optional(),
  // Provide the session secret inline OR via a file path (SESSION_SECRET_FILE).
  // Its >= 32 chars rule is checked on the resolved value in loadConfig.
  SESSION_SECRET: z.string().optional(),
  SESSION_SECRET_FILE: z.string().optional(),
  CINC_CA_CERT: z.string().optional(),
  CINC_CA_CERT_FILE: z.string().optional(),
  CINC_SSL_NO_VERIFY: z.enum(["true", "false"]).optional(),
  SESSION_TTL_SECONDS: z.coerce.number().optional(),
  // Secure flag on the session cookie. Unset means "on in production" — set it
  // to false only for a deliberate plain-HTTP deployment.
  SESSION_COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  CHEF_VERSION: z.string().optional(),
  // Optional actor for POST /authenticate_user fallback when impersonated user gets 403
  CINC_AUTH_ACTOR: z.string().optional(),

  // Postgres connection string for the dashboard's own admin-plane data
  // (accounts, registered servers/collectors, role grants, audit log) --
  // unrelated to cinc-collector's own SereneDB.
  CINC_DASHBOARD_DATABASE_URL: z.string().optional(),
  // Encrypts secrets at rest (registered servers' webui keys, registered
  // collectors' bearer tokens) -- see lib/db/secretbox.ts. Provide inline OR
  // via a file path (CINC_DASHBOARD_ENCRYPTION_KEY_FILE), same convention as
  // SESSION_SECRET. Deliberately a separate key from SESSION_SECRET: rotating
  // one shouldn't force re-encrypting the other.
  CINC_DASHBOARD_ENCRYPTION_KEY: z.string().optional(),
  CINC_DASHBOARD_ENCRYPTION_KEY_FILE: z.string().optional(),

  // How login credentials are verified. "local" (default) asks the Cinc
  // server's own /authenticate_user; "ldap" binds against an external
  // directory instead (see lib/ldap/client.ts). Either way, the submitted
  // username must already exist as a Cinc/Chef user object — impersonation
  // (X-Ops-UserId) is keyed by that username regardless of how it was proven.
  AUTH_MODE: z.enum(["local", "ldap"]).optional(),
  LDAP_URL: z.string().optional(),
  LDAP_BASE_DN: z.string().optional(),
  // Service-account bind for the search phase. Optional as a *pair* — some
  // directories permit an anonymous search bind — but set both or neither.
  LDAP_BIND_DN: z.string().optional(),
  LDAP_BIND_PASSWORD: z.string().optional(),
  LDAP_BIND_PASSWORD_FILE: z.string().optional(),
  // {{username}} is substituted with the escaped, submitted username — never
  // sprintf'd — so escaping only ever touches untrusted input.
  LDAP_USER_FILTER: z.string().optional(),
  // How an LDAP group account's members are found: "direct" (default) asks
  // the group whether its `member` attribute lists the person's DN, which
  // any directory with groupOfNames-style groups answers; "nested" uses
  // Active Directory's transitive matching rule, so members of a group
  // inside the group count too.
  LDAP_GROUP_MEMBERSHIP: z.enum(["direct", "nested"]).optional(),
  LDAP_SEARCH_TIMEOUT_MS: z.coerce.number().optional(),
  LDAP_TLS_NO_VERIFY: z.enum(["true", "false"]).optional(),
  // Separate from CINC_CA_CERT: the directory and the Cinc server are
  // commonly different PKI trust roots.
  LDAP_CA_CERT: z.string().optional(),
  LDAP_CA_CERT_FILE: z.string().optional(),
});

export type LdapConfig = {
  url: string;
  baseDn: string;
  bindDn?: string;
  bindPassword?: string;
  userFilter: string;
  groupMembership: "direct" | "nested";
  searchTimeoutMs: number;
  tlsNoVerify: boolean;
  caCert?: string;
};

export type Config = {
  /** Both or neither: the optional first-boot server seed. */
  serverUrl?: string;
  webuiKey?: string;
  sessionSecret: string;
  caCert?: string;
  sslNoVerify: boolean;
  sessionTtlSeconds: number;
  /** undefined = decide from NODE_ENV; see lib/session.ts. */
  cookieSecure?: boolean;
  chefVersion: string;
  authActor?: string;
  dashboardDatabaseUrl: string;
  dashboardEncryptionKey: string;
  authMode: "local" | "ldap";
  /** Present only when authMode === "ldap". */
  ldap?: LdapConfig;
};

function readPem(path: string, label: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    throw new Error(
      `Invalid cinc-dashboard configuration — ${label} could not read ${path}: ${(e as Error).message}`,
    );
  }
}

/** Parse and validate the runtime configuration, failing fast and loud. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const r = schema.safeParse(env);
  const issues = r.success
    ? []
    : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);

  // The webui key may be inline (CINC_WEBUI_KEY) or a file (CINC_WEBUI_KEY_FILE).
  let webuiKey = env.CINC_WEBUI_KEY;
  if (!webuiKey && env.CINC_WEBUI_KEY_FILE) {
    webuiKey = readPem(env.CINC_WEBUI_KEY_FILE, "CINC_WEBUI_KEY_FILE");
  }
  // Either one alone can't seed a server, and silently skipping the seed
  // would hide the misconfiguration.
  if (Boolean(env.CINC_SERVER_URL) !== Boolean(webuiKey)) {
    issues.push(
      "CINC_SERVER_URL/CINC_WEBUI_KEY: set both (with CINC_WEBUI_KEY or CINC_WEBUI_KEY_FILE) or neither",
    );
  }

  // The session secret may be inline (SESSION_SECRET) or a file
  // (SESSION_SECRET_FILE). A file loses one trailing newline, since
  // `echo secret > file` adds one.
  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret && env.SESSION_SECRET_FILE) {
    sessionSecret = readPem(env.SESSION_SECRET_FILE, "SESSION_SECRET_FILE").replace(/\r?\n$/, "");
  }
  if (!sessionSecret) {
    issues.push("SESSION_SECRET: set SESSION_SECRET or SESSION_SECRET_FILE");
  } else if (sessionSecret.length < 32) {
    issues.push("SESSION_SECRET: must be >= 32 chars");
  }

  let caCert = env.CINC_CA_CERT;
  if (!caCert && env.CINC_CA_CERT_FILE) {
    caCert = readPem(env.CINC_CA_CERT_FILE, "CINC_CA_CERT_FILE");
  }

  if (!env.CINC_DASHBOARD_DATABASE_URL) {
    issues.push("CINC_DASHBOARD_DATABASE_URL: required");
  }

  // The encryption key may be inline (CINC_DASHBOARD_ENCRYPTION_KEY) or a file
  // (CINC_DASHBOARD_ENCRYPTION_KEY_FILE), same convention as SESSION_SECRET.
  let dashboardEncryptionKey = env.CINC_DASHBOARD_ENCRYPTION_KEY;
  if (!dashboardEncryptionKey && env.CINC_DASHBOARD_ENCRYPTION_KEY_FILE) {
    dashboardEncryptionKey = readPem(
      env.CINC_DASHBOARD_ENCRYPTION_KEY_FILE,
      "CINC_DASHBOARD_ENCRYPTION_KEY_FILE",
    ).replace(/\r?\n$/, "");
  }
  if (!dashboardEncryptionKey) {
    issues.push(
      "CINC_DASHBOARD_ENCRYPTION_KEY: set CINC_DASHBOARD_ENCRYPTION_KEY or CINC_DASHBOARD_ENCRYPTION_KEY_FILE",
    );
  } else if (dashboardEncryptionKey.length < 32) {
    issues.push("CINC_DASHBOARD_ENCRYPTION_KEY: must be >= 32 chars");
  }

  const authMode = env.AUTH_MODE === "ldap" ? "ldap" : "local";
  let ldapCaCert = env.LDAP_CA_CERT;
  let ldapBindPassword = env.LDAP_BIND_PASSWORD;
  if (authMode === "ldap") {
    if (!env.LDAP_URL) issues.push("LDAP_URL: required when AUTH_MODE=ldap");
    if (!env.LDAP_BASE_DN) issues.push("LDAP_BASE_DN: required when AUTH_MODE=ldap");

    if (!ldapCaCert && env.LDAP_CA_CERT_FILE) {
      ldapCaCert = readPem(env.LDAP_CA_CERT_FILE, "LDAP_CA_CERT_FILE");
    }

    if (!ldapBindPassword && env.LDAP_BIND_PASSWORD_FILE) {
      ldapBindPassword = readPem(env.LDAP_BIND_PASSWORD_FILE, "LDAP_BIND_PASSWORD_FILE");
    }
    // Exactly one of the pair set is the error; both or neither is fine.
    const bindPairCount = [env.LDAP_BIND_DN, ldapBindPassword].filter(Boolean).length;
    if (bindPairCount === 1) {
      issues.push("LDAP_BIND_DN/LDAP_BIND_PASSWORD: set both or neither (anonymous search bind is allowed)");
    }
  }

  if (!r.success || issues.length) {
    throw new Error(`Invalid cinc-dashboard configuration — ${issues.join("; ")}`);
  }
  const e = r.data;
  return {
    serverUrl: e.CINC_SERVER_URL?.replace(/\/$/, ""),
    webuiKey,
    sessionSecret: sessionSecret!,
    caCert,
    sslNoVerify: e.CINC_SSL_NO_VERIFY === "true",
    sessionTtlSeconds: e.SESSION_TTL_SECONDS ?? 28800,
    cookieSecure:
      e.SESSION_COOKIE_SECURE === undefined
        ? undefined
        : e.SESSION_COOKIE_SECURE === "true",
    chefVersion: e.CHEF_VERSION ?? "16.0.0",
    authActor: e.CINC_AUTH_ACTOR,
    dashboardDatabaseUrl: e.CINC_DASHBOARD_DATABASE_URL!,
    dashboardEncryptionKey: dashboardEncryptionKey!,
    authMode,
    ldap:
      authMode === "ldap"
        ? {
            url: e.LDAP_URL!,
            baseDn: e.LDAP_BASE_DN!,
            bindDn: e.LDAP_BIND_DN,
            bindPassword: ldapBindPassword,
            userFilter: e.LDAP_USER_FILTER ?? "(uid={{username}})",
            groupMembership: e.LDAP_GROUP_MEMBERSHIP ?? "direct",
            searchTimeoutMs: e.LDAP_SEARCH_TIMEOUT_MS ?? 5000,
            tlsNoVerify: e.LDAP_TLS_NO_VERIFY === "true",
            caCert: ldapCaCert,
          }
        : undefined,
  };
}

let cached: Config | null = null;

export function getConfig(): Config {
  if (!cached) cached = loadConfig(process.env);
  return cached;
}

/** Test-only: drop the memoized config. */
export function resetConfigCache(): void {
  cached = null;
}
