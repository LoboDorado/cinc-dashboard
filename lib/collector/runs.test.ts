// @vitest-environment node
import { describe, expect, test, vi, beforeEach } from "vitest";
import { CollectorError } from "./errors";

const { requireObjectAccess, getCollectorsForServer, collectorRequest } = vi.hoisted(() => ({
  requireObjectAccess: vi.fn(),
  getCollectorsForServer: vi.fn(),
  collectorRequest: vi.fn(),
}));

vi.mock("../admin/access", () => ({ requireObjectAccess, AccessDeniedError: class AccessDeniedError extends Error {} }));
vi.mock("../admin/collectors", () => ({ getCollectorsForServer }));
vi.mock("./client", () => ({ collectorRequest }));

import { loadNodeRuns, loadConvergeRunById, toResource, toRunDetail, toRunError, toRunSummary } from "./runs";

const FAKE_CTX = { accountId: "account-1", onBehalfOf: "alice", serverId: "server-1", org: "acme" };

function fakeCollector(id: string, name = id) {
  return { id, name, baseUrl: `https://${id}.example.com`, bearerToken: "tok", tlsNoVerify: false };
}

function rawRun(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    RunID: "run-1",
    Org: "acme",
    NodeName: "web01",
    Status: "success",
    StartTime: "2026-12-16T10:00:00Z",
    EndTime: "2026-12-16T10:03:00Z",
    TotalResourceCount: 120,
    UpdatedResourceCount: 3,
    RunList: ["role[base]", "recipe[web::default]"],
    Resources: null,
    Error: null,
    RawMessage: null,
    ...overrides,
  } as Parameters<typeof toRunSummary>[0];
}

beforeEach(() => {
  requireObjectAccess.mockReset().mockResolvedValue(FAKE_CTX);
  getCollectorsForServer.mockReset();
  collectorRequest.mockReset();
});

describe("toRunSummary", () => {
  test("maps the collector's PascalCase fields", () => {
    expect(toRunSummary(rawRun())).toEqual({
      runId: "run-1",
      org: "acme",
      nodeName: "web01",
      status: "success",
      startTime: "2026-12-16T10:00:00Z",
      endTime: "2026-12-16T10:03:00Z",
      totalResourceCount: 120,
      updatedResourceCount: 3,
      resourcesKept: "all",
      runList: ["role[base]", "recipe[web::default]"],
      error: null,
    });
  });

  test("reads ResourcesKept (collector 0.2.0), and a missing or unknown one as all", () => {
    expect(toRunSummary(rawRun({ ResourcesKept: "changed" })).resourcesKept).toBe("changed");
    expect(toRunSummary(rawRun({ ResourcesKept: "all" })).resourcesKept).toBe("all");
    // A collector older than 0.2.0 doesn't send it.
    expect(toRunSummary(rawRun()).resourcesKept).toBe("all");
    expect(toRunSummary(rawRun({ ResourcesKept: null })).resourcesKept).toBe("all");
    expect(toRunSummary(rawRun({ ResourcesKept: "some" })).resourcesKept).toBe("all");
  });

  test("a run_start-only row has no end, counts or run list", () => {
    const run = toRunSummary(
      rawRun({ Status: "started", EndTime: null, TotalResourceCount: null, UpdatedResourceCount: null, RunList: null }),
    );
    expect(run).toMatchObject({
      status: "started",
      endTime: null,
      totalResourceCount: null,
      updatedResourceCount: null,
      runList: [],
    });
  });
});

