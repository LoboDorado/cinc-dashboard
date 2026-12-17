import Link from "next/link";
import { currentAccountId } from "@/lib/guard";
import { loadConvergeRunById } from "@/lib/collector/runs";
import { safeGet, explainRead } from "@/lib/cinc/safe-get";
import { ConvergeRunDetails } from "@/components/runs/converge-run-details";
import { nodeTabPath } from "@/lib/urls";

/** One converge run, nested under its node. Modeled on ../../compliance/[reportId]/page.tsx. */
export default async function ConvergeRunPage({
  params,
}: {
  params: Promise<{ server: string; org: string; name: string; runId: string }>;
}) {
  const { server, org, name: raw, runId: rawRunId } = await params;
  const name = decodeURIComponent(raw);
  const runId = decodeURIComponent(rawRunId);
  const accountId = await currentAccountId();

  const res = await safeGet(() => loadConvergeRunById(accountId, server, org, name, runId));
  if ("error" in res) {
    return <p className="text-sm text-danger">{explainRead(res.error)}</p>;
  }

  // The node page itself, on its Converge runs tab: .../runs is only the
  // tab's lazy-fetch API route (../route.ts), not a page.
  const back = (
    <Link
      href={nodeTabPath(server, org, name, "runs")}
      className="inline-flex items-center gap-1 text-sm text-muted hover:text-link"
    >
      <span aria-hidden="true">←</span> Back to converge runs
    </Link>
  );

  // A run that isn't this node's, in this org, reads exactly like one that
  // doesn't exist (loadConvergeRunById checks both).
  if (res.data.state === "not_found" || res.data.state === "no_collector") {
    return (
      <div className="space-y-3">
        {back}
        <p className="text-sm text-danger">This no longer exists, or you don&apos;t have access to it.</p>
      </div>
    );
  }
  if (res.data.state === "error") {
    return (
      <div className="space-y-3">
        {back}
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t reach the collector ({res.data.reason}). Try again later.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        {back}
        <h1 className="mt-1 font-mono text-xl font-semibold tracking-tight">{name}</h1>
        <p className="text-sm text-muted">Converge run</p>
      </div>
      <ConvergeRunDetails run={res.data.run} />
    </div>
  );
}
