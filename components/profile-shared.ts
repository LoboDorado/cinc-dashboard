// Client-safe constants and paths for the Profiles page and its route
// handlers (app/api/collectors/**): the upload form checks a file against the
// same cap the upload route enforces, and both build the same URLs.

/**
 * The largest profile tarball the dashboard accepts: cinc-collector's own
 * default --body-limit. Checked against the declared Content-Length and
 * against the bytes actually streamed.
 */
export const MAX_PROFILE_UPLOAD_BYTES = 64 * 1024 * 1024;

/** MAX_PROFILE_UPLOAD_BYTES, for people. */
export const MAX_PROFILE_UPLOAD_LABEL = "64 MiB";

/** The Profiles page. */
export const PROFILES_PATH = "/compliance/profiles";

/** POST a .tar.gz here, as the raw body, to publish it into `namespace`. */
export function profileUploadUrl(collectorId: string, namespace: string): string {
  return `/api/collectors/${encodeURIComponent(collectorId)}/profiles/${encodeURIComponent(namespace)}`;
}

/** GET one version's tarball, or the highest version's if `version` is omitted. */
export function profileDownloadUrl(collectorId: string, namespace: string, name: string, version?: string): string {
  const base = `${profileUploadUrl(collectorId, namespace)}/${encodeURIComponent(name)}`;
  return version === undefined ? `${base}/tar` : `${base}/${encodeURIComponent(version)}/tar`;
}
