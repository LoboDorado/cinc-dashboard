"use client";

import { memo, useCallback, useId, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/details/primitives";
import { ResourceStatusBadge } from "@/components/runs/run-status-badge";
import { formatDuration } from "@/lib/time";
import {
  countByStatus,
  hasState,
  recipeLabel,
  resourceLabel,
  resourceStatusLabel,
} from "@/lib/collector/run-format";
import type { ConvergeResource } from "@/lib/collector/runs";
import type { ResourcesKeptMode } from "@/lib/collector/retention";

/**
 * Rows rendered at a time. A real run can have well over a thousand
 * resources; rendering them all at once makes the page slow to show and to
 * filter, so the table grows in steps, on request.
 */
export const RESOURCE_PAGE_SIZE = 200;

const ALL = "all";

const PRE = "whitespace-pre-wrap break-words rounded bg-surface-2 p-2 font-mono text-xs text-text";

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</h3>
      {children}
    </div>
  );
}

/** What a resource row expands to: its error, why it was skipped, its diff, and its state before and after. */
function ResourceDetail({ resource: r }: { resource: ConvergeResource }) {
  const before = hasState(r.before);
  const after = hasState(r.after);
  const ignored = r.ignoreFailure !== false;
  const anything =
    r.errorMessage || r.error || r.conditional || r.delta || before || after || r.cookbookVersion || ignored;

  return (
    <div className="space-y-3 border-l border-border pl-3">
      {(r.cookbookVersion || ignored) && (
        <p className="text-xs text-muted">
          {r.cookbookVersion && (
            <>
              Cookbook version <span className="font-mono text-text">{r.cookbookVersion}</span>
            </>
          )}
          {r.cookbookVersion && ignored && " · "}
          {ignored && (
            <>
              Failures ignored (<code className="font-mono">ignore_failure {r.ignoreFailure === "quiet" ? ":quiet" : "true"}</code>)
            </>
          )}
        </p>
      )}
      {r.errorMessage && (
        <Block label="Error">
          <pre className={cn(PRE, "text-danger")}>{r.errorMessage}</pre>
        </Block>
      )}
      {r.error && (r.error.class || r.error.message) && r.error.message !== r.errorMessage && (
        <Block label="Exception">
          <pre className={cn(PRE, "text-danger")}>
            {[r.error.class, r.error.message].filter(Boolean).join(": ")}
          </pre>
        </Block>
      )}
      {r.conditional && (
        <Block label="Skipped because">
          <pre className={PRE}>{r.conditional}</pre>
        </Block>
      )}
      {r.delta && (
        <Block label="Changes">
          <pre className={PRE}>{r.delta}</pre>
        </Block>
      )}
      {(before || after) && (
        <div className="grid gap-3 md:grid-cols-2">
          {before && (
            <Block label="Before">
              <pre className={PRE}>{JSON.stringify(r.before, null, 2)}</pre>
            </Block>
          )}
          {after && (
            <Block label="After">
              <pre className={PRE}>{JSON.stringify(r.after, null, 2)}</pre>
            </Block>
          )}
        </div>
      )}
      {!anything && <p className="text-xs text-muted">Nothing more was reported for this resource.</p>}
    </div>
  );
}

/**
 * One resource: its row, and once expanded its detail row. Memoized, with a
 * stable onToggle, so expanding one row re-renders that row only.
 */
const ResourceRow = memo(function ResourceRow({
  resource: r,
  index,
  open,
  detailId,
  onToggle,
}: {
  resource: ConvergeResource;
  index: number;
  open: boolean;
  detailId: string;
  onToggle: (index: number) => void;
}) {
  const recipe = recipeLabel(r);
  return (
    <>
      <tr className="border-t border-border align-top">
        <td className="whitespace-nowrap px-3 py-2">
          <ResourceStatusBadge status={r.status} />
        </td>
        <td className="px-3 py-2">
          <button
            type="button"
            onClick={() => onToggle(index)}
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            className="flex items-start gap-1.5 rounded text-left font-mono text-xs text-text hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span aria-hidden="true" className="w-3 shrink-0 text-muted">
              {open ? "▾" : "▸"}
            </span>
            <span className="break-all">{resourceLabel(r)}</span>
          </button>
        </td>
        <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted">{r.result || "—"}</td>
        <td className="break-all px-3 py-2 font-mono text-xs text-muted">{recipe || "—"}</td>
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">
          {formatDuration(r.durationMs)}
        </td>
      </tr>
      {open && (
        <tr id={detailId}>
          <td colSpan={5} className="px-3 pb-3">
            <ResourceDetail resource={r} />
          </td>
        </tr>
      )}
    </>
  );
});

