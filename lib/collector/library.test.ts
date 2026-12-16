// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const { collectorRequest, collectorRequestRaw, getDecryptedCollector } = vi.hoisted(() => ({
  collectorRequest: vi.fn(),
  collectorRequestRaw: vi.fn(),
  getDecryptedCollector: vi.fn(),
}));
vi.mock("./client", () => ({ collectorRequest, collectorRequestRaw }));
vi.mock("../admin/collectors", () => ({ getDecryptedCollector }));

import {
  createCollectorKey,
  createCollectorNamespace,
  deleteCollectorNamespace,
  deleteCollectorProfile,
  downloadCollectorProfile,
  getCollectorConnection,
  getCollectorRetention,
  getCollectorWhoami,
  listCollectorKeys,
  listCollectorNamespaces,
  listCollectorProfiles,
  revokeCollectorKey,
  updateCollectorRetention,
  uploadCollectorProfile,
  type CreateCollectorKeyInput,
} from "./library";
import type { CollectorConnection } from "./client";
import { UnsafePathError } from "../cinc/path";

const conn: CollectorConnection = {
  collectorId: "c1",
  baseUrl: "https://collector.example.com",
  bearerToken: "tok",
  tlsNoVerify: false,
};
const audit = { accountId: "acct-1", onBehalfOf: "alice" };

beforeEach(() => {
  collectorRequest.mockReset();
  collectorRequestRaw.mockReset();
  getDecryptedCollector.mockReset();
});

/** The options of the one collectorRequest call made, after checking its connection and audit context. */
function requested() {
  expect(collectorRequest).toHaveBeenCalledTimes(1);
  const [c, a, opts] = collectorRequest.mock.calls[0];
  expect(c).toBe(conn);
  expect(a).toBe(audit);
  return opts as {
    method: string;
    path: string;
    query?: Record<string, string>;
    auditAction: string;
    auditDetail?: string;
    body?: { json?: unknown; stream?: unknown };
    contentType?: string;
    actingUser?: string;
    signal?: AbortSignal;
  };
}

// --- connection ----------------------------------------------------------------

test("getCollectorConnection turns a registered collector into a connection", async () => {
  getDecryptedCollector.mockResolvedValueOnce({
    id: "c1",
    name: "Dev",
    baseUrl: "https://collector.example.com",
    bearerToken: "tok",
    caCert: "PEM",
    tlsNoVerify: false,
  });
  expect(await getCollectorConnection("c1")).toEqual({ ...conn, caCert: "PEM" });
  expect(getDecryptedCollector).toHaveBeenCalledWith("c1");
});

test("getCollectorConnection is null for an unknown collector", async () => {
  getDecryptedCollector.mockResolvedValueOnce(null);
  expect(await getCollectorConnection("nope")).toBeNull();
});

// --- whoami and keys -----------------------------------------------------------

const rawGrants = [{ permission: "profiles:read" }, { permission: "profiles:write", namespaces: ["security"] }];

test("getCollectorWhoami reads the dashboard key's own record", async () => {
  collectorRequest.mockResolvedValueOnce({
    ID: "k0",
    Name: "cinc-dashboard",
    Org: "acme",
    Permissions: rawGrants,
    ExpiresAt: null,
  });
  expect(await getCollectorWhoami(conn, audit)).toEqual({
    id: "k0",
    name: "cinc-dashboard",
    org: "acme",
    permissions: rawGrants,
    expiresAt: null,
  });
  const opts = requested();
  expect(opts).toMatchObject({
    method: "GET",
    path: "/api/v0/whoami",
    auditAction: "collector_key.whoami",
    actingUser: "alice",
  });
  expect(opts.signal).toBeInstanceOf(AbortSignal);
});

