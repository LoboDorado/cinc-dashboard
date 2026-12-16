// @vitest-environment node
import { expect, test, vi, beforeEach } from "vitest";

vi.mock("@/lib/guard", () => ({ currentAccountId: async () => "acct-1" }));

const {
  requirePlatformAdmin,
  listReachableOrgs,
  createLocalDashboardAccount,
  createLdapDashboardAccount,
  createLdapGroupDashboardAccount,
  deleteGroupAccount,
  deletePersonAccount,
  createRoleGrant,
  revokeRoleGrant,
} = vi.hoisted(() => ({
  requirePlatformAdmin: vi.fn(),
  listReachableOrgs: vi.fn(),
  createLocalDashboardAccount: vi.fn(),
  createLdapDashboardAccount: vi.fn(),
  createLdapGroupDashboardAccount: vi.fn(),
  deleteGroupAccount: vi.fn(),
  deletePersonAccount: vi.fn(),
  createRoleGrant: vi.fn(),
  revokeRoleGrant: vi.fn(),
}));
vi.mock("@/lib/admin/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/access")>()),
  requirePlatformAdmin,
  listReachableOrgs,
}));
vi.mock("@/lib/admin/accounts", () => ({
  createLocalDashboardAccount,
  createLdapDashboardAccount,
  createLdapGroupDashboardAccount,
}));
vi.mock("@/lib/admin/groups", () => ({ deleteGroupAccount }));
vi.mock("@/lib/admin/account-delete", () => ({ deletePersonAccount }));
vi.mock("@/lib/admin/grants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/grants")>()),
  createRoleGrant,
  revokeRoleGrant,
}));

import {
  createLocalAccountAction,
  createLdapAccountAction,
  createLdapGroupAccountAction,
  deleteGroupAccountAction,
  deleteAccountAction,
  grantRoleAction,
  revokeRoleGrantAction,
  listOrgsForServerAction,
} from "./actions";

beforeEach(() => {
  requirePlatformAdmin.mockReset().mockResolvedValue(undefined);
  listReachableOrgs.mockReset();
  createLocalDashboardAccount.mockReset();
  createLdapDashboardAccount.mockReset();
  createRoleGrant.mockReset();
  revokeRoleGrant.mockReset();
});

test("createLocalAccountAction checks platform-admin access, falling back to username for a blank display name", async () => {
  createLocalDashboardAccount.mockResolvedValueOnce("a1");
  await expect(createLocalAccountAction("alice", "s3cret-password", "")).resolves.toEqual({ ok: true });
  expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
  expect(createLocalDashboardAccount).toHaveBeenCalledWith("alice", "s3cret-password", "alice");
});

test("createLocalAccountAction is denied for a non-platform-admin account", async () => {
  const { AccessDeniedError } = await import("@/lib/admin/access");
  requirePlatformAdmin.mockRejectedValueOnce(new AccessDeniedError());
  await expect(createLocalAccountAction("alice", "s3cret-password", "Alice")).resolves.toEqual({
    error: "forbidden",
  });
  expect(createLocalDashboardAccount).not.toHaveBeenCalled();
});

test("createLdapAccountAction passes the DN through", async () => {
  createLdapDashboardAccount.mockResolvedValueOnce("a2");
  await createLdapAccountAction("bob", "uid=bob,dc=example,dc=com", "Bob");
  expect(createLdapDashboardAccount).toHaveBeenCalledWith("bob", "uid=bob,dc=example,dc=com", "Bob");
});

test("grantRoleAction delegates to createRoleGrant with the granter, target, role, scope, and object types", async () => {
  const scope = { kind: "server" as const, serverId: "s1" };
  await expect(
    grantRoleAction("target-1", { role: "server_object_manager", scope, objectTypes: ["nodes"] }),
  ).resolves.toEqual({ ok: true });
  expect(createRoleGrant).toHaveBeenCalledWith("acct-1", "target-1", "server_object_manager", scope, ["nodes"]);
});

test("grantRoleAction maps a delegation-cap denial to forbidden", async () => {
  const { DelegationDeniedError } = await import("@/lib/admin/grants");
  createRoleGrant.mockRejectedValueOnce(new DelegationDeniedError());
  const result = await grantRoleAction("target-1", {
    role: "platform_admin",
    scope: { kind: "platform" },
    objectTypes: [],
  });
  expect(result).toEqual({ error: "forbidden" });
});

test("revokeRoleGrantAction revokes by grant id on behalf of the signed-in account", async () => {
  await expect(revokeRoleGrantAction("target-1", "grant-1")).resolves.toEqual({ ok: true });
  expect(revokeRoleGrant).toHaveBeenCalledWith("acct-1", "grant-1");
});

test("listOrgsForServerAction returns just the org names reachable by the signed-in account", async () => {
  listReachableOrgs.mockResolvedValueOnce([{ name: "org-a" }, { name: "org-b" }]);
  await expect(listOrgsForServerAction("s1")).resolves.toEqual(["org-a", "org-b"]);
  expect(listReachableOrgs).toHaveBeenCalledWith("acct-1", "s1");
});

test("createLdapGroupAccountAction is Platform-Admin-only and passes the DN, name and display name", async () => {
  createLdapGroupDashboardAccount.mockResolvedValueOnce("g1");
  await expect(createLdapGroupAccountAction("CN=G,DC=x", "", "")).resolves.toEqual({ ok: true });
  expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
  expect(createLdapGroupDashboardAccount).toHaveBeenCalledWith("CN=G,DC=x", "", "");
});

test("createLdapGroupAccountAction reports a bad DN or a taken name, rather than failing", async () => {
  const { InvalidDnError, AccountConflictError } = await import("@/lib/admin/account-errors");
  createLdapGroupDashboardAccount.mockRejectedValueOnce(new InvalidDnError("enter the group's full DN"));
  await expect(createLdapGroupAccountAction("G", "", "")).resolves.toEqual({ error: "enter the group's full DN" });
  createLdapGroupDashboardAccount.mockRejectedValueOnce(new AccountConflictError("already exists"));
  await expect(createLdapGroupAccountAction("CN=G,DC=x", "", "")).resolves.toEqual({ error: "already exists" });
});

test("deleteGroupAccountAction deletes on behalf of the signed-in account", async () => {
  deleteGroupAccount.mockResolvedValueOnce(undefined);
  await expect(deleteGroupAccountAction("g1")).resolves.toEqual({ ok: true });
  expect(deleteGroupAccount).toHaveBeenCalledWith("acct-1", "g1");
});

test("deleteAccountAction deletes a person's account on behalf of the signed-in account", async () => {
  deletePersonAccount.mockResolvedValueOnce(undefined);
  await expect(deleteAccountAction("p1")).resolves.toEqual({ ok: true });
  expect(deletePersonAccount).toHaveBeenCalledWith("acct-1", "p1");
});

test("deleteAccountAction reports why it refused: your own account, the last Platform Admin, or no permission", async () => {
  const { AccountConflictError } = await import("@/lib/admin/account-errors");
  const { AccessDeniedError } = await import("@/lib/admin/access");
  deletePersonAccount.mockRejectedValueOnce(new AccountConflictError("You can't delete your own account."));
  await expect(deleteAccountAction("acct-1")).resolves.toEqual({ error: "You can't delete your own account." });
  deletePersonAccount.mockRejectedValueOnce(new AccessDeniedError());
  await expect(deleteAccountAction("p1")).resolves.toEqual({ error: "forbidden" });
});
