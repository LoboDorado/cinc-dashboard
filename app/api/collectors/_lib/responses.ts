// Shared pieces of the collector profile route handlers. The proxy
// (proxy.ts) skips /api, so these handlers check the session themselves and
// answer JSON, never a redirect.
import "server-only";
import { NextResponse } from "next/server";
import { getAccountById } from "@/lib/dashboard/accounts";
import { requireAccountId, Unauthorized } from "@/lib/session";
import { collectorErrorMessage, type CollectorError } from "@/lib/collector/errors";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function jsonError(status: number, error: string): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export type SignedInAccount = { id: string; username: string };

/** The signed-in account, or the 401 to answer with (no session, or its account deleted since). */
export async function signedInAccount(): Promise<SignedInAccount | NextResponse> {
  let id: string;
  try {
    id = await requireAccountId();
  } catch (e) {
    if (e instanceof Unauthorized) return jsonError(401, "unauthorized");
    throw e;
  }
  const account = await getAccountById(id);
  if (!account) return jsonError(401, "unauthorized");
  return { id: account.id, username: account.username };
}

// lib/collector/errors.ts's PASS_THROUGH: the statuses whose message is about
// the caller's own request, and so safe to show.
const PASSED_THROUGH = new Set([400, 403, 404, 409]);

/**
 * A collector's refusal as a response: its own status and message for
 * 400/403/404/409, else a 502 saying only "collector error" (a 401 there
 * means the dashboard's own key is bad, which isn't the caller's doing).
 */
export function collectorFailure(e: CollectorError): NextResponse {
  return jsonError(PASSED_THROUGH.has(e.status) ? e.status : 502, collectorErrorMessage(e));
}
