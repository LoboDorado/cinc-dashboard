import { Card } from "@/components/ui/card";
import { getCollectorRetention, getCollectorWhoami } from "@/lib/collector/library";
import type { CollectorRetention } from "@/lib/collector/retention";
import { updateRetentionAction } from "../actions";
import { RETENTION_UNSUPPORTED, retentionFailure, retentionKeyFix, type RetentionFailure } from "../collector-failure";
import { formatWhen } from "../format";
import { loadCollectorTab, settle } from "../load";
import { Notice } from "../notice";
import { RetentionForm } from "./retention-form";

type RetentionLoad = { ok: true; value: CollectorRetention } | { ok: false; failure: RetentionFailure };

/** Like settle, but telling an older collector (404) and a key without retention:admin (403) apart. */
async function settleRetention(p: Promise<CollectorRetention>): Promise<RetentionLoad> {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    const failure = retentionFailure(e);
    if (failure === null) throw e;
    return { ok: false, failure };
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** When the settings last changed, and what the collector's last pruning pass did. */
function RetentionStatus({ retention }: { retention: CollectorRetention }) {
  const prune = retention.lastPrune;
  return (
    <div className="space-y-3">
      <Card>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">Org</dt>
          <dd className="text-text">{retention.org || "—"}</dd>
          <dt className="text-muted">Last changed</dt>
          <dd className="text-text">
            {retention.updatedAt ? (
              <>
                {formatWhen(retention.updatedAt)}
                {retention.updatedBy && <span className="text-muted"> by {retention.updatedBy}</span>}
              </>
            ) : (
              "Never: these are the collector's defaults"
            )}
          </dd>
          <dt className="text-muted">Last pruning pass</dt>
          <dd className="text-text">
            {prune ? (
              <>
                {formatWhen(prune.at)}: deleted {plural(prune.convergeRunsDeleted, "converge run", "converge runs")} and{" "}
                {plural(prune.complianceReportsDeleted, "compliance report", "compliance reports")}, and cleared{" "}
                {plural(prune.rawMessagesCleared, "raw message", "raw messages")}
              </>
            ) : (
              "None yet"
            )}
          </dd>
        </dl>
      </Card>
      {prune?.error && (
        <Notice tone="danger" title="The last pruning pass failed">
          <p className="whitespace-pre-wrap break-words font-mono text-xs">{prune.error}</p>
        </Notice>
      )}
    </div>
  );
}

export default async function CollectorRetentionPage({ params }: { params: Promise<{ collectorId: string }> }) {
  const { collectorId } = await params;
  const { conn, audit, canEdit } = await loadCollectorTab(collectorId);
  const retention = await settleRetention(getCollectorRetention(conn, audit));
  // Only to name the key in the fix: the keys tab already shows its permissions.
  const whoami =
    !retention.ok && retention.failure.kind === "key_forbidden" ? await settle(getCollectorWhoami(conn, audit)) : null;

  return (
    <section aria-labelledby="retention-heading" className="space-y-3">
      <div className="space-y-1">
        <h2 id="retention-heading" className="text-base font-semibold text-text">
          Retention
        </h2>
        <p className="text-sm text-muted">
          How many converge runs and compliance reports this collector keeps for its org, and for how long. It deletes
          what these settings no longer keep in the background, hourly by default.
        </p>
      </div>

      {retention.ok ? (
        <>
          <RetentionStatus retention={retention.value} />
          <RetentionForm
            initial={retention.value}
            onSave={canEdit ? updateRetentionAction.bind(null, collectorId) : null}
          />
        </>
      ) : retention.failure.kind === "unsupported" ? (
        <Notice tone="warn" title="This collector has no retention settings">
          <p>{RETENTION_UNSUPPORTED}</p>
        </Notice>
      ) : retention.failure.kind === "key_forbidden" ? (
        <Notice tone="warn" title="This dashboard's key can't manage retention">
          <p>The collector refused it: {retention.failure.message}.</p>
          <p className="mt-1">
            It needs the <code className="font-mono text-xs">retention:admin</code> permission, which the admin preset
            includes. Keys made before collector 0.1.6 without <code className="font-mono text-xs">keys:admin</code>{" "}
            don&apos;t have it. On the collector, run:{" "}
            <code className="font-mono text-xs">
              {retentionKeyFix(whoami?.ok ? whoami.value.name : "<key name>")}
            </code>
          </p>
        </Notice>
      ) : (
        <Notice tone="danger" title="Couldn't load this collector's retention settings">
          <p>{retention.failure.message}</p>
        </Notice>
      )}
    </section>
  );
}
