import { expect, test } from "vitest";
import {
  ALL_NAMESPACES,
  COLLECTOR_KEY_PRESETS,
  COLLECTOR_PERMISSIONS,
  DEFAULT_KEY_LIFETIME_DAYS,
  expiryAfterDays,
  isNamespaceScoped,
  isValidNamespaceName,
  missingAdminPermissions,
  type CollectorGrant,
} from "./permissions";

test("accepts namespace names the collector accepts", () => {
  for (const ok of ["security", "a", "0day", "team_a.prod-1", "x".repeat(63)]) {
    expect(isValidNamespaceName(ok), ok).toBe(true);
  }
});

test("refuses namespace names the collector refuses, and the all-namespaces wildcard", () => {
  for (const bad of ["", "Security", "-lead", "_lead", ".lead", "a/b", "a b", "x".repeat(64), "..", ALL_NAMESPACES]) {
    expect(isValidNamespaceName(bad), bad).toBe(false);
  }
});

test("lists the collector's permissions and presets in its display order", () => {
  expect(COLLECTOR_PERMISSIONS).toEqual([
    "reports:write",
    "reports:read",
    "profiles:read",
    "profiles:write",
    "profiles:delete",
    "namespaces:admin",
    "keys:admin",
    "retention:admin",
  ]);
  expect(COLLECTOR_KEY_PRESETS).toEqual(["server", "ingest", "read-only", "publisher", "admin"]);
});

test("only profiles:write and profiles:delete are namespace-scoped", () => {
  expect(COLLECTOR_PERMISSIONS.filter(isNamespaceScoped)).toEqual(["profiles:write", "profiles:delete"]);
});

const ADMIN: CollectorGrant[] = [
  { permission: "reports:write" },
  { permission: "reports:read" },
  { permission: "profiles:read" },
  { permission: "profiles:write", namespaces: ["*"] },
  { permission: "profiles:delete", namespaces: ["*"] },
  { permission: "namespaces:admin" },
  { permission: "keys:admin" },
  { permission: "retention:admin" },
];

test("missingAdminPermissions is empty for the admin preset's grants", () => {
  expect(missingAdminPermissions(ADMIN)).toEqual([]);
});

test("missingAdminPermissions names what a weaker key lacks, counting namespace-limited grants as lacking", () => {
  expect(
    missingAdminPermissions([
      { permission: "reports:read" },
      { permission: "profiles:read" },
      { permission: "profiles:write", namespaces: ["security"] },
    ]),
  ).toEqual(["reports:write", "profiles:write", "profiles:delete", "namespaces:admin", "keys:admin", "retention:admin"]);
  expect(missingAdminPermissions([])).toEqual(COLLECTOR_PERMISSIONS);
});

test("expiryAfterDays is an ISO timestamp that many days on, defaulting to the 90-day key lifetime", () => {
  const now = new Date("2026-12-11T15:00:00.000Z");
  expect(DEFAULT_KEY_LIFETIME_DAYS).toBe(90);
  expect(expiryAfterDays(DEFAULT_KEY_LIFETIME_DAYS, now)).toBe("2027-03-11T15:00:00.000Z");
  expect(expiryAfterDays(1, now)).toBe("2026-12-12T15:00:00.000Z");
});
