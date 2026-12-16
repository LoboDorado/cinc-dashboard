// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import type { RoleGrant } from "@/lib/admin/policy";

const mocks = vi.hoisted(() => ({
  loadGrants: vi.fn(),
  listRegisteredCollectors: vi.fn(),
  getRegisteredCollector: vi.fn(),
  listPublishableCollectorIds: vi.fn(),
  recordAudit: vi.fn(),
}));

vi.mock("@/lib/admin/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/access")>()),
  loadGrants: mocks.loadGrants,
}));
vi.mock("@/lib/admin/collectors", () => ({
  listRegisteredCollectors: mocks.listRegisteredCollectors,
  getRegisteredCollector: mocks.getRegisteredCollector,
}));
vi.mock("@/lib/admin/profile-publishers", () => ({ listPublishableCollectorIds: mocks.listPublishableCollectorIds }));
vi.mock("@/lib/db/audit", () => ({ recordAudit: mocks.recordAudit }));

import { AccessDeniedError } from "@/lib/admin/access";
import { canViewCollector, listVisibleCollectors, requireCollectorViewer } from "./visibility";

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";
const C3 = "33333333-3333-4333-8333-333333333333";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function collector(id: string, name: string, linkedServerIds: string[]) {
  return {
    id,
    name,
    baseUrl: "https://collector.test",
    hasCaCert: false,
    tlsNoVerify: false,
    linkedServerIds,
    createdAt: "",
    updatedAt: "",
  };
}

const COLLECTORS = [
  collector(C1, "alpha", [S1]),
  collector(C2, "beta", [S2]),
  collector(C3, "gamma", []),
];

const orgViewerOnS1: RoleGrant = { role: "org_viewer", serverId: S1, org: "acme", objectTypes: [] };
const platformReadOnly: RoleGrant = { role: "platform_read_only", serverId: null, org: null, objectTypes: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadGrants.mockResolvedValue([]);
  mocks.listPublishableCollectorIds.mockResolvedValue(new Set());
  mocks.listRegisteredCollectors.mockResolvedValue(COLLECTORS);
  mocks.getRegisteredCollector.mockImplementation(async (id: string) => COLLECTORS.find((c) => c.id === id) ?? null);
});

test("an account with no grants sees no collector", async () => {
  await expect(listVisibleCollectors("acct-1")).resolves.toEqual([]);
  await expect(canViewCollector("acct-1", C1)).resolves.toBe(false);
});

test("a Platform member sees every collector, linked or not", async () => {
  mocks.loadGrants.mockResolvedValue([platformReadOnly]);
  await expect(listVisibleCollectors("acct-1")).resolves.toEqual([
    { id: C1, name: "alpha" },
    { id: C2, name: "beta" },
    { id: C3, name: "gamma" },
  ]);
  await expect(canViewCollector("acct-1", C3)).resolves.toBe(true);
});

test("anyone who can reach a linked server sees that collector, and only that one", async () => {
  mocks.loadGrants.mockResolvedValue([orgViewerOnS1]);
  await expect(listVisibleCollectors("acct-1")).resolves.toEqual([{ id: C1, name: "alpha" }]);
  await expect(canViewCollector("acct-1", C1)).resolves.toBe(true);
  await expect(canViewCollector("acct-1", C2)).resolves.toBe(false);
});

// listPublishableCollectorIds includes grants held through the account's
// LDAP groups, so a group's Profile Publishers see its collectors too.
test("a Profile Publisher sees the collector they publish to, even with no server grant", async () => {
  mocks.listPublishableCollectorIds.mockResolvedValue(new Set([C3]));
  await expect(listVisibleCollectors("acct-1")).resolves.toEqual([{ id: C3, name: "gamma" }]);
  await expect(canViewCollector("acct-1", C3)).resolves.toBe(true);
  await expect(canViewCollector("acct-1", C2)).resolves.toBe(false);
});

test("a malformed or unknown collector id is not visible to a non-member", async () => {
  mocks.loadGrants.mockResolvedValue([orgViewerOnS1]);
  await expect(canViewCollector("acct-1", "not-a-uuid")).resolves.toBe(false);
  await expect(canViewCollector("acct-1", "44444444-4444-4444-8444-444444444444")).resolves.toBe(false);
  expect(mocks.getRegisteredCollector).not.toHaveBeenCalledWith("not-a-uuid");
});

test("requireCollectorViewer passes a viewer without auditing", async () => {
  mocks.loadGrants.mockResolvedValue([orgViewerOnS1]);
  await expect(requireCollectorViewer({ id: "acct-1", username: "anna" }, C1)).resolves.toBeUndefined();
  expect(mocks.recordAudit).not.toHaveBeenCalled();
});

test("requireCollectorViewer audits the denial, then throws AccessDeniedError", async () => {
  await expect(requireCollectorViewer({ id: "acct-1", username: "anna" }, C2)).rejects.toBeInstanceOf(
    AccessDeniedError,
  );
  expect(mocks.recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({
      actorAccountId: "acct-1",
      actorUsername: "anna",
      outcome: "denied",
      resourcePath: `collector:${C2}`,
    }),
  );
});
