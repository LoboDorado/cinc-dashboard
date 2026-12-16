// Cinc Collector's API key permission model and naming rules, as its
// docs/API.md and internal/auth/permissions.go define them. Pure and free of
// "server-only", so a client-side form (a key's permission checkboxes, a
// namespace field) can use the same lists and checks; the collector still
// decides.

/** As a grant's namespace: every namespace in the org. */
export const ALL_NAMESPACES = "*";

/**
 * Every permission a key can hold, in the collector's display order.
 * `retention:admin` (view and change the org's retention settings) is new in
 * collector 0.1.6, whose admin preset includes it; an older collector
 * refuses it as unknown.
 */
export const COLLECTOR_PERMISSIONS = [
  "reports:write",
  "reports:read",
  "profiles:read",
  "profiles:write",
  "profiles:delete",
  "namespaces:admin",
  "keys:admin",
  "retention:admin",
] as const;

export type CollectorPermission = (typeof COLLECTOR_PERMISSIONS)[number];

/**
 * The presets a key can be created from, in display order: `server`
 * (reports:write, profiles:read), `ingest` (reports:write), `read-only`
 * (reports:read, profiles:read), `publisher` (profiles:read, plus
 * profiles:write and profiles:delete on given namespaces), `admin`
 * (everything, every namespace).
 */
export const COLLECTOR_KEY_PRESETS = ["server", "ingest", "read-only", "publisher", "admin"] as const;

export type CollectorKeyPreset = (typeof COLLECTOR_KEY_PRESETS)[number];

/**
 * One permission a key holds. `namespaces` lists what a namespace-scoped
 * permission covers (or `[ALL_NAMESPACES]`); it's absent for the rest.
 */
export type CollectorGrant = {
  permission: CollectorPermission;
  namespaces?: string[];
};

/** True for the permissions whose grants name namespaces: profiles:write and profiles:delete. */
export function isNamespaceScoped(permission: CollectorPermission): boolean {
  return permission === "profiles:write" || permission === "profiles:delete";
}

/**
 * The permissions the `admin` preset holds that `grants` don't, a
 * namespace-scoped one counting as held only on every namespace. Empty for
 * an admin key -- the dashboard's own key should be one, and its collector
 * page warns otherwise.
 */
export function missingAdminPermissions(grants: readonly CollectorGrant[]): CollectorPermission[] {
  return COLLECTOR_PERMISSIONS.filter(
    (p) =>
      !grants.some(
        (g) => g.permission === p && (!isNamespaceScoped(p) || (g.namespaces ?? []).includes(ALL_NAMESPACES)),
      ),
  );
}

/** How long a key the dashboard creates lasts unless someone picks otherwise. */
export const DEFAULT_KEY_LIFETIME_DAYS = 90;

/** An ISO 8601 timestamp `days` days after `now`, for a new key's `expiresAt`. */
export function expiryAfterDays(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

// internal/auth/permissions.go's namespaceName: one URL path segment and one
// storage-key segment.
const NAMESPACE_NAME = /^[a-z0-9][a-z0-9_.-]{0,62}$/;

/**
 * True if `name` could name a collector namespace: 1 to 63 lowercase letters,
 * digits, "_", "." or "-", starting with a letter or digit. Not
 * `ALL_NAMESPACES`, which is a grant's wildcard, never a namespace.
 */
export function isValidNamespaceName(name: string): boolean {
  return NAMESPACE_NAME.test(name);
}