function rawKey(overrides: Record<string, unknown> = {}) {
  return {
    ID: "k1",
    Name: "ci-publisher",
    Org: "acme",
    Permissions: rawGrants,
    Description: "CI",
    CreatedBy: "key cinc-dashboard for alice",
    CreatedAt: "2026-12-11T15:00:00Z",
    ExpiresAt: null,
    LastUsedAt: null,
    RevokedAt: null,
    ...overrides,
  };
}

test("listCollectorKeys maps every key and works out its status", async () => {
  collectorRequest.mockResolvedValueOnce([
    rawKey(),
    rawKey({ ID: "k2", ExpiresAt: "2000-01-01T00:00:00Z" }),
    rawKey({ ID: "k3", ExpiresAt: "2999-01-01T00:00:00Z", LastUsedAt: "2026-12-11T16:00:00Z" }),
    rawKey({ ID: "k4", RevokedAt: "2026-12-11T17:00:00Z", ExpiresAt: "2000-01-01T00:00:00Z" }),
    rawKey({ ID: "k5", Permissions: null }),
  ]);
  const keys = await listCollectorKeys(conn, audit);
  expect(keys[0]).toEqual({
    id: "k1",
    name: "ci-publisher",
    org: "acme",
    permissions: rawGrants,
    description: "CI",
    createdBy: "key cinc-dashboard for alice",
    createdAt: "2026-12-11T15:00:00Z",
    expiresAt: null,
    lastUsedAt: null,
    revokedAt: null,
    status: "active",
  });
  expect(keys.map((k) => k.status)).toEqual(["active", "expired", "active", "revoked", "active"]);
  expect(keys[2].lastUsedAt).toBe("2026-12-11T16:00:00Z");
  expect(keys[4].permissions).toEqual([]);
  expect(requested()).toMatchObject({ method: "GET", path: "/api/v0/keys", auditAction: "collector_key.list" });
});

test("createCollectorKey from a preset sends only the documented fields and returns the secret once", async () => {
  collectorRequest.mockResolvedValueOnce({ ...rawKey({ ExpiresAt: "2027-03-11T00:00:00Z" }), Key: "cinc_abc" });
  const input = {
    name: "ci-publisher",
    description: "CI",
    preset: "publisher",
    namespaces: ["security"],
    expiresAt: "2027-03-11T00:00:00Z",
    org: "someone-else", // a Server Action's input is untyped at runtime: never forwarded
  } as CreateCollectorKeyInput;

  const created = await createCollectorKey(conn, audit, input);

  expect(created.secret).toBe("cinc_abc");
  expect(created.id).toBe("k1");
  expect(created.expiresAt).toBe("2027-03-11T00:00:00Z");
  expect(created.status).toBe("active");
  const opts = requested();
  expect(opts).toMatchObject({
    method: "POST",
    path: "/api/v0/keys",
    auditAction: "collector_key.create",
    auditDetail: "ci-publisher",
    actingUser: "alice",
  });
  expect(opts.body).toEqual({
    json: {
      name: "ci-publisher",
      description: "CI",
      preset: "publisher",
      namespaces: ["security"],
      expires_at: "2027-03-11T00:00:00Z",
    },
  });
  expect(opts.signal).toBeInstanceOf(AbortSignal);
});

test("createCollectorKey with explicit permissions and no expiry sends neither preset nor expires_at", async () => {
  collectorRequest.mockResolvedValueOnce({ ...rawKey(), Key: "cinc_def" });
  await createCollectorKey(conn, audit, {
    name: "auditor",
    permissions: [{ permission: "reports:read" }],
    expiresAt: null,
  });
  expect(requested().body).toEqual({ json: { name: "auditor", permissions: [{ permission: "reports:read" }] } });
});

test("revokeCollectorKey deletes the key by id", async () => {
  collectorRequest.mockResolvedValueOnce({});
  await revokeCollectorKey(conn, audit, "k1");
  expect(requested()).toMatchObject({
    method: "DELETE",
    path: "/api/v0/keys/k1",
    auditAction: "collector_key.revoke",
    actingUser: "alice",
  });
});