describe("toRunError", () => {
  test("reads class, message, backtrace, and Chef's description with its sections", () => {
    expect(
      toRunError({
        class: "Chef::Exceptions::Package",
        message: "No candidate version available for nginx",
        backtrace: ["/opt/cinc/a.rb:1", 7, "/opt/cinc/b.rb:2"],
        description: {
          title: "Error executing action `install` on resource 'package[nginx]'",
          sections: [{ "Chef::Exceptions::Package": "No candidate version" }, { "Resource Declaration:": "# In web" }],
        },
      }),
    ).toEqual({
      class: "Chef::Exceptions::Package",
      message: "No candidate version available for nginx",
      backtrace: ["/opt/cinc/a.rb:1", "/opt/cinc/b.rb:2"],
      description: {
        title: "Error executing action `install` on resource 'package[nginx]'",
        sections: [
          { heading: "Chef::Exceptions::Package", text: "No candidate version" },
          { heading: "Resource Declaration:", text: "# In web" },
        ],
      },
    });
  });

  test("an empty description ({}) or a missing one has no title and no sections", () => {
    const fromEmpty = toRunError({ class: "RuntimeError", message: "boom", backtrace: null, description: {} });
    expect(fromEmpty).toEqual({
      class: "RuntimeError",
      message: "boom",
      backtrace: [],
      description: { title: "", sections: [] },
    });
    expect(toRunError({ class: "RuntimeError", message: "boom" })?.description).toEqual({ title: "", sections: [] });
  });

  test("a section whose text isn't a string is shown as JSON", () => {
    const err = toRunError({ class: "E", description: { sections: [{ Data: { a: 1 } }, "loose text"] } });
    expect(err?.description.sections).toEqual([
      { heading: "Data", text: JSON.stringify({ a: 1 }, null, 2) },
      { heading: "", text: "loose text" },
    ]);
  });

  test("null, a non-object, or an error with nothing in it is no error", () => {
    expect(toRunError(null)).toBeNull();
    expect(toRunError("boom")).toBeNull();
    expect(toRunError({})).toBeNull();
    expect(toRunError({ class: "", message: "", backtrace: [], description: {} })).toBeNull();
  });
});

describe("toResource", () => {
  test("maps the snake_case wire fields and parses the duration", () => {
    expect(
      toResource({
        type: "template",
        name: "/etc/motd",
        id: "/etc/motd",
        before: { mode: "0644" },
        after: { mode: "0600" },
        duration: "125",
        delta: "--- a\n+++ b",
        ignore_failure: false,
        result: "create",
        status: "updated",
        cookbook_name: "base",
        cookbook_version: "1.2.3",
        recipe_name: "motd",
      }),
    ).toEqual({
      type: "template",
      name: "/etc/motd",
      id: "/etc/motd",
      before: { mode: "0644" },
      after: { mode: "0600" },
      durationMs: 125,
      delta: "--- a\n+++ b",
      ignoreFailure: false,
      result: "create",
      status: "updated",
      cookbookName: "base",
      cookbookVersion: "1.2.3",
      recipeName: "motd",
      conditional: "",
      errorMessage: "",
      error: null,
    });
  });

  test("ignore_failure is true, 'quiet', or false", () => {
    expect(toResource({ ignore_failure: true }).ignoreFailure).toBe(true);
    expect(toResource({ ignore_failure: "quiet" }).ignoreFailure).toBe("quiet");
    expect(toResource({ ignore_failure: null }).ignoreFailure).toBe(false);
    expect(toResource({}).ignoreFailure).toBe(false);
  });

  test("an empty or unparseable duration is null; omitted fields are empty", () => {
    const r = toResource({ type: "execute", name: "x", duration: "", status: "unprocessed" });
    expect(r.durationMs).toBeNull();
    expect(toResource({ duration: "soon" }).durationMs).toBeNull();
    expect(r).toMatchObject({ cookbookName: "", cookbookVersion: "", recipeName: "", before: null, after: null });
    expect(toResource(null)).toMatchObject({ type: "", name: "", status: "" });
  });

  test("keeps a skipped resource's conditional and a failed one's message", () => {
    expect(toResource({ status: "skipped", conditional: "not_if { true }" }).conditional).toBe("not_if { true }");
    expect(toResource({ status: "failed", error_message: "exit 1" }).errorMessage).toBe("exit 1");
  });
});

