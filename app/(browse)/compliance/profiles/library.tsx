import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { buttonClass } from "@/components/ui/button";
import { ProfileDeleteButton } from "@/components/profile-delete-button";
import { profileDownloadUrl } from "@/components/profile-shared";
import type { CollectorProfileVersion } from "@/lib/collector/library";
import { deleteProfileVersionAction } from "./actions";
import { formatBytes, formatUploadedAt, type NamespaceGroup, type ProfileGroup } from "./group";

function Uploader({ version }: { version: CollectorProfileVersion }) {
  if (version.uploadedByUser) return <>{version.uploadedByUser}</>;
  if (!version.uploadedBy) return <>—</>;
  // Published straight through the collector's API, by a key acting for no named person.
  return (
    <>
      API key <code className="font-mono text-xs">{version.uploadedBy.slice(0, 8)}</code>
    </>
  );
}

function ProfileCard({
  collectorId,
  namespace,
  profile,
  canPublish,
}: {
  collectorId: string;
  namespace: string;
  profile: ProfileGroup;
  canPublish: boolean;
}) {
  const ref = `${namespace}/${profile.name}`;
  return (
    <Card flush>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-semibold text-text">{profile.title || profile.name}</h3>
          <p className="flex items-center gap-2 font-mono text-sm text-muted">
            {ref}
            <CopyButton iconOnly value={ref} label={`Copy ${ref}`} />
          </p>
          {profile.summary && <p className="text-sm text-muted">{profile.summary}</p>}
        </div>
        {/* A plain <a>, not next/link: it's a file download, never a page to prefetch. */}
        <a
          href={profileDownloadUrl(collectorId, namespace, profile.name)}
          aria-label={`Download latest ${ref}`}
          className={buttonClass("secondary")}
        >
          Download latest
        </a>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Versions of {ref}, highest first</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted">
              <th scope="col" className="px-4 py-2 font-medium">
                Version
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Size
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                SHA-256
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Uploaded by
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Uploaded
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {profile.versions.map((v) => (
              <tr key={v.id} className="border-b border-border last:border-0">
                <td className="px-4 py-2 font-mono text-text">{v.version}</td>
                <td className="whitespace-nowrap px-4 py-2 tabular-nums text-muted">{formatBytes(v.sizeBytes)}</td>
                <td className="px-4 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <code className="font-mono text-xs text-muted" title={v.sha256}>
                      {v.sha256.slice(0, 12)}…
                    </code>
                    <CopyButton iconOnly value={v.sha256} label={`Copy SHA-256 of ${ref} version ${v.version}`} />
                  </span>
                </td>
                <td className="px-4 py-2 text-muted">
                  <Uploader version={v} />
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-muted">
                  <time dateTime={v.uploadedAt}>{formatUploadedAt(v.uploadedAt)}</time>
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right">
                  <span className="inline-flex items-center gap-2">
                    <a
                      href={profileDownloadUrl(collectorId, namespace, profile.name, v.version)}
                      aria-label={`Download ${ref} version ${v.version}`}
                      className="rounded px-2 py-1 text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      Download
                    </a>
                    {canPublish && (
                      <ProfileDeleteButton
                        profile={ref}
                        version={v.version}
                        onDelete={deleteProfileVersionAction.bind(null, collectorId, namespace, profile.name, v.version)}
                      />
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/**
 * One collector's library: each namespace, its profiles, and each profile's
 * versions, with download links for everyone who can see it, and delete
 * controls in the namespaces `publishable` names.
 */
export function ProfileLibrary({
  collectorId,
  groups,
  publishable,
}: {
  collectorId: string;
  groups: NamespaceGroup[];
  publishable: ReadonlySet<string>;
}) {
  return (
    <div className="space-y-8">
      {groups.map((ns) => {
        const headingId = `namespace-${ns.name}`;
        return (
          <section key={ns.name} aria-labelledby={headingId} className="space-y-3">
            <div className="space-y-1">
              <h2 id={headingId} className="font-mono text-lg font-semibold text-text">
                {ns.name}
              </h2>
              {ns.description && <p className="text-sm text-muted">{ns.description}</p>}
            </div>
            {ns.profiles.length === 0 ? (
              <p className="text-sm text-muted">Nothing is published in this namespace yet.</p>
            ) : (
              ns.profiles.map((p) => (
                <ProfileCard
                  key={p.name}
                  collectorId={collectorId}
                  namespace={ns.name}
                  profile={p}
                  canPublish={publishable.has(ns.name)}
                />
              ))
            )}
          </section>
        );
      })}
    </div>
  );
}