test("revokeCollectorKey refuses an id that would leave its path segment", async () => {
  await expect(revokeCollectorKey(conn, audit, "../namespaces/security")).rejects.toThrow(UnsafePathError);
  expect(collectorRequest).not.toHaveBeenCalled();
});

// --- namespaces ----------------------------------------------------------------

const rawNamespace = {
  ID: "n1",
  Org: "acme",
  Name: "security",
  Description: "Security baselines",
  CreatedBy: "key cinc-dashboard for alice",
  CreatedAt: "2026-12-11T15:00:00Z",
};
const namespace = {
  id: "n1",
  org: "acme",
  name: "security",
  description: "Security baselines",
  createdBy: "key cinc-dashboard for alice",
  createdAt: "2026-12-11T15:00:00Z",
};

test("listCollectorNamespaces maps the org's namespaces", async () => {
  collectorRequest.mockResolvedValueOnce([rawNamespace]);
  expect(await listCollectorNamespaces(conn, audit)).toEqual([namespace]);
  expect(requested()).toMatchObject({
    method: "GET",
    path: "/api/v0/namespaces",
    auditAction: "collector_namespace.list",
  });
});

test("createCollectorNamespace posts name and description and returns the namespace", async () => {
  collectorRequest.mockResolvedValueOnce(rawNamespace);
  expect(
    await createCollectorNamespace(conn, audit, { name: "security", description: "Security baselines" }),
  ).toEqual(namespace);
  const opts = requested();
  expect(opts).toMatchObject({
    method: "POST",
    path: "/api/v0/namespaces",
    auditAction: "collector_namespace.create",
    auditDetail: "security",
    actingUser: "alice",
  });
  expect(opts.body).toEqual({ json: { name: "security", description: "Security baselines" } });
});

test("createCollectorNamespace sends an empty description when none is given", async () => {
  collectorRequest.mockResolvedValueOnce(rawNamespace);
  await createCollectorNamespace(conn, audit, { name: "security" });
  expect(requested().body).toEqual({ json: { name: "security", description: "" } });
});

test("deleteCollectorNamespace deletes it by name", async () => {
  collectorRequest.mockResolvedValueOnce({});
  await deleteCollectorNamespace(conn, audit, "security");
  expect(requested()).toMatchObject({
    method: "DELETE",
    path: "/api/v0/namespaces/security",
    auditAction: "collector_namespace.delete",
  });
});

// --- profiles ------------------------------------------------------------------

const rawVersion = {
  ID: "p1",
  Org: "acme",
  Namespace: "security",
  Name: "cis-rhel9",
  Version: "1.2.0",
  Title: "CIS RHEL 9",
  Summary: "Benchmark",
  Maintainer: "Security team",
  SHA256: "ab".repeat(32),
  SizeBytes: 48213,
  Metadata: { name: "cis-rhel9", version: "1.2.0" },
  UploadedBy: "k0",
  UploadedByUser: "alice",
  UploadedAt: "2026-12-11T15:00:00Z",
};
const version = {
  id: "p1",
  org: "acme",
  namespace: "security",
  name: "cis-rhel9",
  version: "1.2.0",
  title: "CIS RHEL 9",
  summary: "Benchmark",
  maintainer: "Security team",
  sha256: "ab".repeat(32),
  sizeBytes: 48213,
  metadata: { name: "cis-rhel9", version: "1.2.0" },
  uploadedBy: "k0",
  uploadedByUser: "alice",
  uploadedAt: "2026-12-11T15:00:00Z",
};

test("listCollectorProfiles maps every version, with no query when unfiltered", async () => {
  collectorRequest.mockResolvedValueOnce([rawVersion, { ...rawVersion, ID: "p2", Metadata: null }]);
  const list = await listCollectorProfiles(conn, audit);
  expect(list[0]).toEqual(version);
  expect(list[1].metadata).toEqual({});
  const opts = requested();
  expect(opts).toMatchObject({ method: "GET", path: "/api/v0/profiles", auditAction: "profile.list" });
  expect(opts.query).toBeUndefined();
});

