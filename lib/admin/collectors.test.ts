// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const { query, audit, config } = vi.hoisted(() => ({
  query: vi.fn(),
  audit: vi.fn(),
  config: { dashboardEncryptionKey: "k".repeat(32) },
}));
vi.mock("../db/client", () => ({ getPool: () => ({ query }) }));
vi.mock("../db/audit", () => ({ recordAudit: audit }));
vi.mock("../config", () => ({ getConfig: () => config }));

import {
  createRegisteredCollector,
  updateRegisteredCollector,
  deleteRegisteredCollector,
  listRegisteredCollectors,
  getCollectorsForServer,
  getDecryptedCollector,
  anyCollectorRegistered,
} from "./collectors";
import { encrypt } from "../db/secretbox";
import { NameTakenError } from "../db/unique";

beforeEach(() => {
  query.mockReset();
  audit.mockReset();
});

test("listRegisteredCollectors aggregates linked server ids per collector", async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        id: "c1",
        name: "Collector A",
        base_url: "https://collector.example.com",
        ca_cert: null,
        tls_no_verify: false,
        server_ids: ["s1", "s2"],
        created_at: "now",
        updated_at: "now",
      },
    ],
  });
  const result = await listRegisteredCollectors();
  expect(result).toEqual([
    {
      id: "c1",
      name: "Collector A",
      baseUrl: "https://collector.example.com",
      hasCaCert: false,
      tlsNoVerify: false,
      linkedServerIds: ["s1", "s2"],
      createdAt: "now",
      updatedAt: "now",
    },
  ]);
});

test("createRegisteredCollector links every requested server and audits each one", async () => {
  query.mockImplementation((sql: string) => {
    if (sql.includes("INSERT INTO registered_collectors")) return { rows: [{ id: "c1" }] };
    if (sql.includes("SELECT server_id FROM registered_collector_servers")) return { rows: [] };
    return { rows: [] };
  });

  const id = await createRegisteredCollector(
    {
      name: "Collector A",
      baseUrl: "https://collector.example.com",
      bearerToken: "secret-token",
      tlsNoVerify: false,
      serverIds: ["s1", "s2"],
    },
    "alice",
  );

  expect(id).toBe("c1");
  const linkInserts = query.mock.calls.filter(([sql]) =>
    (sql as string).includes("INSERT INTO registered_collector_servers"),
  );
  expect(linkInserts).toHaveLength(2);
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "collector_server_link.create", serverId: "s1" }),
  );
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "collector_server_link.create", serverId: "s2" }),
  );
});

test("updateRegisteredCollector diffs the linkage: adds new links, removes dropped ones, leaves unchanged links alone", async () => {
  query.mockImplementation((sql: string) => {
    if (sql.includes("SELECT server_id FROM registered_collector_servers")) {
      return { rows: [{ server_id: "s1" }, { server_id: "s2" }] };
    }
    return { rows: [] };
  });

  await updateRegisteredCollector(
    "c1",
    {
      name: "Collector A",
      baseUrl: "https://collector.example.com",
      tlsNoVerify: false,
      serverIds: ["s2", "s3"], // s1 dropped, s2 kept, s3 added
    },
    "alice",
  );

  const inserts = query.mock.calls.filter(([sql]) =>
    (sql as string).includes("INSERT INTO registered_collector_servers"),
  );
  const deletes = query.mock.calls.filter(([sql]) =>
    (sql as string).includes("DELETE FROM registered_collector_servers"),
  );
  expect(inserts).toHaveLength(1);
  expect(inserts[0][1]).toEqual(["c1", "s3"]);
  expect(deletes).toHaveLength(1);
  expect(deletes[0][1]).toEqual(["c1", "s1"]);
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "collector_server_link.create", serverId: "s3" }),
  );
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "collector_server_link.revoke", serverId: "s1" }),
  );
});

test("updateRegisteredCollector without a new bearer token does not touch that column", async () => {
  query.mockImplementation((sql: string) => {
    if (sql.includes("SELECT server_id FROM registered_collector_servers")) return { rows: [] };
    return { rows: [] };
  });
  await updateRegisteredCollector(
    "c1",
    { name: "A", baseUrl: "https://x", tlsNoVerify: false, serverIds: [] },
    "alice",
  );
  const updateCall = query.mock.calls.find(([sql]) => (sql as string).startsWith("UPDATE registered_collectors"));
  expect(updateCall![0]).not.toMatch(/bearer_token_encrypted = /);
});

