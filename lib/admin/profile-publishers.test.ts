// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const { query, audit, isPlatformAdminAccount, getAccountById } = vi.hoisted(() => ({
  query: vi.fn(),
  audit: vi.fn(),
  isPlatformAdminAccount: vi.fn(),
  getAccountById: vi.fn(),
}));
vi.mock("../db/client", () => ({ getPool: () => ({ query }) }));
vi.mock("../db/audit", () => ({ recordAudit: audit }));
vi.mock("../dashboard/accounts", () => ({ getAccountById }));
// Keep the real AccessDeniedError, so runAction's instanceof check sees the same class.
vi.mock("./access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./access")>()),
  isPlatformAdminAccount,
}));

import {
  canPublish,
  filterPublishable,
  grantProfilePublisher,
  listForAccount,
  listForCollector,
  listPublishableCollectorIds,
  ProfilePublisherGrantError,
  requireProfilePublisher,
  revokeProfilePublisher,
} from "./profile-publishers";
import { AccessDeniedError } from "./access";

const ADMIN = "00000000-0000-4000-8000-0000000000ad";
const TARGET = "00000000-0000-4000-8000-00000000000a";
const COLLECTOR = "00000000-0000-4000-8000-0000000000c1";
const GRANT = "00000000-0000-4000-8000-0000000000f1";

beforeEach(() => {
  query.mockReset();
  audit.mockReset();
  isPlatformAdminAccount.mockReset().mockResolvedValue(false);
  getAccountById.mockReset().mockImplementation(async (id: string) =>
    id === ADMIN ? { id, username: "alice" } : id === TARGET ? { id, username: "bob" } : null,
  );
});

function sqlCalls(fragment: string) {
  return query.mock.calls.filter(([sql]) => (sql as string).includes(fragment));
}

// --- grantProfilePublisher ---------------------------------------------------

test("grantProfilePublisher refuses a non-Platform-Admin, audits the denial, and writes nothing", async () => {
  await expect(grantProfilePublisher(TARGET, TARGET, COLLECTOR, "security")).rejects.toThrow(AccessDeniedError);
  expect(isPlatformAdminAccount).toHaveBeenCalledWith(TARGET);
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      actorAccountId: TARGET,
      actorUsername: "bob",
      action: "profile_publisher_grant.create",
      outcome: "denied",
      resourcePath: `collector:${COLLECTOR}:security:${TARGET}`,
    }),
  );
  expect(sqlCalls("INSERT")).toHaveLength(0);
});

test("grantProfilePublisher inserts the grant and audits it", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [{ id: GRANT }] });

  await grantProfilePublisher(ADMIN, TARGET, COLLECTOR, "security");

  const [sql, params] = query.mock.calls[0] as [string, unknown[]];
  expect(sql).toContain("INSERT INTO profile_publisher_grants");
  expect(sql).toContain("ON CONFLICT (dashboard_account_id, collector_id, namespace) DO NOTHING");
  expect(params).toEqual([TARGET, COLLECTOR, "security", ADMIN]);
  expect(audit).toHaveBeenCalledWith({
    actorAccountId: ADMIN,
    actorUsername: "alice",
    action: "profile_publisher_grant.create",
    outcome: "success",
    resourcePath: `collector:${COLLECTOR}:security:${TARGET}`,
  });
});

test("grantProfilePublisher accepts * for every namespace", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [{ id: GRANT }] });
  await grantProfilePublisher(ADMIN, TARGET, COLLECTOR, "*");
  expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([TARGET, COLLECTOR, "*", ADMIN]);
});

test("grantProfilePublisher is a quiet no-op when the account already holds that grant", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [] }); // ON CONFLICT DO NOTHING returned nothing
  await expect(grantProfilePublisher(ADMIN, TARGET, COLLECTOR, "security")).resolves.toBeUndefined();
  expect(audit).not.toHaveBeenCalled();
});

test.each(["", "Security", "a/b", "../x", "x".repeat(64)])(
  "grantProfilePublisher refuses the namespace %j before touching the database",
  async (ns) => {
    isPlatformAdminAccount.mockResolvedValue(true);
    await expect(grantProfilePublisher(ADMIN, TARGET, COLLECTOR, ns)).rejects.toThrow(ProfilePublisherGrantError);
    expect(query).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  },
);

test("grantProfilePublisher reports a malformed account or collector id without querying", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  await expect(grantProfilePublisher(ADMIN, "bob", COLLECTOR, "security")).rejects.toThrow(
    new ProfilePublisherGrantError("no such account or collector"),
  );
  await expect(grantProfilePublisher(ADMIN, TARGET, "c1", "security")).rejects.toThrow(ProfilePublisherGrantError);
  expect(query).not.toHaveBeenCalled();
});

