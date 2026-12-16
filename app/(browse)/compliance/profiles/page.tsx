import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { IconWarning } from "@/components/ui/icons";
import { ProfileUploadForm } from "@/components/profile-upload-form";
import { PROFILES_PATH } from "@/components/profile-shared";
import { currentAccount } from "@/lib/guard";
import { isPlatformMemberAccount } from "@/lib/admin/access";
import { filterPublishable } from "@/lib/admin/profile-publishers";
import { collectorErrorMessage, isCollectorError } from "@/lib/collector/errors";
import { getCollectorConnection, listCollectorNamespaces, listCollectorProfiles } from "@/lib/collector/library";
import { groupLibrary, type NamespaceGroup } from "./group";
import { ProfileLibrary } from "./library";
import { listVisibleCollectors, type VisibleCollector } from "./visibility";

const DESCRIPTION = (
  <>
    InSpec profiles in each Cinc Collector&apos;s library. A node runs one through its Cinc Server as{" "}
    <code className="font-mono">compliance: &apos;&lt;namespace&gt;/&lt;name&gt;&apos;</code>.
  </>
);

type Library = { ok: true; groups: NamespaceGroup[]; publishable: string[] } | { ok: false; error: string };

/** The collector's namespaces and versions (both calls audited), and which namespaces this account may publish to. */
async function loadLibrary(account: { id: string; username: string }, collectorId: string): Promise<Library> {
  const conn = await getCollectorConnection(collectorId);
  if (!conn) return { ok: false, error: "no such collector" };
  const audit = { accountId: account.id, onBehalfOf: account.username };
  let listed;
  try {
    listed = await Promise.all([listCollectorNamespaces(conn, audit), listCollectorProfiles(conn, audit)]);
  } catch (e) {
    // A collector's refusal, a timeout, or a network failure (undici's TypeError).
    // Anything else, a failed audit write included, isn't the collector's and propagates.
    if (isCollectorError(e)) return { ok: false, error: collectorErrorMessage(e) };
    if (e instanceof Error && e.name === "TimeoutError") return { ok: false, error: "timed out" };
    if (e instanceof TypeError) return { ok: false, error: "collector unreachable" };
    throw e;
  }
  const [namespaces, versions] = listed;
  const publishable = await filterPublishable(account.id, collectorId, namespaces.map((n) => n.name));
  return { ok: true, groups: groupLibrary(namespaces, versions), publishable };
}

function CollectorPicker({ collectors, selected }: { collectors: VisibleCollector[]; selected: string }) {
  return (
    <nav aria-label="Collectors" className="flex flex-wrap gap-2">
      {collectors.map((c) => (
        <Link
          key={c.id}
          href={`${PROFILES_PATH}?collector=${encodeURIComponent(c.id)}`}
          aria-current={c.id === selected ? "true" : undefined}
          className={buttonClass(c.id === selected ? "primary" : "secondary")}
        >
          {c.name}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The Profiles page: browse a collector's InSpec profile library and
 * download tarballs; Profile Publishers and Platform Admins also publish and
 * delete. Outside /admin so a publisher who isn't a Platform member can
 * reach it; which collectors appear is visibility.ts's decision.
 */
export default async function ProfilesPage({
  searchParams,
}: {
  searchParams: Promise<{ collector?: string | string[] }>;
}) {
  const account = await currentAccount();
  const [collectors, { collector: requested }] = await Promise.all([
    listVisibleCollectors(account.id),
    searchParams,
  ]);

  if (collectors.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Profiles" description={DESCRIPTION} />
        <p className="text-muted">
          No Cinc Collector is available to you yet. Its profiles appear here once a Platform Admin registers it
          and links it to a server you can reach, or makes you a Profile Publisher on it.
        </p>
      </div>
    );
  }

  const selected = collectors.find((c) => c.id === requested) ?? collectors[0];
  const library = await loadLibrary(account, selected.id);
  const showAdminLink = library.ok && library.groups.length === 0 && (await isPlatformMemberAccount(account.id));

  return (
    <div className="space-y-6">
      <PageHeader title="Profiles" description={DESCRIPTION} />
      {collectors.length > 1 && <CollectorPicker collectors={collectors} selected={selected.id} />}

      {!library.ok ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-warn">
          <span aria-hidden="true" className="mt-0.5">
            <IconWarning />
          </span>
          <span>
            Couldn&apos;t load {selected.name}&apos;s profile library: {library.error}
          </span>
        </p>
      ) : (
        <>
          {library.publishable.length > 0 && (
            <Card>
              <h2 className="mb-3 text-base font-semibold text-text">Publish a profile to {selected.name}</h2>
              <ProfileUploadForm key={selected.id} collectorId={selected.id} namespaces={library.publishable} />
            </Card>
          )}
          {library.groups.length === 0 ? (
            <p className="text-sm text-muted">
              {selected.name} has no namespaces yet. A Platform Admin creates them on{" "}
              {showAdminLink ? (
                <Link href={`/admin/collectors/${encodeURIComponent(selected.id)}`} className="text-link hover:underline">
                  the collector&apos;s admin page
                </Link>
              ) : (
                "the collector's admin page"
              )}
              , before anything can be published.
            </p>
          ) : (
            <ProfileLibrary
              collectorId={selected.id}
              groups={library.groups}
              publishable={new Set(library.publishable)}
            />
          )}
        </>
      )}
    </div>
  );
}