test("listCollectorProfiles narrows by namespace and name", async () => {
  collectorRequest.mockResolvedValueOnce([]);
  await listCollectorProfiles(conn, audit, { namespace: "security", name: "cis-rhel9" });
  expect(requested().query).toEqual({ namespace: "security", name: "cis-rhel9" });
});

test("listCollectorProfiles leaves out an empty filter field", async () => {
  collectorRequest.mockResolvedValueOnce([]);
  await listCollectorProfiles(conn, audit, { namespace: "security", name: "" });
  expect(requested().query).toEqual({ namespace: "security" });
});

test("deleteCollectorProfile deletes one version", async () => {
  collectorRequest.mockResolvedValueOnce({});
  await deleteCollectorProfile(conn, audit, { namespace: "security", name: "cis-rhel9", version: "1.2.0" });
  expect(requested()).toMatchObject({
    method: "DELETE",
    path: "/api/v0/profiles/security/cis-rhel9/1.2.0",
    auditAction: "profile.delete",
    actingUser: "alice",
  });
});

function rawDownload(servedVersion: string | null) {
  const headers = new Headers({ "content-type": "application/x-gzip" });
  if (servedVersion) headers.set("x-profile-version", servedVersion);
  return { status: 200, headers, body: new ReadableStream<Uint8Array>() };
}

test("downloadCollectorProfile streams the latest version, naming the version it served", async () => {
  const raw = rawDownload("1.10.0");
  collectorRequestRaw.mockResolvedValueOnce(raw);
  const signal = new AbortController().signal;

  const dl = await downloadCollectorProfile(conn, audit, { namespace: "security", name: "cis-rhel9" }, { signal });

  expect(dl).toEqual({
    body: raw.body,
    version: "1.10.0",
    filename: "cis-rhel9-1.10.0.tar.gz",
    contentType: "application/x-gzip",
  });
  expect(collectorRequest).not.toHaveBeenCalled();
  const [c, a, opts] = collectorRequestRaw.mock.calls[0];
  expect(c).toBe(conn);
  expect(a).toBe(audit);
  expect(opts).toMatchObject({
    method: "GET",
    path: "/api/v0/profiles/security/cis-rhel9/tar",
    auditAction: "profile.download",
    actingUser: "alice",
    signal,
  });
});

test("downloadCollectorProfile fetches a pinned version, falling back to it when the header is missing", async () => {
  collectorRequestRaw.mockResolvedValueOnce({ ...rawDownload(null), headers: new Headers() });
  const dl = await downloadCollectorProfile(conn, audit, {
    namespace: "security",
    name: "cis-rhel9",
    version: "1.2.0",
  });
  expect(dl.version).toBe("1.2.0");
  expect(dl.filename).toBe("cis-rhel9-1.2.0.tar.gz");
  expect(dl.contentType).toBe("application/gzip");
  expect(collectorRequestRaw.mock.calls[0][2].path).toBe("/api/v0/profiles/security/cis-rhel9/1.2.0/tar");
});

test("uploadCollectorProfile streams the tarball into the namespace and returns the stored version", async () => {
  collectorRequest.mockResolvedValueOnce(rawVersion);
  const tarball = new ReadableStream<Uint8Array>();
  const signal = new AbortController().signal;

  expect(await uploadCollectorProfile(conn, audit, "security", tarball, { signal })).toEqual(version);

  const opts = requested();
  expect(opts).toMatchObject({
    method: "POST",
    path: "/api/v0/profiles/security",
    contentType: "application/gzip",
    auditAction: "profile.upload",
    actingUser: "alice",
    signal,
  });
  expect(opts.body).toEqual({ stream: tarball });
});

