// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";

const audit = vi.fn();
vi.mock("../db/audit", () => ({ recordAudit: (...a: unknown[]) => audit(...a) }));

// client.ts calls undici's own fetch, not the global one (see lib/cinc/client.ts's
// comment on why), so the mock has to replace undici's export rather than stub a global.
const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("undici", async (importOriginal) => ({
  ...(await importOriginal<typeof import("undici")>()),
  fetch: fetchMock,
}));

import { collectorRequest, collectorRequestRaw, type CollectorConnection } from "./client";
import { cincPath } from "../cinc/path";

function fakeConn(overrides: Partial<CollectorConnection> = {}): CollectorConnection {
  return {
    collectorId: "collector-1",
    baseUrl: "https://collector.example.com",
    bearerToken: "secret-token",
    tlsNoVerify: false,
    ...overrides,
  };
}

const audit1 = { accountId: "account-1", onBehalfOf: "alice", serverId: "server-1", org: "acme" };

afterEach(() => {
  fetchMock.mockReset();
  audit.mockClear();
});

test("sends a bearer Authorization header", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ ok: 1 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const out = await collectorRequest<{ ok: number }>(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/nodes/web01/compliance`,
    auditAction: "collector_compliance.list",
  });
  expect(out.ok).toBe(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://collector.example.com/api/v0/nodes/web01/compliance");
  const headers = init.headers as Record<string, string>;
  expect(headers.Authorization).toBe("Bearer secret-token");
});

test("appends query params without touching the signed-free path", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/nodes`,
    query: { limit: 5000 },
    auditAction: "collector_nodes.list",
  });
  const [url] = fetchMock.mock.calls[0] as [string];
  expect(url).toBe("https://collector.example.com/api/v0/nodes?limit=5000");
});

test("uses a distinct TLS dispatcher per collectorId when tlsNoVerify or a CA cert is set", async () => {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
  await collectorRequest(fakeConn({ collectorId: "c-verify-off", tlsNoVerify: true }), audit1, {
    method: "GET",
    path: cincPath`/api/v0/nodes`,
    auditAction: "collector_nodes.list",
  });
  const [, init] = fetchMock.mock.calls[0] as [string, { dispatcher?: unknown }];
  expect(init.dispatcher).toBeDefined();
});

test("does not attach a dispatcher when TLS verification is left at its default", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/nodes`,
    auditAction: "collector_nodes.list",
  });
  const [, init] = fetchMock.mock.calls[0] as [string, { dispatcher?: unknown }];
  expect(init.dispatcher).toBeUndefined();
});

test("records a success audit entry with the given action and a collector-prefixed resource path", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/nodes/web01/compliance`,
    auditAction: "collector_compliance.list",
  });
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      actorAccountId: "account-1",
      actorUsername: "alice",
      serverId: "server-1",
      org: "acme",
      action: "collector_compliance.list",
      resourcePath: "collector:collector-1/api/v0/nodes/web01/compliance",
      outcome: "success",
      statusCode: 200,
    }),
  );
});

test("throws CollectorError with status/body on non-2xx, and audits it as an error", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ error: ["invalid or revoked token"] }), { status: 401 }),
  );
  await expect(
    collectorRequest(fakeConn(), audit1, {
      method: "GET",
      path: cincPath`/api/v0/nodes`,
      auditAction: "collector_nodes.list",
    }),
  ).rejects.toMatchObject({
    status: 401,
    unauthorized: true,
    body: { error: ["invalid or revoked token"] },
  });
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: "error", statusCode: 401, action: "collector_nodes.list" }),
  );
});

test("a 404 reports notFound but not unauthorized", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: ["not found"] }), { status: 404 }));
  await expect(
    collectorRequest(fakeConn(), audit1, {
      method: "GET",
      path: cincPath`/api/v0/compliance/reports/bad-id`,
      auditAction: "collector_compliance.get",
    }),
  ).rejects.toMatchObject({ status: 404, notFound: true, unauthorized: false });
});

// Smoke-level only: cincPath's own exhaustive rejection coverage lives in
// lib/cinc/path.test.ts. This just confirms collectorRequest's `path` param
// is the branded CincPath type, so a name that breaks out of its segment
// can't reach it as a plain string.
test("refuses to build a path a name has broken out of", () => {
  const badName = "web01/../_acl";
  expect(() => cincPath`/api/v0/nodes/${badName}/compliance`).toThrow(/unsafe request path/);
  expect(fetchMock).not.toHaveBeenCalled();
});

// --- request bodies, content type, acting user ---------------------------------

