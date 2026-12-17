"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ActionResult } from "@/lib/cinc/action";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to delete this account.";
  return error;
}

/**
 * Deletes a person's account (local or LDAP), after confirming, then returns
 * to the account list. LDAP group accounts use DeleteGroupButton.
 */
export function DeleteAccountButton({
  name,
  authSource,
  onDelete,
}: {
  name: string;
  authSource: "local" | "ldap";
  onDelete: () => Promise<ActionResult>;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove() {
    setConfirming(false);
    setError(null);
    startTransition(async () => {
      const res = await onDelete();
      if ("ok" in res) {
        router.push("/admin/accounts");
        router.refresh();
      } else {
        setError(explain(res.error));
      }
    });
  }

  return (
    <div className="flex items-center gap-3">
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
      <Button variant="danger" onClick={() => setConfirming(true)} disabled={pending}>
        {pending ? "Deleting…" : "Delete account"}
      </Button>
      <ConfirmDialog
        open={confirming}
        title={`Delete the account ${name}?`}
        confirmLabel="Delete account"
        confirmVariant="danger"
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      >
        Its role and Profile Publisher grants are deleted with it, and it can no longer sign in. If it&apos;s signed
        in now, it loses access at once. The audit log keeps its entries under its username.
        {authSource === "ldap" &&
          " If this person is in an LDAP group account that holds a grant, signing in creates their account again."}{" "}
        This cannot be undone.
      </ConfirmDialog>
    </div>
  );
}
