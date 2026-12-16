// Validation for the collector admin tabs' forms: shared by the client-side
// forms (to explain a problem before submitting) and their Server Actions,
// whose arguments are untyped at runtime and checked again here. The rules
// mirror cinc-collector's own (internal/api/keys.go, namespaces.go, and the
// retention route's documented bounds), which still has the last word.
// Client-safe: no "server-only" imports.
import {
  ALL_NAMESPACES,
  COLLECTOR_KEY_PRESETS,
  COLLECTOR_PERMISSIONS,
  expiryAfterDays,
  isNamespaceScoped,
  isValidNamespaceName,
  type CollectorGrant,
  type CollectorKeyPreset,
  type CollectorPermission,
} from "@/lib/collector/permissions";
import type { CreateCollectorKeyInput } from "@/lib/collector/library";
import {
  MAX_AGE_DAYS,
  MAX_KEEP_PER_NODE,
  RAW_MESSAGES_MODES,
  RESOURCES_KEPT_MODES,
  type ConvergeRunRetention,
  type RawMessagesMode,
  type ResourcesKeptMode,
  type RetentionSettings,
} from "@/lib/collector/retention";

/** The preset dropdown's value for "pick permissions one by one". */
export const CUSTOM_PERMISSIONS = "custom";

/** internal/api/keys.go's keyName. */
const KEY_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,99}$/;
export const KEY_NAME_RULE =
  "invalid key name: use 1 to 100 letters, digits, '_', '.', '@' or '-', starting with a letter or digit";

/** True if the collector would take `name` (already trimmed) as a key's name. */
export function isValidKeyName(name: string): boolean {
  return KEY_NAME.test(name);
}

export const NAMESPACE_NAME_RULE =
  "invalid namespace name: use 1 to 63 lowercase letters, digits, '_', '.' or '-', starting with a letter or digit";

/** The collector's cap on a key's or namespace's description. */
export const MAX_DESCRIPTION_LENGTH = 500;

/** The longest lifetime the form offers: ten years. "Never" is the way past it. */
export const MAX_KEY_LIFETIME_DAYS = 3650;

/** The new-key form's fields, as its Server Action receives them. */
export type KeyFormValues = {
  name: string;
  description: string;
  preset: CollectorKeyPreset | typeof CUSTOM_PERMISSIONS;
  /** Used only with CUSTOM_PERMISSIONS. */
  permissions: CollectorPermission[];
  /** For the publisher preset, and for custom namespace-scoped permissions. May hold ALL_NAMESPACES. */
  namespaces: string[];
  /** Whole days from now, or null for a key that never expires. */
  expiresInDays: number | null;
};

/** True if the chosen preset or permissions need namespaces picked. */
export function needsNamespaces(v: Pick<KeyFormValues, "preset" | "permissions">): boolean {
  if (v.preset === "publisher") return true;
  return v.preset === CUSTOM_PERMISSIONS && v.permissions.some(isNamespaceScoped);
}

type Parsed<T> = { ok: true; input: T } | { error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function trimmed(v: unknown): string | null {
  return typeof v === "string" ? v.trim() : null;
}

/** De-duplicated and valid, collapsed to just ALL_NAMESPACES if it's there; or an error. */
function parseNamespaces(raw: unknown): string[] | { error: string } {
  if (!Array.isArray(raw)) return { error: "namespaces must be a list" };
  const out: string[] = [];
  for (const ns of raw) {
    if (typeof ns !== "string" || (ns !== ALL_NAMESPACES && !isValidNamespaceName(ns))) {
      return { error: NAMESPACE_NAME_RULE };
    }
    if (!out.includes(ns)) out.push(ns);
  }
  return out.includes(ALL_NAMESPACES) ? [ALL_NAMESPACES] : out;
}

/** COLLECTOR_PERMISSIONS order, de-duplicated; or an error. */
function parsePermissions(raw: unknown): CollectorPermission[] | { error: string } {
  if (!Array.isArray(raw)) return { error: "permissions must be a list" };
  for (const p of raw) {
    if (!(COLLECTOR_PERMISSIONS as readonly unknown[]).includes(p)) return { error: `unknown permission ${String(p)}` };
  }
  return COLLECTOR_PERMISSIONS.filter((p) => raw.includes(p));
}

const NEEDS_NAMESPACE = "choose at least one namespace, or all namespaces";

/**
 * Checks the new-key form's values (untrusted: they arrive through a Server
 * Action) and builds createCollectorKey's input, field by field. The expiry
 * is worked out from `now` here, on the server, so it doesn't depend on the
 * browser's clock.
 */
export function toCreateKeyInput(raw: unknown, now: Date = new Date()): Parsed<CreateCollectorKeyInput> {
  if (!isRecord(raw)) return { error: "invalid input" };

  const name = trimmed(raw.name);
  if (name === null || !isValidKeyName(name)) return { error: KEY_NAME_RULE };

  const description = raw.description === undefined ? "" : trimmed(raw.description);
  if (description === null) return { error: "invalid description" };
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return { error: `description is longer than ${MAX_DESCRIPTION_LENGTH} characters` };
  }

  const days = raw.expiresInDays;
  if (
    days !== null &&
    (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_KEY_LIFETIME_DAYS)
  ) {
    return { error: `expiry must be a whole number of days from 1 to ${MAX_KEY_LIFETIME_DAYS}, or never` };
  }

  const common = {
    name,
    ...(description ? { description } : {}),
    ...(days !== null ? { expiresAt: expiryAfterDays(days, now) } : {}),
  };

  const preset = raw.preset;
  if (preset === CUSTOM_PERMISSIONS) {
    const permissions = parsePermissions(raw.permissions);
    if ("error" in permissions) return permissions;
    if (permissions.length === 0) return { error: "choose at least one permission" };
    let namespaces: string[] = [];
    if (permissions.some(isNamespaceScoped)) {
      const parsed = parseNamespaces(raw.namespaces);
      if ("error" in parsed) return parsed;
      if (parsed.length === 0) return { error: NEEDS_NAMESPACE };
      namespaces = parsed;
    }
    const grants: CollectorGrant[] = permissions.map((permission) =>
      isNamespaceScoped(permission) ? { permission, namespaces } : { permission },
    );
    return { ok: true, input: { ...common, permissions: grants } };
  }

  if (!(COLLECTOR_KEY_PRESETS as readonly unknown[]).includes(preset)) return { error: "unknown preset" };
  const chosen = preset as CollectorKeyPreset;
  if (chosen !== "publisher") return { ok: true, input: { ...common, preset: chosen } };

  const namespaces = parseNamespaces(raw.namespaces);
  if ("error" in namespaces) return namespaces;
  if (namespaces.length === 0) return { error: NEEDS_NAMESPACE };
  return { ok: true, input: { ...common, preset: chosen, namespaces } };
}

