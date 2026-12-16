import { expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { axe } from "@/test/axe";
import type { CollectorProfileVersion } from "@/lib/collector/library";

vi.mock("./actions", () => ({ deleteProfileVersionAction: vi.fn() }));

import { ProfileLibrary } from "./library";
import type { NamespaceGroup } from "./group";

const C1 = "11111111-1111-4111-8111-111111111111";

function pv(namespace: string, name: string, version: string): CollectorProfileVersion {
  return {
    id: `${namespace}/${name}/${version}`,
    org: "acme",
    namespace,
    name,
    version,
    title: "CIS RHEL 9",
    summary: "",
    maintainer: "",
    sha256: "ab".repeat(32),
    sizeBytes: 48213,
    metadata: {},
    uploadedBy: "0f1e2d3c-0000-4000-8000-000000000000",
    uploadedByUser: version === "1.2.0" ? "anna" : "",
    uploadedAt: "2026-12-11T15:00:00Z",
  };
}

const GROUPS: NamespaceGroup[] = [
  { name: "app", description: "", profiles: [] },
  {
    name: "security",
    description: "Security team's baselines",
    profiles: [
      {
        name: "cis-rhel9",
        title: "CIS RHEL 9",
        summary: "",
        versions: [pv("security", "cis-rhel9", "1.2.0"), pv("security", "cis-rhel9", "1.1.0")],
      },
    ],
  },
];

test("lists each namespace's profiles and versions, with download links, and has no axe violations", async () => {
  const { container } = render(<ProfileLibrary collectorId={C1} groups={GROUPS} publishable={new Set()} />);

  expect(screen.getByRole("heading", { level: 2, name: "app" })).toBeInTheDocument();
  expect(screen.getByText("Nothing is published in this namespace yet.")).toBeInTheDocument();
  const table = screen.getByRole("table", { name: "Versions of security/cis-rhel9, highest first" });
  const rows = within(table).getAllByRole("row").slice(1);
  expect(rows.map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual(["1.2.0", "1.1.0"]);
  expect(within(rows[0]).getByText("anna")).toBeInTheDocument();
  expect(within(rows[1]).getByText("API key", { exact: false })).toBeInTheDocument();

  expect(screen.getByRole("link", { name: "Download latest security/cis-rhel9" })).toHaveAttribute(
    "href",
    `/api/collectors/${C1}/profiles/security/cis-rhel9/tar`,
  );
  expect(screen.getByRole("link", { name: "Download security/cis-rhel9 version 1.1.0" })).toHaveAttribute(
    "href",
    `/api/collectors/${C1}/profiles/security/cis-rhel9/1.1.0/tar`,
  );
  expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
  expect(await axe(container)).toHaveNoViolations();
});

test("offers delete only in the namespaces the viewer may publish to", () => {
  render(<ProfileLibrary collectorId={C1} groups={GROUPS} publishable={new Set(["security"])} />);

  expect(screen.getByRole("button", { name: "Delete security/cis-rhel9 version 1.2.0" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete security/cis-rhel9 version 1.1.0" })).toBeInTheDocument();
});
