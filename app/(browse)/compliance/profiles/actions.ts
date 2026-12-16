"use server";

import { currentAccount } from "@/lib/guard";
import { requireProfilePublisher } from "@/lib/admin/profile-publishers";
import { runAction, type ActionResult } from "@/lib/cinc/action";
import { CollectorError, unansweredMessage } from "@/lib/collector/errors";
import { deleteCollectorProfile, getCollectorConnection } from "@/lib/collector/library";
import { PROFILES_PATH } from "@/components/profile-shared";

/**
 * Deletes one version of `<namespace>/<name>` from a collector's library.
 * Only a Profile Publisher on that namespace (or a Platform Admin) may;
 * lib/collector/library.ts audits the delete, requireProfilePublisher a
 * refusal. Bound per version by the Profiles page.
 */
export async function deleteProfileVersionAction(
  collectorId: string,
  namespace: string,
  name: string,
  version: string,
): Promise<ActionResult> {
  const account = await currentAccount();
  // A Server Action is a public endpoint whose parameter types are erased.
  if (![collectorId, namespace, name, version].every((v) => typeof v === "string")) {
    return { error: "invalid request" };
  }
  try {
    return await runAction(
      async () => {
        await requireProfilePublisher(account.id, collectorId, namespace);
        const conn = await getCollectorConnection(collectorId);
        if (!conn) throw new CollectorError(404, { error: ["no such collector"] });
        await deleteCollectorProfile(
          conn,
          { accountId: account.id, onBehalfOf: account.username },
          { namespace, name, version },
        );
      },
      { revalidate: PROFILES_PATH },
    );
  } catch (e) {
    // runAction rethrows a request that got no answer; report it instead of
    // failing the page.
    const unanswered = unansweredMessage(e);
    if (unanswered) return { error: unanswered };
    throw e;
  }
}