/** Checks the new-namespace form's values (untrusted, as above). */
export function toNamespaceInput(raw: unknown): Parsed<{ name: string; description: string }> {
  if (!isRecord(raw)) return { error: "invalid input" };
  const name = trimmed(raw.name);
  if (name === null || !isValidNamespaceName(name)) return { error: NAMESPACE_NAME_RULE };
  const description = raw.description === undefined ? "" : trimmed(raw.description);
  if (description === null) return { error: "invalid description" };
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return { error: `description is longer than ${MAX_DESCRIPTION_LENGTH} characters` };
  }
  return { ok: true, input: { name, description } };
}

/** A whole number from 0 to `max`, else null. NaN (a field that didn't parse) is refused like any other. */
function boundedWhole(v: unknown, max: number): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : null;
}

/**
 * Checks the retention form's values (untrusted, as above) and builds
 * updateCollectorRetention's input, field by field. The bounds are the
 * collector's: 0 to 10,000 kept per node, 0 to 3,650 days, 0 meaning no limit.
 * `convergeRuns.resources` is optional: the form leaves it out for a
 * collector older than 0.2.0, and so does the input built here.
 */
export function toRetentionInput(raw: unknown): Parsed<RetentionSettings> {
  if (!isRecord(raw) || !isRecord(raw.convergeRuns) || !isRecord(raw.complianceReports)) {
    return { error: "invalid input" };
  }
  const runs = raw.convergeRuns;
  const reports = raw.complianceReports;

  const fields: [unknown, number, string][] = [
    [runs.keepPerNode, MAX_KEEP_PER_NODE, "Converge runs kept per node"],
    [runs.maxAgeDays, MAX_AGE_DAYS, "The converge run age limit"],
    [reports.keepPerNode, MAX_KEEP_PER_NODE, "Compliance reports kept per node"],
    [reports.maxAgeDays, MAX_AGE_DAYS, "The compliance report age limit"],
  ];
  for (const [value, max, label] of fields) {
    if (boundedWhole(value, max) === null) {
      return { error: `${label} must be a whole number from 0 to ${max.toLocaleString("en-US")}` };
    }
  }
  if (!(RAW_MESSAGES_MODES as readonly unknown[]).includes(runs.rawMessages)) {
    return { error: `raw messages must be one of ${RAW_MESSAGES_MODES.join(", ")}` };
  }
  if (runs.resources !== undefined && !(RESOURCES_KEPT_MODES as readonly unknown[]).includes(runs.resources)) {
    return { error: `resources kept must be one of ${RESOURCES_KEPT_MODES.join(", ")}` };
  }

  const convergeRuns: ConvergeRunRetention = {
    keepPerNode: runs.keepPerNode as number,
    maxAgeDays: runs.maxAgeDays as number,
    rawMessages: runs.rawMessages as RawMessagesMode,
  };
  if (runs.resources !== undefined) convergeRuns.resources = runs.resources as ResourcesKeptMode;

  return {
    ok: true,
    input: {
      convergeRuns,
      complianceReports: {
        keepPerNode: reports.keepPerNode as number,
        maxAgeDays: reports.maxAgeDays as number,
      },
    },
  };
}