test("grantProfilePublisher reports an account or collector that doesn't exist (foreign key violation)", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockRejectedValueOnce(Object.assign(new Error("violates foreign key constraint"), { code: "23503" }));
  await expect(grantProfilePublisher(ADMIN, TARGET, COLLECTOR, "security")).rejects.toThrow(
    new ProfilePublisherGrantError("no such account or collector"),
  );
  expect(audit).not.toHaveBeenCalled();
});

test("grantProfilePublisher rethrows any other database error", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockRejectedValueOnce(new Error("connection reset"));
  await expect(grantProfilePublisher(ADMIN, TARGET, COLLECTOR, "security")).rejects.toThrow("connection reset");
});

// --- revokeProfilePublisher --------------------------------------------------

test("revokeProfilePublisher refuses a non-Platform-Admin, audits the denial, and deletes nothing", async () => {
  await expect(revokeProfilePublisher(TARGET, GRANT)).rejects.toThrow(AccessDeniedError);
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      actorAccountId: TARGET,
      action: "profile_publisher_grant.revoke",
      outcome: "denied",
      resourcePath: GRANT,
    }),
  );
  expect(sqlCalls("DELETE")).toHaveLength(0);
});

test("revokeProfilePublisher deletes the grant and audits what it covered", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({
    rows: [{ dashboard_account_id: TARGET, collector_id: COLLECTOR, namespace: "security" }],
  });

  await revokeProfilePublisher(ADMIN, GRANT);

  const [sql, params] = query.mock.calls[0] as [string, unknown[]];
  expect(sql).toContain("DELETE FROM profile_publisher_grants WHERE id = $1");
  expect(sql).toContain("RETURNING");
  expect(params).toEqual([GRANT]);
  expect(audit).toHaveBeenCalledWith({
    actorAccountId: ADMIN,
    actorUsername: "alice",
    action: "profile_publisher_grant.revoke",
    outcome: "success",
    resourcePath: `collector:${COLLECTOR}:security:${TARGET}`,
  });
});

test("revokeProfilePublisher is a no-op for a grant that's already gone", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [] });
  await revokeProfilePublisher(ADMIN, GRANT);
  expect(audit).not.toHaveBeenCalled();
});

test("revokeProfilePublisher treats a malformed grant id as already gone", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  await revokeProfilePublisher(ADMIN, "not-a-uuid");
  expect(query).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
});

// --- listings ----------------------------------------------------------------

const listRow = {
  id: GRANT,
  dashboard_account_id: TARGET,
  account_username: "bob",
  collector_id: COLLECTOR,
  collector_name: "Dev collector",
  namespace: "security",
  granted_by: ADMIN,
  granted_by_username: "alice",
  granted_at: "2026-12-11T15:00:00Z",
};

const listed = {
  id: GRANT,
  accountId: TARGET,
  accountUsername: "bob",
  collectorId: COLLECTOR,
  collectorName: "Dev collector",
  namespace: "security",
  grantedBy: ADMIN,
  grantedByUsername: "alice",
  grantedAt: "2026-12-11T15:00:00.000Z",
};

test("listForCollector maps the collector's grants", async () => {
  query.mockResolvedValueOnce({ rows: [listRow] });
  expect(await listForCollector(COLLECTOR)).toEqual([listed]);
  const [sql, params] = query.mock.calls[0] as [string, unknown[]];
  expect(sql).toContain("WHERE g.collector_id = $1");
  expect(params).toEqual([COLLECTOR]);
});

test("listings hand back grantedAt as an ISO string, though pg reads a timestamptz as a Date", async () => {
  query.mockResolvedValueOnce({ rows: [{ ...listRow, granted_at: new Date("2026-12-11T15:00:00Z") }] });
  expect((await listForCollector(COLLECTOR))[0].grantedAt).toBe("2026-12-11T15:00:00.000Z");
});

test("listForAccount maps the account's grants, including a granter that was since deleted", async () => {
  query.mockResolvedValueOnce({ rows: [{ ...listRow, granted_by: null, granted_by_username: null }] });
  expect(await listForAccount(TARGET)).toEqual([{ ...listed, grantedBy: null, grantedByUsername: null }]);
  const [sql, params] = query.mock.calls[0] as [string, unknown[]];
  expect(sql).toContain("WHERE g.dashboard_account_id = $1");
  expect(params).toEqual([TARGET]);
});

test("listings answer [] for a malformed id without querying", async () => {
  expect(await listForCollector("c1")).toEqual([]);
  expect(await listForAccount("bob")).toEqual([]);
  expect(query).not.toHaveBeenCalled();
});

