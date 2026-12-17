import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";
import type { RetentionSettings } from "@/lib/collector/retention";
import { RetentionForm } from "./retention-form";

// A collector older than 0.2.0: its settings come without `resources`.
const initial: RetentionSettings = {
  convergeRuns: { keepPerNode: 0, maxAgeDays: 0, rawMessages: "all" },
  complianceReports: { keepPerNode: 0, maxAgeDays: 0 },
};

// Collector 0.2.0, which has the resources setting.
const initial020: RetentionSettings = {
  convergeRuns: { keepPerNode: 0, maxAgeDays: 0, rawMessages: "all", resources: "all" },
  complianceReports: { keepPerNode: 0, maxAgeDays: 0 },
};

function saved(settings: RetentionSettings) {
  return { ok: true as const, retention: { ...settings, org: "acme", updatedAt: null, updatedBy: "", lastPrune: null } };
}

describe("RetentionForm", () => {
  it("has no axe violations", async () => {
    const { container } = render(<RetentionForm initial={initial} onSave={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows the current settings, each explained, with 0 meaning no limit", () => {
    render(
      <RetentionForm
        initial={{
          convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "latest" },
          complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
        }}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Runs kept per node")).toHaveValue(50);
    expect(screen.getByLabelText("Runs kept per node")).toHaveAccessibleDescription(/0 keeps all/);
    expect(screen.getByLabelText("Delete runs older than (days)")).toHaveValue(30);
    expect(screen.getByLabelText("Whole chef-client messages")).toHaveValue("latest");
    expect(screen.getByLabelText("Whole chef-client messages")).toHaveAccessibleDescription(
      /Only each node's newest run keeps the whole message/,
    );
    expect(screen.getByLabelText("Reports kept per node")).toHaveValue(1);
    expect(screen.getByLabelText("Delete reports older than (days)")).toHaveAccessibleDescription(
      "0 keeps reports of any age.",
    );
    expect(screen.getByText(/Keeping 1 report per node keeps only each node's current result/)).toBeInTheDocument();
  });

  it("describes the chosen raw messages mode as it changes", async () => {
    const user = userEvent.setup();
    render(<RetentionForm initial={initial} onSave={vi.fn()} />);
    const select = screen.getByLabelText("Whole chef-client messages");
    expect(select).toHaveAccessibleDescription(/Every run keeps the whole message/);
    await user.selectOptions(select, "none");
    expect(select).toHaveAccessibleDescription(/No run keeps the whole message/);
  });

  it("saves all five settings as numbers and confirms", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockImplementation(async (s: RetentionSettings) => saved(s));
    render(<RetentionForm initial={initial} onSave={onSave} />);

    await user.clear(screen.getByLabelText("Runs kept per node"));
    await user.type(screen.getByLabelText("Runs kept per node"), "100");
    await user.clear(screen.getByLabelText("Delete runs older than (days)"));
    await user.type(screen.getByLabelText("Delete runs older than (days)"), "90");
    await user.selectOptions(screen.getByLabelText("Whole chef-client messages"), "latest");
    await user.clear(screen.getByLabelText("Reports kept per node"));
    await user.type(screen.getByLabelText("Reports kept per node"), "1");
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));

    expect(onSave).toHaveBeenCalledWith({
      convergeRuns: { keepPerNode: 100, maxAgeDays: 90, rawMessages: "latest" },
      complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Retention settings saved.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("refuses an out-of-bounds or blank value without calling the action", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<RetentionForm initial={initial} onSave={onSave} />);
    await user.clear(screen.getByLabelText("Delete reports older than (days)"));
    await user.type(screen.getByLabelText("Delete reports older than (days)"), "4000");
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The compliance report age limit must be a whole number from 0 to 3,650",
    );

    await user.clear(screen.getByLabelText("Runs kept per node"));
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Converge runs kept per node/);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the collector's refusal as a validation error", async () => {
    const user = userEvent.setup();
    render(
      <RetentionForm
        initial={initial}
        onSave={vi.fn().mockResolvedValue({ error: "compliance_reports.max_age_days must be at most 3650" })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("compliance_reports.max_age_days must be at most 3650");
  });

  it("explains a dashboard role denial", async () => {
    const user = userEvent.setup();
    render(<RetentionForm initial={initial} onSave={vi.fn().mockResolvedValue({ error: "forbidden" })} />);
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to change retention settings.");
  });

  it("only shows the settings, with nothing to save, without an action", () => {
    render(<RetentionForm initial={initial020} onSave={null} />);
    expect(screen.getByLabelText("Resources kept per run")).toBeDisabled();
    cleanup();

    render(<RetentionForm initial={initial} onSave={null} />);
    expect(screen.getByLabelText("Runs kept per node")).toBeDisabled();
    expect(screen.getByLabelText("Whole chef-client messages")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save retention settings" })).not.toBeInTheDocument();
    expect(screen.getByText("Only Platform Admins can change these.")).toBeInTheDocument();
  });
});

describe("RetentionForm's resources setting, collector 0.2.0", () => {
  it("has no axe violations, with the space note showing", async () => {
    const { container } = render(
      <RetentionForm
        initial={{ ...initial020, convergeRuns: { ...initial020.convergeRuns, resources: "changed" } }}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByText(/so this alone saves little space/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows the saved choice, each option explained, with the raw messages note", async () => {
    const user = userEvent.setup();
    render(<RetentionForm initial={initial020} onSave={vi.fn()} />);
    const select = screen.getByLabelText("Resources kept per run");
    expect(select).toHaveValue("all");
    expect(screen.getAllByRole("option", { name: /resources/ }).map((o) => o.textContent)).toEqual([
      "All resources",
      "Only changed and failed resources",
    ]);
    expect(select).toHaveAccessibleDescription(/Every run keeps every resource chef-client reported/);
    expect(select).toHaveAccessibleDescription(
      /saves real space only when whole messages are kept for each node's newest run only, or not at all/,
    );

    await user.selectOptions(select, "changed");
    expect(select).toHaveAccessibleDescription(/keeps only the resources that were updated or failed/);
    expect(select).toHaveAccessibleDescription(/total and updated counts stay as chef-client reported them/);
    expect(select).toHaveAccessibleDescription(/switching back to all resources doesn't restore/);
  });

  it("says trimming alone saves little only while every run keeps its whole message", async () => {
    const user = userEvent.setup();
    render(<RetentionForm initial={initial020} onSave={vi.fn()} />);
    const select = screen.getByLabelText("Resources kept per run");
    expect(select).not.toHaveAccessibleDescription(/saves little space/);
    await user.selectOptions(select, "changed");
    expect(select).toHaveAccessibleDescription(/Whole messages are kept for every run now, so this alone saves little space/);
    await user.selectOptions(screen.getByLabelText("Whole chef-client messages"), "latest");
    expect(select).not.toHaveAccessibleDescription(/saves little space/);
  });

  it("saves the resources setting with the other five", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockImplementation(async (v: RetentionSettings) => saved(v));
    render(<RetentionForm initial={initial020} onSave={onSave} />);
    await user.selectOptions(screen.getByLabelText("Whole chef-client messages"), "none");
    await user.selectOptions(screen.getByLabelText("Resources kept per run"), "changed");
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));

    expect(onSave).toHaveBeenCalledWith({
      convergeRuns: { keepPerNode: 0, maxAgeDays: 0, rawMessages: "none", resources: "changed" },
      complianceReports: { keepPerNode: 0, maxAgeDays: 0 },
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Retention settings saved.");
    expect(screen.getByLabelText("Resources kept per run")).toHaveValue("changed");
  });
});

describe("RetentionForm's resources setting, a collector older than 0.2.0", () => {
  it("has no axe violations", async () => {
    const { container } = render(<RetentionForm initial={initial} onSave={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("says it's unavailable, as text rather than a control", () => {
    render(<RetentionForm initial={initial} onSave={vi.fn()} />);
    expect(screen.queryByLabelText("Resources kept per run")).not.toBeInTheDocument();
    expect(screen.getByText("Resources kept per run")).toBeInTheDocument();
    expect(screen.getByText(/Unavailable: needs collector 0\.2\.0 or later/)).toBeInTheDocument();
    // The raw messages select and the counts stay, and nothing else is a select.
    expect(screen.getAllByRole("combobox")).toEqual([screen.getByLabelText("Whole chef-client messages")]);
  });

  it("saves without the resources setting, which that collector would refuse", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockImplementation(async (v: RetentionSettings) => saved(v));
    render(<RetentionForm initial={initial} onSave={onSave} />);
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].convergeRuns).not.toHaveProperty("resources");
    expect(await screen.findByRole("status")).toHaveTextContent("Retention settings saved.");
  });

  it("shows the setting once a save comes back from an upgraded collector with it", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(saved(initial020));
    render(<RetentionForm initial={initial} onSave={onSave} />);
    await user.click(screen.getByRole("button", { name: "Save retention settings" }));
    expect(await screen.findByLabelText("Resources kept per run")).toHaveValue("all");
  });
});
