// @vitest-environment node
import { describe, expect, test } from "vitest";
import { expiryAfterDays } from "@/lib/collector/permissions";
import { needsNamespaces, toCreateKeyInput, toNamespaceInput, toRetentionInput, type KeyFormValues } from "./input";

const now = new Date("2026-12-11T12:00:00Z");

const base: KeyFormValues = {
  name: "ci-publisher",
  description: "",
  preset: "read-only",
  permissions: [],
  namespaces: [],
  expiresInDays: 90,
};

function ok(raw: unknown) {
  const res = toCreateKeyInput(raw, now);
  if ("error" in res) throw new Error(`expected success, got: ${res.error}`);
  return res.input;
}

function refused(raw: unknown): string {
  const res = toCreateKeyInput(raw, now);
  if (!("error" in res)) throw new Error("expected a refusal");
  return res.error;
}

describe("toCreateKeyInput", () => {
  test("a preset key expires the given number of days from now, and sends no namespaces", () => {
    expect(ok({ ...base, namespaces: ["security"] })).toEqual({
      name: "ci-publisher",
      preset: "read-only",
      expiresAt: expiryAfterDays(90, now),
    });
  });

  test("trims the name and description, and sends a description only when given", () => {
    expect(ok({ ...base, name: "  ci  ", description: "  for CI  " })).toEqual({
      name: "ci",
      description: "for CI",
      preset: "read-only",
      expiresAt: expiryAfterDays(90, now),
    });
  });

  test("a key that never expires has no expiresAt", () => {
    expect(ok({ ...base, expiresInDays: null })).toEqual({ name: "ci-publisher", preset: "read-only" });
  });

  test("the publisher preset carries its namespaces, de-duplicated", () => {
    expect(ok({ ...base, preset: "publisher", namespaces: ["security", "app", "security"] })).toEqual({
      name: "ci-publisher",
      preset: "publisher",
      namespaces: ["security", "app"],
      expiresAt: expiryAfterDays(90, now),
    });
  });

  test("choosing all namespaces collapses the list to *", () => {
    expect(ok({ ...base, preset: "publisher", namespaces: ["security", "*"] }).namespaces).toEqual(["*"]);
  });

  test("the publisher preset needs a namespace", () => {
    expect(refused({ ...base, preset: "publisher", namespaces: [] })).toMatch(/namespace/);
  });

  test("custom permissions become grants in the collector's order, with namespaces only on the scoped ones", () => {
    expect(
      ok({
        ...base,
        preset: "custom",
        permissions: ["profiles:write", "reports:read", "profiles:write"],
        namespaces: ["security"],
      }),
    ).toEqual({
      name: "ci-publisher",
      permissions: [
        { permission: "reports:read" },
        { permission: "profiles:write", namespaces: ["security"] },
      ],
      expiresAt: expiryAfterDays(90, now),
    });
  });

  test("custom permissions without a namespace-scoped one ignore the namespaces", () => {
    expect(ok({ ...base, preset: "custom", permissions: ["keys:admin"], namespaces: ["security"] }).permissions).toEqual([
      { permission: "keys:admin" },
    ]);
  });

  test("custom permissions need at least one permission", () => {
    expect(refused({ ...base, preset: "custom", permissions: [] })).toMatch(/permission/);
  });

  test("a namespace-scoped custom permission needs a namespace", () => {
    expect(refused({ ...base, preset: "custom", permissions: ["profiles:delete"], namespaces: [] })).toMatch(
      /namespace/,
    );
  });

  test.each([
    ["a missing body", null],
    ["a non-object body", "x"],
    ["an empty name", { ...base, name: "  " }],
    ["a name starting with punctuation", { ...base, name: "-ci" }],
    ["a name with a space", { ...base, name: "ci key" }],
    ["a 101-character name", { ...base, name: "a".repeat(101) }],
    ["a non-string name", { ...base, name: 42 }],
    ["a description over 500 characters", { ...base, description: "x".repeat(501) }],
    ["an unknown preset", { ...base, preset: "root" }],
    ["an unknown permission", { ...base, preset: "custom", permissions: ["reports:delete"] }],
    ["permissions that aren't a list", { ...base, preset: "custom", permissions: "keys:admin" }],
    ["an invalid namespace", { ...base, preset: "publisher", namespaces: ["Security"] }],
    ["namespaces that aren't a list", { ...base, preset: "publisher", namespaces: "security" }],
    ["zero days", { ...base, expiresInDays: 0 }],
    ["a fractional number of days", { ...base, expiresInDays: 1.5 }],
    ["more than ten years", { ...base, expiresInDays: 3651 }],
    ["days as a string", { ...base, expiresInDays: "90" }],
  ])("refuses %s", (_label, raw) => {
    expect(refused(raw)).not.toBe("");
  });
});

