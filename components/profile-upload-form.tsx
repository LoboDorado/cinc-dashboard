"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { IconWarning } from "@/components/ui/icons";
import { MAX_PROFILE_UPLOAD_BYTES, MAX_PROFILE_UPLOAD_LABEL, profileUploadUrl } from "@/components/profile-shared";

type Published = { namespace?: string; name?: string; version?: string };

function explainRefusal(status: number, error: string | undefined, namespace: string): string {
  if (status === 401) return "Your session has expired. Sign in again to publish.";
  if (status === 403 && error === "forbidden") return `You don't have permission to publish to ${namespace}.`;
  return error ?? `Upload failed (${status}).`;
}

/**
 * Publishes an InSpec profile tarball into one of `namespaces` (only those
 * the signed-in account may publish to). The file goes as the raw request
 * body to the upload route handler, not through a Server Action, whose body
 * limit is 1 MB; the collector's own refusals (a bad tarball, a version
 * already published) are shown as it words them.
 */
export function ProfileUploadForm({ collectorId, namespaces }: { collectorId: string; namespaces: string[] }) {
  const router = useRouter();
  const namespaceId = useId();
  const fileId = useId();
  const hintId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [namespace, setNamespace] = useState(namespaces[0] ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string | null>(null);

  function fail(message: string) {
    setNotice("");
    setError(message);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!file) return fail("Choose a .tar.gz file to publish.");
    if (file.size === 0) return fail("That file is empty.");
    if (file.size > MAX_PROFILE_UPLOAD_BYTES) {
      return fail(`That file is over the ${MAX_PROFILE_UPLOAD_LABEL} limit.`);
    }

    setUploading(true);
    setNotice(`Publishing ${file.name}…`);
    try {
      let res: Response;
      try {
        res = await fetch(profileUploadUrl(collectorId, namespace), {
          method: "POST",
          headers: { "Content-Type": "application/gzip" },
          body: file,
        });
      } catch {
        return fail("Couldn't reach the dashboard. Check your connection and try again.");
      }
      const body = (await res.json().catch(() => null)) as (Published & { error?: string }) | null;
      if (res.status !== 201) return fail(explainRefusal(res.status, body?.error, namespace));

      setNotice(
        body?.name && body.version
          ? `Published ${body.namespace ?? namespace}/${body.name} version ${body.version}.`
          : "Published.",
      );
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } finally {
      setUploading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <div className="space-y-1">
          <label htmlFor={namespaceId} className="block text-sm text-muted">
            Namespace
          </label>
          <select
            id={namespaceId}
            value={namespace}
            onChange={(e) => setNamespace(e.target.value)}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {namespaces.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={fileId} className="block text-sm text-muted">
            Profile tarball
          </label>
          <input
            ref={fileRef}
            id={fileId}
            type="file"
            accept=".tar.gz,.tgz,application/gzip"
            aria-describedby={hintId}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full rounded-md text-sm text-text file:mr-3 file:rounded-md file:border file:border-border file:bg-surface-2 file:px-3 file:py-1.5 file:text-sm file:text-text hover:file:border-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p id={hintId} className="text-xs text-muted">
            A .tar.gz as <code className="font-mono">inspec archive</code> writes it, up to {MAX_PROFILE_UPLOAD_LABEL}.
            Its name and version come from its inspec.yml.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={uploading}>
          {uploading ? "Publishing…" : "Publish"}
        </Button>
        <p role="status" className="text-sm text-muted">
          {notice}
        </p>
      </div>
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-danger">
          <span aria-hidden="true" className="mt-0.5">
            <IconWarning />
          </span>
          <span>{error}</span>
        </p>
      )}
    </form>
  );
}
