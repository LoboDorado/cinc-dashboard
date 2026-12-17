"use client";

import { useId, type ReactNode } from "react";
import { Tabs, TabPanel, useTabParam } from "@/components/ui/tabs";
import { NodeComplianceTab } from "@/components/compliance/node-compliance-tab";
import { NodeRunsTab } from "@/components/runs/node-runs-tab";

const TAB_IDS = ["details", "runs", "compliance"] as const;

/**
 * Wraps a node's existing detail content (the unchanged ObjectEditor output),
 * its Converge runs and its Compliance in a shared tab bar. Both collector
 * tabs fetch lazily, the first time they're opened. `detailsPanel` is passed
 * through untouched -- ObjectEditor's own header/back-link/Save/Delete
 * buttons render exactly as before, just now inside the "Details" panel.
 */
export function NodeDetailTabs({
  detailsPanel,
  hasCollector,
  server,
  org,
  nodeName,
}: {
  detailsPanel: ReactNode;
  hasCollector: boolean;
  server: string;
  org: string;
  nodeName: string;
}) {
  const id = useId();
  const [activeId, setActiveId] = useTabParam("tab", "details", TAB_IDS);

  return (
    <div className="space-y-4">
      <Tabs
        id={id}
        label="Node sections"
        activeId={activeId}
        onChange={setActiveId}
        tabs={[
          { id: "details", label: "Details" },
          { id: "runs", label: "Converge runs" },
          { id: "compliance", label: "Compliance" },
        ]}
      />
      <TabPanel id={id} tabId="details" activeId={activeId}>
        {detailsPanel}
      </TabPanel>
      <TabPanel id={id} tabId="runs" activeId={activeId}>
        <NodeRunsTab
          active={activeId === "runs"}
          hasCollector={hasCollector}
          server={server}
          org={org}
          nodeName={nodeName}
        />
      </TabPanel>
      <TabPanel id={id} tabId="compliance" activeId={activeId}>
        <NodeComplianceTab
          active={activeId === "compliance"}
          hasCollector={hasCollector}
          server={server}
          org={org}
          nodeName={nodeName}
        />
      </TabPanel>
    </div>
  );
}
