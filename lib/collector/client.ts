// Server-only transport for a registered Cinc Collector.
//
// Unlike lib/cinc/client.ts (which signs every request with a registered
// server's webui key while impersonating its shared admin identity), a
// Collector call just carries a bearer token -- there's no per-request
// signing, and no AuthorizedActionContext-shaped brand to mint, because the
// real security boundary already happened one level up: a CollectorConnection
// is only reachable after a caller passed requireObjectAccess for the node's
// own (server, org) (see lib/collector/compliance.ts / runs.ts /
// node-fields.ts), or, for the profile library, key admin and retention
// (lib/collector/library.ts), requirePlatformAdmin / requireProfilePublisher.
// A collector's bearer token is still a shared/service credential, like a
// registered server's webui key, so every call here is audited the same way
// cincRequest audits every Cinc Server call -- awaited, not fire-and-forget.
import "server-only";
import { Agent, fetch as undiciFetch } from "undici";
import { recordAudit } from "../db/audit";
import { CollectorError } from "./errors";
import type { CincPath } from "../cinc/path";

export type CollectorConnection = {
  collectorId: string;
  baseUrl: string;
  bearerToken: string;
  caCert?: string;
  tlsNoVerify: boolean;
};

/** Audit/attribution only -- NOT a security boundary (see module comment). */
export type CollectorAuditContext = {
  accountId: string;
  onBehalfOf: string;
  serverId?: string;
  org?: string;
};

// One undici Agent per registered collector, keyed by collectorId, same
// reasoning as lib/cinc/client.ts's dispatcher cache: each collector's own
// CA/TLS settings should apply only to requests against it. Uses undici's
// own fetch, not the global one, for the same version-consistency reason
// documented there (a dispatcher built from one undici version crashes
// against another version's fetch).
const dispatchers = new Map<string, Agent>();

function dispatcherFor(conn: CollectorConnection): Agent | undefined {
  if (!conn.tlsNoVerify && !conn.caCert) return undefined; // default agent is fine
  let agent = dispatchers.get(conn.collectorId);
  if (!agent) {
    agent = new Agent({ connect: { rejectUnauthorized: !conn.tlsNoVerify, ca: conn.caCert } });
    dispatchers.set(conn.collectorId, agent);
  }
  return agent;
}

/**
 * A request body: a JSON value (serialized here, sent as application/json),
 * or a byte stream passed straight through without buffering -- a profile
 * tarball being uploaded, say, which may be tens of megabytes.
 */
export type CollectorRequestBody =
  | { json: unknown }
  | { stream: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array> };

export type CollectorRequestOptions = {
  method: string;
  /**
   * Reuses lib/cinc/path.ts's CincPath brand + cincPath tag. A node name or
   * report id ultimately comes from a route param the same way it does for a
   * Cinc Server call, so the same `/`, `\`, `..`-segment rejection discipline
   * applies even though nothing here gets signed.
   */
  path: CincPath;
  query?: Record<string, string | number>;
  /** e.g. "collector_compliance.list" -- see lib/db/audit.ts's existing <resource>.<verb> action-naming convention. */
  auditAction: string;
  /**
   * Appended to the audited resource path as `:<detail>`, for a call whose
   * path doesn't say what it acted on (the name of a key being created, say).
   */
  auditDetail?: string;
  body?: CollectorRequestBody;
  /** Overrides the body's default Content-Type (application/json, or application/octet-stream for a stream). */
  contentType?: string;
  /**
   * The signed-in person the call is for, sent as X-Cinc-Acting-User. The
   * collector grants nothing on it; it records it next to the key's name (a
   * key's CreatedBy, a profile version's UploadedByUser).
   */
  actingUser?: string;
  signal?: AbortSignal;
};

/** A successful response whose body is left unread, for streaming on (a profile tarball). */
export type CollectorRawResponse = {
  status: number;
  headers: Headers;
  body: ReadableStream<Uint8Array>;
};

const ACTING_USER_HEADER = "X-Cinc-Acting-User";