describe("needsNamespaces", () => {
  test("is true for the publisher preset and for custom namespace-scoped permissions only", () => {
    expect(needsNamespaces({ preset: "publisher", permissions: [] })).toBe(true);
    expect(needsNamespaces({ preset: "admin", permissions: [] })).toBe(false);
    expect(needsNamespaces({ preset: "custom", permissions: ["reports:read"] })).toBe(false);
    expect(needsNamespaces({ preset: "custom", permissions: ["reports:read", "profiles:write"] })).toBe(true);
  });
});

describe("toNamespaceInput", () => {
  test("trims the name and description", () => {
    expect(toNamespaceInput({ name: " security ", description: " baselines " })).toEqual({
      ok: true,
      input: { name: "security", description: "baselines" },
    });
  });

  test.each([
    ["a missing body", undefined],
    ["an uppercase name", { name: "Security", description: "" }],
    ["*", { name: "*", description: "" }],
    ["a non-string name", { name: 1, description: "" }],
    ["a description over 500 characters", { name: "security", description: "x".repeat(501) }],
  ])("refuses %s", (_label, raw) => {
    expect(toNamespaceInput(raw)).toEqual({ error: expect.any(String) });
  });
});

describe("toRetentionInput", () => {
  const valid = {
    convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "latest" },
    complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
  };

  test("takes the five settings, and only them", () => {
    expect(
      toRetentionInput({
        ...valid,
        extra: 1,
        convergeRuns: { ...valid.convergeRuns, extra: 2 },
      }),
    ).toEqual({ ok: true, input: valid });
  });

  test("takes 0 (no limit) and the collector's upper bounds", () => {
    const edge = {
      convergeRuns: { keepPerNode: 10000, maxAgeDays: 3650, rawMessages: "none" },
      complianceReports: { keepPerNode: 0, maxAgeDays: 0 },
    };
    expect(toRetentionInput(edge)).toEqual({ ok: true, input: edge });
  });

  test("refuses a count that's negative, fractional, too big, or not a number, naming the field", () => {
    const bad = (path: "runsKeep" | "runsAge" | "reportsKeep" | "reportsAge", value: unknown) => {
      const v = structuredClone(valid) as Record<string, Record<string, unknown>>;
      if (path === "runsKeep") v.convergeRuns.keepPerNode = value;
      if (path === "runsAge") v.convergeRuns.maxAgeDays = value;
      if (path === "reportsKeep") v.complianceReports.keepPerNode = value;
      if (path === "reportsAge") v.complianceReports.maxAgeDays = value;
      const res = toRetentionInput(v);
      if (!("error" in res)) throw new Error("expected a refusal");
      return res.error;
    };
    expect(bad("runsKeep", -1)).toBe("Converge runs kept per node must be a whole number from 0 to 10,000");
    expect(bad("runsKeep", 10001)).toMatch(/Converge runs kept per node/);
    expect(bad("runsAge", 1.5)).toBe("The converge run age limit must be a whole number from 0 to 3,650");
    expect(bad("reportsKeep", Number.NaN)).toMatch(/Compliance reports kept per node/);
    expect(bad("reportsAge", "30")).toMatch(/compliance report age limit/);
    expect(bad("reportsAge", 3651)).toMatch(/compliance report age limit/);
  });

  test("refuses an unknown raw messages mode", () => {
    expect(
      toRetentionInput({ ...valid, convergeRuns: { ...valid.convergeRuns, rawMessages: "some" } }),
    ).toEqual({ error: "raw messages must be one of all, latest, none" });
  });

  test("takes the resources setting (collector 0.2.0) when it's there", () => {
    for (const resources of ["all", "changed"]) {
      const v = { ...valid, convergeRuns: { ...valid.convergeRuns, resources } };
      expect(toRetentionInput(v)).toEqual({ ok: true, input: v });
    }
  });

  test("leaves the resources setting out when the form did, for a collector older than 0.2.0", () => {
    const res = toRetentionInput(valid);
    if (!("ok" in res)) throw new Error("expected the input");
    expect(res.input.convergeRuns).not.toHaveProperty("resources");
  });

  test("refuses an unknown resources setting, or null", () => {
    for (const resources of ["some", "", null, 1, ["changed"]]) {
      expect(toRetentionInput({ ...valid, convergeRuns: { ...valid.convergeRuns, resources } })).toEqual({
        error: "resources kept must be one of all, changed",
      });
    }
  });

  test("refuses anything not shaped like the form", () => {
    expect(toRetentionInput(null)).toEqual({ error: "invalid input" });
    expect(toRetentionInput({ convergeRuns: valid.convergeRuns })).toEqual({ error: "invalid input" });
  });
});
