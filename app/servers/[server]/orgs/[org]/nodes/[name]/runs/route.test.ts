// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class Unauthorized extends Error {}
  class AccessDeniedError extends Error {}
  return { Unauthorized, AccessDeniedError, requireAccountId: vi.fn(), loadNodeRuns: vi.fn() };
});
vi.mock("@/lib/session", () => ({ requireAccountId: mocks.requireAccountId, Unauthorized: mocks.Unauthorized }));
vi.mock("@/lib/admin/access", () => ({ AccessDeniedError: mocks.AccessDeniedError }));
vi.mock("@/lib/collector/runs", () => ({ loadNodeRuns: mocks.loadNodeRuns }));

import { GET } from "./route";

const call = (name = "web01") =>
  GET(new Request(`https://dashboard.test/servers/s1/orgs/acme/nodes/${name}/runs`), {
    params: Promise.resolve({ server: "s1", org: "acme", name }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAccountId.mockResolvedValue("acct-1");
});

test("returns the node's runs as uncached JSON for the session account", async () => {
  mocks.loadNodeRuns.mockResolvedValue({ state: "empty" });
  const res = await call("web%2001");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  await expect(res.json()).resolves.toEqual({ state: "empty" });
  expect(mocks.loadNodeRuns).toHaveBeenCalledWith("acct-1", "s1", "acme", "web 01");
});

test("no session gets a JSON 401, not a redirect", async () => {
  mocks.requireAccountId.mockRejectedValue(new mocks.Unauthorized());
  const res = await call();
  expect(res.status).toBe(401);
  await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
  expect(mocks.loadNodeRuns).not.toHaveBeenCalled();
});

test("a role-grant denial is a soft 200 forbidden state", async () => {
  mocks.loadNodeRuns.mockRejectedValue(new mocks.AccessDeniedError());
  const res = await call();
  expect(res.status).toBe(200);
  await expect(res.json()).resolves.toEqual({ state: "forbidden" });
});
