import Link from "next/link";
import { Card } from "@/components/ui/card";
import { listDashboardAccounts } from "@/lib/admin/accounts";
import { listForCollector } from "@/lib/admin/profile-publishers";
import { listCollectorNamespaces } from "@/lib/collector/library";
import { ALL_NAMESPACES } from "@/lib/collector/permissions";
import { grantPublisherAction, revokePublisherAction } from "../actions";
import { ConfirmActionButton } from "../confirm-action-button";
import { formatWhen, namespaceLabel } from "../format";
import { loadCollectorTab, settle } from "../load";
import { Notice } from "../notice";
import { GrantPublisherForm } from "./grant-publisher-form";

export default async function CollectorPublishersPage({ params }: { params: Promise<{ collectorId: string }> }) {
  const { collectorId } = await params;
  const { conn, audit, canEdit } = await loadCollectorTab(collectorId);
  const [grants, accounts, namespaces] = await Promise.all([
    listForCollector(collectorId),
    canEdit ? listDashboardAccounts() : Promise.resolve([]),
    settle(listCollectorNamespaces(conn, audit)),
  ]);
  const known = namespaces.ok ? new Set(namespaces.value.map((n) => n.name)) : null;

  return (
    <section aria-labelledby="publishers-heading" className="space-y-3">
      <div className="space-y-1">
        <h2 id="publishers-heading" className="text-base font-semibold text-text">
          Profile publishers
        </h2>
        <p className="text-sm text-muted">
          A Profile Publisher may upload and delete profile versions in a namespace from the Profiles page. Platform
          Admins can always publish, with no grant.
        </p>
      </div>

      {!namespaces.ok && (
        <Notice tone="warn" title="Couldn't list this collector's namespaces">
          <p>{namespaces.message}</p>
        </Notice>
      )}

      {canEdit && (
        <GrantPublisherForm
          accounts={accounts.map((a) => ({ id: a.id, username: a.username, displayName: a.displayName }))}
          namespaces={namespaces.ok ? namespaces.value.map((n) => n.name) : null}
          onGrant={grantPublisherAction.bind(null, collectorId)}
        />
      )}

      {grants.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">No one has been granted Profile Publisher on this collector.</p>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <caption className="sr-only">Profile Publisher grants</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th scope="col" className="px-4 py-2 font-medium">Account</th>
                <th scope="col" className="px-4 py-2 font-medium">Namespace</th>
                <th scope="col" className="px-4 py-2 font-medium">Granted by</th>
                <th scope="col" className="px-4 py-2 font-medium">Granted</th>
                {canEdit && (
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {grants.map((g) => {
                const missing = known !== null && g.namespace !== ALL_NAMESPACES && !known.has(g.namespace);
                return (
                  <tr key={g.id} className="border-b border-border align-top last:border-0">
                    <td className="px-4 py-2">
                      <Link href={`/admin/accounts/${g.accountId}`} className="font-medium text-link hover:underline">
                        {g.accountUsername}
                      </Link>
                    </td>
                    <td className="px-4 py-2 text-text">
                      <span className="font-mono text-xs">{namespaceLabel(g.namespace)}</span>
                      {missing && <div className="text-xs text-muted">Not on the collector (yet, or any more)</div>}
                    </td>
                    <td className="px-4 py-2 text-muted">{g.grantedByUsername ?? "—"}</td>
                    <td className="px-4 py-2 text-muted">{formatWhen(g.grantedAt)}</td>
                    {canEdit && (
                      <td className="px-4 py-2">
                        <ConfirmActionButton
                          label="Revoke"
                          pendingLabel="Revoking…"
                          accessibleLabel={`Revoke ${g.accountUsername}'s grant on ${namespaceLabel(g.namespace)}`}
                          title={`Revoke ${g.accountUsername}'s Profile Publisher grant?`}
                          confirmLabel="Revoke"
                          onConfirm={revokePublisherAction.bind(null, collectorId, g.id)}
                        >
                          {g.accountUsername} can no longer publish to or delete from{" "}
                          {namespaceLabel(g.namespace)} on this collector, unless another grant covers it.
                        </ConfirmActionButton>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
