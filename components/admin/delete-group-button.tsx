"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ActionResult } from "@/lib/cinc/action";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to delete this group.";
  return error;
}

/** Deletes an LDAP group account, after confirming, then returns to the account list. */
export function DeleteGroupButton({ name, onDelete }: { name: string; onDelete: () => Promise<ActionResult> }) {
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
        {pending ? "Deleting…" : "Delete group"}
      </Button>
      <ConfirmDialog
        open={confirming}
        title={`Delete the group ${name}?`}
        confirmLabel="Delete group"
        confirmVariant="danger"
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      >
        Its role and Profile Publisher grants are deleted with it. Its members lose that access at once, and
        those with no other access can no longer sign in. Their own accounts stay. This cannot be undone.
      </ConfirmDialog>
    </div>
  );
}
