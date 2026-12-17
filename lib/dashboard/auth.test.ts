// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";

const { query, config, ldapBindMock } = vi.hoisted(() => ({
  query: vi.fn(),
  config: { authMode: "local" as "local" | "ldap" },
  ldapBindMock: vi.fn(),
}));

vi.mock("../db/client", () => ({ getPool: () => ({ query }) }));
vi.mock("../config", () => ({ getConfig: () => config }));
vi.mock("../ldap/client", async () => {
  const actual = await vi.importActual<typeof import("../ldap/client")>("../ldap/client");
  return { ...actual, ldapBind: ldapBindMock };
});

import { authenticate } from "./auth";
import { hashPassword } from "./password";
import { LdapAuthError } from "../ldap/client";

afterEach(() => {
  query.mockReset();
  ldapBindMock.mockReset();
  config.authMode = "local";
});

test("unknown username fails closed", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  expect(await authenticate("ghost", "whatever")).toBeNull();
});

test("a local account with the correct password succeeds", async () => {
  const hash = await hashPassword("s3cret-password");
  query.mockResolvedValueOnce({
    rows: [
      {
        id: "acct-1",
        username: "alice",
        display_name: "Alice",
        auth_source: "local",
        password_hash: hash,
        ldap_dn: null,
      },
    ],
  });
  const result = await authenticate("alice", "s3cret-password");
  expect(result).toEqual({ id: "acct-1", username: "alice", displayName: "Alice" });
});

test("a local account with the wrong password fails", async () => {
  const hash = await hashPassword("s3cret-password");
  query.mockResolvedValueOnce({
    rows: [
      {
        id: "acct-1",
        username: "alice",
        display_name: "Alice",
        auth_source: "local",
        password_hash: hash,
        ldap_dn: null,
      },
    ],
  });
  expect(await authenticate("alice", "wrong-password")).toBeNull();
});

test("an ldap account fails when AUTH_MODE is not ldap", async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        id: "acct-2",
        username: "bob",
        display_name: "Bob",
        auth_source: "ldap",
        password_hash: null,
        ldap_dn: "uid=bob,dc=example,dc=com",
      },
    ],
  });
  config.authMode = "local";
  expect(await authenticate("bob", "whatever")).toBeNull();
  expect(ldapBindMock).not.toHaveBeenCalled();
});

// A small in-memory stand-in for the tables authenticate() reads and writes,
// answering each of its queries by shape. The account lookups honour their
// auth_source filter, so a test fails if a lookup ever returns a group.
type Row = {
  id: string;
  username: string;
  display_name: string;
  auth_source: "local" | "ldap" | "ldap_group";
  password_hash: string | null;
  ldap_dn: string | null;
};

function fakeDirectoryDb(accounts: Row[], granted: string[] = []) {
  const db = { accounts: [...accounts], granted: new Set(granted), memberships: new Map<string, string[]>() };
  query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    const people = (r: Row) => !sql.includes("auth_source IN ('local', 'ldap')") || r.auth_source !== "ldap_group";
    if (/^\s*SELECT id, username/.test(sql) && sql.includes("WHERE username = $1")) {
      return { rows: db.accounts.filter((r) => r.username === params[0] && people(r)) };
    }
    if (/^\s*SELECT id, username/.test(sql) && sql.includes("WHERE lower(ldap_dn) = $1")) {
      return { rows: db.accounts.filter((r) => r.ldap_dn?.toLowerCase() === params[0] && people(r)) };
    }
    if (sql.includes("a.auth_source = 'ldap_group'")) {
      const groups = db.accounts.filter((r) => r.auth_source === "ldap_group" && db.granted.has(r.id));
      return { rows: groups.map((g) => ({ id: g.id, username: g.username, ldap_dn: g.ldap_dn })) };
    }
    if (sql.includes("AS granted")) return { rows: [{ granted: db.granted.has(params[0] as string) }] };
    if (sql.includes("INSERT INTO dashboard_accounts")) {
      const [username, display_name, ldap_dn] = params as string[];
      if (db.accounts.some((r) => r.username === username || r.ldap_dn === ldap_dn)) {
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
      }
      const row: Row = { id: `acct-${db.accounts.length + 1}`, username, display_name, auth_source: "ldap", password_hash: null, ldap_dn };
      db.accounts.push(row);
      return { rows: [row] };
    }
    if (sql.includes("INSERT INTO dashboard_group_memberships")) {
      db.memberships.set(params[0] as string, params[1] as string[]);
      return { rows: [] };
    }
    throw new Error(`unexpected query: ${sql}`);
  });
  return db;
}

const BOB: Row = {
  id: "acct-2",
  username: "bob",
  display_name: "Bob",
  auth_source: "ldap",
  password_hash: null,
  ldap_dn: "uid=bob,dc=example,dc=com",
};
const ADMINS: Row = {
  id: "grp-1",
  username: "Dashboard_Admins",
  display_name: "Dashboard admins",
  auth_source: "ldap_group",
  password_hash: null,
  ldap_dn: "cn=Dashboard_Admins,ou=groups,dc=example,dc=com",
};
const EMPTY: Row = { ...ADMINS, id: "grp-2", username: "No_Roles", ldap_dn: "cn=No_Roles,ou=groups,dc=example,dc=com" };