test("uploadCollectorProfile refuses a namespace that would leave its path segment", async () => {
  await expect(uploadCollectorProfile(conn, audit, "a/b", new ReadableStream<Uint8Array>())).rejects.toThrow(
    UnsafePathError,
  );
  expect(collectorRequest).not.toHaveBeenCalled();
});

// --- retention -----------------------------------------------------------------

const rawRetention = {
  org: "acme",
  converge_runs: { keep_per_node: 50, max_age_days: 30, raw_messages: "latest" },
  compliance_reports: { keep_per_node: 1, max_age_days: 0 },
  updated_at: "2026-12-16T15:00:00Z",
  updated_by: "key cinc-dashboard for alice",
  last_prune: {
    at: "2026-12-16T16:00:00Z",
    converge_runs_deleted: 1200,
    compliance_reports_deleted: 45,
    raw_messages_cleared: 300,
    error: "",
  },
};

const retention = {
  org: "acme",
  convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "latest" },
  complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
  updatedAt: "2026-12-16T15:00:00Z",
  updatedBy: "key cinc-dashboard for alice",
  lastPrune: {
    at: "2026-12-16T16:00:00Z",
    convergeRunsDeleted: 1200,
    complianceReportsDeleted: 45,
    rawMessagesCleared: 300,
    resourcesTrimmed: null,
    error: "",
  },
};

// The same settings from collector 0.2.0, which adds the resources setting
// and counts the runs its pass trimmed.
const rawRetention020 = {
  ...rawRetention,
  converge_runs: { ...rawRetention.converge_runs, resources: "changed" },
  last_prune: { ...rawRetention.last_prune, resources_trimmed: 80 },
};

test("getCollectorRetention reads the org's settings and last pass, audited", async () => {
  collectorRequest.mockResolvedValueOnce(rawRetention);
  expect(await getCollectorRetention(conn, audit)).toEqual(retention);
  const opts = requested();
  expect(opts).toMatchObject({
    method: "GET",
    path: "/api/v0/retention",
    auditAction: "collector_retention.get",
    actingUser: "alice",
  });
  expect(opts.body).toBeUndefined();
  expect(opts.signal).toBeInstanceOf(AbortSignal);
});

test("getCollectorRetention reads never-saved defaults with no pass yet", async () => {
  collectorRequest.mockResolvedValueOnce({
    org: "acme",
    converge_runs: { keep_per_node: 0, max_age_days: 0, raw_messages: "all" },
    compliance_reports: { keep_per_node: 0, max_age_days: 0 },
    updated_at: null,
    updated_by: "",
    last_prune: null,
  });
  expect(await getCollectorRetention(conn, audit)).toEqual({
    org: "acme",
    convergeRuns: { keepPerNode: 0, maxAgeDays: 0, rawMessages: "all" },
    complianceReports: { keepPerNode: 0, maxAgeDays: 0 },
    updatedAt: null,
    updatedBy: "",
    lastPrune: null,
  });
});

test("getCollectorRetention from a collector older than 0.2.0 has no resources setting and no trimmed count", async () => {
  collectorRequest.mockResolvedValueOnce(rawRetention);
  const got = await getCollectorRetention(conn, audit);
  expect(got.convergeRuns).not.toHaveProperty("resources");
  expect(got.lastPrune?.resourcesTrimmed).toBeNull();
});

test("getCollectorRetention from collector 0.2.0 reads the resources setting and the runs its pass trimmed", async () => {
  collectorRequest.mockResolvedValueOnce(rawRetention020);
  expect(await getCollectorRetention(conn, audit)).toEqual({
    ...retention,
    convergeRuns: { ...retention.convergeRuns, resources: "changed" },
    lastPrune: { ...retention.lastPrune, resourcesTrimmed: 80 },
  });
});

