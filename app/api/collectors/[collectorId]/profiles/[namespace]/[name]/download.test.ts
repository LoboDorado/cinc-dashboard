// @vitest-environment node
// The two download routes: .../{name}/tar (the highest version) and
// .../{name}/{version}/tar (one version). Both apply the Profiles page's
// visibility check, so it's exercised here through its real code
// (visibility.ts), with only the grant and collector lookups faked.
import { beforeEach, expect, test, vi } from "vitest";
import type { RoleGrant } from "@/lib/admin/policy";

const mocks = vi.hoisted(() => {
  class Unauthorized extends Error {}
  return {
    Unauthorized,
    requireAccountId: vi.fn(),
    getAccountById: vi.fn(),
    loadGrants: vi.fn(),
    getRegisteredCollector: vi.fn(),
    listRegisteredCollectors: vi.fn(),
    listPublishableCollectorIds: vi.fn(),
    recordAudit: vi.fn(),
    getCollectorConnection: vi.fn(),
    downloadCollectorProfile: vi.fn(),
  };
});
vi.mock("@/lib/session", () => ({
  requireAccountId: mocks.requireAccountId,
  Unauthorized: mocks.Unauthorized,
}));
vi.mock("@/lib/dashboard/accounts", () => ({ getAccountById: mocks.getAccountById }));
vi.mock("@/lib/admin/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/access")>()),
  loadGrants: mocks.loadGrants,
}));
vi.mock("@/lib/admin/collectors", () => ({
  getRegisteredCollector: mocks.getRegisteredCollector,
  listRegisteredCollectors: mocks.listRegisteredCollectors,
}));
vi.mock("@/lib/admin/profile-publishers", () => ({ listPublishableCollectorIds: mocks.listPublishableCollectorIds }));
vi.mock("@/lib/db/audit", () => ({ recordAudit: mocks.recordAudit }));
vi.mock("@/lib/collector/library", () => ({
  getCollectorConnection: mocks.getCollectorConnection,
  downloadCollectorProfile: mocks.downloadCollectorProfile,
}));
vi.mock("@/lib/log", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { CollectorError } from "@/lib/collector/errors";
import { UnsafePathError } from "@/lib/cinc/path";
import { GET as getLatest } from "./tar/route";
import { GET as getVersion } from "./[version]/tar/route";

const C1 = "11111111-1111-4111-8111-111111111111";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONN = { collectorId: C1, baseUrl: "https://collector.test", bearerToken: "t", tlsNoVerify: false };
const TARBALL = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3]);

const serverViewer: RoleGrant = { role: "server_viewer", serverId: S1, org: null, objectTypes: [] };
const otherServerViewer: RoleGrant = { role: "server_viewer", serverId: S2, org: null, objectTypes: [] };
const platformReadOnly: RoleGrant = { role: "platform_read_only", serverId: null, org: null, objectTypes: [] };

function tarballStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(TARBALL);
      controller.close();
    },
  });
}