test("deleteRegisteredCollector deletes by id", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  await deleteRegisteredCollector("c1");
  expect(query).toHaveBeenCalledWith("DELETE FROM registered_collectors WHERE id = $1", ["c1"]);
});

test("getCollectorsForServer decrypts the bearer token (and CA cert) of every linked collector", async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        id: "c1",
        name: "Collector A",
        base_url: "https://collector.example.com",
        bearer_token_encrypted: encrypt("secret-token"),
        ca_cert: "-----BEGIN CERTIFICATE-----",
        tls_no_verify: false,
      },
    ],
  });
  const result = await getCollectorsForServer("s1");
  expect(query).toHaveBeenCalledWith(expect.stringContaining("WHERE cs.server_id = $1"), ["s1"]);
  expect(result).toEqual([
    {
      id: "c1",
      name: "Collector A",
      baseUrl: "https://collector.example.com",
      bearerToken: "secret-token",
      caCert: "-----BEGIN CERTIFICATE-----",
      tlsNoVerify: false,
    },
  ]);
});

test("getCollectorsForServer returns an empty array when no collector is linked", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  expect(await getCollectorsForServer("s-unlinked")).toEqual([]);
});

test("anyCollectorRegistered is true when at least one of the given servers has a collector linked", async () => {
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
    rows: [
      {
        id: "c1",
        name: "Collector A",
        base_url: "https://collector.example.com",
        bearer_token_encrypted: encrypt("secret-token"),
        ca_cert: null,
        tls_no_verify: false,
      },
    ],
  });
  expect(await anyCollectorRegistered(["s-unlinked", "s1"])).toBe(true);
});

test("anyCollectorRegistered is false when none of the given servers has a collector linked", async () => {
  query.mockResolvedValue({ rows: [] });
  expect(await anyCollectorRegistered(["s1", "s2"])).toBe(false);
});

test("anyCollectorRegistered dedupes repeated server ids into one call each", async () => {
  query.mockResolvedValue({ rows: [] });
  await anyCollectorRegistered(["s1", "s1", "s1"]);
  expect(query).toHaveBeenCalledTimes(1);
});

const COLLECTOR_ID = "00000000-0000-4000-8000-0000000000c1";

test("getDecryptedCollector looks one collector up by id and decrypts its bearer token", async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        id: COLLECTOR_ID,
        name: "Collector A",
        base_url: "https://collector.example.com",
        bearer_token_encrypted: encrypt("secret-token"),
        ca_cert: null,
        tls_no_verify: true,
      },
    ],
  });
  const result = await getDecryptedCollector(COLLECTOR_ID);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("WHERE id = $1"), [COLLECTOR_ID]);
  expect(result).toEqual({
    id: COLLECTOR_ID,
    name: "Collector A",
    baseUrl: "https://collector.example.com",
    bearerToken: "secret-token",
    caCert: undefined,
    tlsNoVerify: true,
  });
});

test("getDecryptedCollector returns null for an unknown id", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  expect(await getDecryptedCollector(COLLECTOR_ID)).toBeNull();
});

test("getDecryptedCollector returns null for a malformed id without querying", async () => {
  expect(await getDecryptedCollector("c1")).toBeNull();
  expect(query).not.toHaveBeenCalled();
});

function nameTaken(constraint: string): Error {
  return Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint });
}

test("createRegisteredCollector reports a taken name instead of crashing", async () => {
  query.mockRejectedValueOnce(nameTaken("registered_collectors_name_key"));
  await expect(
    createRegisteredCollector(
      { name: "Collector A", baseUrl: "https://c.example.com", bearerToken: "t", tlsNoVerify: false, serverIds: [] },
      "alice",
    ),
  ).rejects.toThrow(new NameTakenError('a collector named "Collector A" is already registered'));
});

test("updateRegisteredCollector reports a rename to a taken name instead of crashing", async () => {
  query.mockRejectedValueOnce(nameTaken("registered_collectors_name_key"));
  await expect(
    updateRegisteredCollector(
      "c1",
      { name: "Collector B", baseUrl: "https://c.example.com", tlsNoVerify: false, serverIds: [] },
      "alice",
    ),
  ).rejects.toThrow(new NameTakenError('a collector named "Collector B" is already registered'));
});
