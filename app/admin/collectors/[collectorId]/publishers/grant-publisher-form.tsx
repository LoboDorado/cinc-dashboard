"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ALL_NAMESPACES, isValidNamespaceName } from "@/lib/collector/permissions";
import type { ActionResult } from "@/lib/cinc/action";
import { namespaceLabel } from "../format";
import { NAMESPACE_NAME_RULE } from "../input";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to grant Profile Publisher.";
  return error;
}

const SELECT_CLASS =
  "block w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

/**
 * Grants a dashboard account Profile Publisher on one namespace, or on all of
 * them. Namespaces come from the collector; if it couldn't list them, the
 * namespace is typed instead (a grant may name one the collector doesn't
 * have yet).
 */
export function GrantPublisherForm({
  accounts,
  namespaces,
  onGrant,
}: {
  accounts: { id: string; username: string; displayName: string }[];
  /** The collector's namespaces, or null if they couldn't be listed. */
  namespaces: string[] | null;
  onGrant: (values: { accountId: string; namespace: string }) => Promise<ActionResult>;
}) {
  const [accountId, setAccountId] = useState("");
  const [namespace, setNamespace] = useState<string>(ALL_NAMESPACES);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const typed = namespaces === null;
  const ns = namespace.trim();
  const nsErr = typed && ns !== "" && ns !== ALL_NAMESPACES && !isValidNamespaceName(ns) ? NAMESPACE_NAME_RULE : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (!accountId) {
      setError("Choose an account.");
      return;
    }
    if (nsErr || ns === "") {
      setError(nsErr ?? "Choose a namespace.");
      return;
    }
    const who = accounts.find((a) => a.id === accountId)?.username ?? accountId;
    startTransition(async () => {
      const res = await onGrant({ accountId, namespace: ns });
      if ("ok" in res) {
        setStatus(`${who} can now publish to ${namespaceLabel(ns)}.`);
        setAccountId("");
      } else {
        setError(explain(res.error));
      }
    });
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <h3 className="text-sm font-semibold text-text">Grant Profile Publisher</h3>
        <div className="flex flex-wrap items-start gap-4">
          <div className="w-full max-w-xs space-y-1">
            <label htmlFor="publisher-account" className="block text-sm text-muted">
              Account
            </label>
            <select
              id="publisher-account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              required
              className={SELECT_CLASS}
            >
              <option value="">Choose an account…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.username}
                  {a.displayName && a.displayName !== a.username ? ` (${a.displayName})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full max-w-xs space-y-1">
            <label htmlFor="publisher-namespace" className="block text-sm text-muted">
              Namespace
            </label>
            {typed ? (
              <>
                <Input
                  id="publisher-namespace"
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  required
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={nsErr ? true : undefined}
                  aria-describedby="publisher-namespace-hint"
                />
                <p id="publisher-namespace-hint" className={nsErr ? "text-sm text-danger" : "text-xs text-muted"}>
                  {nsErr ?? "A namespace name, or * for all of them."}
                </p>
              </>
            ) : (
              <select
                id="publisher-namespace"
                value={namespace}
                onChange={(e) => setNamespace(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value={ALL_NAMESPACES}>{namespaceLabel(ALL_NAMESPACES)}</option>
                {namespaces.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {/* Always mounted, so screen readers announce the text when it appears. */}
        <div role="status">{status && <p className="text-sm text-success">{status}</p>}</div>

        <Button type="submit" disabled={pending}>
          {pending ? "Granting…" : "Grant"}
        </Button>
      </form>
    </Card>
  );
}