/**
 * A header value carries only printable ASCII safely: fetch refuses a
 * character above U+00FF outright, and CR/LF would be header injection if it
 * didn't. Anything else is percent-encoded as UTF-8, so every username still
 * gets through, readably. The collector caps the value at 200 bytes.
 */
function headerSafe(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x20 && code <= 0x7e) {
      out += ch;
      continue;
    }
    for (const b of new TextEncoder().encode(ch)) {
      out += "%" + b.toString(16).toUpperCase().padStart(2, "0");
    }
  }
  return out;
}

async function send(conn: CollectorConnection, opts: CollectorRequestOptions) {
  const qs = opts.query
    ? "?" +
      new URLSearchParams(
        Object.entries(opts.query).map(([k, v]) => [k, String(v)]),
      ).toString()
    : "";

  const headers: Record<string, string> = {
    Authorization: `Bearer ${conn.bearerToken}`,
    Accept: "application/json",
  };
  if (opts.actingUser) headers[ACTING_USER_HEADER] = headerSafe(opts.actingUser);

  let body: string | AsyncIterable<Uint8Array> | undefined;
  let duplex: "half" | undefined;
  if (opts.body && "json" in opts.body) {
    body = JSON.stringify(opts.body.json);
    headers["Content-Type"] = opts.contentType ?? "application/json";
  } else if (opts.body) {
    // undici's types list AsyncIterable, not the web ReadableStream a route
    // handler's request.body is; it takes both, and a stream body needs
    // duplex: "half" (the request is sent while the response may arrive).
    body = opts.body.stream as AsyncIterable<Uint8Array>;
    duplex = "half";
    headers["Content-Type"] = opts.contentType ?? "application/octet-stream";
  }

  return undiciFetch(conn.baseUrl + opts.path + qs, {
    method: opts.method,
    headers,
    body,
    duplex,
    signal: opts.signal,
    dispatcher: dispatcherFor(conn),
  });
}

// Not fire-and-forget: a failed audit write fails the request, mirroring
// cincRequest's discipline -- this is the only record of which dashboard
// account actually read or changed what through the collector's shared token.
async function auditCall(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  opts: CollectorRequestOptions,
  res: { ok: boolean; status: number },
): Promise<void> {
  await recordAudit({
    actorAccountId: audit.accountId,
    actorUsername: audit.onBehalfOf,
    serverId: audit.serverId,
    org: audit.org,
    action: opts.auditAction,
    resourcePath: `collector:${conn.collectorId}${opts.path}${opts.auditDetail ? `:${opts.auditDetail}` : ""}`,
    outcome: res.ok ? "success" : "error",
    statusCode: res.status,
  });
}

export async function collectorRequest<T>(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  opts: CollectorRequestOptions,
): Promise<T> {
  const res = await send(conn, opts);
  const text = await res.text();
  const parsed = text ? safeJson(text) : null;

  await auditCall(conn, audit, opts, res);

  if (!res.ok) {
    throw new CollectorError(res.status, parsed ?? text);
  }
  return parsed as T;
}

/**
 * Like collectorRequest, but a 2xx response's body is handed back unread,
 * as a stream, with its headers -- for a download to pass straight through
 * to the browser. The call is audited once the response's headers arrive.
 * A non-2xx response is read and thrown as a CollectorError, as there.
 */
export async function collectorRequestRaw(
  conn: CollectorConnection,
  audit: CollectorAuditContext,
  opts: CollectorRequestOptions,
): Promise<CollectorRawResponse> {
  const res = await send(conn, opts);
  if (!res.ok) {
    const text = await res.text();
    await auditCall(conn, audit, opts, res);
    throw new CollectorError(res.status, text ? safeJson(text) : text);
  }
  await auditCall(conn, audit, opts, res);
  return {
    status: res.status,
    headers: new Headers([...res.headers]),
    // undici's web stream is Node's own (node:stream/web), which the DOM
    // typings this project compiles against call ReadableStream too.
    body: (res.body ?? new ReadableStream<Uint8Array>()) as unknown as ReadableStream<Uint8Array>,
  };
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}