describe("toRunDetail", () => {
  test("adds the run's resources in the order sent, and drops RawMessage", () => {
    const detail = toRunDetail(
      rawRun({
        Resources: [
          { type: "package", name: "nginx", status: "up-to-date" },
          { type: "service", name: "nginx", status: "updated" },
        ],
        RawMessage: { node: { huge: true } },
      }),
    );
    expect(detail.resources.map((r) => `${r.type}[${r.name}]`)).toEqual(["package[nginx]", "service[nginx]"]);
    expect(detail).not.toHaveProperty("rawMessage");
    expect(detail).not.toHaveProperty("RawMessage");
  });

  test("a run with no resources (null) has an empty list", () => {
    expect(toRunDetail(rawRun({ Resources: null })).resources).toEqual([]);
  });

  test("a trimmed run keeps its stored resources, its counts as sent, and says it was trimmed", () => {
    const detail = toRunDetail(
      rawRun({
        ResourcesKept: "changed",
        TotalResourceCount: 1240,
        UpdatedResourceCount: 11,
        Resources: [
          { type: "template", name: "/etc/motd", status: "updated" },
          { type: "execute", name: "reload", status: "failed" },
        ],
      }),
    );
    expect(detail).toMatchObject({ resourcesKept: "changed", totalResourceCount: 1240, updatedResourceCount: 11 });
    expect(detail.resources.map((r) => r.status)).toEqual(["updated", "failed"]);
  });
});

describe("loadNodeRuns", () => {
  test("returns no_collector when nothing is linked to the server", async () => {
    getCollectorsForServer.mockResolvedValue([]);
    await expect(loadNodeRuns("account-1", "server-1", "acme", "web01")).resolves.toEqual({ state: "no_collector" });
    expect(collectorRequest).not.toHaveBeenCalled();
  });

  test("checks node read access, and asks each collector for the newest 50 runs, audited", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockResolvedValue([]);
    await loadNodeRuns("account-1", "server-1", "acme", "web01");
    expect(requireObjectAccess).toHaveBeenCalledWith("account-1", "server-1", "acme", "nodes", "read");
    expect(collectorRequest).toHaveBeenCalledWith(
      expect.objectContaining({ collectorId: "c1" }),
      { accountId: "account-1", onBehalfOf: "alice", serverId: "server-1", org: "acme" },
      { method: "GET", path: "/api/v0/nodes/web01/runs", query: { limit: 50 }, auditAction: "collector_run.list" },
    );
  });

  test("a 200 [] response is a normal empty result, not an error", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockResolvedValue([]);
    await expect(loadNodeRuns("account-1", "server-1", "acme", "web01")).resolves.toEqual({ state: "empty" });
  });

  test("merges runs across collectors, newest first, capped at the limit", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1"), fakeCollector("c2")]);
    collectorRequest
      .mockResolvedValueOnce([
        rawRun({ RunID: "r-old", StartTime: "2026-12-14T00:00:00Z" }),
        rawRun({ RunID: "r-mid", StartTime: "2026-12-15T00:00:00Z" }),
      ])
      .mockResolvedValueOnce([rawRun({ RunID: "r-new", StartTime: "2026-12-16T00:00:00Z" })]);
    const result = await loadNodeRuns("account-1", "server-1", "acme", "web01", 2);
    expect(result.state).toBe("runs");
    if (result.state === "runs") expect(result.runs.map((r) => r.runId)).toEqual(["r-new", "r-mid"]);
  });

  test("drops runs a collector returned for another org or node", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockResolvedValue([rawRun({ Org: "other" }), rawRun({ RunID: "r2", NodeName: "db01" })]);
    await expect(loadNodeRuns("account-1", "server-1", "acme", "web01")).resolves.toEqual({ state: "empty" });
  });

  test("every collector failing is an error, not a misleading empty", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockRejectedValue(new CollectorError(500, { error: ["failed to list runs"] }));
    await expect(loadNodeRuns("account-1", "server-1", "acme", "web01")).resolves.toEqual({
      state: "error",
      reason: "collector error (500)",
    });
  });

  test("an unreachable collector is explained as such", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockRejectedValue(new TypeError("fetch failed"));
    await expect(loadNodeRuns("account-1", "server-1", "acme", "web01")).resolves.toEqual({
      state: "error",
      reason: "collector unreachable",
    });
  });

  test("one collector failing doesn't hide another's runs", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1"), fakeCollector("c2")]);
    collectorRequest.mockRejectedValueOnce(new CollectorError(500, null)).mockResolvedValueOnce([rawRun()]);
    const result = await loadNodeRuns("account-1", "server-1", "acme", "web01");
    expect(result.state).toBe("runs");
  });

  test("propagates AccessDeniedError for the caller to translate", async () => {
    const { AccessDeniedError } = await import("../admin/access");
    requireObjectAccess.mockRejectedValue(new AccessDeniedError());
    await expect(loadNodeRuns("account-1", "server-1", "acme", "web01")).rejects.toBeInstanceOf(AccessDeniedError);
    expect(getCollectorsForServer).not.toHaveBeenCalled();
  });
});

