import { describe, expect, test } from "vitest";
import { pruneSummary, toResourcesKept, type RetentionPrune } from "./retention";

describe("toResourcesKept", () => {
  test("keeps the two known modes, and reads anything else, or nothing, as all", () => {
    expect(toResourcesKept("all")).toBe("all");
    expect(toResourcesKept("changed")).toBe("changed");
    expect(toResourcesKept(undefined)).toBe("all");
    expect(toResourcesKept(null)).toBe("all");
    expect(toResourcesKept("CHANGED")).toBe("all");
    expect(toResourcesKept(1)).toBe("all");
  });
});

describe("pruneSummary", () => {
  const prune: RetentionPrune = {
    at: "2026-12-16T16:00:00Z",
    convergeRunsDeleted: 1200,
    complianceReportsDeleted: 1,
    rawMessagesCleared: 0,
    resourcesTrimmed: null,
    error: "",
  };
  const n = (v: number) => v.toLocaleString();

  test("from a collector older than 0.2.0, says nothing of trimmed resources", () => {
    expect(pruneSummary(prune)).toBe(
      `deleted ${n(1200)} converge runs and 1 compliance report, and cleared 0 raw messages`,
    );
  });

  test("from collector 0.2.0, adds the runs it trimmed, even none", () => {
    expect(pruneSummary({ ...prune, resourcesTrimmed: 80 })).toBe(
      `deleted ${n(1200)} converge runs and 1 compliance report, cleared 0 raw messages, and trimmed 80 runs to their changed and failed resources`,
    );
    expect(pruneSummary({ ...prune, resourcesTrimmed: 1 })).toMatch(/trimmed 1 run to its changed/);
    expect(pruneSummary({ ...prune, resourcesTrimmed: 0 })).toMatch(/trimmed 0 runs to their/);
  });
});
