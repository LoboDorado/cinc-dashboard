// The profile download route handlers' shared body: the latest-version route
// (.../{name}/tar) and the one-version route (.../{name}/{version}/tar).
import "server-only";
import { NextResponse } from "next/server";
import { AccessDeniedError } from "@/lib/admin/access";
import { isUnsafePathError } from "@/lib/cinc/path";
import { isCollectorError } from "@/lib/collector/errors";
import { downloadCollectorProfile, getCollectorConnection } from "@/lib/collector/library";
import { log } from "@/lib/log";
import { requireCollectorViewer } from "@/app/(browse)/compliance/profiles/visibility";
import { collectorFailure, jsonError, NO_STORE, signedInAccount } from "./responses";

const TARBALL_TYPES = new Set(["application/gzip", "application/x-gzip", "application/x-tar", "application/octet-stream"]);

/** The collector's Content-Type if it's a tarball's, else a generic binary one: never something a browser renders. */
function tarballType(contentType: string): string {
  const type = contentType.split(";")[0].trim().toLowerCase();
  return TARBALL_TYPES.has(type) ? type : "application/octet-stream";
}

/**
 * Only characters a profile name or version may hold (cinc-collector's
 * internal/profile/inspec.go). The served version comes from a response
 * header, so this keeps it from closing the quoted filename or adding a
 * parameter.
 */
function headerToken(value: string): string {
  return value.replace(/[^A-Za-z0-9._+-]/g, "_");
}

export type DownloadTarget = { collectorId: string; namespace: string; name: string; version?: string };

/**
 * Streams a profile tarball to the browser as an attachment: one version,
 * or the highest one when `version` is omitted. Needs a session and the
 * Profiles page's visibility check (requireCollectorViewer, which audits a
 * refusal); lib/collector/library.ts audits the download itself.
 */
export async function downloadProfile(req: Request, target: DownloadTarget): Promise<Response> {
  const account = await signedInAccount();
  if (account instanceof NextResponse) return account;

  try {
    await requireCollectorViewer(account, target.collectorId);
  } catch (e) {
    if (e instanceof AccessDeniedError) return jsonError(403, "forbidden");
    throw e;
  }

  const conn = await getCollectorConnection(target.collectorId);
  if (!conn) return jsonError(404, "no such collector");

  const { namespace, name, version } = target;
  try {
    const profile = await downloadCollectorProfile(
      conn,
      { accountId: account.id, onBehalfOf: account.username },
      version === undefined ? { namespace, name } : { namespace, name, version },
      { signal: req.signal },
    );
    const headers = new Headers(NO_STORE);
    headers.set("Content-Type", tarballType(profile.contentType));
    headers.set("Content-Disposition", `attachment; filename="${headerToken(profile.filename)}"`);
    if (profile.version) headers.set("X-Profile-Version", headerToken(profile.version));
    // A download, not a page: Content-Disposition is attachment, the type is
    // always a tarball's (tarballType), and next.config.ts sends nosniff, so no
    // browser renders the body.
    return new Response(profile.body, { status: 200, headers }); // nosemgrep: js-express-xss
  } catch (e) {
    if (isUnsafePathError(e)) return jsonError(400, "invalid name");
    if (isCollectorError(e)) return collectorFailure(e);
    if (req.signal.aborted) return jsonError(400, "download cancelled");
    log.error("profile.download.failed", { collectorId: target.collectorId, namespace, name, error: String(e) });
    return jsonError(502, "collector unreachable");
  }
}
