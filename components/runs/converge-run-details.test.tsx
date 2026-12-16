import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";
import { ConvergeRunDetails } from "./converge-run-details";
import { RESOURCE_PAGE_SIZE, RunResources } from "./run-resources";
import type { ConvergeResource, ConvergeRunDetail } from "@/lib/collector/runs";

function resource(overrides: Partial<ConvergeResource> = {}): ConvergeResource {
  return {
    type: "package",
    name: "nginx",
    id: "nginx",
    before: null,
    after: null,
    durationMs: 12,
    delta: "",
    ignoreFailure: false,
    result: "install",
    status: "up-to-date",
    cookbookName: "web",
    cookbookVersion: "1.2.3",
    recipeName: "default",
    conditional: "",
    errorMessage: "",
    error: null,
    ...overrides,
  };
}

const RESOURCES: ConvergeResource[] = [
  resource(),
  resource({
    type: "template",
    name: "/etc/nginx/nginx.conf",
    result: "create",
    status: "updated",
    durationMs: 1_250,
    delta: "-worker_processes 1;\n+worker_processes 4;",
    before: { mode: "0644" },
    after: { mode: "0600" },
  }),
  resource({
    type: "execute",
    name: "reload nginx",
    result: "run",
    status: "failed",
    errorMessage: "Expected process to exit with [0], but received '1'",
    ignoreFailure: "quiet",
  }),
  resource({ type: "service", name: "nginx", result: "start", status: "skipped", conditional: "not_if { ::File.exist?('/x') }" }),
  resource({ type: "file", name: "/tmp/never", result: "create", status: "unprocessed", durationMs: null }),
];

function run(overrides: Partial<ConvergeRunDetail> = {}): ConvergeRunDetail {
  return {
    runId: "6f1c2a9e-0000-4000-8000-000000000001",
    org: "acme",
    nodeName: "web01",
    status: "failure",
    startTime: "2026-12-16T10:00:00Z",
    endTime: "2026-12-16T10:03:12Z",
    totalResourceCount: 5,
    updatedResourceCount: 1,
    resourcesKept: "all",
    runList: ["role[base]", "recipe[web::default]"],
    error: {
      class: "Mixlib::ShellOut::ShellCommandFailed",
      message: "Expected process to exit with [0], but received '1'",
      backtrace: ["/opt/cinc/lib/a.rb:10:in `run'", "/opt/cinc/lib/b.rb:20:in `converge'"],
      description: {
        title: "Error executing action `run` on resource 'execute[reload nginx]'",
        sections: [
          { heading: "Mixlib::ShellOut::ShellCommandFailed", text: "Expected process to exit with [0]" },
          { heading: "Resource Declaration:", text: "# In /var/cinc/cache/cookbooks/web/recipes/default.rb" },
        ],
      },
    },
    resources: RESOURCES,
    ...overrides,
  };
}

