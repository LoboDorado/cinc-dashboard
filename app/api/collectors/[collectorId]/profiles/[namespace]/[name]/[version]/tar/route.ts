import { downloadProfile } from "@/app/api/collectors/_lib/download";

/**
 * Downloads one version of `<namespace>/<name>`. The path ends in /tar, as
 * cinc-collector's does, so no version string (even "tar" or "latest") is
 * mistaken for the latest-version route.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ collectorId: string; namespace: string; name: string; version: string }> },
) {
  const { collectorId, namespace, name, version } = await params;
  return downloadProfile(req, { collectorId, namespace, name, version });
}
