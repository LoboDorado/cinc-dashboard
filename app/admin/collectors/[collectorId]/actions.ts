"use server";

// Server Actions for a registered collector's API keys, namespaces,
// retention settings and Profile Publisher grants. Every one is
// Platform-Admin-only: keys, namespaces and retention check
// requirePlatformAdmin here, and the publisher grant functions check it
// themselves (lib/admin/profile-publishers.ts). The collector calls are
// audited by lib/collector/library.ts, and publisher grants by
// profile-publishers.ts, so nothing here audits again.
import { currentAccount, currentAccountId } from "@/lib/guard";
import { requirePlatformAdmin } from "@/lib/admin/access";
import { grantProfilePublisher, revokeProfilePublisher } from "@/lib/admin/profile-publishers";
import {
  createCollectorKey,
  createCollectorNamespace,
  deleteCollectorNamespace,
  getCollectorConnection,
  revokeCollectorKey,
  updateCollectorRetention,
  type CreatedCollectorKey,
} from "@/lib/collector/library";
import type { CollectorRetention, RetentionSettings } from "@/lib/collector/retention";
import type { CollectorAuditContext, CollectorConnection } from "@/lib/collector/client";
import { runAction, type ActionResult } from "@/lib/cinc/action";
import { unansweredMessage } from "@/lib/collector/errors";
import { toCreateKeyInput, toNamespaceInput, toRetentionInput, type KeyFormValues } from "./input";
import {
  RESOURCES_REFUSED,
  RETENTION_UNSUPPORTED,
  refusedResourcesField,
  retentionFailure,
  retentionKeyFix,
} from "./collector-failure";

/** A new key's one-time value comes back here and is shown once; it's never stored or logged. */
export type CreateCollectorKeyResult = { ok: true; name: string; secret: string } | { error: string };

/** Refused before reaching the collector: bad input, or no such collector. */
class RefusedInput extends Error {}

function collectorPath(collectorId: string): string {
  return `/admin/collectors/${collectorId}`;
}

/** runAction's result, plus the two failures it leaves to its caller that are still the user's to read. */
function settled(e: unknown): ActionResult {
  if (e instanceof RefusedInput) return { error: e.message };
  const unanswered = unansweredMessage(e);
  if (unanswered) return { error: unanswered };
  throw e;
}

/** Checks the signed-in account is a Platform Admin, then runs `fn` against collector `collectorId`. */
async function withCollector(
  collectorId: string,
  fn: (conn: CollectorConnection, audit: CollectorAuditContext) => Promise<void>,
): Promise<ActionResult> {
  const account = await currentAccount();
  try {
    return await runAction(
      async () => {
        await requirePlatformAdmin(account.id);
        const conn = await getCollectorConnection(collectorId);
        if (!conn) throw new RefusedInput("no such collector");
        await fn(conn, { accountId: account.id, onBehalfOf: account.username });
      },
      { revalidate: collectorPath(collectorId) },
    );
  } catch (e) {
    return settled(e);
  }
}

export async function createCollectorKeyAction(
  collectorId: string,
  values: KeyFormValues,
): Promise<CreateCollectorKeyResult> {
  const out: { key?: CreatedCollectorKey } = {};
  const res = await withCollector(collectorId, async (conn, audit) => {
    const parsed = toCreateKeyInput(values);
    if ("error" in parsed) throw new RefusedInput(parsed.error);
    out.key = await createCollectorKey(conn, audit, parsed.input);
  });
  if ("error" in res) return res;
  if (!out.key) return { error: "collector error" };
  return { ok: true, name: out.key.name, secret: out.key.secret };
}

export async function revokeCollectorKeyAction(collectorId: string, keyId: string): Promise<ActionResult> {
  return withCollector(collectorId, (conn, audit) => revokeCollectorKey(conn, audit, keyId));
}

export async function createNamespaceAction(
  collectorId: string,
  values: { name: string; description: string },
): Promise<ActionResult> {
  return withCollector(collectorId, async (conn, audit) => {
    const parsed = toNamespaceInput(values);
    if ("error" in parsed) throw new RefusedInput(parsed.error);
    await createCollectorNamespace(conn, audit, parsed.input);
  });
}

export async function deleteNamespaceAction(collectorId: string, name: string): Promise<ActionResult> {
  return withCollector(collectorId, (conn, audit) => deleteCollectorNamespace(conn, audit, name));
}

/** The settings as the collector saved them come back, so the form shows exactly what it will apply. */
export type UpdateRetentionResult = { ok: true; retention: CollectorRetention } | { error: string };

/**
 * Replaces the collector's retention settings for its org. The values are
 * checked here (toRetentionInput) and again by the collector, whose 400
 * message comes back as the error. A 404 (a collector older than 0.1.6) and
 * a 403 (the dashboard's key lacks retention:admin) say what to do about it,
 * and so does a collector older than 0.2.0 refusing the resources setting.
 * The audit entry (collector_retention.update) records the new values,
 * resources included when it's sent.
 */
export async function updateRetentionAction(
  collectorId: string,
  values: RetentionSettings,
): Promise<UpdateRetentionResult> {
  const out: { retention?: CollectorRetention } = {};
  const res = await withCollector(collectorId, async (conn, audit) => {
    const parsed = toRetentionInput(values);
    if ("error" in parsed) throw new RefusedInput(parsed.error);
    try {
      out.retention = await updateCollectorRetention(conn, audit, parsed.input);
    } catch (e) {
      if (refusedResourcesField(e)) throw new RefusedInput(RESOURCES_REFUSED);
      const failure = retentionFailure(e);
      if (failure?.kind === "unsupported") throw new RefusedInput(RETENTION_UNSUPPORTED);
      if (failure?.kind === "key_forbidden") {
        throw new RefusedInput(
          `The collector refused this dashboard's key: it lacks retention:admin. On the collector, run ${retentionKeyFix("<key name>")}`,
        );
      }
      throw e;
    }
  });
  if ("error" in res) return res;
  if (!out.retention) return { error: "collector error" };
  return { ok: true, retention: out.retention };
}

/**
 * Grants a dashboard account Profile Publisher on one namespace (or "*") of
 * this collector. grantProfilePublisher checks the signed-in account is a
 * Platform Admin and validates the namespace and ids itself.
 */
export async function grantPublisherAction(
  collectorId: string,
  values: { accountId: string; namespace: string },
): Promise<ActionResult> {
  const granterId = await currentAccountId();
  const accountId = typeof values?.accountId === "string" ? values.accountId : "";
  const namespace = typeof values?.namespace === "string" ? values.namespace.trim() : "";
  return runAction(() => grantProfilePublisher(granterId, accountId, collectorId, namespace), {
    revalidate: [collectorPath(collectorId), `/admin/accounts/${accountId}`],
  });
}

export async function revokePublisherAction(collectorId: string, grantId: string): Promise<ActionResult> {
  const granterId = await currentAccountId();
  return runAction(() => revokeProfilePublisher(granterId, grantId), {
    revalidate: [collectorPath(collectorId), "/admin/accounts"],
  });
}
