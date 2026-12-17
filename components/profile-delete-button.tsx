"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ActionResult } from "@/lib/cinc/action";

/**
 * Deletes one published version of `profile` (`<namespace>/<name>`), behind
 * a confirmation prompt since nodes pinned to it stop finding it.
 */
export function ProfileDeleteButton({
  profile,
  version,
  onDelete,
}: {
  profile: string;
  version: string;
  onDelete: () => Promise<ActionResult>;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const label = `${profile} version ${version}`;

  function remove() {
    setConfirming(false);
    setError(null);
    startTransition(async () => {
      const res = await onDelete();
      if ("ok" in res) {
        router.refresh();
      } else {
        const namespace = profile.split("/")[0];
        setError(res.error === "forbidden" ? `You don't have permission to delete from ${namespace}.` : res.error);
      }
    });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant="ghost"
        className="px-2 py-1 text-danger hover:text-danger"
        aria-label={`Delete ${label}`}
        disabled={pending}
        onClick={() => setConfirming(true)}
      >
        {pending ? "Deleting…" : "Delete"}
      </Button>
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Delete ${label}?`}
        confirmLabel="Delete version"
        confirmVariant="danger"
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      >
        This permanently removes version <span className="font-mono">{version}</span> of{" "}
        <span className="font-mono">{profile}</span> and its tarball from the collector. Nodes pinned to this
        version will fail to fetch it. This cannot be undone.
      </ConfirmDialog>
    </span>
  );
}
