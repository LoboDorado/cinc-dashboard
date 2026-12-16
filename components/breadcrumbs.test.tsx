import { expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "@/test/axe";
import { Breadcrumbs } from "./breadcrumbs";

const setPath = (p: string) =>
  vi.mocked(usePathnameMock).mockReturnValue(p);

const usePathnameMock = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => usePathnameMock() }));

test("renders nothing on the org home", () => {
  setPath("/servers/s1/orgs/acme");
  const { container } = render(<Breadcrumbs serverName="Primary" />);
  expect(container).toBeEmptyDOMElement();
});

test("leads with the server name as plain text, not a link", () => {
  setPath("/servers/s1/orgs/acme/data_bags/secrets/api_key");
  render(<Breadcrumbs serverName="Primary" />);
  expect(screen.getByText("Primary")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Primary" })).not.toBeInTheDocument();
});

test("maps the section slug to its label and marks the last crumb current", () => {
  setPath("/servers/s1/orgs/acme/data_bags/secrets/api_key");
  render(<Breadcrumbs serverName="Primary" />);
  const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
  // org + section + bag are links; the item is the current page
  expect(screen.getByRole("link", { name: "acme" })).toHaveAttribute(
    "href",
    "/servers/s1/orgs/acme",
  );
  expect(screen.getByRole("link", { name: "Data Bags" })).toHaveAttribute(
    "href",
    "/data_bags",
  );
  expect(screen.getByRole("link", { name: "secrets" })).toHaveAttribute(
    "href",
    "/servers/s1/orgs/acme/data_bags/secrets",
  );
  const current = nav.querySelector('[aria-current="page"]');
  expect(current?.textContent).toBe("api_key");
});

test("does not link the structural 'groups' segment under members", () => {
  setPath("/servers/s1/orgs/acme/members/groups/admins");
  render(<Breadcrumbs serverName="Primary" />);
  expect(screen.queryByRole("link", { name: "groups" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Members" })).toBeInTheDocument();
});

test("has no axe violations", async () => {
  setPath("/servers/s1/orgs/acme/data_bags/secrets/api_key");
  const { container } = render(<Breadcrumbs serverName="Primary" />);
  expect(await axe(container)).toHaveNoViolations();
});

test("a node's runs and compliance crumbs go to the node page on that tab, not their API routes", () => {
  setPath("/servers/s1/orgs/acme/nodes/web01/runs/run-1");
  const { unmount } = render(<Breadcrumbs serverName="Primary" />);
  expect(screen.getByRole("link", { name: "Converge runs" })).toHaveAttribute(
    "href",
    "/servers/s1/orgs/acme/nodes/web01?tab=runs",
  );
  expect(screen.getByText("run-1")).toHaveAttribute("aria-current", "page");
  unmount();

  setPath("/servers/s1/orgs/acme/nodes/web01/compliance/report-1");
  render(<Breadcrumbs serverName="Primary" />);
  expect(screen.getByRole("link", { name: "Compliance" })).toHaveAttribute(
    "href",
    "/servers/s1/orgs/acme/nodes/web01?tab=compliance",
  );
});

test("a node named runs is still just a node", () => {
  setPath("/servers/s1/orgs/acme/nodes/runs");
  render(<Breadcrumbs serverName="Primary" />);
  expect(screen.getByText("runs")).toHaveAttribute("aria-current", "page");
});
