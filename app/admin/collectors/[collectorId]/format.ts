// Labels for the collector admin tabs, and for the account page's list of
// Profile Publisher grants. Client-safe.
import {
  ALL_NAMESPACES,
  type CollectorGrant,
  type CollectorKeyPreset,
  type CollectorPermission,
} from "@/lib/collector/permissions";

/** A namespace as a person reads it: "*" is every namespace. */
export function namespaceLabel(namespace: string): string {
  return namespace === ALL_NAMESPACES ? "All namespaces (*)" : namespace;
}

/** e.g. "profiles:write on security, app", or "profiles:write on all namespaces". */
export function grantLabel(grant: CollectorGrant): string {
  const namespaces = grant.namespaces ?? [];
  if (namespaces.length === 0) return grant.permission;
  const where = namespaces.includes(ALL_NAMESPACES) ? "all namespaces" : namespaces.join(", ");
  return `${grant.permission} on ${where}`;
}

export const PERMISSION_DESCRIPTIONS: Record<CollectorPermission, string> = {
  "reports:write": "Send run and compliance reports",
  "reports:read": "Read nodes, runs and compliance reports",
  "profiles:read": "List namespaces and profiles, and download them",
  "profiles:write": "Publish profile versions, in the namespaces chosen below",
  "profiles:delete": "Delete profile versions, in the namespaces chosen below",
  "namespaces:admin": "Create and delete namespaces",
  "keys:admin": "Create, list and revoke keys",
  "retention:admin": "View and change how long runs and compliance reports are kept (collector 0.1.6 and later)",
};

export const PRESET_DESCRIPTIONS: Record<CollectorKeyPreset, string> = {
  server: "reports:write and profiles:read. For cinc-server-ng's forwarding key.",
  ingest: "reports:write. For a standalone inspec exec --reporter automate.",
  "read-only": "reports:read and profiles:read. For dashboards and auditors.",
  publisher:
    "profiles:read, plus profiles:write and profiles:delete on the namespaces chosen below. For people and CI pipelines that publish profiles.",
  admin: "Every permission, on every namespace. For cinc-dashboard and administrators.",
};

/** An ISO 8601 timestamp in the reader's terms, or `fallback` for none. Server components only (it uses the server's locale). */
export function formatWhen(iso: string | null, fallback = "—"): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}
