import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

// Tabs/TabPanel's own click-switching and useTabParam's own URL read/write
// are already covered by components/ui/tabs.test.tsx -- this just proves
// NodeDetailTabs wires them together correctly (matching ids, and the right
// props reaching NodeComplianceTab), via the one thing a static
// next/navigation mock can observe: the default render.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/servers/s1/orgs/acme/nodes/web01",
  useSearchParams: () => new URLSearchParams(""),
}));

import { NodeDetailTabs } from "./node-detail-tabs";

describe("NodeDetailTabs", () => {
  it("shows Details by default, with Converge runs then Compliance present but hidden, correctly wired", () => {
    render(
      <NodeDetailTabs
        detailsPanel={<p>Details content</p>}
        hasCollector={false}
        server="s1"
        org="acme"
        nodeName="web01"
      />,
    );

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Details",
      "Converge runs",
      "Compliance",
    ]);
    expect(screen.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Converge runs" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tab", { name: "Compliance" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("Details content")).toBeVisible();

    // Each collector panel's content (the no-collector CTA, since
    // hasCollector={false}) is mounted but hidden -- getByRole excludes
    // hidden elements unless asked not to.
    const panelFor = (name: string) => {
      const tab = screen.getByRole("tab", { name });
      const panel = document.getElementById(tab.getAttribute("aria-controls")!)!;
      expect(panel).toHaveAttribute("aria-labelledby", tab.id);
      return panel;
    };
    const runsPanel = panelFor("Converge runs");
    const compliancePanel = panelFor("Compliance");
    for (const panel of [runsPanel, compliancePanel]) {
      expect(panel).not.toBeVisible();
      const link = within(panel).getByRole("link", { name: "Register a collector", hidden: true });
      expect(link).toHaveAttribute("href", "/admin/collectors/new");
    }
    expect(within(runsPanel).getByText(/Converge runs are stored by a Cinc Collector/)).toBeInTheDocument();
  });
});
