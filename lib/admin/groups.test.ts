// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const { query, recordAudit, isPlatformAdminAccount, getAccountById } = vi.hoisted(() => ({
  query: vi.fn(),
  recordAudit: vi.fn().mockResolvedValue(undefined),
  isPlatformAdminAccount: vi.fn(),
  getAccountById: vi.fn(),
}));
vi.mock("../db/client", () => ({ getPool: () => ({ query }) }));
vi.mock("../db/audit", () => ({ recordAudit }));
vi.mock("../dashboard/accounts", () => ({ getAccountById }));
vi.mock("./access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./access")>()),
  isPlatformAdminAccount,
}));

import { AccessDeniedError } from "./access";
import { deleteGroupAccount, listGroupMembers, listGroupsForAccount } from "./groups";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const GROUP = "22222222-2222-4222-8222-222222222222";
const DN = "CN=Dashboard_Users,OU=Groups,DC=example,DC=com";

beforeEach(() => {
  query.mockReset();
  recordAudit.mockClear();
  isPlatformAdminAccount.mockReset();
  getAccountById.mockResolvedValue({ username: "root" });
});

test("a non-Platform-Admin can't delete a group: denied, audited, nothing deleted", async () => {
  isPlatformAdminAccount.mockResolvedValue(false);
  await expect(deleteGroupAccount(ADMIN, GROUP)).rejects.toThrow(AccessDeniedError);
  expect(query).not.toHaveBeenCalled();
  expect(recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "dashboard_account.delete_group", outcome: "denied", resourcePath: GROUP }),
  );
});

test("a Platform Admin deletes a group, never a person's account, and it's audited by DN", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [{ username: "Dashboard_Users", ldap_dn: DN }] });
  await deleteGroupAccount(ADMIN, GROUP);
  expect(query.mock.calls[0][0]).toContain("auth_source = 'ldap_group'");
  expect(query.mock.calls[0][1]).toEqual([GROUP]);
  expect(recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({ actorUsername: "root", outcome: "success", resourcePath: DN }),
  );
});

test("deleting something that isn't a group deletes nothing and audits nothing", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [] });
  await deleteGroupAccount(ADMIN, GROUP);
  expect(recordAudit).not.toHaveBeenCalled();
  await deleteGroupAccount(ADMIN, "not-a-uuid");
  expect(query).toHaveBeenCalledTimes(1);
});

test("membership lists map rows, and a malformed id is an empty list", async () => {
  const row = { id: GROUP, username: "Dashboard_Users", display_name: "Users", checked_at: "2026-12-15T00:00:00Z" };
  query.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [row] });
  const expected = [{ accountId: GROUP, username: "Dashboard_Users", displayName: "Users", checkedAt: row.checked_at }];
  await expect(listGroupsForAccount(ADMIN)).resolves.toEqual(expected);
  await expect(listGroupMembers(GROUP)).resolves.toEqual(expected);
  await expect(listGroupMembers("x")).resolves.toEqual([]);
  expect(query).toHaveBeenCalledTimes(2);
});