function ok(body: unknown = {}, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function sent() {
  const [url, init] = fetchMock.mock.calls[0] as [
    string,
    { method: string; headers: Record<string, string>; body?: unknown; duplex?: string; signal?: AbortSignal },
  ];
  return { url, init, headers: init.headers };
}

test("sends no body and no Content-Type when none is given", async () => {
  fetchMock.mockResolvedValueOnce(ok());
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/keys`,
    auditAction: "collector_key.list",
  });
  const { init, headers } = sent();
  expect(init.body).toBeUndefined();
  expect(init.duplex).toBeUndefined();
  expect(headers["Content-Type"]).toBeUndefined();
  expect(headers["X-Cinc-Acting-User"]).toBeUndefined();
});

test("serializes a JSON body with an application/json Content-Type", async () => {
  fetchMock.mockResolvedValueOnce(ok({ ID: "k1" }, 201));
  const out = await collectorRequest<{ ID: string }>(fakeConn(), audit1, {
    method: "POST",
    path: cincPath`/api/v0/namespaces`,
    body: { json: { name: "security", description: "Security baselines" } },
    auditAction: "collector_namespace.create",
  });
  expect(out).toEqual({ ID: "k1" });
  const { init, headers } = sent();
  expect(init.method).toBe("POST");
  expect(init.body).toBe('{"name":"security","description":"Security baselines"}');
  expect(init.duplex).toBeUndefined();
  expect(headers["Content-Type"]).toBe("application/json");
});

test("streams a stream body with duplex: half and the given Content-Type", async () => {
  fetchMock.mockResolvedValueOnce(ok({}, 201));
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array([0x1f, 0x8b]));
      c.close();
    },
  });
  await collectorRequest(fakeConn(), audit1, {
    method: "POST",
    path: cincPath`/api/v0/profiles/security`,
    body: { stream },
    contentType: "application/gzip",
    auditAction: "profile.upload",
  });
  const { init, headers } = sent();
  expect(init.body).toBe(stream);
  expect(init.duplex).toBe("half");
  expect(headers["Content-Type"]).toBe("application/gzip");
});

test("a stream body defaults to application/octet-stream", async () => {
  fetchMock.mockResolvedValueOnce(ok({}, 201));
  await collectorRequest(fakeConn(), audit1, {
    method: "POST",
    path: cincPath`/api/v0/profiles/security`,
    body: { stream: new ReadableStream<Uint8Array>() },
    auditAction: "profile.upload",
  });
  expect(sent().headers["Content-Type"]).toBe("application/octet-stream");
});

test("sends X-Cinc-Acting-User when an acting user is given", async () => {
  fetchMock.mockResolvedValueOnce(ok());
  await collectorRequest(fakeConn(), audit1, {
    method: "DELETE",
    path: cincPath`/api/v0/keys/k1`,
    actingUser: "alice",
    auditAction: "collector_key.revoke",
  });
  expect(sent().headers["X-Cinc-Acting-User"]).toBe("alice");
});

test("percent-encodes an acting user's control and non-ASCII characters, which a header can't carry", async () => {
  fetchMock.mockResolvedValueOnce(ok());
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/whoami`,
    actingUser: "José\r\nX-Evil: 1 张",
    auditAction: "collector_key.whoami",
  });
  expect(sent().headers["X-Cinc-Acting-User"]).toBe("Jos%C3%A9%0D%0AX-Evil: 1 %E5%BC%A0");
});

test("leaves the header off for an empty acting user", async () => {
  fetchMock.mockResolvedValueOnce(ok());
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/whoami`,
    actingUser: "",
    auditAction: "collector_key.whoami",
  });
  expect(sent().headers["X-Cinc-Acting-User"]).toBeUndefined();
});

test("passes an abort signal through", async () => {
  fetchMock.mockResolvedValueOnce(ok());
  const signal = new AbortController().signal;
  await collectorRequest(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/namespaces`,
    signal,
    auditAction: "collector_namespace.list",
  });
  expect(sent().init.signal).toBe(signal);
});

test("appends auditDetail to the audited resource path", async () => {
  fetchMock.mockResolvedValueOnce(ok({}, 201));
  await collectorRequest(fakeConn(), audit1, {
    method: "POST",
    path: cincPath`/api/v0/keys`,
    body: { json: { name: "ci" } },
    auditAction: "collector_key.create",
    auditDetail: "ci",
  });
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "collector_key.create", resourcePath: "collector:collector-1/api/v0/keys:ci" }),
  );
});

// --- raw (streamed) responses --------------------------------------------------

test("collectorRequestRaw hands back the response body as a stream, with its headers, and audits success", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(new Uint8Array([0x1f, 0x8b, 0x08]), {
      status: 200,
      headers: { "content-type": "application/x-gzip", "x-profile-version": "1.2.0" },
    }),
  );
  const res = await collectorRequestRaw(fakeConn(), audit1, {
    method: "GET",
    path: cincPath`/api/v0/profiles/security/cis/tar`,
    auditAction: "profile.download",
  });
  expect(res.status).toBe(200);
  expect(res.headers.get("x-profile-version")).toBe("1.2.0");
  expect(new Uint8Array(await new Response(res.body).arrayBuffer())).toEqual(new Uint8Array([0x1f, 0x8b, 0x08]));
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "profile.download",
      resourcePath: "collector:collector-1/api/v0/profiles/security/cis/tar",
      outcome: "success",
      statusCode: 200,
    }),
  );
});

test("collectorRequestRaw throws CollectorError with the parsed body on non-2xx, and audits it", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ error: ["profile not found"] }), { status: 404 }),
  );
  await expect(
    collectorRequestRaw(fakeConn(), audit1, {
      method: "GET",
      path: cincPath`/api/v0/profiles/security/cis/9.9.9/tar`,
      auditAction: "profile.download",
    }),
  ).rejects.toMatchObject({ status: 404, body: { error: ["profile not found"] } });
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ outcome: "error", statusCode: 404 }));
});
