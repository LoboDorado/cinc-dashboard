import type { ReactNode } from "react";
import { IconWarning } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/** A warning or error banner: an icon and a bold lead-in carry it, not color alone. */
export function Notice({
  tone,
  title,
  children,
}: {
  tone: "warn" | "danger";
  title: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex gap-2 rounded-md border p-3 text-sm text-text",
        tone === "danger" ? "border-danger/50 bg-danger/10" : "border-warn/50 bg-warn/10",
      )}
    >
      <span aria-hidden="true" className={cn("mt-0.5 shrink-0", tone === "danger" ? "text-danger" : "text-warn")}>
        <IconWarning />
      </span>
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}
