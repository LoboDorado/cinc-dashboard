"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import {
  ALL_NAMESPACES,
  COLLECTOR_KEY_PRESETS,
  COLLECTOR_PERMISSIONS,
  DEFAULT_KEY_LIFETIME_DAYS,
  type CollectorPermission,
} from "@/lib/collector/permissions";
import type { CreateCollectorKeyResult } from "../../actions";
import { PERMISSION_DESCRIPTIONS, PRESET_DESCRIPTIONS } from "../../format";
import {
  CUSTOM_PERMISSIONS,
  KEY_NAME_RULE,
  MAX_DESCRIPTION_LENGTH,
  isValidKeyName,
  MAX_KEY_LIFETIME_DAYS,
  needsNamespaces,
  toCreateKeyInput,
  type KeyFormValues,
} from "../../input";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to create keys.";
  return error;
}

/**
 * Creates a collector API key and shows its value once, as
 * components/new-client-form.tsx does for a client's private key. The value
 * lives only in this component's state: it's never put in the URL or
 * storage, and it's gone once the person leaves the page.
 */
export function NewKeyForm({
  listHref,
  namespaces,
  namespacesError,
  onCreate,
}: {
  /** Back link, and where "Done" goes once the key is shown. */
  listHref: string;
  /** The collector's namespaces, for the publisher preset and namespace-scoped permissions. */
  namespaces: string[];
  /** Why the namespaces couldn't be listed, if they couldn't. */
  namespacesError: string | null;
  onCreate: (values: KeyFormValues) => Promise<CreateCollectorKeyResult>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [preset, setPreset] = useState<KeyFormValues["preset"]>("read-only");
  const [permissions, setPermissions] = useState<CollectorPermission[]>([]);
  const [chosenNamespaces, setChosenNamespaces] = useState<string[]>([]);
  const [neverExpires, setNeverExpires] = useState(false);
  const [days, setDays] = useState(String(DEFAULT_KEY_LIFETIME_DAYS));
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const nameErr = name.trim() !== "" && !isValidKeyName(name.trim()) ? KEY_NAME_RULE : null;
  const allNamespaces = chosenNamespaces.includes(ALL_NAMESPACES);
  const showNamespaces = needsNamespaces({ preset, permissions });

  function values(): KeyFormValues {
    return {
      name,
      description,
      preset,
      permissions: preset === CUSTOM_PERMISSIONS ? permissions : [],
      namespaces: showNamespaces ? chosenNamespaces : [],
      // A number the input can't parse goes through as NaN, which
      // toCreateKeyInput refuses with the expiry rule.
      expiresInDays: neverExpires ? null : days.trim() === "" ? Number.NaN : Number(days),
    };
  }

  function toggle<T>(list: T[], item: T, on: boolean): T[] {
    return on ? (list.includes(item) ? list : [...list, item]) : list.filter((x) => x !== item);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const v = values();
    const check = toCreateKeyInput(v);
    if ("error" in check) {
      setError(check.error);
      return;
    }
    startTransition(async () => {
      const res = await onCreate(v);
      if ("ok" in res) setCreated({ name: res.name, secret: res.secret });
      else setError(explain(res.error));
    });
  }

  if (created) {
    return (
      <div className="max-w-2xl space-y-4">
        <h2 className="text-base font-semibold text-text">
          Key <span className="font-mono">{created.name}</span> created
        </h2>

        <div role="alert" className="rounded-md border border-warn/50 bg-warn/10 p-3 text-sm text-text">
          <strong>Save this key now.</strong> It is shown only once and cannot be retrieved later. Send it as{" "}
          <code className="font-mono text-xs">Authorization: Bearer &lt;key&gt;</code>.
        </div>

        <div className="space-y-1">
          <label htmlFor="created-key" className="block text-sm text-muted">
            API key for {created.name}
          </label>
          <Input
            id="created-key"
            readOnly
            value={created.secret}
            spellCheck={false}
            autoComplete="off"
            onFocus={(e) => e.currentTarget.select()}
            className="font-mono text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <CopyButton
            value={created.secret}
            label="Copy key"
            className="border border-border px-3 py-2"
          />
          <Link href={listHref} className={buttonClass("secondary")}>
            Done
          </Link>
        </div>
      </div>
    );
  }

  return (
    <Card>
      <form onSubmit={submit} className="max-w-2xl space-y-5" noValidate>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-text">New API key</h2>
          <Link href={listHref} className="text-sm text-muted hover:text-text">
            ← back to API keys
          </Link>
        </div>

        <div className="space-y-1">
          <label htmlFor="key-name" className="block text-sm text-muted">
            Name
          </label>
          <Input
            id="key-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            autoComplete="off"
            className="max-w-sm"
            aria-invalid={nameErr ? true : undefined}
            aria-describedby={nameErr ? "key-name-error" : undefined}
          />
          {nameErr && (
            <p id="key-name-error" role="alert" className="text-sm text-danger">
              {nameErr}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor="key-description" className="block text-sm text-muted">
            Description (optional)
          </label>
          <Input
            id="key-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={MAX_DESCRIPTION_LENGTH}
            placeholder="What uses this key"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="key-preset" className="block text-sm text-muted">
            Permissions
          </label>
          <select
            id="key-preset"
            value={preset}
            onChange={(e) => setPreset(e.target.value as KeyFormValues["preset"])}
            aria-describedby="key-preset-description"
            className="block w-full max-w-sm rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {COLLECTOR_KEY_PRESETS.map((p) => (
              <option key={p} value={p}>
                Preset: {p}
              </option>
            ))}
            <option value={CUSTOM_PERMISSIONS}>Custom permissions…</option>
          </select>
          <p id="key-preset-description" className="text-sm text-muted">
            {preset === CUSTOM_PERMISSIONS ? "Pick each permission below." : PRESET_DESCRIPTIONS[preset]}
          </p>
        </div>

        {preset === CUSTOM_PERMISSIONS && (
          <fieldset className="space-y-2">
            <legend className="text-sm text-muted">Custom permissions</legend>
            {COLLECTOR_PERMISSIONS.map((p) => (
              <div key={p} className="flex items-start gap-2">
                <input
                  id={`key-perm-${p}`}
                  type="checkbox"
                  checked={permissions.includes(p)}
                  onChange={(e) => setPermissions((list) => toggle(list, p, e.target.checked))}
                  aria-describedby={`key-perm-${p}-description`}
                  className="mt-0.5 h-4 w-4 rounded border-border"
                />
                <div>
                  <label htmlFor={`key-perm-${p}`} className="font-mono text-xs text-text">
                    {p}
                  </label>
                  <p id={`key-perm-${p}-description`} className="text-xs text-muted">
                    {PERMISSION_DESCRIPTIONS[p]}
                  </p>
                </div>
              </div>
            ))}
          </fieldset>
        )}

        {showNamespaces && (
          <fieldset className="space-y-2">
            <legend className="text-sm text-muted">Namespaces this key may publish to and delete from</legend>
            {namespacesError && (
              <p role="alert" className="text-sm text-danger">
                Couldn&apos;t list this collector&apos;s namespaces: {namespacesError}
              </p>
            )}
            <div className="flex items-center gap-2">
              <input
                id="key-ns-all"
                type="checkbox"
                checked={allNamespaces}
                onChange={(e) => setChosenNamespaces((list) => toggle(list, ALL_NAMESPACES, e.target.checked))}
                className="h-4 w-4 rounded border-border"
              />
              <label htmlFor="key-ns-all" className="text-sm text-text">
                All namespaces (<code className="font-mono text-xs">*</code>), including ones created later
              </label>
            </div>
            {namespaces.map((ns) => (
              <div key={ns} className="flex items-center gap-2">
                <input
                  id={`key-ns-${ns}`}
                  type="checkbox"
                  checked={allNamespaces || chosenNamespaces.includes(ns)}
                  disabled={allNamespaces}
                  onChange={(e) => setChosenNamespaces((list) => toggle(list, ns, e.target.checked))}
                  className="h-4 w-4 rounded border-border"
                />
                <label htmlFor={`key-ns-${ns}`} className="font-mono text-xs text-text">
                  {ns}
                </label>
              </div>
            ))}
            {namespaces.length === 0 && !namespacesError && (
              <p className="text-sm text-muted">
                This collector has no namespaces yet. Create one on the Namespaces tab, or choose all namespaces.
              </p>
            )}
          </fieldset>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm text-muted">Expiry</legend>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="key-days" className="text-sm text-text">
              Expires after
            </label>
            <Input
              id="key-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_KEY_LIFETIME_DAYS}
              step={1}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              disabled={neverExpires}
              aria-describedby="key-days-unit"
              className="w-24"
            />
            <span id="key-days-unit" className="text-sm text-text">
              days
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="key-never-expires"
              type="checkbox"
              checked={neverExpires}
              onChange={(e) => setNeverExpires(e.target.checked)}
              className="h-4 w-4 rounded border-border"
            />
            <label htmlFor="key-never-expires" className="text-sm text-text">
              Never expires
            </label>
          </div>
        </fieldset>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <Button type="submit" disabled={pending || !name.trim()}>
          {pending ? "Creating…" : "Create key"}
        </Button>
      </form>
    </Card>
  );
}
