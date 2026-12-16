import Link from "next/link";
import { Card } from "@/components/ui/card";
import { listCollectorNamespaces } from "@/lib/collector/library";
import { createCollectorKeyAction } from "../../actions";
import { loadCollectorTab, settle } from "../../load";
import { NewKeyForm } from "./new-key-form";

export default async function NewCollectorKeyPage({ params }: { params: Promise<{ collectorId: string }> }) {
  const { collectorId } = await params;
  const { conn, audit, canEdit } = await loadCollectorTab(collectorId);
  const listHref = `/admin/collectors/${collectorId}/keys`;

  if (!canEdit) {
    return (
      <Card>
        <p className="text-sm text-muted">
          Only Platform Admins can create keys. <Link href={listHref} className="text-link underline">Back to API keys</Link>
        </p>
      </Card>
    );
  }

  const namespaces = await settle(listCollectorNamespaces(conn, audit));
  return (
    <NewKeyForm
      listHref={listHref}
      namespaces={namespaces.ok ? namespaces.value.map((n) => n.name) : []}
      namespacesError={namespaces.ok ? null : namespaces.message}
      onCreate={createCollectorKeyAction.bind(null, collectorId)}
    />
  );
}
