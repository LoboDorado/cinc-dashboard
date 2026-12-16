// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../db/client", () => ({ getPool: () => ({ query }) }));

import {
  listDashboardAccounts,
  getAccountByUsername,
  createLocalDashboardAccount,
  createLdapDashboardAccount,
  createLdapGroupDashboardAccount,
  firstRdnValue,
  AccountConflictError,
  InvalidDnError,
} from "./accounts";

beforeEach(() => query.mockReset());

test("listDashboardAccounts maps rows to camelCase", async () => {
  query.mockResolvedValueOnce({
    rows: [
      { id: "a1", username: "alice", display_name: "Alice", auth_source: "local", created_at: "now" },
    ],
  });
  expect(await listDashboardAccounts()).toEqual([
    { id: "a1", username: "alice", displayName: "Alice", authSource: "local", createdAt: "now" },
  ]);
});

test("getAccountByUsername finds a matching account", async () => {
  query.mockResolvedValueOnce({
    rows: [{ id: "a1", username: "alice", display_name: "Alice", auth_source: "local", created_at: "now" }],
  });
  await expect(getAccountByUsername("alice")).resolves.toEqual({
    id: "a1",
    username: "alice",
    displayName: "Alice",
    authSource: "local",
    createdAt: "now",
  });
  expect(query.mock.calls[0][1]).toEqual(["alice"]);
});

test("getAccountByUsername returns null when there's no match", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  await expect(getAccountByUsername("nobody")).resolves.toBeNull();
});

test("createLocalDashboardAccount stores a hashed password, not the plaintext", async () => {
  query.mockResolvedValueOnce({ rows: [{ id: "a1" }] });
  const id = await createLocalDashboardAccount("alice", "s3cret-password", "Alice");
  expect(id).toBe("a1");
  const params = query.mock.calls[0][1] as unknown[];
  expect(params[0]).toBe("alice");
  expect(params[2]).toBe("local");
  expect(params[3]).not.toBe("s3cret-password");
  expect(String(params[3])).toMatch(/^scrypt\$/);
  expect(params[4]).toBeNull();
});

test("createLdapDashboardAccount links a DN with no password hash", async () => {
  query.mockResolvedValueOnce({ rows: [{ id: "a2" }] });
  await createLdapDashboardAccount("bob", "uid=bob,dc=example,dc=com", "Bob");
  const params = query.mock.calls[0][1] as unknown[];
  expect(params[2]).toBe("ldap");
  expect(params[3]).toBeNull();
  expect(params[4]).toBe("uid=bob,dc=example,dc=com");
});

test("a duplicate username/DN surfaces as a friendly conflict error", async () => {
  query.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
  await expect(createLocalDashboardAccount("alice", "s3cret-password", "Alice")).rejects.toThrow(
    AccountConflictError,
  );
});

test("an unrelated database error is not swallowed as a conflict", async () => {
  query.mockRejectedValueOnce(new Error("connection reset"));
  await expect(createLocalDashboardAccount("alice", "s3cret-password", "Alice")).rejects.toThrow(
    "connection reset",
  );
});

test("firstRdnValue reads a DN's first value, unescaped", () => {
  expect(firstRdnValue("CN=Chef_Admins,OU=Groups,DC=example,DC=com")).toBe("Chef_Admins");
  expect(firstRdnValue("cn=Doe\\, Jane,ou=People,dc=example,dc=com")).toBe("Doe, Jane");
  expect(firstRdnValue("CN=A\\2CB,DC=x")).toBe("A,B");
  expect(firstRdnValue("CN=Multi+UID=x,DC=y")).toBe("Multi");
  expect(firstRdnValue("not a dn")).toBeNull();
  expect(firstRdnValue("=nothing")).toBeNull();
});

test("createLdapGroupDashboardAccount names a group after its CN by default, with no password", async () => {
  query.mockResolvedValueOnce({ rows: [{ id: "g1" }] });
  await expect(
    createLdapGroupDashboardAccount(" CN=Dashboard_Users,OU=Groups,DC=example,DC=com ", "", ""),
  ).resolves.toBe("g1");
  expect(query.mock.calls[0][1]).toEqual([
    "Dashboard_Users",
    "Dashboard_Users",
    "ldap_group",
    null,
    "CN=Dashboard_Users,OU=Groups,DC=example,DC=com",
  ]);
});

test("createLdapGroupDashboardAccount keeps a given name and display name", async () => {
  query.mockResolvedValueOnce({ rows: [{ id: "g1" }] });
  await createLdapGroupDashboardAccount("CN=G,DC=x", "admins", "Platform admins");
  expect((query.mock.calls[0][1] as unknown[]).slice(0, 3)).toEqual(["admins", "Platform admins", "ldap_group"]);
});

test("createLdapGroupDashboardAccount refuses a DN with no name in it", async () => {
  await expect(createLdapGroupDashboardAccount("Dashboard_Users", "", "")).rejects.toThrow(InvalidDnError);
  await expect(createLdapGroupDashboardAccount("   ", "named", "")).rejects.toThrow(InvalidDnError);
  expect(query).not.toHaveBeenCalled();
});

test("a group whose name or DN is taken is a conflict", async () => {
  query.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
  await expect(createLdapGroupDashboardAccount("CN=G,DC=x", "", "")).rejects.toThrow(AccountConflictError);
});