describe("ConvergeRunDetails", () => {
  it("shows the run's status, times, duration, counts and run list", () => {
    render(<ConvergeRunDetails run={run()} />);
    expect(screen.getAllByText("Failed")[0]).toBeInTheDocument();
    expect(screen.getByText(new Date("2026-12-16T10:00:00Z").toLocaleString())).toBeInTheDocument();
    expect(screen.getByText(new Date("2026-12-16T10:03:12Z").toLocaleString())).toBeInTheDocument();
    expect(screen.getByText("3m 12s")).toBeInTheDocument();
    expect(screen.getByText("1 updated of 5")).toBeInTheDocument();
    expect(screen.getByText("recipe[web::default]")).toBeInTheDocument();
  });

  it("gives a failed run an error section with Chef's description and the backtrace collapsed", () => {
    render(<ConvergeRunDetails run={run()} />);
    const section = screen.getByRole("heading", { name: "Error" }).closest("div.space-y-3")!.parentElement!;
    expect(within(section).getByText("Mixlib::ShellOut::ShellCommandFailed", { selector: "p" })).toBeInTheDocument();
    expect(
      within(section).getByRole("heading", { name: "Error executing action `run` on resource 'execute[reload nginx]'" }),
    ).toBeInTheDocument();
    expect(within(section).getByRole("heading", { name: "Resource Declaration:" })).toBeInTheDocument();
    const details = within(section).getByText("Backtrace (2 lines)").closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveTextContent("/opt/cinc/lib/a.rb:10");
  });

  it("explains a failed run that sent no error", () => {
    render(<ConvergeRunDetails run={run({ error: null })} />);
    expect(screen.getByText(/sent no details of the error/)).toBeInTheDocument();
  });

  it("has no error section for a successful run", () => {
    render(<ConvergeRunDetails run={run({ status: "success", error: null })} />);
    expect(screen.queryByRole("heading", { name: "Error" })).not.toBeInTheDocument();
  });

  it("explains a run whose end was never reported", () => {
    render(
      <ConvergeRunDetails
        run={run({
          status: "started",
          endTime: null,
          error: null,
          totalResourceCount: null,
          updatedResourceCount: null,
          runList: [],
          resources: [],
        })}
      />,
    );
    expect(screen.getByText("No end reported")).toBeInTheDocument();
    expect(screen.getByText("Not reported")).toBeInTheDocument();
    expect(screen.getByText(/has this run's start but not its end/)).toBeInTheDocument();
    expect(screen.getByText("No resources were reported for this run.")).toBeInTheDocument();
  });

  it("has no axe violations, with a resource expanded", async () => {
    const user = userEvent.setup();
    const { container } = render(<ConvergeRunDetails run={run()} />);
    await user.click(screen.getByRole("button", { name: "template[/etc/nginx/nginx.conf]" }));
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("ConvergeRunDetails for a run stored with only its changed and failed resources", () => {
  const kept = RESOURCES.filter((r) => r.status === "updated" || r.status === "failed");
  const trimmed = run({ resourcesKept: "changed", totalResourceCount: 1240, updatedResourceCount: 1, resources: kept });

  it("says so above the resources table, with how many were kept of the run's total", () => {
    render(<ConvergeRunDetails run={trimmed} />);
    const note = screen.getByText(/Only changed and failed resources were kept for this run/);
    expect(note).toHaveTextContent(
      `Only changed and failed resources were kept for this run: 2 of ${(1240).toLocaleString()}.`,
    );
    // Above the filters and the table, in the Resources section.
    const group = screen.getByRole("group", { name: "Filter kept resources by status" });
    expect(note.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The summary's counts stay as chef-client sent them.
    expect(screen.getByText(`1 updated of ${(1240).toLocaleString()}`)).toBeInTheDocument();
  });

  it("says nothing of it for a run that kept every resource", () => {
    render(<ConvergeRunDetails run={run()} />);
    expect(screen.queryByText(/Only changed and failed resources were kept/)).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Filter resources by status" })).toBeInTheDocument();
  });

  it("makes the status filter's counts refer to the kept resources", async () => {
    const user = userEvent.setup();
    render(<ConvergeRunDetails run={trimmed} />);
    const group = screen.getByRole("group", { name: "Filter kept resources by status" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "All kept (2)",
      "Failed (1)",
      "Updated (1)",
    ]);
    expect(screen.getByText("Showing 2 of 2 kept resources, in the order they ran.")).toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "Failed (1)" }));
    expect(screen.getByText("Showing 1 of 1 failed resources among those kept, in the order they ran.")).toBeInTheDocument();
  });

  it("explains a trimmed run that kept none, without a total", () => {
    render(<ConvergeRunDetails run={{ ...trimmed, totalResourceCount: null, resources: [] }} />);
    expect(screen.getByText(/kept for this run: 0\./)).toBeInTheDocument();
    expect(screen.getByText("No resource changed or failed in this run, so none were kept.")).toBeInTheDocument();
  });

  it("has no axe violations", async () => {
    const { container } = render(<ConvergeRunDetails run={trimmed} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("RunResources", () => {
  it("lists each resource as type[name] with its action, recipe and duration, in run order", () => {
    render(<RunResources resources={RESOURCES} />);
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getByRole("button").textContent)).toEqual([
      "▸package[nginx]",
      "▸template[/etc/nginx/nginx.conf]",
      "▸execute[reload nginx]",
      "▸service[nginx]",
      "▸file[/tmp/never]",
    ]);
    const template = rows[1];
    expect(within(template).getByText("Updated")).toBeInTheDocument();
    expect(within(template).getByText("create")).toBeInTheDocument();
    expect(within(template).getByText("web::default")).toBeInTheDocument();
    expect(within(template).getByText("1.2s")).toBeInTheDocument();
    expect(within(rows[4]).getByText("—")).toBeInTheDocument();
  });

  it("filters by status, with a count for each, and says how many it shows", async () => {
    const user = userEvent.setup();
    render(<RunResources resources={RESOURCES} />);
    const group = screen.getByRole("group", { name: "Filter resources by status" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "All (5)",
      "Failed (1)",
      "Updated (1)",
      "Up to date (1)",
      "Skipped (1)",
      "Unprocessed (1)",
    ]);
    expect(within(group).getByRole("button", { name: "All (5)" })).toHaveAttribute("aria-pressed", "true");

    await user.click(within(group).getByRole("button", { name: "Failed (1)" }));
    expect(within(group).getByRole("button", { name: "Failed (1)" })).toHaveAttribute("aria-pressed", "true");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("execute[reload nginx]");
    expect(screen.getByText(/Showing 1 of 1 failed resources/)).toBeInTheDocument();
  });

  it("expands a row to its error, conditional, diff and before/after state", async () => {
    const user = userEvent.setup();
    render(<RunResources resources={RESOURCES} />);

    const failed = screen.getByRole("button", { name: "execute[reload nginx]" });
    expect(failed).toHaveAttribute("aria-expanded", "false");
    await user.click(failed);
    expect(failed).toHaveAttribute("aria-expanded", "true");
    const detail = document.getElementById(failed.getAttribute("aria-controls")!)!;
    expect(within(detail).getByText("Expected process to exit with [0], but received '1'")).toBeInTheDocument();
    expect(within(detail).getByText("ignore_failure :quiet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "service[nginx]" }));
    expect(screen.getByText("not_if { ::File.exist?('/x') }")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "template[/etc/nginx/nginx.conf]" }));
    expect(screen.getByRole("heading", { name: "Changes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Before" }).nextElementSibling).toHaveTextContent('"mode": "0644"');
    expect(screen.getByRole("heading", { name: "After" }).nextElementSibling).toHaveTextContent('"mode": "0600"');

    await user.click(failed);
    expect(failed).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("ignore_failure :quiet")).not.toBeInTheDocument();
  });

  it("renders a long run in steps, on request", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: RESOURCE_PAGE_SIZE * 2 + 50 }, (_, i) =>
      resource({ name: `pkg-${i}`, status: i % 2 === 0 ? "up-to-date" : "updated" }),
    );
    render(<RunResources resources={many} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(RESOURCE_PAGE_SIZE + 1);
    expect(screen.getByText(`Showing ${RESOURCE_PAGE_SIZE} of 450 resources, in the order they ran.`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: `Show ${RESOURCE_PAGE_SIZE} more` }));
    expect(within(table).getAllByRole("row")).toHaveLength(RESOURCE_PAGE_SIZE * 2 + 1);
    await user.click(screen.getByRole("button", { name: "Show all 450" }));
    expect(within(table).getAllByRole("row")).toHaveLength(451);
    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();

    // Choosing a filter starts again from the first step.
    await user.click(screen.getByRole("button", { name: "Updated (225)" }));
    expect(within(table).getAllByRole("row")).toHaveLength(RESOURCE_PAGE_SIZE + 1);
    expect(screen.getByRole("button", { name: "Show 25 more" })).toBeInTheDocument();
  });
});
