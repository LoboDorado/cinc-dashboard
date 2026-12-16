import { downloadProfile } from "@/app/api/collectors/_lib/download";

/** Downloads the highest version of `<namespace>/<name>` (cinc-collector's own .../{name}/tar). */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ collectorId: string; namespace: string; name: string }> },
) {
  const { collectorId, namespace, name } = await params;
  return downloadProfile(req, { collectorId, namespace, name });
}