describe("loadConvergeRunById", () => {
  test("returns no_collector when nothing is linked to the server", async () => {
    getCollectorsForServer.mockResolvedValue([]);
    await expect(loadConvergeRunById("account-1", "server-1", "acme", "web01", "run-1")).resolves.toEqual({
      state: "no_collector",
    });
  });

  test("fetches the run by id, audited, and returns it with its resources", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockResolvedValue(rawRun({ Resources: [{ type: "file", name: "/tmp/x", status: "updated" }] }));
    const result = await loadConvergeRunById("account-1", "server-1", "acme", "web01", "run-1");
    expect(requireObjectAccess).toHaveBeenCalledWith("account-1", "server-1", "acme", "nodes", "read");
    expect(collectorRequest).toHaveBeenCalledWith(
      expect.objectContaining({ collectorId: "c1" }),
      { accountId: "account-1", onBehalfOf: "alice", serverId: "server-1", org: "acme" },
      { method: "GET", path: "/api/v0/runs/run-1", auditAction: "collector_run.get" },
    );
    expect(result.state).toBe("found");
    if (result.state === "found") expect(result.run.resources).toHaveLength(1);
  });

  test("a run for another org or node is a miss, not a match", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    collectorRequest.mockResolvedValueOnce(rawRun({ NodeName: "db01" }));
    await expect(loadConvergeRunById("account-1", "server-1", "acme", "web01", "run-1")).resolves.toEqual({
      state: "not_found",
    });
    collectorRequest.mockResolvedValueOnce(rawRun({ Org: "other" }));
    await expect(loadConvergeRunById("account-1", "server-1", "acme", "web01", "run-1")).resolves.toEqual({
      state: "not_found",
    });
  });

  test("a 404 from one collector tries the next", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1"), fakeCollector("c2")]);
    collectorRequest
      .mockRejectedValueOnce(new CollectorError(404, { error: ["run not found"] }))
      .mockResolvedValueOnce(rawRun());
    const result = await loadConvergeRunById("account-1", "server-1", "acme", "web01", "run-1");
    expect(result.state).toBe("found");
    expect(collectorRequest).toHaveBeenCalledTimes(2);
  });

  test("a non-404 failure stops at once rather than masking an outage", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1"), fakeCollector("c2")]);
    collectorRequest.mockRejectedValue(new CollectorError(500, null));
    await expect(loadConvergeRunById("account-1", "server-1", "acme", "web01", "run-1")).resolves.toEqual({
      state: "error",
      reason: "collector error (500)",
    });
    expect(collectorRequest).toHaveBeenCalledTimes(1);
  });

  test("a run id that would change the request path is refused before any request", async () => {
    getCollectorsForServer.mockResolvedValue([fakeCollector("c1")]);
    await expect(loadConvergeRunById("account-1", "server-1", "acme", "web01", "../keys")).rejects.toThrow(
      /unsafe request path/,
    );
    expect(collectorRequest).not.toHaveBeenCalled();
  });
});
