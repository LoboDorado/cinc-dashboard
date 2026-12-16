// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class Unauthorized extends Error {}
  return {
    Unauthorized,
    requireAccountId: vi.fn(),
    getAccountById: vi.fn(),
    requireProfilePublisher: vi.fn(),
    getCollectorConnection: vi.fn(),
    uploadCollectorProfile: vi.fn(),
  };
});
vi.mock("@/lib/session", () => ({
  requireAccountId: mocks.requireAccountId,
  Unauthorized: mocks.Unauthorized,
}));
vi.mock("@/lib/dashboard/accounts", () => ({ getAccountById: mocks.getAccountById }));
vi.mock("@/lib/admin/profile-publishers", () => ({ requireProfilePublisher: mocks.requireProfilePublisher }));
vi.mock("@/lib/collector/library", () => ({
  getCollectorConnection: mocks.getCollectorConnection,
  uploadCollectorProfile: mocks.uploadCollectorProfile,
}));
vi.mock("@/lib/log", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { AccessDeniedError } from "@/lib/admin/access";
import { CollectorError } from "@/lib/collector/errors";
import { POST } from "./route";

const C1 = "11111111-1111-4111-8111-111111111111";
const MIB = 1024 * 1024;
const CAP = 64 * MIB;
const CONN = { collectorId: C1, baseUrl: "https://collector.test", bearerToken: "t", tlsNoVerify: false };
const STORED = { namespace: "security", name: "cis-rhel9", version: "1.2.0", sha256: "abc", sizeBytes: 4 };

type UploadOptions = {
  headers?: Record<string, string | undefined>;
  body?: Uint8Array | ReadableStream<Uint8Array>;
  namespace?: string;
};

function upload({ headers = {}, body = new Uint8Array([1, 2, 3, 4]), namespace = "security" }: UploadOptions = {}) {
  const merged: Record<string, string | undefined> = {
    host: "dashboard.test",
    "sec-fetch-site": "same-origin",
    "content-type": "application/gzip",
    "content-length": "4",
    ...headers,
  };
  const sent = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const req = new Request(`https://dashboard.test/api/collectors/${C1}/profiles/${namespace}`, {
    method: "POST",
    headers: sent,
    body,
    duplex: "half",
  } as RequestInit);
  return POST(req, { params: Promise.resolve({ collectorId: C1, namespace }) });
}

/** Reads `stream` to the end, as undici does when it sends a request body; rejects if the stream errors. */
async function drain(stream: ReadableStream<Uint8Array>, seen: { bytes: number }): Promise<void> {
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    seen.bytes += value.byteLength;
  }
}

let received: { bytes: number };

beforeEach(() => {
  vi.clearAllMocks();
  received = { bytes: 0 };
  mocks.requireAccountId.mockResolvedValue("acct-1");
  mocks.getAccountById.mockResolvedValue({ id: "acct-1", username: "anna", displayName: "Anna", authSource: "local" });
  mocks.requireProfilePublisher.mockResolvedValue(undefined);
  mocks.getCollectorConnection.mockResolvedValue(CONN);
  mocks.uploadCollectorProfile.mockImplementation(async (_conn, _audit, _ns, stream: ReadableStream<Uint8Array>) => {
    await drain(stream, received);
    return STORED;
  });
});

test("a publisher's upload streams on to the collector and answers 201 with the stored version", async () => {
  const res = await upload();

  expect(res.status).toBe(201);
  await expect(res.json()).resolves.toEqual(STORED);
  expect(mocks.requireProfilePublisher).toHaveBeenCalledWith("acct-1", C1, "security");
  expect(mocks.uploadCollectorProfile).toHaveBeenCalledWith(
    CONN,
    { accountId: "acct-1", onBehalfOf: "anna" },
    "security",
    expect.any(ReadableStream),
    { signal: expect.any(AbortSignal) },
  );
  expect(received.bytes).toBe(4);
});

test("no session gets a JSON 401 and nothing is checked or sent", async () => {
  mocks.requireAccountId.mockRejectedValue(new mocks.Unauthorized());

  const res = await upload();

  expect(res.status).toBe(401);
  expect(mocks.requireProfilePublisher).not.toHaveBeenCalled();
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("a cross-site request is refused before any permission check or upload", async () => {
  const res = await upload({ headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" } });

  expect(res.status).toBe(403);
  await expect(res.json()).resolves.toEqual({ error: "cross-site request" });
  expect(mocks.requireProfilePublisher).not.toHaveBeenCalled();
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("a body that isn't declared as a gzip tarball is refused (no simple-request CSRF shape)", async () => {
  const res = await upload({ headers: { "content-type": "text/plain" } });

  expect(res.status).toBe(415);
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("someone who isn't a publisher on the namespace is refused", async () => {
  mocks.requireProfilePublisher.mockRejectedValue(new AccessDeniedError());

  const res = await upload();

  expect(res.status).toBe(403);
  await expect(res.json()).resolves.toEqual({ error: "forbidden" });
  expect(mocks.getCollectorConnection).not.toHaveBeenCalled();
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("an upload without Content-Length gets 411", async () => {
  const res = await upload({ headers: { "content-length": undefined } });

  expect(res.status).toBe(411);
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("a malformed Content-Length gets 400", async () => {
  const res = await upload({ headers: { "content-length": "4, 4" } });

  expect(res.status).toBe(400);
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("a declared size over 64 MiB gets 413 without reading the body", async () => {
  const res = await upload({ headers: { "content-length": String(CAP + 1) } });

  expect(res.status).toBe(413);
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});

test("a declared size of exactly 64 MiB is allowed through", async () => {
  const res = await upload({ headers: { "content-length": String(CAP) } });

  expect(res.status).toBe(201);
});

test("a body larger than its Content-Length claims is cut off at 64 MiB and gets 413", async () => {
  // Content-Length can lie; the bytes actually streamed are what's capped.
  const chunk = new Uint8Array(MIB);
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulls++ < 70) controller.enqueue(chunk);
      else controller.close();
    },
  });

  const res = await upload({ headers: { "content-length": "1024" }, body });

  expect(res.status).toBe(413);
  expect(received.bytes).toBeLessThanOrEqual(CAP);
  expect(pulls).toBeLessThan(70);
});

test.each([
  [400, "inspec.yml has no version"],
  [404, "namespace not found"],
  [409, "profile security/cis-rhel9 version 1.2.0 already exists"],
])("the collector's %i message is passed back with its status", async (status, message) => {
  mocks.uploadCollectorProfile.mockRejectedValue(new CollectorError(status, { error: [message] }));

  const res = await upload();

  expect(res.status).toBe(status);
  await expect(res.json()).resolves.toEqual({ error: message });
});

test("any other collector failure is a 502 without the collector's message", async () => {
  mocks.uploadCollectorProfile.mockRejectedValue(new CollectorError(500, { error: ["db: connection refused"] }));

  const res = await upload();

  expect(res.status).toBe(502);
  await expect(res.json()).resolves.toEqual({ error: "collector error" });
});

test("an unreachable collector is a 502", async () => {
  mocks.uploadCollectorProfile.mockRejectedValue(new TypeError("fetch failed"));

  const res = await upload();

  expect(res.status).toBe(502);
  await expect(res.json()).resolves.toEqual({ error: "collector unreachable" });
});

test("an unknown collector gets 404", async () => {
  mocks.getCollectorConnection.mockResolvedValue(null);

  const res = await upload();

  expect(res.status).toBe(404);
  expect(mocks.uploadCollectorProfile).not.toHaveBeenCalled();
});
