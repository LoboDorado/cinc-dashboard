"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  MAX_AGE_DAYS,
  MAX_KEEP_PER_NODE,
  RAW_MESSAGES_DESCRIPTIONS,
  RAW_MESSAGES_LABELS,
  RAW_MESSAGES_MODES,
  type RawMessagesMode,
  type RetentionSettings,
} from "@/lib/collector/retention";
import type { UpdateRetentionResult } from "../actions";
import { toRetentionInput } from "../input";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to change retention settings.";
  return error;
}

/** The form's fields: text, as the inputs hold it, until submitted. */
type Fields = {
  runsKeep: string;
  runsAge: string;
  rawMessages: RawMessagesMode;
  reportsKeep: string;
  reportsAge: string;
};

function toFields(s: RetentionSettings): Fields {
  return {
    runsKeep: String(s.convergeRuns.keepPerNode),
    runsAge: String(s.convergeRuns.maxAgeDays),
    rawMessages: s.convergeRuns.rawMessages,
    reportsKeep: String(s.complianceReports.keepPerNode),
    reportsAge: String(s.complianceReports.maxAgeDays),
  };
}

/** A blank field goes through as NaN, which toRetentionInput refuses with the field's rule. */
function num(v: string): number {
  return v.trim() === "" ? Number.NaN : Number(v);
}

function NumberField({
  id,
  label,
  hint,
  value,
  max,
  onChange,
}: {
  id: string;
  label: string;
  hint: ReactNode;
  value: string;
  max: number;
  onChange: (value: string) => void;
}) {
  // The width goes on the wrapper: Input's own w-full outranks a width class
  // passed to it (see Card's note on cn and CSS order).
  return (
    <div className="w-full max-w-60 space-y-1">
      <label htmlFor={id} className="block text-sm text-text">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-xs text-muted">
        {hint}
      </p>
    </div>
  );
}

/**
 * The collector's retention settings for its org: two limits each for
 * converge runs and compliance reports, and what to keep of each run's whole
 * chef-client message. Without `onSave` (a Platform Read-Only member) it
 * only shows them. The action revalidates the page, so "last changed"
 * updates by itself.
 */
export function RetentionForm({
  initial,
  onSave,
}: {
  initial: RetentionSettings;
  onSave: ((values: RetentionSettings) => Promise<UpdateRetentionResult>) | null;
}) {
  const [fields, setFields] = useState<Fields>(() => toFields(initial));
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const readOnly = onSave === null;

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((f) => ({ ...f, [key]: value }));
    setStatus(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!onSave) return;
    setError(null);
    setStatus(null);
    const check = toRetentionInput({
      convergeRuns: { keepPerNode: num(fields.runsKeep), maxAgeDays: num(fields.runsAge), rawMessages: fields.rawMessages },
      complianceReports: { keepPerNode: num(fields.reportsKeep), maxAgeDays: num(fields.reportsAge) },
    });
    if ("error" in check) {
      setError(check.error);
      return;
    }
    startTransition(async () => {
      const res = await onSave(check.input);
      if ("ok" in res) {
        setFields(toFields(res.retention));
        setStatus("Retention settings saved.");
      } else {
        setError(explain(res.error));
      }
    });
  }

  return (
    <Card>
      <form onSubmit={submit} className="max-w-3xl space-y-5" noValidate>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-text">Settings</h3>
          <p className="text-sm text-muted">
            For each kind of report, a count kept per node and a maximum age. 0 means no limit. When both are set, both
            apply: a row is deleted once either one says so.
          </p>
          {readOnly && <p className="text-sm text-muted">Only Platform Admins can change these.</p>}
        </div>

        <fieldset disabled={readOnly} className="space-y-5">
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-text">Converge runs</legend>
            <div className="flex flex-wrap gap-6">
              <NumberField
                id="retention-runs-keep"
                label="Runs kept per node"
                hint="Each node's newest runs are kept. 0 keeps all."
                value={fields.runsKeep}
                max={MAX_KEEP_PER_NODE}
                onChange={(v) => set("runsKeep", v)}
              />
              <NumberField
                id="retention-runs-age"
                label="Delete runs older than (days)"
                hint="0 keeps runs of any age."
                value={fields.runsAge}
                max={MAX_AGE_DAYS}
                onChange={(v) => set("runsAge", v)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="retention-raw-messages" className="block text-sm text-text">
                Whole chef-client messages
              </label>
              <select
                id="retention-raw-messages"
                value={fields.rawMessages}
                onChange={(e) => set("rawMessages", e.target.value as RawMessagesMode)}
                aria-describedby="retention-raw-messages-description"
                className="block w-full max-w-sm rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
              >
                {RAW_MESSAGES_MODES.map((m) => (
                  <option key={m} value={m}>
                    {RAW_MESSAGES_LABELS[m]}
                  </option>
                ))}
              </select>
              <p id="retention-raw-messages-description" className="text-xs text-muted">
                {RAW_MESSAGES_DESCRIPTIONS[fields.rawMessages]} This dashboard doesn&apos;t show these messages.
              </p>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-text">Compliance reports</legend>
            <div className="flex flex-wrap gap-6">
              <NumberField
                id="retention-reports-keep"
                label="Reports kept per node"
                hint="Each node's newest reports are kept. 0 keeps all."
                value={fields.reportsKeep}
                max={MAX_KEEP_PER_NODE}
                onChange={(v) => set("reportsKeep", v)}
              />
              <NumberField
                id="retention-reports-age"
                label="Delete reports older than (days)"
                hint="0 keeps reports of any age."
                value={fields.reportsAge}
                max={MAX_AGE_DAYS}
                onChange={(v) => set("reportsAge", v)}
              />
            </div>
            <p className="text-xs text-muted">
              Keeping 1 report per node keeps only each node&apos;s current result: where every node stands now, with
              no history behind it.
            </p>
          </fieldset>
        </fieldset>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {/* Always mounted, so screen readers announce the text when it appears. */}
        <div role="status">{status && <p className="text-sm text-success">{status}</p>}</div>

        {!readOnly && (
          <div className="space-y-2">
            <p className="text-xs text-muted">
              The collector applies these at its next pass, hourly by default. Whatever they no longer keep is deleted
              then, and can&apos;t be recovered.
            </p>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save retention settings"}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}
