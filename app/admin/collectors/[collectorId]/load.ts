// What every collector admin tab that calls the collector loads first.
import "server-only";
import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/guard";
import { loadGrants } from "@/lib/admin/access";
import { isPlatformAdmin, isPlatformMember } from "@/lib/admin/policy";
import { getCollectorConnection } from "@/lib/collector/library";
import type { CollectorAuditContext, CollectorConnection } from "@/lib/collector/client";
import { collectorFailureMessage } from "./collector-failure";

export type CollectorTab = {
  conn: CollectorConnection;
  audit: CollectorAuditContext;
  /** Platform Admin: may change things. A Platform Read-Only member only views. */
  canEdit: boolean;
};

/**
 * The signed-in account's connection to collector `collectorId`. Checks the
 * account is a Platform member itself, although the /admin layout does too:
 * a layout and its page render concurrently, and these pages call the
 * collector with its admin key.
 */
export async function loadCollectorTab(collectorId: string): Promise<CollectorTab> {
  const account = await currentAccount();
  const grants = await loadGrants(account.id);
  if (!isPlatformMember(grants)) redirect("/");
  const conn = await getCollectorConnection(collectorId);
  if (!conn) notFound();
  return {
    conn,
    audit: { accountId: account.id, onBehalfOf: account.username },
    canEdit: isPlatformAdmin(grants),
  };
}

export type Loaded<T> = { ok: true; value: T } | { ok: false; message: string };

/** `p`'s value, or the collector's reason it failed (collectorFailureMessage); anything else is rethrown. */
export async function settle<T>(p: Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    const message = collectorFailureMessage(e);
    if (message === null) throw e;
    return { ok: false, message };
  }
}
