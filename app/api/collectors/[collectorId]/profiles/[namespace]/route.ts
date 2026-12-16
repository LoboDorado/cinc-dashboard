import { NextResponse } from "next/server";
import { AccessDeniedError } from "@/lib/admin/access";
import { requireProfilePublisher } from "@/lib/admin/profile-publishers";
import { isCollectorError } from "@/lib/collector/errors";
import { getCollectorConnection, uploadCollectorProfile } from "@/lib/collector/library";
import { log } from "@/lib/log";
import { isCrossSite } from "@/lib/same-origin";
import { MAX_PROFILE_UPLOAD_BYTES, MAX_PROFILE_UPLOAD_LABEL } from "@/components/profile-shared";
import { capBytes } from "@/app/api/collectors/_lib/cap";
import { collectorFailure, jsonError, NO_STORE, signedInAccount } from "@/app/api/collectors/_lib/responses";

// What the upload form sends (application/gzip), and what other clients
// commonly label a .tar.gz. Requiring one of them also keeps a cross-site
// <form> from posting here: a form can only send text/plain, urlencoded or
// multipart, and a fetch with any other type needs a CORS preflight.
const TARBALL_TYPES = new Set(["application/gzip", "application/x-gzip", "application/octet-stream"]);

const TOO_LARGE = `profile tarballs are limited to ${MAX_PROFILE_UPLOAD_LABEL}`;

function mediaType(req: Request): string {
  return (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Publishes a profile: the raw request body is a .tar.gz, streamed on to the
 * collector unbuffered (lib/collector/library.ts audits the call). Lives
 * under /api, which proxy.ts skips, so neither the proxy's 10 MB body buffer
 * nor the 1 MB Server Action limit applies -- this handler checks the
 * session, the request's origin, the publisher grant and the size itself.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ collectorId: string; namespace: string }> },
) {
  const account = await signedInAccount();
  if (account instanceof NextResponse) return account;

  if (isCrossSite(req)) {
    log.warn("profile.upload.cross_site_blocked", { origin: req.headers.get("origin") ?? "" });
    return jsonError(403, "cross-site request");
  }
  if (!TARBALL_TYPES.has(mediaType(req))) {
    return jsonError(415, "expected a .tar.gz sent as application/gzip");
  }

  const { collectorId, namespace } = await params;
  try {
    await requireProfilePublisher(account.id, collectorId, namespace);
  } catch (e) {
    if (e instanceof AccessDeniedError) return jsonError(403, "forbidden");
    throw e;
  }

  const declared = req.headers.get("content-length");
  if (declared === null) return jsonError(411, "Content-Length required");
  if (!/^\d{1,15}$/.test(declared.trim())) return jsonError(400, "invalid Content-Length");
  const size = Number(declared.trim());
  if (size > MAX_PROFILE_UPLOAD_BYTES) return jsonError(413, TOO_LARGE);
  if (size === 0 || req.body === null) return jsonError(400, "empty upload");

  const conn = await getCollectorConnection(collectorId);
  if (!conn) return jsonError(404, "no such collector");

  const capped = capBytes(req.body, MAX_PROFILE_UPLOAD_BYTES);
  try {
    const stored = await uploadCollectorProfile(
      conn,
      { accountId: account.id, onBehalfOf: account.username },
      namespace,
      capped.stream,
      { signal: req.signal },
    );
    return NextResponse.json(stored, { status: 201, headers: NO_STORE });
  } catch (e) {
    if (capped.exceeded()) return jsonError(413, TOO_LARGE);
    if (isCollectorError(e)) return collectorFailure(e);
    if (req.signal.aborted) return jsonError(400, "upload cancelled");
    log.error("profile.upload.failed", { collectorId, namespace, error: String(e) });
    return jsonError(502, "collector unreachable");
  }
}
