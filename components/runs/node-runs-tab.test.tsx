import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { axe } from "@/test/axe";
import { NodeRunsTab } from "./node-runs-tab";
import type { ConvergeRunSummary, NodeRunsResult } from "@/lib/collector/runs";

const fetchMock = vi.fn();
const NOW = Date.parse("2026-12-16T12:00:00Z");

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function jsonResponse(body: unknown) {
  return Promise.resolve({ json: () => Promise.resolve(body) } as Response);
}

function run(overrides: Partial<ConvergeRunSummary> = {}): ConvergeRunSummary {
  return {
    runId: "run-1",
    org: "acme",
    nodeName: "web01",
    status: "success",
    startTime: "2026-12-16T11:55:00Z",
    endTime: "2026-12-16T11:58:12Z",
    totalResourceCount: 120,
    updatedResourceCount: 3,
    resourcesKept: "all",
    runList: ["role[base]"],
    error: null,
    ...overrides,
  };
}

const failed = run({
  runId: "run-2",
  status: "failure",
  startTime: "2026-12-16T09:00:00Z",
  endTime: "2026-12-16T09:00:42.5Z",
  updatedResourceCount: 1,
  error: {
    class: "Mixlib::ShellOut::ShellCommandFailed",
    message: "Expected process to exit with [0], but received '1'\n---- Begin output of false ----",
    backtrace: [],
    description: { title: "", sections: [] },
  },
});

const started = run({
  runId: "run-3",
  status: "started",
  startTime: "2026-12-14T12:00:00Z",
  endTime: null,
  totalResourceCount: null,
  updatedResourceCount: null,
});

function renderTab(props: Partial<React.ComponentProps<typeof NodeRunsTab>> = {}) {
  return render(<NodeRunsTab active hasCollector server="s1" org="acme" nodeName="web01" {...props} />);
}

describe("NodeRunsTab", () => {
  it("shows the no-collector CTA and never fetches when hasCollector is false", () => {
    renderTab({ hasCollector: false });
    expect(screen.getByRole("link", { name: "Register a collector" })).toHaveAttribute("href", "/admin/collectors/new");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not fetch while inactive", () => {
    renderTab({ active: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches once on becoming active and shows the empty state for no stored runs", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ state: "empty" } satisfies NodeRunsResult));
    renderTab();
    expect(fetchMock).toHaveBeenCalledWith("/servers/s1/orgs/acme/nodes/web01/runs");
    expect(await screen.findByText("No converge runs reported for this node yet.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lists each run with its status, start, duration and resource counts, linking to its page", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ state: "runs", runs: [run(), failed, started] }));
    renderTab();
    const table = await screen.findByRole("table", { name: /Converge runs for web01/ });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);

    const [ok, bad, noEnd] = rows;
    expect(within(ok).getByText("Success")).toBeInTheDocument();
    expect(within(ok).getByText("5m ago")).toBeInTheDocument();
    expect(within(ok).getByText("3m 12s")).toBeInTheDocument();
    expect(within(ok).getByText("3 / 120")).toBeInTheDocument();
    const link = within(ok).getByRole("link", { name: /^Run started 5m ago/ });
    expect(link).toHaveAttribute("href", "/servers/s1/orgs/acme/nodes/web01/runs/run-1");
    expect(within(ok).getByText("5m ago").closest("time")).toHaveAttribute("dateTime", "2026-12-16T11:55:00Z");

    expect(within(bad).getByText("Failed")).toBeInTheDocument();
    expect(within(bad).getByText("42.5s")).toBeInTheDocument();
    expect(within(bad).getByText("Mixlib::ShellOut::ShellCommandFailed")).toBeInTheDocument();
    expect(within(bad).getByText("Expected process to exit with [0], but received '1'")).toBeInTheDocument();
    expect(within(bad).queryByText(/Begin output/)).not.toBeInTheDocument();

    expect(within(noEnd).getByText("No end reported")).toBeInTheDocument();
    expect(within(noEnd).getByText("2d ago")).toBeInTheDocument();
    expect(within(noEnd).getAllByText("—")).toHaveLength(2);
  });

  it("has no axe violations with runs listed", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ state: "runs", runs: [run(), failed, started] }));
    const { container } = renderTab();
    await screen.findByRole("table");
    vi.useRealTimers();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows a collector-error message distinct from the empty state", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ state: "error", reason: "collector error (500)" }));
    renderTab();
    expect(await screen.findByRole("alert")).toHaveTextContent("collector error (500)");
  });

  it("shows a fetch-error message when the request itself fails", async () => {
    fetchMock.mockReturnValueOnce(Promise.reject(new Error("network down")));
    renderTab();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't load converge runs/));
  });

  it("treats a forbidden response the same as a fetch error", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ state: "forbidden" }));
    renderTab();
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});
