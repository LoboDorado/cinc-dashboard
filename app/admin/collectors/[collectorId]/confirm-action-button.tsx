"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ActionResult } from "@/lib/cinc/action";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to do this.";
  return error;
}

/**
 * A destructive button (revoke a key, delete a namespace, revoke a grant)
 * that asks first. The action revalidates the page, so there's no
 * router.refresh() here: one would refetch the page, calling the collector
 * (and auditing it) a second time.
 */
export function ConfirmActionButton({
  label,
  pendingLabel,
  accessibleLabel,
  title,
  confirmLabel,
  onConfirm,
  children,
}: {
  label: string;
  pendingLabel: string;
  /** The button's accessible name, when `label` alone is ambiguous in a table (e.g. "Revoke key ci-publisher"). */
  accessibleLabel?: string;
  title: string;
  confirmLabel: string;
  onConfirm: () => Promise<ActionResult>;
  /** The dialog's explanation. */
  children: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    setConfirming(false);
    setError(null);
    startTransition(async () => {
      const res = await onConfirm();
      if ("error" in res) setError(explain(res.error));
    });
  }

  return (
    <div className="flex items-center justify-end gap-3">
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
      <Button
        variant="danger"
        onClick={() => setConfirming(true)}
        disabled={pending}
        aria-label={accessibleLabel}
      >
        {pending ? pendingLabel : label}
      </Button>
      <ConfirmDialog
        open={confirming}
        title={title}
        confirmLabel={confirmLabel}
        confirmVariant="danger"
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      >
        {children}
      </ConfirmDialog>
    </div>
  );
}