/** "Showing 3 of 12 ..." under the filters, naming what's counted: every resource, or only those kept. */
function showingText(shown: number, of: number, filter: string, kept: ResourcesKeptMode): string {
  const counts = `Showing ${shown.toLocaleString()} of ${of.toLocaleString()}`;
  if (filter === ALL) return `${counts} ${kept === "changed" ? "kept resources" : "resources"}, in the order they ran.`;
  const status = `${resourceStatusLabel(filter).toLowerCase()} resources`;
  return `${counts} ${status}${kept === "changed" ? " among those kept" : ""}, in the order they ran.`;
}

/**
 * A run's resources, in the order chef-client ran them: filterable by
 * status (with a count for each), each row expanding to its detail. With
 * `kept` "changed", the collector stored only the run's updated and failed
 * resources, so the filters and counts say they're of the kept ones.
 */
export function RunResources({
  resources,
  kept = "all",
}: {
  resources: ConvergeResource[];
  kept?: ResourcesKeptMode;
}) {
  const baseId = useId();
  const [filter, setFilter] = useState<string>(ALL);
  const [limit, setLimit] = useState(RESOURCE_PAGE_SIZE);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());

  const counts = useMemo(() => countByStatus(resources), [resources]);
  // Indexes into `resources`, so a row keeps its key (and its open state)
  // across filters.
  const matching = useMemo(
    () => resources.flatMap((r, i) => (filter === ALL || r.status === filter ? [i] : [])),
    [resources, filter],
  );
  const visible = matching.slice(0, limit);
  const remaining = matching.length - visible.length;

  const toggle = useCallback((index: number) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  function choose(status: string) {
    setFilter(status);
    setLimit(RESOURCE_PAGE_SIZE);
  }

  if (resources.length === 0) {
    return (
      <EmptyState>
        {kept === "changed"
          ? "No resource changed or failed in this run, so none were kept."
          : "No resources were reported for this run."}
      </EmptyState>
    );
  }

  const trimmed = kept === "changed";
  const filters = [{ status: ALL, label: trimmed ? "All kept" : "All", count: resources.length }].concat(
    counts.map((c) => ({ ...c, label: resourceStatusLabel(c.status) })),
  );

  return (
    <div className="space-y-3">
      <div
        role="group"
        aria-label={trimmed ? "Filter kept resources by status" : "Filter resources by status"}
        className="flex flex-wrap gap-2"
      >
        {filters.map((f) => {
          const pressed = filter === f.status;
          return (
            <button
              key={f.status}
              type="button"
              aria-pressed={pressed}
              onClick={() => choose(f.status)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                pressed
                  ? "border-primary bg-primary/15 font-medium text-link"
                  : "border-border text-muted hover:border-muted hover:text-text",
              )}
            >
              {f.label} <span className="tabular-nums">({f.count.toLocaleString()})</span>
            </button>
          );
        })}
      </div>

      <p aria-live="polite" className="text-xs text-muted">
        {showingText(visible.length, matching.length, filter, kept)}
      </p>

      <div className="-mx-2 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Resources, in the order chef-client ran them</caption>
          <thead>
            <tr className="text-left text-muted">
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Resource</th>
              <th scope="col" className="px-3 py-2 font-medium">Action</th>
              <th scope="col" className="px-3 py-2 font-medium">Recipe</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Duration</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((i) => (
              <ResourceRow
                key={i}
                resource={resources[i]}
                index={i}
                open={open.has(i)}
                detailId={`${baseId}-resource-${i}`}
                onToggle={toggle}
              />
            ))}
          </tbody>
        </table>
      </div>

      {remaining > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setLimit((l) => l + RESOURCE_PAGE_SIZE)}>
            Show {Math.min(RESOURCE_PAGE_SIZE, remaining).toLocaleString()} more
          </Button>
          <Button variant="ghost" onClick={() => setLimit(matching.length)}>
            Show all {matching.length.toLocaleString()}
          </Button>
        </div>
      )}
    </div>
  );
}