test("getCollectorRetention reads resources all, and an unknown resources mode as all, which drops nothing", async () => {
  for (const [sent, read] of [
    ["all", "all"],
    ["some", "all"],
    ["", "all"],
  ]) {
    collectorRequest.mockResolvedValueOnce({
      ...rawRetention,
      converge_runs: { ...rawRetention.converge_runs, resources: sent },
    });
    expect((await getCollectorRetention(conn, audit)).convergeRuns.resources).toBe(read);
  }
  // Not a string (no Go collector sends this) is no setting at all, like a missing one.
  collectorRequest.mockResolvedValueOnce({
    ...rawRetention,
    converge_runs: { ...rawRetention.converge_runs, resources: null },
    last_prune: { ...rawRetention.last_prune, resources_trimmed: "80" },
  });
  const got = await getCollectorRetention(conn, audit);
  expect(got.convergeRuns).not.toHaveProperty("resources");
  expect(got.lastPrune?.resourcesTrimmed).toBeNull();
});

test("getCollectorRetention reads an unknown raw_messages mode as all, which deletes nothing", async () => {
  collectorRequest.mockResolvedValueOnce({
    ...rawRetention,
    converge_runs: { ...rawRetention.converge_runs, raw_messages: "some" },
  });
  expect((await getCollectorRetention(conn, audit)).convergeRuns.rawMessages).toBe("all");
});

test("getCollectorRetention keeps a failed pass's error", async () => {
  collectorRequest.mockResolvedValueOnce({
    ...rawRetention,
    last_prune: { ...rawRetention.last_prune, error: "delete converge runs: timeout" },
  });
  expect((await getCollectorRetention(conn, audit)).lastPrune?.error).toBe("delete converge runs: timeout");
});

test("updateCollectorRetention puts exactly the five settings, records them on the audit entry, and returns what was saved", async () => {
  collectorRequest.mockResolvedValueOnce(rawRetention);
  const settings = {
    convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "latest" as const },
    complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
  };
  expect(await updateCollectorRetention(conn, audit, { ...settings, extra: true } as typeof settings)).toEqual(
    retention,
  );
  const opts = requested();
  expect(opts).toMatchObject({
    method: "PUT",
    path: "/api/v0/retention",
    auditAction: "collector_retention.update",
    auditDetail:
      "converge_runs(keep_per_node=50,max_age_days=30,raw_messages=latest),compliance_reports(keep_per_node=1,max_age_days=0)",
    actingUser: "alice",
  });
  expect(opts.body).toEqual({
    json: {
      converge_runs: { keep_per_node: 50, max_age_days: 30, raw_messages: "latest" },
      compliance_reports: { keep_per_node: 1, max_age_days: 0 },
    },
  });
});

test("updateCollectorRetention leaves resources out of the body and the audit entry when it isn't set", async () => {
  collectorRequest.mockResolvedValueOnce(rawRetention);
  await updateCollectorRetention(conn, audit, {
    convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "latest" },
    complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
  });
  const opts = requested();
  const body = opts.body?.json as { converge_runs: Record<string, unknown> };
  expect(body.converge_runs).not.toHaveProperty("resources");
  expect(opts.auditDetail).not.toContain("resources");
});

test("updateCollectorRetention sends resources when it's set, and records it on the audit entry", async () => {
  collectorRequest.mockResolvedValueOnce(rawRetention020);
  const saved = await updateCollectorRetention(conn, audit, {
    convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "none", resources: "changed" },
    complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
  });
  expect(saved.convergeRuns.resources).toBe("changed");
  const opts = requested();
  expect(opts.body).toEqual({
    json: {
      converge_runs: { keep_per_node: 50, max_age_days: 30, raw_messages: "none", resources: "changed" },
      compliance_reports: { keep_per_node: 1, max_age_days: 0 },
    },
  });
  expect(opts).toMatchObject({
    auditAction: "collector_retention.update",
    auditDetail:
      "converge_runs(keep_per_node=50,max_age_days=30,raw_messages=none,resources=changed),compliance_reports(keep_per_node=1,max_age_days=0)",
  });
});
