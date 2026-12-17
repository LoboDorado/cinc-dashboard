"use client";

import { cn } from "@/lib/utils";
import { DetailSection, FieldGrid, Field, RunList } from "@/components/details/primitives";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { RunResources } from "@/components/runs/run-resources";
import { elapsedMs, formatDuration } from "@/lib/time";
import { RUN_STARTED, keptResourcesNote } from "@/lib/collector/run-format";
import type { ConvergeRunDetail, ConvergeRunError } from "@/lib/collector/runs";

const MESSAGE = "whitespace-pre-wrap break-words font-mono text-xs";

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function count(n: number | null): string {
  return n === null ? "—" : n.toLocaleString();
}

/** A failed run's exception: its class and message, Chef's own description of it, and the backtrace, collapsed. */
function RunErrorSection({ error }: { error: ConvergeRunError | null }) {
  if (!error) {
    return (
      <DetailSection title="Error">
        <p className="text-sm text-muted">The run failed, but chef-client sent no details of the error.</p>
      </DetailSection>
    );
  }
  const { title, sections } = error.description;
  return (
    <DetailSection title="Error">
      <div className="space-y-3">
        <div className="space-y-1">
          {error.class && <p className="break-all font-mono text-sm font-medium text-text">{error.class}</p>}
          {error.message && <p className={cn(MESSAGE, "text-danger")}>{error.message}</p>}
        </div>

        {(title || sections.length > 0) && (
          <div className="space-y-3 border-t border-border pt-3">
            {title && <h3 className="text-sm font-semibold text-text">{title}</h3>}
            {sections.map((s, i) => (
              <div key={i} className="space-y-1">
                {s.heading && <h4 className="text-xs font-semibold text-muted">{s.heading}</h4>}
                {s.text && <pre className={cn(MESSAGE, "rounded bg-surface-2 p-2 text-text")}>{s.text}</pre>}
              </div>
            ))}
          </div>
        )}

        {error.backtrace.length > 0 && (
          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer text-sm text-muted hover:text-text">
              Backtrace ({error.backtrace.length.toLocaleString()} {error.backtrace.length === 1 ? "line" : "lines"})
            </summary>
            <pre className={cn(MESSAGE, "mt-2 rounded bg-surface-2 p-2 text-text")}>{error.backtrace.join("\n")}</pre>
          </details>
        )}
      </div>
    </DetailSection>
  );
}

/** Full read-only view of one converge run: its summary and run list, its error if it failed, then its resources. */
export function ConvergeRunDetails({ run }: { run: ConvergeRunDetail }) {
  const noEnd = run.status === RUN_STARTED;
  return (
    <div className="space-y-4">
      <DetailSection title="Summary">
        <FieldGrid>
          <Field label="Status">
            <RunStatusBadge status={run.status} />
          </Field>
          <Field label="Started">{when(run.startTime)}</Field>
          <Field label="Ended">{run.endTime ? when(run.endTime) : noEnd ? "Not reported" : "—"}</Field>
          <Field label="Duration">{formatDuration(elapsedMs(run.startTime, run.endTime))}</Field>
          <Field label="Resources">
            {run.updatedResourceCount === null && run.totalResourceCount === null
              ? "—"
              : `${count(run.updatedResourceCount)} updated of ${count(run.totalResourceCount)}`}
          </Field>
          <Field label="Run ID">
            <span className="font-mono text-xs">{run.runId}</span>
          </Field>
        </FieldGrid>
        {noEnd && (
          <p className="text-sm text-muted">
            The collector has this run&apos;s start but not its end. It may still be running, chef-client may have
            stopped before reporting, or the collector may have refused its report.
          </p>
        )}
      </DetailSection>

      <DetailSection title="Run list">
        <RunList items={run.runList} />
      </DetailSection>

      {(run.status === "failure" || run.error) && <RunErrorSection error={run.error} />}

      <DetailSection title="Resources">
        {run.resourcesKept === "changed" && (
          <p className="text-sm text-muted">
            {keptResourcesNote(run.resources.length, run.totalResourceCount)} The collector&apos;s retention settings
            dropped the rest (up to date, skipped or unprocessed); the summary&apos;s counts are as chef-client reported
            them.
          </p>
        )}
        <RunResources resources={run.resources} kept={run.resourcesKept} />
      </DetailSection>
    </div>
  );
}
