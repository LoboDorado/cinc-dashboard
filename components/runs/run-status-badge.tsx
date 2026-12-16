import { Badge } from "@/components/details/primitives";
import { resourceStatusLabel, runStatusLabel } from "@/lib/collector/run-format";

/** A converge run's status: text and tone, never color alone. */
export function RunStatusBadge({ status }: { status: string }) {
  const tone = status === "success" ? "success" : status === "failure" ? "warn" : "muted";
  return <Badge tone={tone}>{runStatusLabel(status)}</Badge>;
}

/** One resource's status within a run. */
export function ResourceStatusBadge({ status }: { status: string }) {
  const tone =
    status === "failed" ? "warn" : status === "updated" ? "primary" : status === "up-to-date" ? "success" : "muted";
  return <Badge tone={tone}>{resourceStatusLabel(status)}</Badge>;
}