// --- canPublish / requireProfilePublisher / filterPublishable -----------------

function grantedNamespaces(...namespaces: string[]) {
  query.mockResolvedValueOnce({ rows: namespaces.map((namespace) => ({ namespace })) });
}

test("canPublish is true for a Platform Admin without consulting grants", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  expect(await canPublish(ADMIN, COLLECTOR, "security")).toBe(true);
  expect(query).not.toHaveBeenCalled();
});

test("canPublish is true for a grant on that namespace on that collector", async () => {
  grantedNamespaces("app", "security");
  expect(await canPublish(TARGET, COLLECTOR, "security")).toBe(true);
  const [sql, params] = query.mock.calls[0] as [string, unknown[]];
  expect(sql).toContain("FROM profile_publisher_grants");
  expect(params).toEqual([TARGET, COLLECTOR]);
});

test("canPublish is true for a * grant", async () => {
  grantedNamespaces("*");
  expect(await canPublish(TARGET, COLLECTOR, "anything")).toBe(true);
});

test("canPublish is false with no grant covering the namespace", async () => {
  grantedNamespaces("app");
  expect(await canPublish(TARGET, COLLECTOR, "security")).toBe(false);
});

test("canPublish is false for a name no namespace can have, even for a Platform Admin", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  expect(await canPublish(ADMIN, COLLECTOR, "*")).toBe(false);
  expect(await canPublish(ADMIN, COLLECTOR, "../x")).toBe(false);
  expect(isPlatformAdminAccount).not.toHaveBeenCalled();
});

test("canPublish is false for a malformed collector id, without querying grants", async () => {
  expect(await canPublish(TARGET, "c1", "security")).toBe(false);
  expect(query).not.toHaveBeenCalled();
});

test("requireProfilePublisher resolves when the account may publish", async () => {
  grantedNamespaces("security");
  await expect(requireProfilePublisher(TARGET, COLLECTOR, "security")).resolves.toBeUndefined();
  expect(audit).not.toHaveBeenCalled();
});

test("requireProfilePublisher audits the denial, then throws AccessDeniedError", async () => {
  grantedNamespaces("app");
  await expect(requireProfilePublisher(TARGET, COLLECTOR, "security")).rejects.toThrow(AccessDeniedError);
  expect(audit).toHaveBeenCalledWith({
    actorAccountId: TARGET,
    actorUsername: "bob",
    action: "profile_publish",
    outcome: "denied",
    resourcePath: `collector:${COLLECTOR}:security`,
  });
});

test("requireProfilePublisher falls back to the account id when the account is gone", async () => {
  const ghost = "00000000-0000-4000-8000-00000000dead";
  grantedNamespaces();
  await expect(requireProfilePublisher(ghost, COLLECTOR, "security")).rejects.toThrow(AccessDeniedError);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ actorUsername: ghost }));
});

test("filterPublishable keeps only the namespaces a grant covers", async () => {
  grantedNamespaces("app", "security");
  expect(await filterPublishable(TARGET, COLLECTOR, ["app", "infra", "security"])).toEqual(["app", "security"]);
});

test("filterPublishable keeps every valid name for a * grant or a Platform Admin", async () => {
  grantedNamespaces("*");
  expect(await filterPublishable(TARGET, COLLECTOR, ["app", "infra", "Bad Name"])).toEqual(["app", "infra"]);
  isPlatformAdminAccount.mockResolvedValue(true);
  expect(await filterPublishable(ADMIN, COLLECTOR, ["app", "infra"])).toEqual(["app", "infra"]);
});

test("filterPublishable is empty for an account with no grants on the collector", async () => {
  grantedNamespaces();
  expect(await filterPublishable(TARGET, COLLECTOR, ["app"])).toEqual([]);
});

// A group's Profile Publisher grants count for its members: both lookups that
// decide what an account may publish to read the account's and its groups'.
test("publishing rights include grants held through the account's LDAP groups", async () => {
  isPlatformAdminAccount.mockResolvedValue(false);
  query.mockResolvedValueOnce({ rows: [{ namespace: "security" }] });
  await expect(canPublish(TARGET, COLLECTOR, "security")).resolves.toBe(true);
  expect(query.mock.calls[0][0]).toContain("dashboard_group_memberships");

  query.mockResolvedValueOnce({ rows: [{ collector_id: COLLECTOR }] });
  await expect(listPublishableCollectorIds(TARGET)).resolves.toEqual(new Set([COLLECTOR]));
  expect(query.mock.calls[1][0]).toContain("dashboard_group_memberships");
  await expect(listPublishableCollectorIds("bob")).resolves.toEqual(new Set());
});
