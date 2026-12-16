import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { getRegisteredCollector } from "@/lib/admin/collectors";
import { isUuid } from "@/lib/db/uuid";
import { CollectorTabs } from "./collector-tabs";

/** One registered collector's admin pages: its settings, API keys, namespaces, Profile Publishers, and retention. */
export default async function CollectorLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ collectorId: string }>;
}) {
  const { collectorId } = await params;
  const collector = isUuid(collectorId) ? await getRegisteredCollector(collectorId) : null;
  if (!collector) notFound();

  return (
    <div className="space-y-4">
      <PageHeader
        title={collector.name}
        description={<span className="font-mono text-xs">{collector.baseUrl}</span>}
      />
      <CollectorTabs collectorId={collectorId} />
      {children}
    </div>
  );
}
