import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ComplianceReportDetails } from "./compliance-report-details";
import type { ComplianceReportDetail, ComplianceProfile } from "@/lib/collector/compliance";

function report(overrides: Partial<ComplianceReportDetail> = {}): ComplianceReportDetail {
  return {
    reportId: "r1",
    org: "acme",
    nodeName: "web01",
    environment: "prod",
    status: "passed",
    controlsPassed: 1,
    controlsFailed: 0,
    controlsSkipped: 0,
    startTime: "2026-12-14T17:26:00Z",
    endTime: "2026-12-14T17:27:00Z",
    profiles: [],
    statusMessage: null,
    rawReport: {},
    ...overrides,
  };
}

function profile(overrides: Partial<ComplianceProfile> = {}): ComplianceProfile {
  return { name: "linux-baseline", version: "1.0.0", status: "loaded", controls: [], ...overrides };
}

describe("ComplianceReportDetails", () => {
  it("shows why a scan couldn't run", () => {
    render(
      <ComplianceReportDetails
        report={report({
          status: "failed",
          controlsPassed: 0,
          statusMessage: "Cannot fetch all profiles: security/linux-patch-baseline",
        })}
      />,
    );
    expect(screen.getByText("The scan couldn't run:")).toBeInTheDocument();
    expect(screen.getByText("Cannot fetch all profiles: security/linux-patch-baseline")).toBeInTheDocument();
    expect(screen.getByText("No profiles ran.")).toBeInTheDocument();
  });

  it("shows no reason when the scan ran", () => {
    render(<ComplianceReportDetails report={report()} />);
    expect(screen.queryByText("The scan couldn't run:")).not.toBeInTheDocument();
    expect(screen.getByText("No profile data in this report.")).toBeInTheDocument();
  });

  it("marks a profile InSpec couldn't load, with its reason", () => {
    render(
      <ComplianceReportDetails
        report={report({
          status: "failed",
          profiles: [profile({ status: "failed", statusMessage: "doesn't look like a supported profile structure" })],
        })}
      />,
    );
    // The summary's badge and the profile's own.
    expect(screen.getAllByText("Failed")).toHaveLength(2);
    expect(screen.getByText("doesn't look like a supported profile structure")).toBeInTheDocument();
    expect(screen.getByText("InSpec couldn't load this profile.")).toBeInTheDocument();
  });

  it("marks a skipped profile, with its skip message", () => {
    render(
      <ComplianceReportDetails
        report={report({
          status: "skipped",
          profiles: [profile({ status: "skipped", skipMessage: "This OS/platform (mac_os_x) is not supported." })],
        })}
      />,
    );
    expect(screen.getAllByText("Skipped").length).toBeGreaterThan(0);
    expect(screen.getByText("This OS/platform (mac_os_x) is not supported.")).toBeInTheDocument();
    expect(screen.getByText("No controls in this profile.")).toBeInTheDocument();
  });

  it("gives a loaded profile no status badge of its own", () => {
    render(<ComplianceReportDetails report={report({ profiles: [profile()] })} />);
    // Only the summary's badge.
    expect(screen.getAllByText("Passed")).toHaveLength(1);
    expect(screen.getByText("v1.0.0")).toBeInTheDocument();
  });
});
