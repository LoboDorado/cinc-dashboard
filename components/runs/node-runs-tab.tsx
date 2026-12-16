"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DetailSection, EmptyState } from "@/components/details/primitives";
import { buttonClass } from "@/components/ui/button";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { convergeRunPath, nodeRunsPath } from "@/lib/urls";
import { elapsedMs, formatDuration, relativeAgo } from "@/lib/time";
import { NODE_RUNS_LIMIT, summarizeMessage } from "@/lib/collector/run-format";
import type { ConvergeRunSummary, NodeRunsResult } from "@/lib/collector/runs";

type FetchState =
  | { kind: "loading" }
  | { kind: "result"; result: NodeRunsResult; fetchedAt: number }
  | { kind: "fetch_error" };

const TITLE = "Converge runs";

function count(n: number | null): string {
  return n === null ? "—" : n.toLocaleString();
}

function RunRow({ run, href, now }: { run: ConvergeRunSummary; href: string; now: number }) {
  const started = new Date(run.startTime);
  const absolute = Number.isNaN(started.getTime()) ? run.startTime : started.toLocaleString();
  const relative = Number.isNaN(started.getTime()) ? run.startTime : relativeAgo(now - started.getTime());
  const hasCounts = run.updatedResourceCount !== null || run.totalResourceCount !== null;

  return (
    <tr className="border-b border-border align-top last:border-0 hover:bg-surface-2">
      <td className="whitespace-nowrap px-3 py-2">
        <RunStatusBadge status={run.status} />
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        {/* The row's link. Its name carries the absolute time too, which a
            title tooltip alone keeps from keyboard and screen reader users. */}
        <Link
          href={href}
          aria-label={`Run started ${relative}, ${absolute}`}
          className="text-text underline-offset-2 hover:text-link hover:underline"
        >
          <time dateTime={run.startTime} title={absolute}>
            {relative}
          </time>
        </Link>
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-muted">
        {formatDuration(elapsedMs(run.startTime, run.endTime))}
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted">
        {hasCounts ? `${count(run.updatedResourceCount)} / ${count(run.totalResourceCount)}` : "—"}
      </td>
      <td className="px-3 py-2">
        {run.status === "failure" && run.error && (
          <>
            <span className="block break-all font-mono text-xs text-text">{run.error.class}</span>
            {run.error.message && (
              <span className="block max-w-md break-words text-xs text-muted" title={run.error.message}>
                {summarizeMessage(run.error.message)}
              </span>
            )}
          </>
        )}
      </td>
    </tr>
  );
}

/**
 * The node detail page's Converge runs tab: the node's newest chef-client
 * runs, as its server's collector(s) stored them. Works like
 * NodeComplianceTab: fetched lazily, once, the first time the panel becomes
 * active, and skipped outright when no collector is linked.
 */
export function NodeRunsTab({
  active,
  hasCollector,
  server,
  org,
  nodeName,
}: {
  active: boolean;
  hasCollector: boolean;
  server: string;
  org: string;
  nodeName: string;
}) {
  const [state, setState] = useState<FetchState>({ kind: "loading" });
  // A ref, not state: see NodeComplianceTab.
  const startedRef = useRef(false);

  useEffect(() => {
    if (!active || startedRef.current || !hasCollector) return;
    startedRef.current = true;
    let cancelled = false;
    fetch(nodeRunsPath(server, org, nodeName))
      .then((res) => res.json())
      .then((result: NodeRunsResult | { state: "forbidden" }) => {
        if (cancelled) return;
        if (result.state === "forbidden") setState({ kind: "fetch_error" });
        else setState({ kind: "result", result, fetchedAt: Date.now() });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "fetch_error" });
      });
    return () => {
      cancelled = true;
    };
  }, [active, hasCollector, server, org, nodeName]);

  if (!hasCollector) {
    return (
      <DetailSection title={TITLE}>
        <p className="text-sm text-muted">
          No collector is registered for this server yet. Converge runs are stored by a Cinc Collector, not the
          Cinc Server itself.
        </p>
        <Link href="/admin/collectors/new" className={buttonClass("secondary")}>
          Register a collector
        </Link>
      </DetailSection>
    );
  }

  if (state.kind === "loading") {
    return (
      <DetailSection title={TITLE}>
        <p aria-live="polite" className="text-sm text-muted">
          Loading converge runs…
        </p>
      </DetailSection>
    );
  }

  if (state.kind === "fetch_error") {
    return (
      <DetailSection title={TITLE}>
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t load converge runs for this node. Try again.
        </p>
      </DetailSection>
    );
  }

  const { result, fetchedAt } = state;

  if (result.state === "error") {
    return (
      <DetailSection title={TITLE}>
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t reach the collector ({result.reason}). Try again later.
        </p>
      </DetailSection>
    );
  }

  // "no_collector" shouldn't reach here (hasCollector gates the fetch), but
  // the type is loadNodeRuns' own, so it reads the same as "empty".
  if (result.state === "empty" || result.state === "no_collector") {
    return (
      <DetailSection title={TITLE}>
        <EmptyState>No converge runs reported for this node yet.</EmptyState>
      </DetailSection>
    );
  }

  return (
    <DetailSection title={TITLE}>
      <div className="-mx-2 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Converge runs for {nodeName}, newest first</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted">
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Started</th>
              <th scope="col" className="px-3 py-2 font-medium">Duration</th>
              <th scope="col" className="px-3 py-2 font-medium">Updated / total</th>
              <th scope="col" className="px-3 py-2 font-medium">Error</th>
            </tr>
          </thead>
          <tbody>
            {result.runs.map((run) => (
              <RunRow
                key={run.runId}
                run={run}
                href={convergeRunPath(server, org, nodeName, run.runId)}
                now={fetchedAt}
              />
            ))}
          </tbody>
        </table>
      </div>
      {result.runs.length >= NODE_RUNS_LIMIT && (
        <p className="text-xs text-muted">Showing the newest {result.runs.length} runs.</p>
      )}
    </DetailSection>
  );
}
