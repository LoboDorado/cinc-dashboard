import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";
import type { RetentionSettings } from "@/lib/collector/retention";
import { RetentionForm } from "./retention-form";

const initial: RetentionSettings = {
  convergeRuns: { keepPerNode: 0, maxAgeDays: 0, rawMessages: "all" },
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
    render(<RetentionForm initial={initial} onSave={null} />);
    expect(screen.getByLabelText("Runs kept per node")).toBeDisabled();
    expect(screen.getByLabelText("Whole chef-client messages")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save retention settings" })).not.toBeInTheDocument();
    expect(screen.getByText("Only Platform Admins can change these.")).toBeInTheDocument();
  });
});
