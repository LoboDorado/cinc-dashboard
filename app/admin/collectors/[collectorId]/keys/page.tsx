import Link from "next/link";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/details/primitives";
import {
  getCollectorWhoami,
  listCollectorKeys,
  type CollectorKey,
  type CollectorKeyStatus,
  type CollectorWhoami,
} from "@/lib/collector/library";
import { missingAdminPermissions } from "@/lib/collector/permissions";
import { revokeCollectorKeyAction } from "../actions";
import { ConfirmActionButton } from "../confirm-action-button";
import { formatWhen, grantLabel } from "../format";
import { loadCollectorTab, settle, type Loaded } from "../load";
import { Notice } from "../notice";

const STATUS_LABEL: Record<CollectorKeyStatus, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

function KeyStatus({ status }: { status: CollectorKeyStatus }) {
  return <Badge tone={status === "active" ? "success" : status === "expired" ? "warn" : "muted"}>{STATUS_LABEL[status]}</Badge>;
}

function GrantList({ grants }: { grants: CollectorKey["permissions"] }) {
  if (grants.length === 0) return <span className="text-muted">None</span>;
  return (
    <ul className="space-y-0.5">
      {grants.map((g) => (
        <li key={g.permission} className="font-mono text-xs">
          {grantLabel(g)}
        </li>
      ))}
    </ul>
  );
}

/** What the dashboard's own key for this collector may do, and a warning if it can't do everything these tabs need. */
function DashboardKey({ whoami, collectorId }: { whoami: Loaded<CollectorWhoami>; collectorId: string }) {
  if (!whoami.ok) {
    return (
      <Notice tone="danger" title="The collector didn't accept this dashboard's key">
        <p>{whoami.message}</p>
        <p className="mt-1 text-muted">
          If the key has expired or been revoked, mint a new <code>admin</code> key with the collector&apos;s CLI and
          save it on the <Link href={`/admin/collectors/${collectorId}`} className="text-link underline">Settings</Link> tab.
        </p>
      </Notice>
    );
  }
  const key = whoami.value;
  const missing = missingAdminPermissions(key.permissions);
  return (
    <div className="space-y-3">
      {missing.length > 0 && (
        <Notice tone="warn" title="This dashboard's key isn't an admin key">
          <p>
            It lacks {missing.join(", ")}, so parts of these tabs won&apos;t work. Give it the admin preset on the
            collector: <code className="font-mono text-xs">cinc-collector token update -name {key.name} -preset admin</code>
          </p>
        </Notice>
      )}
      <Card>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">Name</dt>
          <dd className="font-mono text-xs text-text">{key.name}</dd>
          <dt className="text-muted">Org</dt>
          <dd className="text-text">{key.org}</dd>
          <dt className="text-muted">Expires</dt>
          <dd className="text-text">{formatWhen(key.expiresAt, "Never")}</dd>
          <dt className="text-muted">Permissions</dt>
          <dd className="text-text">
            <GrantList grants={key.permissions} />
          </dd>
        </dl>
      </Card>
    </div>
  );
}

export default async function CollectorKeysPage({ params }: { params: Promise<{ collectorId: string }> }) {
  const { collectorId } = await params;
  const { conn, audit, canEdit } = await loadCollectorTab(collectorId);
  const [whoami, keys] = await Promise.all([
    settle(getCollectorWhoami(conn, audit)),
    settle(listCollectorKeys(conn, audit)),
  ]);
  const ownKeyId = whoami.ok ? whoami.value.id : null;

  return (
    <div className="space-y-6">
      <section aria-labelledby="dashboard-key-heading" className="space-y-3">
        <h2 id="dashboard-key-heading" className="text-base font-semibold text-text">
          This dashboard&apos;s key
        </h2>
        <DashboardKey whoami={whoami} collectorId={collectorId} />
      </section>

      <section aria-labelledby="keys-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="keys-heading" className="text-base font-semibold text-text">
            API keys
          </h2>
          {canEdit && (
            <Link href={`/admin/collectors/${collectorId}/keys/new`} className={buttonClass()}>
              New key
            </Link>
          )}
        </div>

        {!keys.ok ? (
          <Notice tone="danger" title="Couldn't list this collector's keys">
            <p>{keys.message}</p>
          </Notice>
        ) : keys.value.length === 0 ? (
          <Card>
            <p className="text-sm text-muted">This collector&apos;s org has no keys.</p>
          </Card>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <caption className="sr-only">API keys</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted">
                  <th scope="col" className="px-4 py-2 font-medium">Name</th>
                  <th scope="col" className="px-4 py-2 font-medium">Permissions</th>
                  <th scope="col" className="px-4 py-2 font-medium">Expires</th>
                  <th scope="col" className="px-4 py-2 font-medium">Status</th>
                  <th scope="col" className="px-4 py-2 font-medium">Created by</th>
                  {canEdit && (
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {keys.value.map((k) => {
                  const own = k.id === ownKeyId;
                  return (
                    <tr key={k.id} className="border-b border-border align-top last:border-0">
                      <td className="px-4 py-2">
                        <div className="font-mono text-xs font-medium text-text">{k.name}</div>
                        {own && (
                          <div className="mt-1">
                            <Badge tone="primary">This dashboard</Badge>
                          </div>
                        )}
                        {k.description && <div className="mt-1 text-xs text-muted">{k.description}</div>}
                      </td>
                      <td className="px-4 py-2 text-text">
                        <GrantList grants={k.permissions} />
                      </td>
                      <td className="px-4 py-2 text-muted">{formatWhen(k.expiresAt, "Never")}</td>
                      <td className="px-4 py-2">
                        <KeyStatus status={k.status} />
                      </td>
                      <td className="px-4 py-2 text-muted">
                        <div>{k.createdBy || "—"}</div>
                        <div className="text-xs">{formatWhen(k.createdAt)}</div>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-2">
                          {k.status !== "revoked" && (
                            <ConfirmActionButton
                              label="Revoke"
                              pendingLabel="Revoking…"
                              accessibleLabel={`Revoke key ${k.name}`}
                              title={`Revoke key ${k.name}?`}
                              confirmLabel="Revoke key"
                              onConfirm={revokeCollectorKeyAction.bind(null, collectorId, k.id)}
                            >
                              {own ? (
                                <>
                                  <strong className="text-text">This is the key this dashboard uses for this collector.</strong>{" "}
                                  Revoking it cuts the dashboard off from the collector until a new key is saved on
                                  the Settings tab. This cannot be undone.
                                </>
                              ) : (
                                <>Anything using this key loses access to the collector at once. This cannot be undone.</>
                              )}
                            </ConfirmActionButton>
                          )}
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
    </div>
  );
}
