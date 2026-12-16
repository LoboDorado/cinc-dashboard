import { Card } from "@/components/ui/card";
import { listCollectorNamespaces } from "@/lib/collector/library";
import { createNamespaceAction, deleteNamespaceAction } from "../actions";
import { ConfirmActionButton } from "../confirm-action-button";
import { formatWhen } from "../format";
import { loadCollectorTab, settle } from "../load";
import { Notice } from "../notice";
import { NamespaceForm } from "./namespace-form";

export default async function CollectorNamespacesPage({ params }: { params: Promise<{ collectorId: string }> }) {
  const { collectorId } = await params;
  const { conn, audit, canEdit } = await loadCollectorTab(collectorId);
  const namespaces = await settle(listCollectorNamespaces(conn, audit));

  return (
    <section aria-labelledby="namespaces-heading" className="space-y-3">
      <div className="space-y-1">
        <h2 id="namespaces-heading" className="text-base font-semibold text-text">
          Namespaces
        </h2>
        <p className="text-sm text-muted">
          Every profile is published into a namespace, as <code className="font-mono text-xs">&lt;namespace&gt;/&lt;name&gt;</code>.
          A namespace can be deleted only once it holds no profile versions.
        </p>
      </div>

      {canEdit && <NamespaceForm onCreate={createNamespaceAction.bind(null, collectorId)} />}

      {!namespaces.ok ? (
        <Notice tone="danger" title="Couldn't list this collector's namespaces">
          <p>{namespaces.message}</p>
        </Notice>
      ) : namespaces.value.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">This collector has no namespaces yet.</p>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <caption className="sr-only">Namespaces</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th scope="col" className="px-4 py-2 font-medium">Name</th>
                <th scope="col" className="px-4 py-2 font-medium">Description</th>
                <th scope="col" className="px-4 py-2 font-medium">Created by</th>
                <th scope="col" className="px-4 py-2 font-medium">Created</th>
                {canEdit && (
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {namespaces.value.map((ns) => (
                <tr key={ns.id} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-2 font-mono text-xs font-medium text-text">{ns.name}</td>
                  <td className="px-4 py-2 text-muted">{ns.description || "—"}</td>
                  <td className="px-4 py-2 text-muted">{ns.createdBy || "—"}</td>
                  <td className="px-4 py-2 text-muted">{formatWhen(ns.createdAt)}</td>
                  {canEdit && (
                    <td className="px-4 py-2">
                      <ConfirmActionButton
                        label="Delete"
                        pendingLabel="Deleting…"
                        accessibleLabel={`Delete namespace ${ns.name}`}
                        title={`Delete namespace ${ns.name}?`}
                        confirmLabel="Delete namespace"
                        onConfirm={deleteNamespaceAction.bind(null, collectorId, ns.name)}
                      >
                        The collector refuses while the namespace holds any profile version. Keys and Profile
                        Publisher grants that name it are left as they are.
                      </ConfirmActionButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
