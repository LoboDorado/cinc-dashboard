import { notFound } from "next/navigation";
import { CollectorForm } from "@/components/admin/collector-form";
import { DeleteCollectorButton } from "./delete-collector-button";
import { getRegisteredCollector } from "@/lib/admin/collectors";
import { listRegisteredServers } from "@/lib/admin/servers";
import { isUuid } from "@/lib/db/uuid";
import { updateCollectorAction, deleteCollectorAction } from "../actions";

/** The collector's Settings tab; the layout renders its name and the tabs. */
export default async function EditCollectorPage({
  params,
}: {
  params: Promise<{ collectorId: string }>;
}) {
  const { collectorId } = await params;
  if (!isUuid(collectorId)) notFound();
  const [collector, servers] = await Promise.all([
    getRegisteredCollector(collectorId),
    listRegisteredServers(),
  ]);
  if (!collector) notFound();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-text">Settings</h2>
        <DeleteCollectorButton onDelete={deleteCollectorAction.bind(null, collectorId)} />
      </div>
      <CollectorForm
        initial={collector}
        allServers={servers}
        onSubmit={updateCollectorAction.bind(null, collectorId)}
        submitLabel="Save"
      />
    </div>
  );
}
