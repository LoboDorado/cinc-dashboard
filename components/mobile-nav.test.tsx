import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";

const nav = vi.hoisted(() => ({ pathname: "/servers/s1/orgs/acme" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { MobileNav } from "./mobile-nav";

beforeEach(() => {
  nav.pathname = "/servers/s1/orgs/acme";
});

const open = () => userEvent.click(screen.getByRole("button", { name: "Menu" }));

describe("MobileNav", () => {
  it("starts closed, with a Menu button that says so", () => {
    render(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    expect(screen.getByRole("button", { name: "Menu" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens a drawer with every section, the user, and sign out", async () => {
    render(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    await open();
    const drawer = screen.getByRole("dialog", { name: "Menu" });
    const links = within(drawer).getByRole("navigation", { name: "Primary" });
    // A standalone (already-migrated) section links to its aggregated,
    // scope-free route instead of the current org.
    expect(within(links).getByRole("link", { name: "Data Bags" })).toHaveAttribute(
      "href",
      "/data_bags",
    );
    expect(within(links).getByRole("link", { name: "Clients" })).toHaveAttribute(
      "href",
      "/clients",
    );
    expect(within(drawer).getByRole("link", { name: "Tim Smith" })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("moves focus in on open and back to the Menu button on Escape", async () => {
    render(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    await open();
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Menu" })).toHaveFocus();
  });

  it("keeps Tab inside the drawer", async () => {
    render(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    await open();
    const drawer = screen.getByRole("dialog");
    await userEvent.tab({ shift: true }); // from the first item, wraps to the last
    expect(drawer).toContainElement(document.activeElement as HTMLElement);
    expect(within(drawer).getByRole("button", { name: "Sign out" })).toHaveFocus();
  });

  it("closes itself after navigating", async () => {
    const { rerender } = render(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    await open();
    nav.pathname = "/servers/s1/orgs/acme/nodes";
    rerender(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("has no axe violations when open", async () => {
    const { container } = render(<MobileNav server="s1" org="acme" displayName="Tim Smith" />);
    await open();
    expect(await axe(container)).toHaveNoViolations();
  });

  // Every section is aggregated now, so an org page (a node's, say) lists the
  // same links as the scope-free pages: no org Dashboard at the top, no org
  // Role grants at the bottom. The breadcrumb's org link reaches the org's
  // Dashboard, and that page links to its Role grants.
  it("lists the same sections on an org page as on a scope-free page", async () => {
    const labels = async (props: { server?: string; org?: string }) => {
      const { unmount } = render(<MobileNav {...props} displayName="Tim Smith" />);
      await open();
      const links = within(screen.getByRole("navigation", { name: "Primary" }));
      const names = links.getAllByRole("link").map((a) => a.textContent);
      unmount();
      return names;
    };
    nav.pathname = "/servers/s1/orgs/acme/nodes/web01";
    const onOrgPage = await labels({ server: "s1", org: "acme" });
    nav.pathname = "/nodes";
    const onScopeFreePage = await labels({});
    expect(onOrgPage).toEqual(onScopeFreePage);
    expect(onOrgPage).not.toContain("Dashboard");
    expect(onOrgPage).not.toContain("Role grants");
  });
});
