// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  countByStatus,
  hasState,
  keptResourcesNote,
  recipeLabel,
  resourceLabel,
  resourceStatusLabel,
  runStatusLabel,
  summarizeMessage,
} from "./run-format";

describe("runStatusLabel", () => {
  test("names success, failure, and a run with no reported end", () => {
    expect(runStatusLabel("success")).toBe("Success");
    expect(runStatusLabel("failure")).toBe("Failed");
    expect(runStatusLabel("started")).toBe("No end reported");
  });

  test("shows any other status as itself", () => {
    expect(runStatusLabel("aborted")).toBe("aborted");
    expect(runStatusLabel("")).toBe("Unknown");
  });
});

describe("resourceStatusLabel", () => {
  test("names chef-client's resource statuses, and shows others as themselves", () => {
    expect(resourceStatusLabel("up-to-date")).toBe("Up to date");
    expect(resourceStatusLabel("unprocessed")).toBe("Unprocessed");
    expect(resourceStatusLabel("weird")).toBe("weird");
    expect(resourceStatusLabel("")).toBe("Unknown");
  });
});

describe("countByStatus", () => {
  test("counts each status, known ones first in a fixed order, then others as first seen", () => {
    const statuses = ["up-to-date", "updated", "zzz", "up-to-date", "failed", "aaa", "up-to-date"];
    expect(countByStatus(statuses.map((status) => ({ status })))).toEqual([
      { status: "failed", count: 1 },
      { status: "updated", count: 1 },
      { status: "up-to-date", count: 3 },
      { status: "zzz", count: 1 },
      { status: "aaa", count: 1 },
    ]);
  });

  test("is empty for no resources", () => {
    expect(countByStatus([])).toEqual([]);
  });
});

describe("resourceLabel and recipeLabel", () => {
  test("name a resource as type[name]", () => {
    expect(resourceLabel({ type: "package", name: "nginx" })).toBe("package[nginx]");
  });

  test("name its recipe as cookbook::recipe, or whatever part was sent", () => {
    expect(recipeLabel({ cookbookName: "web", recipeName: "default" })).toBe("web::default");
    expect(recipeLabel({ cookbookName: "web", recipeName: "" })).toBe("web");
    expect(recipeLabel({ cookbookName: "", recipeName: "" })).toBe("");
  });
});

describe("summarizeMessage", () => {
  test("keeps a message's first non-blank line", () => {
    expect(summarizeMessage("\n  Expected process to exit with [0], but received '1'\n---- Begin output ----")).toBe(
      "Expected process to exit with [0], but received '1'",
    );
  });

  test("cuts a long line to the limit with an ellipsis", () => {
    const out = summarizeMessage("x".repeat(200), 20);
    expect(out).toHaveLength(20);
    expect(out.endsWith("…")).toBe(true);
  });

  test("is empty for a blank message", () => {
    expect(summarizeMessage("  \n ")).toBe("");
  });
});

describe("hasState", () => {
  test("is false for null and empty objects or lists, true otherwise", () => {
    expect(hasState(null)).toBe(false);
    expect(hasState(undefined)).toBe(false);
    expect(hasState({})).toBe(false);
    expect(hasState([])).toBe(false);
    expect(hasState({ mode: "0644" })).toBe(true);
    expect(hasState(["a"])).toBe(true);
    expect(hasState("text")).toBe(true);
  });
});

describe("keptResourcesNote", () => {
  test("says how many were kept of the run's total", () => {
    expect(keptResourcesNote(12, 1240)).toBe(
      `Only changed and failed resources were kept for this run: 12 of ${(1240).toLocaleString()}.`,
    );
    expect(keptResourcesNote(0, 87)).toBe("Only changed and failed resources were kept for this run: 0 of 87.");
  });

  test("without a total, says only how many were kept", () => {
    expect(keptResourcesNote(3, null)).toBe("Only changed and failed resources were kept for this run: 3.");
  });
});
