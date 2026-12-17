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
import { AccountConflictError } from "./account-errors";
import { deletePersonAccount } from "./account-delete";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const PERSON = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  query.mockReset();
  recordAudit.mockClear();
  isPlatformAdminAccount.mockReset();
  getAccountById.mockResolvedValue({ username: "root" });
});

test("a non-Platform-Admin can't delete an account: denied, audited, nothing deleted", async () => {
  isPlatformAdminAccount.mockResolvedValue(false);
  await expect(deletePersonAccount(ADMIN, PERSON)).rejects.toThrow(AccessDeniedError);
  expect(query).not.toHaveBeenCalled();
  expect(recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "dashboard_account.delete", outcome: "denied", resourcePath: PERSON }),
  );
});

test("no one can delete their own account", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  await expect(deletePersonAccount(ADMIN, ADMIN)).rejects.toThrow(AccountConflictError);
  await expect(deletePersonAccount(ADMIN, ADMIN)).rejects.toThrow("You can't delete your own account.");
  expect(query).not.toHaveBeenCalled();
});

test("a Platform Admin deletes a local or LDAP person's account, audited by username", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [{ username: "jdoe" }] });
  await deletePersonAccount(ADMIN, PERSON);
  const [sql, params] = query.mock.calls[0];
  expect(sql).toContain("auth_source IN ('local', 'ldap')");
  // The last-Platform-Admin guard is part of the DELETE itself.
  expect(sql).toContain("role = 'platform_admin'");
  expect(params).toEqual([PERSON]);
  expect(recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({ actorUsername: "root", action: "dashboard_account.delete", outcome: "success", resourcePath: "jdoe" }),
  );
});

test("the last account holding Platform Admin can't be deleted", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ last_admin: true }] });
  await expect(deletePersonAccount(ADMIN, PERSON)).rejects.toThrow(AccountConflictError);
  expect(recordAudit).not.toHaveBeenCalled();
});

test("a group, a missing account or a malformed id deletes nothing and audits nothing", async () => {
  isPlatformAdminAccount.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
  await deletePersonAccount(ADMIN, PERSON);
  expect(recordAudit).not.toHaveBeenCalled();
  await deletePersonAccount(ADMIN, "not-a-uuid");
  expect(query).toHaveBeenCalledTimes(2);
});
