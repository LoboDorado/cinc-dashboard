"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isValidNamespaceName } from "@/lib/collector/permissions";
import type { ActionResult } from "@/lib/cinc/action";
import { MAX_DESCRIPTION_LENGTH, NAMESPACE_NAME_RULE, toNamespaceInput } from "../input";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to create namespaces.";
  return error;
}

/** Creates a namespace on the collector. The action revalidates the page, so the list updates by itself. */
export function NamespaceForm({
  onCreate,
}: {
  onCreate: (values: { name: string; description: string }) => Promise<ActionResult>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const nameErr = name.trim() !== "" && !isValidNamespaceName(name.trim()) ? NAMESPACE_NAME_RULE : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    const check = toNamespaceInput({ name, description });
    if ("error" in check) {
      setError(check.error);
      return;
    }
    startTransition(async () => {
      const res = await onCreate(check.input);
      if ("ok" in res) {
        setStatus(`Namespace ${check.input.name} created.`);
        setName("");
        setDescription("");
      } else {
        setError(explain(res.error));
      }
    });
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <h3 className="text-sm font-semibold text-text">New namespace</h3>
        <div className="flex flex-wrap items-start gap-4">
          <div className="w-full max-w-xs space-y-1">
            <label htmlFor="namespace-name" className="block text-sm text-muted">
              Name
            </label>
            <Input
              id="namespace-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="off"
              spellCheck={false}
              placeholder="security"
              aria-invalid={nameErr ? true : undefined}
              aria-describedby={nameErr ? "namespace-name-error" : "namespace-name-hint"}
            />
            {nameErr ? (
              <p id="namespace-name-error" role="alert" className="text-sm text-danger">
                {nameErr}
              </p>
            ) : (
              <p id="namespace-name-hint" className="text-xs text-muted">
                Lowercase letters, digits, &quot;_&quot;, &quot;.&quot; or &quot;-&quot;.
              </p>
            )}
          </div>
          <div className="w-full max-w-md space-y-1">
            <label htmlFor="namespace-description" className="block text-sm text-muted">
              Description (optional)
            </label>
            <Input
              id="namespace-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={MAX_DESCRIPTION_LENGTH}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {/* Always mounted, so screen readers announce the text when it appears. */}
        <div role="status">{status && <p className="text-sm text-success">{status}</p>}</div>

        <Button type="submit" disabled={pending || !name.trim() || !!nameErr}>
          {pending ? "Creating…" : "Create namespace"}
        </Button>
      </form>
    </Card>
  );
}
