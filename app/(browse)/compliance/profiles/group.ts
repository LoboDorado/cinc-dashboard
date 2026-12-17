// Pure shaping for the Profiles page: the collector lists namespaces and
// profile versions flat; the page shows namespace -> profile -> versions.
import { compareVersions } from "@/lib/cinc/fleet";
import type { CollectorNamespace, CollectorProfileVersion } from "@/lib/collector/library";

export type ProfileGroup = {
  name: string;
  /** The highest version's title and summary. */
  title: string;
  summary: string;
  /** Highest version first. */
  versions: CollectorProfileVersion[];
};

export type NamespaceGroup = { name: string; description: string; profiles: ProfileGroup[] };

function byVersionDesc(a: CollectorProfileVersion, b: CollectorProfileVersion): number {
  return compareVersions(b.version, a.version) || Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt);
}

/**
 * Every namespace by name (empty ones included, and any a version names that
 * the namespace list didn't), each with its profiles by name.
 */
export function groupLibrary(
  namespaces: readonly CollectorNamespace[],
  versions: readonly CollectorProfileVersion[],
): NamespaceGroup[] {
  const description = new Map(namespaces.map((n) => [n.name, n.description]));
  const byNamespace = new Map<string, Map<string, CollectorProfileVersion[]>>(
    namespaces.map((n) => [n.name, new Map()]),
  );
  for (const v of versions) {
    let profiles = byNamespace.get(v.namespace);
    if (!profiles) byNamespace.set(v.namespace, (profiles = new Map()));
    profiles.set(v.name, [...(profiles.get(v.name) ?? []), v]);
  }

  return [...byNamespace.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, profiles]) => ({
      name,
      description: description.get(name) ?? "",
      profiles: [...profiles.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([profileName, list]) => {
          const sorted = [...list].sort(byVersionDesc);
          return { name: profileName, title: sorted[0].title, summary: sorted[0].summary, versions: sorted };
        }),
    }));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/** `YYYY-MM-DD HH:MM UTC`: rendered on the server, so not in the server's own time zone. */
export function formatUploadedAt(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