function download(version?: string, { namespace = "security", name = "cis-rhel9", collectorId = C1 } = {}) {
  const base = `https://dashboard.test/api/collectors/${collectorId}/profiles/${namespace}/${name}`;
  if (version === undefined) {
    return getLatest(new Request(`${base}/tar`), {
      params: Promise.resolve({ collectorId, namespace, name }),
    });
  }
  return getVersion(new Request(`${base}/${version}/tar`), {
    params: Promise.resolve({ collectorId, namespace, name, version }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAccountId.mockResolvedValue("acct-1");
  mocks.getAccountById.mockResolvedValue({ id: "acct-1", username: "anna", displayName: "Anna", authSource: "local" });
  mocks.loadGrants.mockResolvedValue([serverViewer]);
  mocks.listPublishableCollectorIds.mockResolvedValue(new Set());
  mocks.getRegisteredCollector.mockImplementation(async (id: string) =>
    id === C1 ? { id: C1, name: "alpha", linkedServerIds: [S1] } : null,
  );
  mocks.getCollectorConnection.mockImplementation(async (id: string) => (id === C1 ? CONN : null));
  mocks.downloadCollectorProfile.mockImplementation(async (_conn, _audit, target: { name: string; version?: string }) => {
    const version = target.version ?? "1.3.0";
    return {
      body: tarballStream(),
      version,
      filename: `${target.name}-${version}.tar.gz`,
      contentType: "application/gzip",
    };
  });
});

test("someone who reaches a linked server downloads a version as an attachment", async () => {
  const res = await download("1.2.0");

  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/gzip");
  expect(res.headers.get("content-disposition")).toBe('attachment; filename="cis-rhel9-1.2.0.tar.gz"');
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(TARBALL);
  expect(mocks.downloadCollectorProfile).toHaveBeenCalledWith(
    CONN,
    { accountId: "acct-1", onBehalfOf: "anna" },
    { namespace: "security", name: "cis-rhel9", version: "1.2.0" },
    { signal: expect.any(AbortSignal) },
  );
});

test("the latest route asks for no version and names the file after the version served", async () => {
  const res = await download();

  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toBe('attachment; filename="cis-rhel9-1.3.0.tar.gz"');
  expect(res.headers.get("x-profile-version")).toBe("1.3.0");
  expect(mocks.downloadCollectorProfile.mock.calls[0][2]).toEqual({ namespace: "security", name: "cis-rhel9" });
});

test("a Platform member may download from a collector linked to no server they hold", async () => {
  mocks.loadGrants.mockResolvedValue([platformReadOnly]);
  mocks.getRegisteredCollector.mockResolvedValue({ id: C1, name: "alpha", linkedServerIds: [] });

  expect((await download("1.2.0")).status).toBe(200);
});

test("a Profile Publisher on the collector may download without any server grant", async () => {
  mocks.loadGrants.mockResolvedValue([]);
  mocks.listPublishableCollectorIds.mockResolvedValue(new Set([C1]));

  expect((await download("1.2.0")).status).toBe(200);
});

test("someone who can't see the collector is refused, audited, and nothing is fetched", async () => {
  mocks.loadGrants.mockResolvedValue([otherServerViewer]);

  for (const res of [await download("1.2.0"), await download()]) {
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: "forbidden" });
  }
  expect(mocks.downloadCollectorProfile).not.toHaveBeenCalled();
  expect(mocks.getCollectorConnection).not.toHaveBeenCalled();
  expect(mocks.recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({ actorAccountId: "acct-1", outcome: "denied", resourcePath: `collector:${C1}` }),
  );
});

test("no session gets a JSON 401", async () => {
  mocks.requireAccountId.mockRejectedValue(new mocks.Unauthorized());

  const res = await download("1.2.0");

  expect(res.status).toBe(401);
  expect(mocks.downloadCollectorProfile).not.toHaveBeenCalled();
});

test("the collector's 404 message is passed back", async () => {
  mocks.downloadCollectorProfile.mockRejectedValue(
    new CollectorError(404, { error: ["profile tarball missing from blob storage"] }),
  );

  const res = await download("1.2.0");

  expect(res.status).toBe(404);
  await expect(res.json()).resolves.toEqual({ error: "profile tarball missing from blob storage" });
});

test("any other collector failure is a 502", async () => {
  mocks.downloadCollectorProfile.mockRejectedValue(new CollectorError(401, { error: ["invalid or revoked token"] }));

  const res = await download("1.2.0");

  expect(res.status).toBe(502);
  await expect(res.json()).resolves.toEqual({ error: "collector error" });
});

test("a Platform member asking for an unknown collector gets 404", async () => {
  mocks.loadGrants.mockResolvedValue([platformReadOnly]);

  const res = await download("1.2.0", { collectorId: "44444444-4444-4444-8444-444444444444" });

  expect(res.status).toBe(404);
  await expect(res.json()).resolves.toEqual({ error: "no such collector" });
});

test("a name that can't be a single path segment is a 400", async () => {
  mocks.downloadCollectorProfile.mockRejectedValue(new UnsafePathError("name is a dot segment"));

  const res = await download("..");

  expect(res.status).toBe(400);
  await expect(res.json()).resolves.toEqual({ error: "invalid name" });
});

test("the attachment filename can't carry quotes or header-breaking characters", async () => {
  mocks.downloadCollectorProfile.mockResolvedValue({
    body: tarballStream(),
    version: '1"; x=y',
    filename: 'cis-rhel9-1"; x=y.tar.gz',
    contentType: "text/html",
  });

  const res = await download();

  expect(res.headers.get("content-disposition")).toBe('attachment; filename="cis-rhel9-1___x_y.tar.gz"');
  expect(res.headers.get("content-type")).toBe("application/octet-stream");
});