test("an ldap account with its own grant succeeds when the bound DN matches the linked DN", async () => {
  const db = fakeDirectoryDb([BOB], [BOB.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: BOB.ldap_dn, displayName: "Bob", groups: [] });
  const result = await authenticate("bob", "directory-password");
  expect(result).toEqual({ id: "acct-2", username: "bob", displayName: "Bob" });
  expect(db.memberships.get(BOB.id)).toEqual([]);
});

test("an ldap account fails if the bind resolves to a different DN than it's linked to", async () => {
  fakeDirectoryDb([BOB], [BOB.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: "uid=someone-else,dc=example,dc=com", displayName: null, groups: [] });
  expect(await authenticate("bob", "directory-password")).toBeNull();
});

test("a failed ldap bind fails closed", async () => {
  fakeDirectoryDb([BOB], [BOB.id]);
  config.authMode = "ldap";
  ldapBindMock.mockRejectedValueOnce(new LdapAuthError("invalid_credentials"));
  expect(await authenticate("bob", "wrong")).toBeNull();
});

test("an ldap account with no grant of its own and no group's is refused, password or not", async () => {
  fakeDirectoryDb([BOB, ADMINS], [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: BOB.ldap_dn, displayName: "Bob", groups: [] });
  expect(await authenticate("bob", "directory-password")).toBeNull();
});

test("a member of a group with a grant gets an account at first sign-in, and the membership is recorded", async () => {
  const db = fakeDirectoryDb([ADMINS, EMPTY], [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({
    dn: "uid=carol,dc=example,dc=com",
    displayName: "Carol Jones",
    groups: [ADMINS.ldap_dn],
  });
  const result = await authenticate("carol", "directory-password");
  expect(result).toMatchObject({ username: "carol", displayName: "Carol Jones" });
  // Only groups holding a grant are checked against the directory.
  expect(ldapBindMock).toHaveBeenCalledWith("carol", "directory-password", [ADMINS.ldap_dn]);
  expect(db.memberships.get(result!.id)).toEqual([ADMINS.id]);
});

test("someone in no group with a grant gets no account and is refused", async () => {
  const db = fakeDirectoryDb([ADMINS], [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: "uid=dave,dc=example,dc=com", displayName: "Dave", groups: [] });
  expect(await authenticate("dave", "directory-password")).toBeNull();
  expect(db.accounts.some((r) => r.username === "dave")).toBe(false);
});

test("an unknown username with no group holding a grant never reaches the directory", async () => {
  fakeDirectoryDb([EMPTY]);
  config.authMode = "ldap";
  expect(await authenticate("erin", "directory-password")).toBeNull();
  expect(ldapBindMock).not.toHaveBeenCalled();
});

test("the same person under another spelling of their username signs in to their existing account", async () => {
  const db = fakeDirectoryDb([BOB, ADMINS], [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: BOB.ldap_dn, displayName: "Bob", groups: [ADMINS.ldap_dn] });
  expect(await authenticate("BOB", "directory-password")).toEqual({ id: "acct-2", username: "bob", displayName: "Bob" });
  expect(db.accounts.filter((r) => r.auth_source === "ldap")).toHaveLength(1);
  expect(db.memberships.get(BOB.id)).toEqual([ADMINS.id]);
});

test("a group member whose username is taken by another account is refused, not crashed", async () => {
  fakeDirectoryDb([ADMINS], [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: "uid=x,dc=example,dc=com", displayName: null, groups: [ADMINS.ldap_dn] });
  expect(await authenticate("Dashboard_Admins", "directory-password")).toBeNull();
});

test("a group account can never sign in, even if a bind proved its DN", async () => {
  fakeDirectoryDb([ADMINS], [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: ADMINS.ldap_dn, displayName: null, groups: [ADMINS.ldap_dn] });
  const result = await authenticate("Dashboard_Admins", "anything");
  expect(result?.id).not.toBe(ADMINS.id);
});

test("leaving every group clears the recorded memberships at the next sign-in", async () => {
  const db = fakeDirectoryDb([BOB, ADMINS], [BOB.id, ADMINS.id]);
  db.memberships.set(BOB.id, [ADMINS.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: BOB.ldap_dn, displayName: "Bob", groups: [] });
  expect(await authenticate("bob", "directory-password")).not.toBeNull();
  expect(db.memberships.get(BOB.id)).toEqual([]);
});

test("a linked DN matches however it was spelled when the account was made", async () => {
  // As an admin might paste it from an AD tool; ldapjs returns "CN=Doe\2c Jane,...".
  const jane: Row = { ...BOB, id: "acct-9", username: "jdoe", ldap_dn: "CN=Doe\\, Jane, OU=Users, DC=Example, DC=com" };
  fakeDirectoryDb([jane], [jane.id]);
  config.authMode = "ldap";
  ldapBindMock.mockResolvedValueOnce({ dn: "CN=Doe\\2c Jane,OU=Users,DC=example,DC=com", displayName: null, groups: [] });
  expect(await authenticate("jdoe", "directory-password")).toMatchObject({ id: "acct-9" });
});
